import { adminPermissionError } from "@/lib/admin-permission-message";
import { NextRequest, NextResponse } from "next/server";
import { currentAdminAccess } from "@/lib/admin-permissions";
import { rewardRateForNewProject, syncStageReward } from "@/lib/ambassador-rewards";
import { writeAdminAudit } from "@/lib/admin-audit";
import { db } from "@/lib/db";
import { projectCreationStages } from "@/lib/first-stage-invoice";
import { hasTrustedOrigin } from "@/lib/request-security";

function stringList(value: unknown) {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 100);
  }
  if (typeof value === "string") {
    return value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean).slice(0, 100);
  }
  return [];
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
  const raw = stringList(value);
  const parsed = raw.map((original) => ({ original, normalized: normalizeProjectLink(original) }));
  return {
    links: [...new Set(parsed.flatMap((item) => item.normalized ? [item.normalized] : []))],
    invalid: parsed.filter((item) => !item.normalized).map((item) => item.original),
  };
}

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
  const access = await currentAdminAccess(request);
  if (!access || !(access.isOwner || access.permissions.includes("projects"))) {
    return NextResponse.json(adminPermissionError(request, "projects", "FORBIDDEN"), { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const clientId = typeof body?.clientId === "string" ? body.clientId.trim() : "";
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const currencyRaw = typeof body?.currency === "string" ? body.currency : typeof body?.feeCurrency === "string" ? body.feeCurrency : "USD";
  const currency = currencyRaw.trim().toUpperCase();
  const dueAt = body?.dueAt ? new Date(body.dueAt) : null;
  const requestedReferralId = typeof body?.referralId === "string" ? body.referralId.trim() : "";
  const parsedLinks = parseLinks(body?.links);
  const parsedStages = projectCreationStages(body?.stages, body?.financialPlan, currency);

  if (!clientId) return NextResponse.json({ error: "اختر العميل صاحب المشروع." }, { status: 400 });
  if (title.length < 2) return NextResponse.json({ error: "اسم المشروع مطلوب." }, { status: 400 });
  if (!/^[A-Z]{3}$/.test(currency)) return NextResponse.json({ error: "عملة المشروع غير صالحة." }, { status: 400 });
  if (dueAt && Number.isNaN(dueAt.getTime())) return NextResponse.json({ error: "موعد التسليم غير صالح." }, { status: 400 });
  if (parsedLinks.invalid.length) return NextResponse.json({ error: `الرابط غير صالح: ${parsedLinks.invalid[0]}` }, { status: 400 });
  if (parsedStages.error) return NextResponse.json({ error: parsedStages.error }, { status: 400 });

  const [client, referrals] = await Promise.all([
    db.user.findFirst({
      where: { id: clientId, OR: [{ role: "CLIENT" }, { clientEnabled: true }] },
      select: { id: true, name: true, email: true },
    }),
    db.partnerReferral.findMany({
      where: { convertedClientId: clientId, status: "CONVERTED", clientProject: null },
      orderBy: { convertedAt: "desc" },
      take: 20,
      select: { id: true, ambassadorId: true },
    }),
  ]);
  if (!client) return NextResponse.json({ error: "العميل غير موجود أو غير متاح." }, { status: 404 });

  const referral = requestedReferralId
    ? referrals.find((item) => item.id === requestedReferralId) || null
    : referrals.length === 1
      ? referrals[0]
      : null;
  if (requestedReferralId && !referral) {
    return NextResponse.json({ error: "الإحالة المحددة غير متاحة لهذا العميل." }, { status: 409 });
  }
  if (!requestedReferralId && referrals.length > 1) {
    return NextResponse.json({
      error: "لدى هذا العميل أكثر من إحالة غير مرتبطة. يجب تحديد مصدر المشروع قبل الإنشاء حتى لا تُنسب المكافأة إلى سفير خاطئ.",
      code: "MULTIPLE_ELIGIBLE_REFERRALS",
    }, { status: 409 });
  }

  try {
    const result = await db.$transaction(async (tx) => {
      const rewardSnapshot = referral?.ambassadorId
        ? await rewardRateForNewProject(tx, referral.ambassadorId)
        : null;

      const project = await tx.clientProject.create({
        data: {
          clientId,
          referralId: referral?.id || null,
          title,
          description: typeof body?.description === "string" ? body.description.trim() || null : null,
          agreementDetails: typeof body?.agreementDetails === "string" ? body.agreementDetails.trim() || null : null,
          financialPlan: parsedStages.stages.map((stage) => String(stage.amount)).join("\n"),
          currency,
          stages: parsedStages.stages.map((stage) => stage.name).join("\n"),
          links: parsedLinks.links,
          notes: typeof body?.notes === "string" ? body.notes.trim() || null : null,
          status: "PLANNING",
          progress: 0,
          dueAt,
          ambassadorRewardRate: rewardSnapshot?.rate,
          ambassadorQualifiedAt: rewardSnapshot?.qualifiedAt,
        },
      });

      const stageIds: string[] = [];
      let firstStage: { id: string; name: string; amount: number; currency: string } | null = null;
      for (const [index, input] of parsedStages.stages.entries()) {
        const stage = await tx.projectStage.create({
          data: {
            projectId: project.id,
            name: input.name,
            amount: input.amount,
            currency: input.currency,
            position: index + 1,
          },
        });
        stageIds.push(stage.id);
        if (index === 0) {
          firstStage = { id: stage.id, name: stage.name, amount: Number(stage.amount), currency: stage.currency };
        }
        if (rewardSnapshot) await syncStageReward(tx, stage.id);
      }

      if (!firstStage) throw new Error("FIRST_STAGE_MISSING");

      await tx.clientNotification.create({
        data: {
          clientId,
          title: "تمت إضافة مشروع جديد",
          body: title,
          section: "projects",
        },
      });
      const firstInvoiceNumber = null; // Invoice issuance waits for explicit client acceptance.

      await writeAdminAudit(tx, {
        actorId: access.userId,
        action: "PROJECT_CREATED",
        category: "POSITIVE",
        entityType: "CLIENT_PROJECT",
        entityId: project.id,
        entityLabel: title,
        after: {
          clientId,
          status: "PLANNING",
          progress: 0,
          stageCount: stageIds.length,
          stageIds,
          referralId: referral?.id || null,
          firstStageId: firstStage.id,
          firstInvoiceNumber,
          firstStagePaymentDueAt: null,
          agreementAcceptanceRequired: true,
        },
      });
      await writeAdminAudit(tx, {
        actorId: access.userId,
        action: "PROJECT_STAGES_CREATED_FROM_PROJECT",
        category: "POSITIVE",
        entityType: "CLIENT_PROJECT",
        entityId: project.id,
        entityLabel: title,
        after: { stageCount: stageIds.length, stageIds },
      });

      if (referral) {
        await writeAdminAudit(tx, {
          actorId: access.userId,
          action: "PROJECT_REFERRAL_AUTO_LINKED",
          category: "POSITIVE",
          entityType: "CLIENT_PROJECT",
          entityId: project.id,
          entityLabel: title,
          after: { referralId: referral.id, ambassadorId: referral.ambassadorId || null },
        });
      }
      if (rewardSnapshot && referral) {
        await writeAdminAudit(tx, {
          actorId: access.userId,
          action: "AMBASSADOR_REWARD_RATE_LOCKED",
          category: "POSITIVE",
          entityType: "CLIENT_PROJECT",
          entityId: project.id,
          entityLabel: title,
          after: {
            ambassadorId: referral.ambassadorId,
            referralId: referral.id,
            referralPosition: rewardSnapshot.referralPosition,
            level: rewardSnapshot.levelName,
            rate: rewardSnapshot.rate.toString(),
          },
        });
      }

      return { project, firstInvoiceNumber };
    });

    return NextResponse.json({
      project: result.project,
      assignments: [],
      structuredStagesCreated: parsedStages.stages.length,
      firstInvoiceNumber: result.firstInvoiceNumber,
    }, { status: 201 });
  } catch (error) {
    console.error("[admin-projects] Canonical project creation failed", error);
    return NextResponse.json({ error: "تعذر إنشاء المشروع كاملًا. لم يتم اعتماد إنشاء جزئي." }, { status: 409 });
  }
}
