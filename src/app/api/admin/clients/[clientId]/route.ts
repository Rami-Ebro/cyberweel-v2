import { adminPermissionError } from "@/lib/admin-permission-message";
import { messageRequestId, writeClientMessage } from "@/lib/client-message-delivery";
import { requireCommercialAgreement, commercialAgreementRequired, commercialAgreementStates } from "@/lib/commercial-agreement";
import { invoiceFinancialPayload } from "@/lib/refund-policy";
import { db } from "@/lib/db";
import { lockProject } from "@/lib/stage-invoice-link";
import { hasTrustedOrigin } from "@/lib/request-security";
import { canAdmin, currentAdminAccess } from "@/lib/admin-permissions";
import { writeAdminAudit } from "@/lib/admin-audit";
import { NextRequest, NextResponse } from "next/server";
import { POST as createCanonicalProject } from "@/app/api/admin/projects/route";
import { projectMetadataPolicy } from "@/lib/project-metadata-policy";
import { parseProjectRevision, nextProjectRevision } from "@/lib/project-edit-revision";

type RouteContext = { params: Promise<{ clientId: string }> };

async function allowedClient(request: NextRequest, clientId: string) {
  if (!(await canAdmin(request, "clients"))) return null;
  return db.user.findFirst({
    where: { id: clientId, OR: [{ role: "CLIENT" }, { clientEnabled: true }] },
    select: { id: true },
  });
}

async function notify(clientId: string, title: string, body: string | null, section: string) {
  return db.clientNotification.create({ data: { clientId, title, body, section } });
}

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

function parseLinks(value: unknown) {
  const rawLinks = Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean)
    : typeof value === "string"
      ? value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)
      : [];
  const parsed = rawLinks.map((original) => ({ original, normalized: normalizeProjectLink(original) }));
  return {
    links: [...new Set(parsed.flatMap((item) => item.normalized ? [item.normalized] : []))],
    invalid: parsed.filter((item) => !item.normalized).map((item) => item.original),
  };
}

function parseCurrency(value: unknown) {
  const currency = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(currency) ? currency : "USD";
}

export async function GET(request: NextRequest, context: RouteContext) {
  const { clientId } = await context.params;
  const access = await currentAdminAccess(request);
  if (!access || !(access.isOwner || access.permissions.includes("clients"))) {
    return NextResponse.json(adminPermissionError(request, "unavailableClient", "FORBIDDEN"), { status: 403 });
  }
  const has = (permission: string) => access.isOwner || access.permissions.includes(permission);
  const year = new Date().getUTCFullYear();
  const [client, invoiceSequence] = await Promise.all([
    db.user.findFirst({
      where: { id: clientId, OR: [{ role: "CLIENT" }, { clientEnabled: true }] },
      select: {
        id: true, name: true, email: true, phone: true, company: true, preferredLanguage: true, clientSource: true, internalNotes: true, isActive: true, createdAt: true,
        convertedReferrals: has("referrals") || has("projects") ? {
          where: { clientProject: null },
          orderBy: { convertedAt: "desc" },
          select: { id: true, name: true, email: true, source: true, convertedAt: true },
        } : false,
        clientProjects: {
          orderBy: { updatedAt: "desc" },
          include: {
            files: has("files") ? { orderBy: { createdAt: "desc" } } : false,
            submissions: has("files") ? {
              where: { status: { not: "UPLOADING" } },
              orderBy: { createdAt: "desc" },
              include: { files: { orderBy: { createdAt: "asc" } } },
            } : false,
            invoices: { where: has("invoices") ? undefined : { id: { in: [] } }, orderBy: { createdAt: "desc" }, include: { refunds: { select: { id: true, amount: true, currency: true, status: true, executedAt: true, corrections: { select: {id:true,amount:true,currency:true,status:true,executedAt:true} } } } } },
          },
        },
        clientMessages: has("messages") ? { orderBy: { createdAt: "desc" }, take: 100 } : false,
        clientNotifications: { orderBy: { createdAt: "desc" }, take: 100 },
      },
    }),
    has("invoices") ? db.invoiceSequence.findUnique({ where: { year }, select: { lastNumber: true } }) : null,
  ]);

  if (!client) return NextResponse.json(adminPermissionError(request, "unavailableClient", "FORBIDDEN"), { status: 403 });
  const agreementStates = await commercialAgreementStates(db,
    has("projects") || has("invoices") ? client.clientProjects.map(p => p.id) : []);
  return NextResponse.json({
    client: {
      ...client,
      convertedReferrals: has("referrals") || has("projects") ? client.convertedReferrals : [],
      clientMessages: has("messages") ? client.clientMessages : [],
      clientNotifications: client.clientNotifications.filter((item) => has(item.section)),
      clientProjects: client.clientProjects.map((project) => ({
        ...project,
        agreement: { acceptedAt:agreementStates.get(project.id)?.acceptedAt ?? null, version:agreementStates.get(project.id)?.version ?? null, actorId:agreementStates.get(project.id)?.actorId ?? null },
        ...(has("projects") ? {} : {
          description: null, agreementDetails: null, financialPlan: null, stages: null,
          links: [], notes: null, startsAt: null, dueAt: null,
          referralId: null, ambassadorRewardRate: null, ambassadorQualifiedAt: null,
        }),
        files: has("files") ? project.files : [],
        submissions: has("files") ? project.submissions : [],
        invoices: has("invoices") ? project.invoices.map((invoice) => ({ ...invoice, amount: Number(invoice.amount), financial: invoiceFinancialPayload(invoice) })) : [],
      })),
    },
    nextInvoiceNumber: has("invoices") ? `CW-${year}-${String((invoiceSequence?.lastNumber || 0) + 1).padStart(4, "0")}` : null,
  });
}

export async function POST(request: NextRequest, context: RouteContext) {
  if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
  const { clientId } = await context.params;
  if (!(await allowedClient(request, clientId))) {
    return NextResponse.json(adminPermissionError(request, "unavailableClient", "FORBIDDEN"), { status: 403 });
  }
  const body = await request.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action : "";

  try {
    if (action === "project") {
      if (!(await canAdmin(request, "projects"))) return NextResponse.json(adminPermissionError(request, "projects", "FORBIDDEN"), { status: 403 });
      const headers = new Headers(request.headers);
      headers.delete("content-length");
      // The path, not an untrusted JSON clientId, identifies the client.
      return createCanonicalProject(new NextRequest(new URL("/api/admin/projects", request.url), {
        method: "POST", headers, body: JSON.stringify({ ...body, clientId }),
      }));
    }

    if (action === "file") {
      if (!(await canAdmin(request, "files"))) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });
      const projectId = typeof body?.projectId === "string" ? body.projectId : "";
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const url = typeof body?.url === "string" ? body.url.trim() : "";
      const project = await db.clientProject.findFirst({ where: { id: projectId, clientId }, select: { id: true, title: true, currency: true } });
      if (!project || !name || !/^https?:\/\//i.test(url)) return NextResponse.json({ error: "المشروع واسم الملف ورابط صحيح مطلوبة" }, { status: 400 });
      const file = await db.clientFile.create({ data: { projectId, name, url, kind: body.kind?.trim() || null } });
      await notify(clientId, "ملف أو تسليم جديد", `${name} — ${project.title}`, "files");
      return NextResponse.json({ file }, { status: 201 });
    }

    if (action === "invoice") {
      if (!(await canAdmin(request, "invoices"))) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });
      const projectId = typeof body?.projectId === "string" ? body.projectId : "";
      const amount = Number(body?.amount);
      if (body?.type === "RETURN") return NextResponse.json({ error: "استخدم مسار المرتجعات المرتبطة والمعتمدة." }, { status: 409 });
      const invoiceType = "STANDARD" as const;
      const requestedStatus = typeof body?.status === "string" ? body.status : "DUE";
      const allowedCreationStatuses = new Set(["DRAFT", "DUE", "OVERDUE"]);
      if (!allowedCreationStatuses.has(requestedStatus)) {
        return NextResponse.json({ error: "لا يمكن إنشاء فاتورة مدفوعة أو ملغاة مباشرة. استخدم صفحة الفواتير ومسار الدفع المخصص." }, { status: 409 });
      }
      const project = await db.clientProject.findFirst({ where: { id: projectId, clientId }, select: { id: true, title: true, currency: true } });
      if (!project || !Number.isFinite(amount) || amount <= 0) return NextResponse.json({ error: "بيانات الفاتورة غير مكتملة" }, { status: 400 });

      const year = new Date().getUTCFullYear();
      const invoice = await db.$transaction(async (transaction) => {
        await lockProject(transaction, project.id);
        await requireCommercialAgreement(transaction, project.id);
        if (invoiceType === "STANDARD" && await transaction.projectStage.count({ where: { projectId } })) return null;
        const sequence = await transaction.invoiceSequence.upsert({
          where: { year },
          create: { year, lastNumber: 1 },
          update: { lastNumber: { increment: 1 } },
        });
        const number = `CW-${year}-${String(sequence.lastNumber).padStart(4, "0")}`;

        return transaction.clientInvoice.create({
          data: {
            projectId,
            number,
            type: invoiceType,
            amount,
            currency: parseCurrency(body.currency || project.currency),
            status: requestedStatus,
            dueAt: body.dueAt ? new Date(body.dueAt) : null,
          },
        });
      });
      if (!invoice) return NextResponse.json({ error: "فاتورة المشروع المرحلية تُصدر من «خطة التنفيذ» عند بدء المرحلة، حتى تبقى الفاتورة مرتبطة بالمرحلة الصحيحة." }, { status: 409 });
      await notify(clientId, "صدرت فاتورة جديدة", `${invoice.number} — ${amount} ${invoice.currency}`, "invoices");
      return NextResponse.json({ invoice: { ...invoice, amount: Number(invoice.amount) } }, { status: 201 });
    }

    if (action === "payment") {
      if (!(await canAdmin(request, "invoices"))) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });
      return NextResponse.json(
        { error: "تسجيل دفع الفاتورة يجب أن يتم من صفحة الفواتير باستخدام مسار الدفع المخصص مع وسيلة الدفع والمرجع والتاريخ." },
        { status: 409 },
      );
    }

    if (action === "message") {
      if (!(await canAdmin(request, "messages"))) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });
      const messageBody = typeof body?.body === "string" ? body.body.trim() : "";
      const projectId = typeof body?.projectId === "string" && body.projectId ? body.projectId : null;
      if (messageBody.length < 2 || messageBody.length > 5000) return NextResponse.json({ error: "نص الرسالة غير صالح" }, { status: 400 });
      if (projectId && !(await db.clientProject.findFirst({ where: { id: projectId, clientId }, select: { id: true } }))) {
        return NextResponse.json({ error: "المشروع المحدد غير متاح" }, { status: 400 });
      }
      const id = messageRequestId(body?.requestId);
      const subject = typeof body.subject === "string" ? body.subject.trim() || null : null;
      if (!id || (subject && subject.length > 180)) return NextResponse.json({ error: "INVALID" }, { status: 400 });
      const result = await writeClientMessage({ id, clientId, projectId, subject, body: messageBody, fromAdmin: true });
      if (!result) return NextResponse.json({ error: "تعذر إرسال الرسالة", code: "REQUEST_CONFLICT" }, { status: 409 });
      return NextResponse.json(result, { status: result.idempotent ? 200 : 201 });
    }

    return NextResponse.json({ error: "الإجراء غير معروف" }, { status: 400 });
  } catch (error) {
    if (error instanceof Error && error.message === "COMMERCIAL_AGREEMENT_NOT_ACCEPTED") return NextResponse.json({error:commercialAgreementRequired,code:"COMMERCIAL_AGREEMENT_NOT_ACCEPTED"},{status:409});
    return NextResponse.json({ error: "تعذر حفظ العملية، تحقق من البيانات وعدم تكرار الرقم" }, { status: 409 });
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
  const { clientId } = await context.params;
  if (!(await allowedClient(request, clientId))) {
    return NextResponse.json(adminPermissionError(request, "unavailableClient", "FORBIDDEN"), { status: 403 });
  }
  const body = await request.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action : "";

  if (action === "project") {
    const admin = await currentAdminAccess(request);
    if (!admin || !(admin.isOwner || admin.permissions.includes("projects"))) return NextResponse.json(adminPermissionError(request, "projects", "FORBIDDEN"), { status: 403 });
    const projectId = typeof body?.projectId === "string" ? body.projectId : "";
    if (!projectId) return NextResponse.json({ error: "المشروع مطلوب" }, { status: 400 });
    const expectedUpdatedAt = parseProjectRevision(body.expectedUpdatedAt);
    if (!expectedUpdatedAt) return NextResponse.json({ error: "INVALID_REVISION" }, { status: 400 });
    if (body.title !== undefined && (typeof body.title !== "string" || !body.title.trim())) return NextResponse.json({ error: "اسم المشروع مطلوب" }, { status: 400 });
    const parsedLinks = body.links !== undefined ? parseLinks(body.links) : null;
    if (parsedLinks?.invalid.length) return NextResponse.json({ error: `الرابط غير صالح: ${parsedLinks.invalid[0]}` }, { status: 400 });
    const dueAt = body.dueAt === undefined ? undefined : body.dueAt ? new Date(body.dueAt) : null;
    if (dueAt && Number.isNaN(dueAt.getTime())) return NextResponse.json({ error: "موعد التسليم غير صالح" }, { status: 400 });
    return await db.$transaction(async (tx) => {
      await lockProject(tx, projectId);
      const project = await tx.clientProject.findFirst({ where: { id: projectId, clientId }, include: { _count: { select: { projectStages: true } } } });
      if (!project) return NextResponse.json({ error: "المشروع غير موجود" }, { status: 404 });
      if (project.updatedAt.getTime() !== expectedUpdatedAt.getTime()) return NextResponse.json({ error: "EDIT_CONFLICT", currentUpdatedAt: project.updatedAt }, { status: 409 });
      const policy = projectMetadataPolicy(project, body, "status", project._count.projectStages > 0);
      if (policy.error) return NextResponse.json({ error: policy.error, code: "PROJECT_EXECUTION_LOCKED" }, { status: 409 });
      const changes = {
        ...(typeof body.title === "string" && body.title.trim() ? { title: body.title.trim() } : {}),
        ...(typeof body.description === "string" ? { description: body.description.trim() || null } : {}),
        ...(typeof body.agreementDetails === "string" ? { agreementDetails: body.agreementDetails.trim() || null } : {}),
        ...(parsedLinks ? { links: parsedLinks.links } : {}),
        ...(typeof body.notes === "string" ? { notes: body.notes.trim() || null } : {}),
        ...(dueAt !== undefined ? { dueAt } : {}),
        ...(policy.archivalStatus ? { status: policy.archivalStatus } : {}),
      };
      if (!Object.keys(changes).length) return NextResponse.json({ project });
      const saved = await tx.clientProject.update({ where: { id: project.id, updatedAt: expectedUpdatedAt }, data: { ...changes, updatedAt: nextProjectRevision(project.updatedAt) } });
      // Preserve any historical legacy assignment/payment records; only status is archived.
      if (policy.archivalStatus) await tx.partnerProject.updateMany({ where: { clientProjectId: project.id }, data: { status: policy.archivalStatus } });
      await tx.clientNotification.create({ data: { clientId, title: "تم تحديث المشروع", body: `${saved.title} — الإنجاز ${saved.progress}%`, section: "projects" } });
      await writeAdminAudit(tx, { actorId: admin.userId, action: "PROJECT_UPDATED", category: policy.archivalStatus === "CANCELLED" ? "SENSITIVE" : "NORMAL", entityType: "CLIENT_PROJECT", entityId: saved.id, entityLabel: saved.title, before: { title: project.title, status: project.status }, after: { title: saved.title, status: saved.status } });
      return NextResponse.json({ project: saved });
    });
  }

  if (action === "submission") {
    if (!(await canAdmin(request, "files"))) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });
    const submissionId = typeof body?.submissionId === "string" ? body.submissionId : "";
    const allowedStatuses = ["RECEIVED", "REVIEWED", "APPROVED", "NEEDS_MORE_INFO", "ARCHIVED"];
    const submissionStatus = typeof body?.status === "string" ? body.status : "";
    if (!allowedStatuses.includes(submissionStatus)) return NextResponse.json({ error: "حالة المراجعة غير صالحة" }, { status: 400 });
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "ClientSubmission" WHERE "id" = ${submissionId} FOR UPDATE`;
      const submission = await tx.clientSubmission.findFirst({
        where: { id: submissionId, project: { clientId }, status: { notIn: ["UPLOADING", "PROCESSING"] } },
        include: { project: { select: { title: true } } },
      });
      if (!submission) return NextResponse.json({ error: "الإرسال غير موجود" }, { status: 404 });
      if (submission.status === submissionStatus) return NextResponse.json({ submission, idempotent: true });
      const updated = await tx.clientSubmission.update({ where: { id: submission.id }, data: { status: submissionStatus } });
      if (submissionStatus === "APPROVED" || submissionStatus === "NEEDS_MORE_INFO") await tx.clientNotification.create({
        data: { clientId, title: submissionStatus === "APPROVED" ? "تم اعتماد المواد المرسلة" : "نحتاج استكمال مواد المشروع", body: submission.project.title, section: "files" },
      });
      return NextResponse.json({ submission: updated });
    });
  }

  return NextResponse.json({ error: "الإجراء غير معروف" }, { status: 400 });
}
