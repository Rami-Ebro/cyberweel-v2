import { adminPermissionError } from "@/lib/admin-permission-message";
import { NextRequest, NextResponse } from "next/server";
import type {
  AmbassadorRewardStatus,
  Prisma,
} from "@prisma/client";
import { currentAdminAccess } from "@/lib/admin-permissions";
import { db } from "@/lib/db";
import { DEFAULT_AMBASSADOR_REWARD_LEVELS, rewardRateForNewProject } from "@/lib/ambassador-rewards";
import { writeAdminAudit } from "@/lib/admin-audit";
import { hasTrustedOrigin } from "@/lib/request-security";
import { lockProject, stageHasPaidInvoice } from "@/lib/stage-invoice-link";
import { verifyPrivatePaymentProofBlob } from "@/lib/payment-proof-blob";
import { rewardFinancialBalance, rewardFinancialPayload, parseRefundAmount } from "@/lib/refund-policy";

const PAYMENT_PROOF_PREFIX = "PAYMENT_PROOF:";
const ALLOWED_PAYMENT_PROOF_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "application/pdf"]);

type PaymentProof = {
  method: string;
  reference: string;
  paidAt: string;
  note: string | null;
  attachmentUrl: string | null;
  attachmentName: string | null;
  attachmentType: string | null;
};

async function requireRewardsAdmin(request: NextRequest) {
  const access = await currentAdminAccess(request);
  if (!access || !(access.isOwner || access.permissions.includes("rewards"))) return null;
  return access;
}

function money(value: { toString(): string }) {
  return value.toString();
}

function dateInput(value: unknown) {
  if (!value) return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function paymentProofFromNotes(value: string | null | undefined): PaymentProof | null {
  if (!value?.startsWith(PAYMENT_PROOF_PREFIX)) return null;
  try {
    const parsed = JSON.parse(value.slice(PAYMENT_PROOF_PREFIX.length)) as Partial<PaymentProof>;
    if (!parsed.method || !parsed.reference || !parsed.paidAt) return null;
    return {
      method: String(parsed.method),
      reference: String(parsed.reference),
      paidAt: String(parsed.paidAt),
      note: parsed.note ? String(parsed.note) : null,
      attachmentUrl: parsed.attachmentUrl ? String(parsed.attachmentUrl) : null,
      attachmentName: parsed.attachmentName ? String(parsed.attachmentName) : null,
      attachmentType: parsed.attachmentType ? String(parsed.attachmentType) : null,
    };
  } catch {
    return null;
  }
}

function paymentProofNotes(proof: PaymentProof) {
  return `${PAYMENT_PROOF_PREFIX}${JSON.stringify(proof)}`;
}

function validPaymentProofUrl(value: string, rewardId: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && url.hostname.endsWith(".private.blob.vercel-storage.com")
      && url.pathname.startsWith(`/ambassador-rewards/${rewardId}/proof/`);
  } catch {
    return false;
  }
}

const rewardInclude = {
  reversals: { select: { amount: true } },
  recoveries: { select: { amount: true, status: true } },
  ambassador: { select: { id: true, payoutMethod: true, payoutDetails: true, user: { select: { name: true, email: true } } } },
  referral: { select: { id: true, name: true, email: true } },
  project: { select: { id: true, title: true, client: { select: { id: true, name: true, email: true } } } },
  projectStage: { select: { id: true, name: true, status: true, paymentStatus: true, completedAt: true, approvedAt: true } },
} as const;

type RewardResult = Prisma.AmbassadorRewardGetPayload<{ include: typeof rewardInclude }>;

function rewardPayload(reward: RewardResult) {
  return {
    ...reward,
    rate: money(reward.rate),
    baseAmount: money(reward.baseAmount),
    amount: money(reward.amount),
    financial: rewardFinancialPayload(reward),
  };
}

export async function GET(request: NextRequest) {
  if (!(await requireRewardsAdmin(request))) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });

  const [rewards, configuredLevels, projects] = await Promise.all([
    db.ambassadorReward.findMany({ orderBy: { createdAt: "desc" }, include: rewardInclude }),
    db.ambassadorRewardLevel.findMany({ orderBy: [{ minSuccessfulReferrals: "asc" }, { sortOrder: "asc" }] }),
    db.clientProject.findMany({
      where: { referral: { ambassadorId: { not: null } } },
      orderBy: { createdAt: "desc" },
      include: {
        client: { select: { id: true, name: true, email: true } },
        referral: { select: { id: true, ambassadorId: true, ambassador: { select: { user: { select: { name: true, email: true } } } } } },
        projectStages: { orderBy: { createdAt: "asc" }, include: { rewards: true } },
      },
    }),
  ]);
  const levels = configuredLevels.length ? configuredLevels : DEFAULT_AMBASSADOR_REWARD_LEVELS;

  return NextResponse.json({
    rewards: rewards.map(rewardPayload),
    levels: levels.map((level) => ({
      ...level,
      rate: level.rate.toString(),
      isActive: "isActive" in level ? level.isActive : true,
    })),
    usingDefaultLevels: configuredLevels.length === 0,
    projects: projects.map((project) => ({
      ...project,
      ambassadorRewardRate: project.ambassadorRewardRate?.toString() || null,
      projectStages: project.projectStages.map((stage) => ({
        ...stage,
        amount: stage.amount.toString(),
        rewards: stage.rewards.map((reward) => ({ ...reward, rate: reward.rate.toString(), baseAmount: reward.baseAmount.toString(), amount: reward.amount.toString() })),
      })),
    })),
  });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
  const access = await requireRewardsAdmin(request);
  if (!access) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });
  const body = await request.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action : "";

  try {
    if (action === "activate_project") {
      const projectId = typeof body?.projectId === "string" ? body.projectId : "";
      const project = await db.clientProject.findUnique({
        where: { id: projectId },
        include: { referral: { select: { id: true, ambassadorId: true } } },
      });
      if (!project?.referral?.ambassadorId) return NextResponse.json({ error: "المشروع غير مرتبط بإحالة سفير" }, { status: 409 });
      if (project.ambassadorRewardRate) return NextResponse.json({ error: "تم تثبيت نسبة هذا المشروع مسبقًا" }, { status: 409 });
      const updated = await db.$transaction(async (tx) => {
        const snapshot = await rewardRateForNewProject(tx, project.referral!.ambassadorId!);
        const saved = await tx.clientProject.update({
          where: { id: project.id },
          data: { ambassadorRewardRate: snapshot.rate, ambassadorQualifiedAt: snapshot.qualifiedAt },
        });
        await writeAdminAudit(tx, { actorId: access.userId, action: "AMBASSADOR_REWARD_RATE_LOCKED", category: "POSITIVE", entityType: "CLIENT_PROJECT", entityId: project.id, entityLabel: project.title, after: { ambassadorId: project.referral!.ambassadorId, referralPosition: snapshot.referralPosition, level: snapshot.levelName, rate: snapshot.rate.toString() } });
        return saved;
      });
      return NextResponse.json({ project: { ...updated, ambassadorRewardRate: updated.ambassadorRewardRate?.toString() } });
    }

    // Retire the historical parallel writer: only project execution and
    // invoice payment routes may mutate stage execution/payment state.
    if (action === "stage_create" || action === "stage_update") {
      return NextResponse.json({ error: "يجب إدارة مراحل المشروع ودفعاته من خطة التنفيذ وصفحة الفواتير." }, { status: 409 });
    }

    if (action === "reward_status") {
      const rewardId = typeof body?.rewardId === "string" ? body.rewardId : "";
      const requested = body?.status as AmbassadorRewardStatus;
      if (!["EARNED", "PAID", "CANCELLED"].includes(requested)) return NextResponse.json({ error: "حالة المكافأة غير صالحة" }, { status: 400 });
      const reward = await db.ambassadorReward.findUnique({ where: { id: rewardId }, include: { projectStage: true, project: { select: { title: true } } } });
      if (!reward) return NextResponse.json({ error: "المكافأة غير موجودة" }, { status: 404 });

      const existingProof = paymentProofFromNotes(reward.adminNotes);
      const updatingPaidProof = requested === "PAID" && reward.status === "PAID";
      if (reward.status === "PAID" && !updatingPaidProof) return NextResponse.json({ error: "المكافأة مدفوعة ولا يمكن تغيير حالتها" }, { status: 409 });
      if (requested === "PAID" && !["EARNED", "PAID"].includes(reward.status)) return NextResponse.json({ error: "لا يمكن الدفع قبل الاستحقاق" }, { status: 409 });
      if (requested === "EARNED" && !(reward.projectStage.status === "COMPLETED" && reward.projectStage.paymentStatus === "PAID" && reward.projectStage.approvedAt)) return NextResponse.json({ error: "المرحلة يجب أن تكون مدفوعة ومكتملة ومعتمدة" }, { status: 409 });

      const reason = typeof body?.cancelReason === "string" ? body.cancelReason.trim().slice(0, 1000) : "";
      if (requested === "CANCELLED" && !reason) return NextResponse.json({ error: "سبب الإلغاء مطلوب" }, { status: 400 });
      const notes = typeof body?.adminNotes === "string" ? body.adminNotes.trim().slice(0, 2000) : "";

      let paymentProof: PaymentProof | null = null;
      let paidAt: Date | null = null;
      if (requested === "PAID") {
        const paymentMethod = typeof body?.paymentMethod === "string" ? body.paymentMethod.trim().slice(0, 120) : "";
        const paymentReference = typeof body?.paymentReference === "string" ? body.paymentReference.trim().slice(0, 180) : "";
        const paymentDate = dateInput(body?.paymentDate);
        if (!paymentMethod || !paymentReference || !paymentDate || paymentDate === undefined) {
          return NextResponse.json({ error: "طريقة الدفع ومرجع العملية وتاريخ الدفع مطلوبة" }, { status: 400 });
        }
        if (paymentDate.getTime() > Date.now() + 5 * 60 * 1000) {
          return NextResponse.json({ error: "تاريخ الدفع لا يمكن أن يكون في المستقبل" }, { status: 400 });
        }

        const attachmentUrl = typeof body?.paymentAttachmentUrl === "string" ? body.paymentAttachmentUrl.trim().slice(0, 2000) : "";
        const attachmentName = typeof body?.paymentAttachmentName === "string" ? body.paymentAttachmentName.trim().slice(0, 255) : "";
        const attachmentType = typeof body?.paymentAttachmentType === "string" ? body.paymentAttachmentType.trim().slice(0, 120) : "";
        const effectiveAttachmentUrl = attachmentUrl || existingProof?.attachmentUrl || "";
        const effectiveAttachmentName = attachmentUrl ? attachmentName : existingProof?.attachmentName || "";
        const effectiveAttachmentType = attachmentUrl ? attachmentType : existingProof?.attachmentType || "";
        if (!effectiveAttachmentUrl || !effectiveAttachmentName || !effectiveAttachmentType) {
          return NextResponse.json({ error: "مرفق إثبات الدفع مطلوب قبل تسجيل المكافأة كمدفوعة" }, { status: 400 });
        }
        if (!validPaymentProofUrl(effectiveAttachmentUrl, reward.id) || !ALLOWED_PAYMENT_PROOF_TYPES.has(effectiveAttachmentType)) {
          return NextResponse.json({ error: "مرفق إثبات الدفع غير صالح" }, { status: 400 });
        }

        const blobProof = await verifyPrivatePaymentProofBlob({
          url: effectiveAttachmentUrl,
          expectedPrefix: `ambassador-rewards/${reward.id}/proof/`,
          expectedContentType: effectiveAttachmentType,
        });
        if (!blobProof.ok) {
          return NextResponse.json(
            { error: blobProof.reason === "NOT_CONFIGURED" ? "خدمة التحقق من إثبات الدفع غير مهيأة حاليًا" : "مرفق إثبات الدفع غير موجود أو لا يخص هذه المكافأة" },
            { status: blobProof.reason === "NOT_CONFIGURED" ? 503 : 400 },
          );
        }

        const previousNote = existingProof?.note || (!reward.adminNotes?.startsWith(PAYMENT_PROOF_PREFIX) ? reward.adminNotes : null);
        paymentProof = {
          method: paymentMethod,
          reference: paymentReference,
          paidAt: paymentDate.toISOString(),
          note: notes || previousNote || null,
          attachmentUrl: effectiveAttachmentUrl,
          attachmentName: effectiveAttachmentName,
          attachmentType: effectiveAttachmentType,
        };
        paidAt = paymentDate;
      }

      const updated = await db.$transaction(async (tx) => {
        await lockProject(tx, reward.projectId);
        const current = await tx.ambassadorReward.findUnique({ where: { id: reward.id }, include: { projectStage: true, reversals: true, recoveries: true } });
        if (!current || current.status !== reward.status || current.updatedAt.getTime() !== reward.updatedAt.getTime()) throw new Error("REWARD_CHANGED");
        if ((requested === "EARNED" || (requested === "PAID" && !updatingPaidProof)) &&
            !(current.projectStage.status === "COMPLETED" && current.projectStage.paymentStatus === "PAID" && current.projectStage.approvedAt &&
              await stageHasPaidInvoice(tx, current.projectId, current.projectStageId))) throw new Error("REWARD_INVOICE_NOT_PAID");
        const financial = rewardFinancialBalance(current);
        if (current.reversals.length && (requested==="CANCELLED" || updatingPaidProof)) throw new Error("REWARD_ADJUSTMENT_HISTORY_LOCKED");
        if (requested === "PAID" && !updatingPaidProof) {
          if (financial.payable.lte(0)) throw new Error("REWARD_NO_PAYABLE");
          // After a refund, explicitly record the net amount actually paid, not the original commission.
          if (financial.reversed.gt(0) && !parseRefundAmount(body?.paymentAmount).eq(financial.payable)) throw new Error("REWARD_NET_PAYMENT_MISMATCH");
        }
        const claimed = await tx.ambassadorReward.updateMany({
          where: { id: reward.id, status: reward.status, updatedAt: reward.updatedAt },
          data: {
            status: requested,
            earnedAt: requested === "EARNED" ? reward.earnedAt || new Date() : reward.earnedAt,
            paidAt: requested === "PAID" ? paidAt : null,
            ...(requested === "PAID" && !updatingPaidProof ? { settlementAmount: financial.payable } : {}),
            cancelledAt: requested === "CANCELLED" ? new Date() : null,
            cancelReason: requested === "CANCELLED" ? reason : null,
            adminNotes: requested === "PAID" && paymentProof ? paymentProofNotes(paymentProof) : notes || reward.adminNotes,
          },
        });
        if (claimed.count !== 1) throw new Error("REWARD_CHANGED");
        const saved = await tx.ambassadorReward.findUniqueOrThrow({ where: { id: reward.id } });
        await writeAdminAudit(tx, {
          actorId: access.userId,
          action: updatingPaidProof
            ? existingProof
              ? "AMBASSADOR_REWARD_PAYMENT_PROOF_UPDATED"
              : "AMBASSADOR_REWARD_PAYMENT_PROOF_ADDED"
            : requested === "PAID"
              ? "AMBASSADOR_REWARD_PAID"
              : requested === "CANCELLED"
                ? "AMBASSADOR_REWARD_CANCELLED"
                : "AMBASSADOR_REWARD_EARNED",
          category: requested === "CANCELLED" ? "SENSITIVE" : "POSITIVE",
          entityType: "AMBASSADOR_REWARD",
          entityId: reward.id,
          entityLabel: `${reward.project.title} — ${reward.projectStage.name}`,
          before: { status: reward.status, hasPaymentProof: Boolean(existingProof), hasAttachment: Boolean(existingProof?.attachmentUrl) },
          after: {
            status: requested,
            amount: reward.amount.toString(),
            settlementAmount: requested === "PAID" ? (updatingPaidProof ? (current.settlementAmount ?? current.amount).toString() : financial.payable.toString()) : null,
            currency: reward.currency,
            reason: reason || null,
            paymentMethod: paymentProof?.method || null,
            paymentReference: paymentProof?.reference || null,
            paymentDate: paymentProof?.paidAt || null,
            paymentAttachmentName: paymentProof?.attachmentName || null,
            hasPaymentAttachment: Boolean(paymentProof?.attachmentUrl),
          },
        });
        return saved;
      });
      return NextResponse.json({ reward: { ...updated, rate: updated.rate.toString(), baseAmount: updated.baseAmount.toString(), amount: updated.amount.toString() } });
    }

    if (action === "level_upsert") {
      const id = typeof body?.id === "string" ? body.id : "";
      const name = typeof body?.name === "string" ? body.name.trim().slice(0, 80) : "";
      const minSuccessfulReferrals = Number(body?.minSuccessfulReferrals);
      const rate = Number(body?.rate);
      if (!name || !Number.isInteger(minSuccessfulReferrals) || minSuccessfulReferrals < 1 || !Number.isFinite(rate) || rate <= 0 || rate > 100) return NextResponse.json({ error: "بيانات المستوى غير صالحة" }, { status: 400 });
      const saved = await db.$transaction(async (tx) => {
        const level = id
          ? await tx.ambassadorRewardLevel.update({ where: { id }, data: { name, minSuccessfulReferrals, rate, isActive: body?.isActive !== false, sortOrder: minSuccessfulReferrals } })
          : await tx.ambassadorRewardLevel.create({ data: { name, minSuccessfulReferrals, rate, isActive: body?.isActive !== false, sortOrder: minSuccessfulReferrals } });
        await writeAdminAudit(tx, { actorId: access.userId, action: "AMBASSADOR_REWARD_LEVEL_UPDATED", category: "NORMAL", entityType: "AMBASSADOR_REWARD_LEVEL", entityId: level.id, entityLabel: level.name, after: { minSuccessfulReferrals, rate: String(rate), isActive: level.isActive } });
        return level;
      });
      return NextResponse.json({ level: { ...saved, rate: saved.rate.toString() } });
    }

    return NextResponse.json({ error: "الإجراء غير معروف" }, { status: 400 });
  } catch (error) {
    if (error instanceof Error && error.message === "REWARD_ADJUSTMENT_HISTORY_LOCKED") return NextResponse.json({error:"سجل العمولة المصححة محفوظ، يلزم قيد مستقل للمراجعة."},{status:409});
    if (error instanceof Error && ["REWARD_NO_PAYABLE", "REWARD_NET_PAYMENT_MISMATCH", "REFUND_INVALID_AMOUNT"].includes(error.message)) return NextResponse.json({ error: "يجب تسجيل صافي العمولة المستحقة بعد المرتجع بدقة؛ لا يوجد دفع إذا كان الصافي صفرًا." }, { status: 409 });
    if (error instanceof Error && error.message === "REWARD_CHANGED") return NextResponse.json({ error: "تغيّرت حالة المكافأة. حدّث الصفحة وأعد المحاولة." }, { status: 409 });
    if (error instanceof Error && error.message === "REWARD_INVOICE_NOT_PAID") return NextResponse.json({ error: "المرحلة يجب أن تكون مدفوعة ومكتملة ومعتمدة" }, { status: 409 });
    console.error("[admin-rewards] operation failed", error);
    return NextResponse.json({ error: "تعذر حفظ العملية؛ تحقق من عدم تكرار المستوى أو المكافأة" }, { status: 409 });
  }
}