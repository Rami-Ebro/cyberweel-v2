import { adminPermissionError } from "@/lib/admin-permission-message";
import type { Prisma } from "@prisma/client";
import { parseProjectPage, projectPageMetadata } from "@/lib/project-pagination";
import { db } from "@/lib/db";
import { canAdmin, currentAdminAccess } from "@/lib/admin-permissions";
import { NextRequest, NextResponse } from "next/server";
import { sendClientInvitation } from "@/lib/client-invitation";
import {
  AcceptApplicationError,
  acceptErrorMessage,
  decideCollaborationApplication,
} from "@/lib/accept-collaboration";
import { clientAccessWhere } from "@/lib/user-identity";
import { AdminUserProfileError, validatedAdminUserProfile } from "@/lib/admin-user-profile";
import { writeAdminAudit } from "@/lib/admin-audit";
import { legacyPartnerPaymentError } from "@/lib/legacy-partner-payment-policy";
import { projectMetadataPolicy } from "@/lib/project-metadata-policy";
import { lockProject } from "@/lib/stage-invoice-link";
import { parseProjectRevision, nextProjectRevision } from "@/lib/project-edit-revision";
import { POST as createCanonicalProject } from "@/app/api/admin/projects/route";
import { hasTrustedOrigin } from "@/lib/request-security";

function normalizeProjectLink(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed.replace(/^\/+/, "")}`;
  try {
    const url = new URL(candidate);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname || !url.hostname.includes(".")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function parseProjectLinks(value: unknown) {
  const raw = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : typeof value === "string"
      ? value.split(/\r?\n/)
      : [];
  const values = raw.map((item) => item.trim()).filter(Boolean);
  const parsed = values.map((original) => ({ original, normalized: normalizeProjectLink(original) }));
  return {
    links: [...new Set(parsed.flatMap((item) => item.normalized ? [item.normalized] : []))],
    invalid: parsed.filter((item) => !item.normalized).map((item) => item.original),
  };
}

function stringList(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean)
    : [];
}

function textValue(value: unknown, max = 2000) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function partnerIdsFromBody(body: unknown, legacyId = "") {
  const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const ids = stringList(record.partnerIds);
  const legacyPartnerId = typeof record.partnerId === "string" ? record.partnerId.trim() : legacyId;
  return [...new Set(ids.length ? ids : legacyPartnerId ? [legacyPartnerId] : [])];
}

export async function GET(request: NextRequest) {
  const scope = request.nextUrl.searchParams.get("scope");
  const partnerId = request.nextUrl.searchParams.get("partnerId")?.trim();
  const access = await currentAdminAccess(request);
  const canView = ["overview", "partners", "referrals", "projects"].map(permission =>
    Boolean(access && (access.isOwner || access.permissions.includes(permission))),
  );
  if (!canView.some(Boolean)) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });

  const view = request.nextUrl.searchParams.get("view");
  const projectId = request.nextUrl.searchParams.get("projectId")?.trim();
  const summary = scope === "projects" && view === "summary";
  const paging = summary && (request.nextUrl.searchParams.has("page") || request.nextUrl.searchParams.has("search"));
  const requestedPage = parseProjectPage(request.nextUrl.searchParams.get("page"));
  const search = (request.nextUrl.searchParams.get("search") || "").trim();
  if (paging && !canView[3]) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });
  if (paging && (requestedPage === null || search.length > 200 || partnerId)) return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  const term = { contains: search, mode: "insensitive" as const };
  const person = { OR: [{ name: term }, { email: term }] };
  const projectWhere: Prisma.ClientProjectWhereInput = paging && search ? {
    OR: [
      { id: term }, { title: term }, { description: term }, { client: person },
      { referral: { ambassador: { user: person } } },
      { partnerAssignments: { some: { partner: { user: person } } } },
      { projectStages: { some: { partnerAssignments: { some: { partner: { user: person } } } } } },
    ],
  } : {};

  if (view === "detail") {
    if (scope !== "projects" || !canView[3]) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });
    if (!projectId || partnerId) return NextResponse.json({ error: "المشروع مطلوب" }, { status: 400 });
    const project = await db.clientProject.findUnique({
      where: { id: projectId },
      select: { id: true, title: true, description: true, dueAt: true, updatedAt: true, agreementDetails: true, financialPlan: true, stages: true, links: true, notes: true, partnerAssignments: { select: { partnerId: true } } },
    });
    if (!project) return NextResponse.json({ error: "المشروع غير موجود" }, { status: 404 });
    const { partnerAssignments, ...detail } = project;
    return NextResponse.json({ project: { ...detail, partnerIds: partnerAssignments.map(row => row.partnerId) } });
  }

  if (partnerId) {
    if (!canView[1]) return NextResponse.json(adminPermissionError(request, "partners", "FORBIDDEN"), { status: 403 });

    const [partner, projectOptions] = await Promise.all([
      db.partner.findUnique({
        where: { id: partnerId },
        include: {
          user: { select: { name: true, email: true, phone: true, isActive: true, createdAt: true } },
          application: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              specialty: true,
              market: true,
              details: true,
              status: true,
              reviewState: true,
              decisionNotes: true,
              decidedAt: true,
              createdAt: true,
            },
          },
          assignments: {
            orderBy: { createdAt: "desc" },
            include: {
              clientProject: {
                select: {
                  id: true,
                  title: true,
                  status: true,
                  progress: true,
                  currency: true,
                  dueAt: true,
                  client: { select: { id: true, name: true, email: true } },
                },
              },
            },
          },
          _count: { select: { referrals: true } },
        },
      }),
      db.clientProject.findMany({
        orderBy: { createdAt: "desc" },
        where: { partnerAssignments: { none: { partnerId } } },
        select: {
          id: true,
          title: true,
          status: true,
          progress: true,
          currency: true,
          dueAt: true,
          client: { select: { id: true, name: true, email: true } },
        },
      }),
    ]);

    if (!partner) return NextResponse.json({ error: "الشريك غير موجود" }, { status: 404 });
    const statusHistory = await db.adminAuditLog.findMany({
      where: { OR: [{ entityType: "PARTNER", entityId: partner.id }, ...(partner.application?.id ? [{ entityType: "PARTNER_APPLICATION", entityId: partner.application.id }] : [])] },
      orderBy: { createdAt: "asc" },
      select: { id: true, action: true, createdAt: true, actor: { select: { name: true, email: true } } },
    });
    const journey = [...statusHistory];
    if (partner.application && !journey.some((event) => event.action === "PARTNER_APPLICATION_SUBMITTED")) {
      journey.push({ id: `legacy-submitted-${partner.application.id}`, action: "PARTNER_APPLICATION_SUBMITTED", createdAt: partner.application.createdAt, actor: null });
    }
    if (partner.application?.status === "ACCEPTED" && partner.application.decidedAt && !journey.some((event) => event.action === "PARTNER_APPLICATION_ACCEPTED")) {
      journey.push({ id: `legacy-accepted-${partner.application.id}`, action: "PARTNER_APPLICATION_ACCEPTED", createdAt: partner.application.decidedAt, actor: null });
    }
    if (!journey.some((event) => event.action === (partner.status === "SUSPENDED" ? "PARTNER_ACCOUNT_SUSPENDED" : "PARTNER_ACCOUNT_ACTIVATED"))) {
      journey.push({ id: `legacy-status-${partner.id}`, action: partner.status === "SUSPENDED" ? "PARTNER_ACCOUNT_SUSPENDED" : partner.status === "ACTIVE" ? "PARTNER_ACCOUNT_ACTIVATED" : "PARTNER_REVIEW_STARTED", createdAt: partner.updatedAt, actor: null });
    }
    journey.sort((first, second) => first.createdAt.getTime() - second.createdAt.getTime());
    return NextResponse.json({ partner: { ...partner, statusHistory: journey }, projectOptions });
  }

  const wantOverview = !scope || scope === "all" || scope === "overview";
  const wantPartners = !scope || scope === "all" || scope === "partners";
  const wantProjects = !scope || scope === "all" || scope === "projects";
  const wantReferrals = !scope || scope === "all" || scope === "overview";

  async function loadProjectPage() {
    const args = {
          orderBy: summary ? [{ createdAt: "desc" }, { id: "desc" }] : { createdAt: "desc" },
          select: {
            id: true,
            title: true,
            description: true,
            ...(!summary ? { agreementDetails: true, financialPlan: true, stages: true, links: true, notes: true } : {}),
            status: true,
            progress: true,
            currency: true,
            dueAt: true,
            createdAt: true,
            updatedAt: true,
            client: { select: { id: true, name: true, email: true } },
            referral: {
              select: {
                ambassador: {
                  select: {
                    id: true,
                    user: { select: { name: true, email: true } },
                  },
                },
              },
            },
            projectStages: {
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
              select: {
                amount: true,
                paymentStatus: true,
                partnerAssignments: {
                  orderBy: { createdAt: "asc" },
                  select: { partner: { select: { user: { select: { name: true, email: true } } } } },
                },
              },
            },
            partnerAssignments: {
              orderBy: { createdAt: "asc" },
              select: {
                id: true,
                status: true,
                progress: true,
                ...(!summary ? { tasks: true, deliverables: true } : {}),
                feeAmount: true,
                feeCurrency: true,
                paymentStatus: true,
                dueAt: true,
                partner: {
                  select: {
                    id: true,
                    user: { select: { name: true, email: true } },
                  },
                },
              },
            },
          },
        } satisfies Prisma.ClientProjectFindManyArgs;
    if (!paging || requestedPage === null) return { clientProjects: await db.clientProject.findMany(args), pagination: null };
    // Count and page share one snapshot, so concurrent inserts/deletes cannot
    // make the reported total disagree with this response's page.
    return db.$transaction(async tx => {
      const pagination = projectPageMetadata(await tx.clientProject.count({ where: projectWhere }), requestedPage);
      const clientProjects = await tx.clientProject.findMany({ ...args, where: projectWhere, skip: pagination.skip, take: pagination.pageSize });
      return { clientProjects, pagination };
    }, { isolationLevel: "RepeatableRead" });
  }
  const [partners, referrals, applications, overviewStats, clients, projectPage] = await Promise.all([
    canView[1] && wantPartners
      ? db.partner.findMany({
          orderBy: { createdAt: "desc" },
          include: {
            user: { select: { name: true, email: true, phone: true, isActive: true } },
            assignments: { orderBy: { createdAt: "desc" }, include: { clientProject: { select: { id: true, title: true, clientId: true } } } },
            _count: { select: { referrals: true } },
          },
        })
      : wantProjects && canView[3]
        ? summary
          ? db.partner.findMany({
              where: { status: "ACTIVE" },
              orderBy: { createdAt: "desc" },
              select: { id: true, status: true, user: { select: { name: true, email: true } } },
            })
          : db.partner.findMany({
            orderBy: { createdAt: "desc" },
            where: { status: "ACTIVE" },
            include: {
              user: { select: { name: true, email: true, phone: true, isActive: true } },
              assignments: { orderBy: { createdAt: "desc" }, include: { clientProject: { select: { id: true, title: true, clientId: true } } } },
              _count: { select: { referrals: true } },
            },
          })
        : [],
    canView[2] && wantReferrals
      ? db.partnerReferral.findMany({
          orderBy: { createdAt: "desc" },
          take: 8,
          select: {
            id: true,
            name: true,
            status: true,
            createdAt: true,
            source: true,
            partner: { select: { user: { select: { name: true } } } },
            ambassador: { select: { user: { select: { name: true } } } },
          },
        })
      : [],
    canView[1] && wantPartners
      ? db.collaborationApplication.findMany({
          where: { type: "PARTNER" },
          orderBy: { createdAt: "desc" },
          include: { decidedBy: { select: { name: true, email: true } } },
        })
      : [],
    canView[0] && wantOverview
      ? db.$queryRaw<Array<{
          clients: bigint; projects: bigint; invoices: bigint;
          referrals: bigint; partners: bigint; ambassadors: bigint;
        }>>`
          SELECT
            (SELECT count(*) FROM "User" WHERE "role" = 'CLIENT' OR "clientEnabled" = true) AS clients,
            (SELECT count(*) FROM "ClientProject") AS projects,
            (SELECT count(*) FROM "ClientInvoice") AS invoices,
            (SELECT count(*) FROM "PartnerReferral") AS referrals,
            (SELECT count(*) FROM "Partner") AS partners,
            (SELECT count(*) FROM "Ambassador") AS ambassadors
        `.then(([stats]) => [stats.clients, stats.projects, stats.invoices, stats.referrals, stats.partners, stats.ambassadors].map(Number))
      : Promise.resolve([0, 0, 0, 0, 0, 0]),
    canView[3] && wantProjects
      ? db.user.findMany({
          where: clientAccessWhere(),
          orderBy: { name: "asc" },
          select: { id: true, name: true, email: true, company: true },
        })
      : [],
    canView[3] && wantProjects
      ? loadProjectPage()
      : { clientProjects: [], pagination: null },
  ]);
  const { clientProjects, pagination } = projectPage;

  const projects = clientProjects.map((project) => {
    const assignments = project.partnerAssignments;
    const assignment = assignments[0];
    const ambassador = project.referral?.ambassador;
    return {
      id: project.id,
      title: project.title,
      description: project.description,
      ...(!summary ? { agreementDetails: project.agreementDetails, financialPlan: project.financialPlan, stages: project.stages, links: project.links, notes: project.notes } : {}),
      clientStatus: project.status,
      projectCurrency: project.currency,
      status: project.status,
      progress: project.progress,
      ...(!summary ? { tasks: [...new Set(assignments.flatMap((item) => item.tasks))], deliverables: [...new Set(assignments.flatMap((item) => item.deliverables))] } : {}),
      feeAmount: assignment?.feeAmount || null,
      feeCurrency: assignment?.feeCurrency || project.currency,
      paymentStatus: assignment?.paymentStatus || "PENDING",
      // Same gross stage-payment facts as the execution view; no refund-net or
      // commission values are changed. One batched relation load, not per card.
      stageFinancialSummary: {
        totalAmount: project.projectStages.reduce((sum, stage) => sum + Number(stage.amount), 0),
        paidAmount: project.projectStages.filter(stage => stage.paymentStatus === "PAID").reduce((sum, stage) => sum + Number(stage.amount), 0),
      },
      stagePartnerNames: [...new Set(project.projectStages.flatMap(stage =>
        stage.partnerAssignments.map(assignment => assignment.partner.user.name || assignment.partner.user.email),
      ))],
      dueAt: project.dueAt,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      clientId: project.client.id,
      clientName: project.client.name || project.client.email,
      clientEmail: project.client.email,
      ambassador: ambassador ? {
        id: ambassador.id,
        name: ambassador.user.name || ambassador.user.email,
        email: ambassador.user.email,
      } : null,
      partnerIds: assignments.map((item) => item.partner.id),
      partners: assignments.map((item) => ({
        assignmentId: item.id,
        id: item.partner.id,
        name: item.partner.user.name || item.partner.user.email,
        email: item.partner.user.email,
        feeAmount: item.feeAmount,
        feeCurrency: item.feeCurrency,
        paymentStatus: item.paymentStatus,
      })),
    };
  });

  const stats = {
    clients: overviewStats[0],
    projects: overviewStats[1],
    invoices: overviewStats[2],
    referrals: overviewStats[3],
    partners: overviewStats[4],
    ambassadors: overviewStats[5],
  };

  return NextResponse.json({
    partners,
    applications,
    referrals,
    clients,
    projects,
    ...(pagination ? { pagination: { page: pagination.page, pageCount: pagination.pageCount, total: pagination.total, pageSize: pagination.pageSize } } : {}),
    stats,
    access: { overview: canView[0], partners: canView[1], referrals: canView[2], projects: canView[3] },
  });
}

export async function PATCH(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  const status = body?.status;
  const entity = body?.entity === "referral" ? "referral" : "partner";

  if (!id && body?.entity !== "project") {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }

  if (body?.entity === "application_review") {
    const access = await currentAdminAccess(request);
    if (!access || !(access.isOwner || access.permissions.includes("partners"))) {
      return NextResponse.json(adminPermissionError(request, "partnerApplications", "FORBIDDEN"), { status: 403 });
    }
    const reviewState = textValue(body?.reviewState, 30);
    if (!["NEW", "IN_REVIEW", "NEEDS_INFO"].includes(reviewState)) {
      return NextResponse.json({ error: "حالة المراجعة غير صالحة" }, { status: 400 });
    }
    const existing = await db.collaborationApplication.findFirst({ where: { id, type: "PARTNER", status: "PENDING" }, select: { reviewState: true, name: true } });
    const updated = await db.collaborationApplication.updateMany({
      where: { id, type: "PARTNER", status: "PENDING" },
      data: { reviewState },
    });
    if (!updated.count) return NextResponse.json({ error: "الطلب غير موجود أو سبق اتخاذ قرار بشأنه" }, { status: 404 });
    await writeAdminAudit(db, { actorId: access.userId, action: reviewState === "NEEDS_INFO" ? "PARTNER_INFO_REQUESTED" : "PARTNER_REVIEW_STARTED", category: "NORMAL", entityType: "PARTNER_APPLICATION", entityId: id, entityLabel: existing?.name, before: { reviewState: existing?.reviewState || "NEW" }, after: { reviewState } });
    return NextResponse.json({ ok: true, reviewState });
  }

  if (body?.entity === "application") {
    const access = await currentAdminAccess(request);
    if (!access || !(access.isOwner || access.permissions.includes("partners"))) {
      return NextResponse.json(adminPermissionError(request, "partners", "FORBIDDEN"), { status: 403 });
    }
    const notes = typeof body?.notes === "string" ? body.notes.trim() : "";
    if (!["ACCEPTED", "REJECTED"].includes(status)) {
      return NextResponse.json({ error: "قرار غير صالح" }, { status: 400 });
    }

    try {
      const result = await decideCollaborationApplication({
        applicationId: id,
        type: "PARTNER",
        status,
        notes,
        password: typeof body?.password === "string" ? body.password : "",
        decidedById: access.userId,
      });

      if (status === "ACCEPTED" && result.userId && result.email && !result.idempotent) {
        const invitation = await sendClientInvitation(result.userId, result.email, request.nextUrl.origin).catch((error) => {
          console.error("[partner-acceptance] Invitation failed after account creation", error);
          return { sent: false, error: "EMAIL_SEND_FAILED" };
        });
        return NextResponse.json({
          ok: true,
          idempotent: false,
          invitationSent: invitation.sent,
          inviteError: invitation.error,
        });
      }

      return NextResponse.json({ ok: true, idempotent: Boolean(result.idempotent) });
    } catch (error) {
      if (error instanceof AcceptApplicationError) {
        return NextResponse.json({ error: error.code, message: acceptErrorMessage(error.code) }, { status: error.status });
      }
      throw error;
    }
  }

  if (body?.entity === "partner_profile") {
    if (!(await canAdmin(request, "partners"))) {
      return NextResponse.json(adminPermissionError(request, "partners", "FORBIDDEN"), { status: 403 });
    }
    const access = await currentAdminAccess(request);
    const partner = await db.partner.findUnique({
      where: { id },
      include: { user: { select: { name: true, email: true, phone: true } } },
    });
    if (!partner) return NextResponse.json({ error: "الشريك غير موجود" }, { status: 404 });

    const specialty = textValue(body?.specialty, 1000);
    const experience = textValue(body?.experience, 5000);
    const availability = textValue(body?.availability, 1000);
    const portfolioUrl = textValue(body?.portfolioUrl, 500);
    if (portfolioUrl) {
      try {
        const url = new URL(portfolioUrl);
        if (!["http:", "https:"].includes(url.protocol)) throw new Error("invalid");
      } catch {
        return NextResponse.json({ error: "رابط معرض الأعمال غير صالح" }, { status: 400 });
      }
    }

    try {
      const profile = await validatedAdminUserProfile({
        userId: partner.userId,
        name: body?.name,
        email: body?.email,
        phone: body?.phone,
        rolePhone: partner.phone,
      });
      const workAreas = stringList(body?.workAreas); const supportServices = stringList(body?.supportServices); const cooperationTypes = stringList(body?.cooperationTypes); const paymentMethods = stringList(body?.paymentMethods);
      const age = body?.age === "" || body?.age == null ? null : Number(body.age);
      const experienceYears = body?.experienceYears === "" || body?.experienceYears == null ? null : Number(body.experienceYears);
      const weeklyHours = body?.weeklyHours === "" || body?.weeklyHours == null ? null : Number(body.weeklyHours);
      if (age != null && (!Number.isInteger(age) || age < 1 || age > 120)) return NextResponse.json({ error: "العمر يجب أن يكون رقمًا صحيحًا بين 1 و120" }, { status: 400 });
      const completed = Boolean(profile.phone && (workAreas.length || specialty) && (body?.experienceLevel || experience) && (body?.availabilityType || availability));
      const updated = await db.$transaction(async (tx) => {
        const user = await tx.user.update({
          where: { id: partner.userId },
          data: profile,
          select: { name: true, email: true, phone: true, isActive: true },
        });
        const partnerProfile = await tx.partner.update({
          where: { id },
          data: {
            ...(profile.phone !== partner.user.phone ? { phone: profile.phone } : {}),
            age,
            educationLevel: textValue(body?.educationLevel, 120) || null,
            educationSpecialty: textValue(body?.educationSpecialty, 160) || null,
            specialty: specialty || null,
            experience: experience || null,
            availability: availability || null,
            portfolioUrl: portfolioUrl || null,
            contactMethod: textValue(body?.contactMethod, 1000) || null,
            workTypes: textValue(body?.workTypes, 3000) || null,
            payoutMethods: textValue(body?.payoutMethods, 3000) || null,
            countryRegion: textValue(body?.countryRegion, 200) || null,
            partnerType: textValue(body?.partnerType, 120) || null,
            workAreas, supportServices,
            experienceLevel: textValue(body?.experienceLevel, 120) || null,
            experienceYears: Number.isInteger(experienceYears) && experienceYears! >= 0 ? experienceYears : null,
            availabilityType: ["FULL_TIME", "PART_TIME"].includes(body?.availabilityType) ? body.availabilityType : null,
            weeklyHours: Number.isInteger(weeklyHours) && weeklyHours! > 0 ? weeklyHours : null,
            cooperationTypes,
            shortBio: textValue(body?.shortBio, 2000) || null,
            paymentMethods,
            otherPaymentMethod: textValue(body?.otherPaymentMethod, 120) || null,
            profileCompletedAt: completed ? partner.profileCompletedAt || new Date() : null,
          },
        });
        await writeAdminAudit(tx, { actorId: access?.userId, action: "PARTNER_PROFILE_UPDATED", category: "NORMAL", entityType: "PARTNER", entityId: id, entityLabel: profile.name, before: { name: partner.user.name, email: partner.user.email, phone: partner.user.phone, age: partner.age, educationLevel: partner.educationLevel, educationSpecialty: partner.educationSpecialty, specialty: partner.specialty, status: partner.status }, after: { name: profile.name, email: profile.email, phone: profile.phone, age, educationLevel: textValue(body?.educationLevel, 120) || null, educationSpecialty: textValue(body?.educationSpecialty, 160) || null, specialty, workAreas, supportServices, experienceYears, availabilityType: body?.availabilityType } });
        return { user, partner: partnerProfile };
      });
      return NextResponse.json(updated);
    } catch (error) {
      if (error instanceof AdminUserProfileError) return NextResponse.json({ error: error.message }, { status: error.status });
      throw error;
    }
  }

  if (body?.entity === "partner_note") {
    const access = await currentAdminAccess(request);
    if (!access || !(access.isOwner || access.permissions.includes("partners"))) {
      return NextResponse.json(adminPermissionError(request, "partners", "FORBIDDEN"), { status: 403 });
    }
    const note = textValue(body?.note, 2000);
    if (!note) return NextResponse.json({ error: "اكتب الملاحظة الإدارية أولًا" }, { status: 400 });
    const [partner, admin] = await Promise.all([
      db.partner.findUnique({ where: { id }, select: { adminNotes: true } }),
      db.user.findUnique({ where: { id: access.userId }, select: { name: true, email: true } }),
    ]);
    if (!partner) return NextResponse.json({ error: "الشريك غير موجود" }, { status: 404 });
    const author = admin?.name || admin?.email || "الإدارة";
    const entry = `[${new Date().toISOString()}] ${author}: ${note}`;
    const adminNotes = partner.adminNotes ? `${partner.adminNotes}\n\n${entry}` : entry;
    await db.$transaction(async (tx) => { await tx.partner.update({ where: { id }, data: { adminNotes } }); await writeAdminAudit(tx, { actorId: access.userId, action: "PARTNER_NOTE_ADDED", category: "NORMAL", entityType: "PARTNER", entityId: id, entityLabel: author, after: { note } }); });
    return NextResponse.json({ ok: true, adminNotes });
  }

  if (body?.entity === "partner_assignment") {
    if (!(await canAdmin(request, "partners"))) {
      return NextResponse.json(adminPermissionError(request, "partners", "FORBIDDEN"), { status: 403 });
    }
    const paymentError = legacyPartnerPaymentError(body);
    if (paymentError) return NextResponse.json({ error: paymentError, code: "LEGACY_PARTNER_PAYMENT_DISABLED" }, { status: 409 });
    const projectId = textValue(body?.projectId, 100);
    if (!projectId) return NextResponse.json({ error: "اختر المشروع أولًا" }, { status: 400 });
    const [partner, project, existing] = await Promise.all([
      db.partner.findUnique({ where: { id }, include: { user: { select: { isActive: true } } } }),
      db.clientProject.findUnique({ where: { id: projectId } }),
      db.partnerProject.findFirst({ where: { partnerId: id, clientProjectId: projectId }, select: { id: true } }),
    ]);
    if (!partner) return NextResponse.json({ error: "الشريك غير موجود" }, { status: 404 });
    if (partner.status !== "ACTIVE" || !partner.user.isActive) {
      return NextResponse.json({ error: "يجب تفعيل حساب الشريك قبل إسناد مشروع جديد" }, { status: 409 });
    }
    if (!project) return NextResponse.json({ error: "المشروع غير موجود" }, { status: 404 });
    if (existing) return NextResponse.json({ error: "المشروع مسند لهذا الشريك بالفعل" }, { status: 409 });

    const access = await currentAdminAccess(request);
    const assignment = await db.$transaction(async (tx) => { const created = await tx.partnerProject.create({ data: {
        partnerId: id,
        clientProjectId: project.id,
        title: project.title,
        description: project.description,
        status: project.status === "PLANNING" ? "ASSIGNED" : project.status,
        progress: project.progress,
        feeCurrency: project.currency,
        paymentStatus: "PENDING",
        paidAt: null,
        dueAt: project.dueAt,
      } }); await writeAdminAudit(tx, { actorId: access?.userId, action: "PARTNER_PROJECT_ASSIGNED", category: "POSITIVE", entityType: "PARTNER", entityId: id, entityLabel: project.title, after: { projectId: project.id, assignmentId: created.id } }); return created; });
    return NextResponse.json({ assignment }, { status: 201 });
  }

  if (body?.entity === "account") {
    if (!(await canAdmin(request, "partners"))) {
      return NextResponse.json(adminPermissionError(request, "partners", "FORBIDDEN"), { status: 403 });
    }
    const partner = await db.partner.findUnique({ where: { id }, select: { id: true, userId: true, phone: true, user: { select: { phone: true } } } });
    if (!partner) return NextResponse.json({ error: "حساب الشريك غير موجود" }, { status: 404 });
    try {
      const profile = await validatedAdminUserProfile({ userId: partner.userId, name: body?.name, email: body?.email, phone: body?.phone, rolePhone: partner.phone });
      const updated = await db.$transaction(async (tx) => {
        const user = await tx.user.update({ where: { id: partner.userId }, data: profile, select: { name: true, email: true, phone: true, isActive: true } });
        if (profile.phone !== partner.user.phone) await tx.partner.update({ where: { id: partner.id }, data: { phone: profile.phone } });
        return user;
      });
      return NextResponse.json({ user: updated });
    } catch (error) {
      if (error instanceof AdminUserProfileError) return NextResponse.json({ error: error.message }, { status: error.status });
      throw error;
    }
  }

  if (body?.entity === "project_update") {
    if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
    const access = await currentAdminAccess(request);
    if (!access || !(access.isOwner || access.permissions.includes("projects"))) return NextResponse.json(adminPermissionError(request, "projects", "FORBIDDEN"), { status: 403 });
    const paymentError = legacyPartnerPaymentError(body);
    if (paymentError) return NextResponse.json({ error: paymentError, code: "LEGACY_PARTNER_PAYMENT_DISABLED" }, { status: 409 });
    const projectId = typeof body?.projectId === "string" ? body.projectId.trim() : id;
    if (!projectId) return NextResponse.json({ error: "المشروع مطلوب" }, { status: 400 });
    const expectedUpdatedAt = parseProjectRevision(body.expectedUpdatedAt);
    if (!expectedUpdatedAt) return NextResponse.json({ error: "INVALID_REVISION" }, { status: 400 });
    const title = typeof body.title === "string" ? body.title.trim() : undefined;
    if (body.title !== undefined && !title) return NextResponse.json({ error: "اسم المشروع مطلوب" }, { status: 400 });
    const dueAt = body?.dueAt === undefined ? undefined : body?.dueAt ? new Date(body.dueAt) : null;
    if (dueAt && Number.isNaN(dueAt.getTime())) return NextResponse.json({ error: "موعد التسليم غير صالح" }, { status: 400 });
    const parsedLinks = body.links !== undefined ? parseProjectLinks(body.links) : null;
    if (parsedLinks?.invalid.length) return NextResponse.json({ error: `الرابط غير صالح: ${parsedLinks.invalid[0]}` }, { status: 400 });

    return await db.$transaction(async (tx) => {
      await lockProject(tx, projectId);
      const existing = await tx.clientProject.findUnique({
        where: { id: projectId },
        include: { partnerAssignments: { select: { id: true, partnerId: true } }, _count: { select: { projectStages: true } } },
      });
      if (!existing) return NextResponse.json({ error: "المشروع غير موجود" }, { status: 404 });
      if (existing.updatedAt.getTime() !== expectedUpdatedAt.getTime()) return NextResponse.json({ error: "EDIT_CONFLICT", currentUpdatedAt: existing.updatedAt }, { status: 409 });
      const structured = existing._count.projectStages > 0;
      const policy = projectMetadataPolicy(existing, body, "projectStatus", structured);
      if (policy.error) return NextResponse.json({ error: policy.error, code: "PROJECT_EXECUTION_LOCKED" }, { status: 409 });
      const existingPartnerIds = new Set(existing.partnerAssignments.map((assignment) => assignment.partnerId));
      const newPartnerIds = partnerIdsFromBody(body).filter((partnerId) => !existingPartnerIds.has(partnerId));
      if (structured && newPartnerIds.length) return NextResponse.json({ error: "أنشئ مراحل المشروع أولًا. لا يمكن إسناد العمل إلى الشريك من مستوى المشروع.", code: "PROJECT_EXECUTION_LOCKED" }, { status: 409 });
      if (newPartnerIds.length && ["COMPLETED", "CANCELLED"].includes(policy.archivalStatus || existing.status)) return NextResponse.json({ error: "المشروع مغلق ولا يقبل إسنادات جديدة", code: "PROJECT_EXECUTION_LOCKED" }, { status: 409 });
      if (newPartnerIds.length && await tx.partner.count({ where: { id: { in: newPartnerIds }, status: "ACTIVE", user: { isActive: true } } }) !== newPartnerIds.length) {
        return NextResponse.json({ error: "أحد الشركاء المحددين غير موجود أو غير نشط" }, { status: 404 });
      }
      const changes: Prisma.ClientProjectUpdateInput = {
        ...(title !== undefined ? { title } : {}),
        ...(typeof body.description === "string" ? { description: body.description.trim() || null } : {}),
        ...(typeof body.agreementDetails === "string" ? { agreementDetails: body.agreementDetails.trim() || null } : {}),
        ...(parsedLinks ? { links: parsedLinks.links } : {}),
        ...(typeof body.notes === "string" ? { notes: body.notes.trim() || null } : {}),
        ...(dueAt !== undefined ? { dueAt } : {}),
        ...(policy.archivalStatus ? { status: policy.archivalStatus } : {}),
      };
      if (!Object.keys(changes).length && !newPartnerIds.length) return NextResponse.json({ project: existing, assignmentsAdded: 0 });
      const clientProject = await tx.clientProject.update({ where: { id: existing.id, updatedAt: expectedUpdatedAt }, data: { ...changes, updatedAt: nextProjectRevision(existing.updatedAt) } });
      const savedTitle = clientProject.title;
      if (existing.partnerAssignments.length && (title !== undefined || typeof body.description === "string" || dueAt !== undefined || policy.archivalStatus)) {
        await tx.partnerProject.updateMany({ where: { clientProjectId: existing.id }, data: {
          title: savedTitle, description: clientProject.description, dueAt: clientProject.dueAt,
          ...(policy.archivalStatus ? { status: policy.archivalStatus } : {}),
        } });
      }
      for (const partnerId of newPartnerIds) {
        await tx.partnerProject.create({ data: {
          partnerId, clientProjectId: existing.id, title: savedTitle, description: clientProject.description,
          status: clientProject.status === "PLANNING" ? "ASSIGNED" : clientProject.status,
          progress: clientProject.progress, feeCurrency: clientProject.currency, paymentStatus: "PENDING", paidAt: null, dueAt: clientProject.dueAt,
        } });
        await writeAdminAudit(tx, { actorId: access.userId, action: "PARTNER_PROJECT_ASSIGNED", category: "POSITIVE", entityType: "PARTNER", entityId: partnerId, entityLabel: savedTitle, after: { projectId: existing.id } });
      }
      await tx.clientNotification.create({ data: { clientId: existing.clientId, title: "تم تحديث المشروع", body: `${savedTitle} — الإنجاز ${clientProject.progress}%`, section: "projects" } });
      await writeAdminAudit(tx, { actorId: access.userId, action: "PROJECT_UPDATED", category: policy.archivalStatus === "CANCELLED" ? "SENSITIVE" : "NORMAL", entityType: "CLIENT_PROJECT", entityId: existing.id, entityLabel: savedTitle, before: { title: existing.title, status: existing.status, partnerIds: [...existingPartnerIds] }, after: { title: savedTitle, status: clientProject.status, partnerIds: [...existingPartnerIds, ...newPartnerIds] } });
      return NextResponse.json({ project: clientProject, assignmentsAdded: newPartnerIds.length });
    });
  }

  if (body?.entity === "project") {
    if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
    const access = await currentAdminAccess(request);
    if (!access || !(access.isOwner || access.permissions.includes("projects"))) return NextResponse.json(adminPermissionError(request, "projects", "FORBIDDEN"), { status: 403 });
    const paymentError = legacyPartnerPaymentError(body);
    if (paymentError) return NextResponse.json({ error: paymentError, code: "LEGACY_PARTNER_PAYMENT_DISABLED" }, { status: 409 });
    // The old entry point may no longer create a separate unstructured project.
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    return createCanonicalProject(new NextRequest(new URL("/api/admin/projects", request.url), {
      method: "POST", headers, body: JSON.stringify(body),
    }));
  }

  if (entity === "referral") {
    if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
    if (!(await canAdmin(request, "referrals"))) return NextResponse.json(adminPermissionError(request, "referrals", "FORBIDDEN"), { status: 403 });
    if (!["NEW", "CONTACTED", "INTERESTED", "AWAITING_RESPONSE", "NOT_INTERESTED"].includes(status)) {
      return NextResponse.json({ error: "حالة الإحالة غير صالحة" }, { status: 400 });
    }
    // Keep one version-checked financial/status writer for both legacy and current callers.
    const { PATCH: updateReferral } = await import("@/app/api/admin/referrals/route");
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    return updateReferral(new NextRequest(new URL("/api/admin/referrals", request.url), {
      method: "PATCH", headers, body: JSON.stringify({ id, status, expectedUpdatedAt: body.expectedUpdatedAt }),
    }));
  }

  const access = await currentAdminAccess(request);
  if (!access || !(access.isOwner || access.permissions.includes("partners"))) return NextResponse.json(adminPermissionError(request, "partners", "FORBIDDEN"), { status: 403 });
  if (!["ACTIVE", "PENDING", "SUSPENDED"].includes(status)) {
    return NextResponse.json({ error: "حالة الشريك غير صالحة" }, { status: 400 });
  }
  const existingPartner = await db.partner.findUnique({ where: { id }, select: { id: true, userId: true, status: true, user: { select: { name: true, email: true, isActive: true } } } });
  if (!existingPartner) return NextResponse.json({ error: "الشريك غير موجود" }, { status: 404 });
  const partner = await db.$transaction(async (tx) => {
    const updatedPartner = await tx.partner.update({ where: { id }, data: { status } });
    if (status === "ACTIVE" || status === "SUSPENDED") {
      await tx.user.update({ where: { id: existingPartner.userId }, data: { isActive: status === "ACTIVE" } });
    }
    await writeAdminAudit(tx, { actorId: access.userId, action: status === "ACTIVE" ? "PARTNER_ACCOUNT_ACTIVATED" : status === "SUSPENDED" ? "PARTNER_ACCOUNT_SUSPENDED" : "PARTNER_REVIEW_STARTED", category: status === "ACTIVE" ? "POSITIVE" : status === "SUSPENDED" ? "SENSITIVE" : "NORMAL", entityType: "PARTNER", entityId: id, entityLabel: existingPartner.user.name || existingPartner.user.email, before: { status: existingPartner.status, active: existingPartner.user.isActive }, after: { status, active: status === "ACTIVE" } });
    return updatedPartner;
  });
  return NextResponse.json({ partner });
}
