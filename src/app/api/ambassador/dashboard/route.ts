import { Prisma } from "@prisma/client";
import { rewardFinancialBalance, rewardFinancialPayload } from "@/lib/refund-policy";
import { validatePhone, PHONE_ERROR_AR } from "@/lib/partner-contact";
import { lockReferralIdentity, findDuplicateReferral } from "@/lib/referral-identity-lock";
import { db } from "@/lib/db";
import { normalizePhone, phoneIdentityCandidates } from "@/lib/user-identity";
import { canAdmin } from "@/lib/admin-permissions";
import { currentAmbassador } from "@/lib/ambassador-auth";
import { buildAmbassadorReferralUrl, formatAmbassadorReferralCode } from "@/lib/partner-referral";
import { DEFAULT_AMBASSADOR_REWARD_LEVELS, utcMonthRange } from "@/lib/ambassador-rewards";
import {
  consumeRateLimit,
  hasTrustedOrigin,
  invalidOriginResponse,
  rateLimitResponse,
} from "@/lib/request-security";
import { NextRequest, NextResponse } from "next/server";

const PAYMENT_PROOF_PREFIX = "PAYMENT_PROOF:";
type PaymentProof = {
  method: string;
  reference: string;
  paidAt: string;
  note: string | null;
  attachmentUrl: string | null;
  attachmentName: string | null;
  attachmentType: string | null;
};

type ReferralProjectSnapshot = {
  title: string;
  currency: string;
  financialPlan: string | null;
  ambassadorRewardRate: { toString(): string } | null;
  projectStages: Array<{ amount: { toString(): string } }>;
};

async function dashboardAmbassador(request: NextRequest) {
  const previewId = request.nextUrl.searchParams.get("adminPreview");
  if (previewId) {
    if (!(await canAdmin(request, "ambassadors"))) return null;
    const ambassador = await db.ambassador.findUnique({
      where: { id: previewId },
      select: {
        id: true,
        referralNumber: true,
        status: true,
        phone: true,
        age: true,
        country: true,
        contactMethod: true,
        payoutMethod: true,
        payoutDetails: true,
        profileCompletedAt: true,
        createdAt: true,
        user: { select: { id: true, name: true, email: true, phone: true, role: true, isActive: true } },
      },
    });
    if (!ambassador) return null;
    return {
      ...ambassador.user,
      ambassador: {
        id: ambassador.id,
        referralNumber: ambassador.referralNumber,
        status: ambassador.status,
        phone: ambassador.phone,
        age: ambassador.age,
        country: ambassador.country,
        contactMethod: ambassador.contactMethod,
        payoutMethod: ambassador.payoutMethod,
        payoutDetails: ambassador.payoutDetails,
        profileCompletedAt: ambassador.profileCompletedAt,
        createdAt: ambassador.createdAt,
      },
      isAdminPreview: true,
    };
  }

  const user = await currentAmbassador(request);
  return user ? { ...user, isAdminPreview: false } : null;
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

function serializeReferral<T extends {
  commissionAmount: { toString(): string } | null;
  clientProject?: ReferralProjectSnapshot | null;
}>(referral: T) {
  return {
    ...referral,
    commissionAmount: referral.commissionAmount?.toString() ?? null,
    clientProject: referral.clientProject
      ? {
          title: referral.clientProject.title,
          currency: referral.clientProject.currency,
          ambassadorRewardRate: referral.clientProject.ambassadorRewardRate?.toString() ?? null,
        }
      : null,
  };
}

export async function GET(request: NextRequest) {
  const user = await dashboardAmbassador(request);
  if (!user) return NextResponse.json({ error: "FORBIDDEN", redirectTo: "/login" }, { status: 401 });
  if (!user.isAdminPreview && !user.ambassador!.profileCompletedAt) {
    return NextResponse.json({ error: "PROFILE_REQUIRED", redirectTo: "/complete-profile?capability=AMBASSADOR" }, { status: 428 });
  }

  const month = utcMonthRange();
  const [rawReferrals, rawRewards, configuredRewardLevels, successfulProjectsThisMonth] = await Promise.all([
    db.partnerReferral.findMany({
      where: { ambassadorId: user.ambassador!.id },
      orderBy: { createdAt: "desc" },
      include: {
        clientProject: {
          select: {
            title: true,
            currency: true,
            financialPlan: true,
            ambassadorRewardRate: true,
            projectStages: { select: { amount: true } },
          },
        },
      },
    }),
    db.ambassadorReward.findMany({
      where: { ambassadorId: user.ambassador!.id },
      orderBy: { createdAt: "desc" },
      include: {
        referral: { select: { name: true, email: true } },
        project: { select: { title: true, client: { select: { name: true, email: true } } } },
        projectStage: { select: { name: true } },
        reversals: { select: { amount: true } },
        recoveries: { select: { amount: true, status: true } },
      },
    }),
    db.ambassadorRewardLevel.findMany({ where: { isActive: true }, orderBy: { minSuccessfulReferrals: "asc" } }),
    db.ambassadorReward.findMany({
      where: {
        ambassadorId: user.ambassador!.id,
        status: { in: ["EARNED", "PAID"] },
        earnedAt: { gte: month.start, lt: month.end },
      },
      select: { projectId: true },
      distinct: ["projectId"],
    }),
  ]);
  const successfulThisMonth = successfulProjectsThisMonth.length;
  const successfulReferralIds = new Set(
    rawRewards
      .filter((reward) =>
        ["EARNED", "PAID"].includes(reward.status) &&
        reward.earnedAt &&
        reward.earnedAt >= month.start &&
        reward.earnedAt < month.end,
      )
      .map((reward) => reward.referralId),
  );
  const rewardLevels = configuredRewardLevels.length ? configuredRewardLevels : DEFAULT_AMBASSADOR_REWARD_LEVELS;
  const referrals = rawReferrals.map((rawReferral) => {
    const referral = serializeReferral(rawReferral);
    const displayStatus = successfulReferralIds.has(rawReferral.id)
      ? "إحالة ناجحة"
      : referral.clientProject?.ambassadorRewardRate
        ? "تم الاتفاق — بانتظار أول دفعة"
        : rawReferral.status === "INTERESTED"
          ? "قيد التفاوض"
          : rawReferral.status;
    const followUpEligible =
      ["NEW", "CONTACTED", "INTERESTED", "AWAITING_RESPONSE"].includes(rawReferral.status) &&
      !["REJECTED", "CANCELLED"].includes(rawReferral.adminDecision || "");
    return { ...referral, status: displayStatus, followUpEligible };
  });
  const summaries = new Map<string, {
    currency: string;
    pending: number;
    approved: number;
    paid: number;
    cancelled: number;
  }>();

  for (const referral of referrals) {
    if (!referral.commissionAmount) continue;
    const amount = Number(referral.commissionAmount);
    if (!Number.isFinite(amount)) continue;
    const currency = referral.commissionCurrency.toUpperCase();
    const summary = summaries.get(currency) || { currency, pending: 0, approved: 0, paid: 0, cancelled: 0 };
    if (["VERIFYING", "ON_HOLD"].includes(referral.commissionStatus)) summary.pending += amount;
    if (referral.commissionStatus === "DUE") summary.approved += amount;
    if (referral.commissionStatus === "PAID") summary.paid += amount;
    if (referral.commissionStatus === "NOT_ELIGIBLE") summary.cancelled += amount;
    summaries.set(currency, summary);
  }

  // Reward records, not the original planned contract, are the ledger.
  // Sum each stored status with Decimal precision to exclude cancellations.
  const rewardSummaries = new Map<string, { currency: string; total: Prisma.Decimal; expected: Prisma.Decimal; earned: Prisma.Decimal; paid: Prisma.Decimal; recoveryDue: Prisma.Decimal; recovered: Prisma.Decimal; settled: Prisma.Decimal; creditDue: Prisma.Decimal }>();
  const rewards = rawRewards.map((reward) => {
    const currency = reward.currency.toUpperCase();
    const summary = rewardSummaries.get(currency) || {
      currency, total: new Prisma.Decimal(0), expected: new Prisma.Decimal(0),
      earned: new Prisma.Decimal(0), paid: new Prisma.Decimal(0), recoveryDue: new Prisma.Decimal(0), recovered: new Prisma.Decimal(0), settled: new Prisma.Decimal(0), creditDue: new Prisma.Decimal(0),
    };
    const balance = rewardFinancialBalance(reward);
    if (reward.status === "EXPECTED") summary.expected = summary.expected.add(balance.net);
    if (reward.status === "EARNED") summary.earned = summary.earned.add(balance.net);
    if (reward.status === "PAID") summary.paid = summary.paid.add(balance.retained);
    summary.recoveryDue = summary.recoveryDue.add(balance.recoveryDue);
    summary.recovered = summary.recovered.add(balance.recovered);
    summary.settled = summary.settled.add(balance.settled);
    summary.creditDue = summary.creditDue.add(balance.creditDue);
    summary.total = summary.expected.add(summary.earned).add(summary.paid);
    rewardSummaries.set(currency, summary);
    const { adminNotes, ...publicReward } = reward;
    return {
      ...publicReward,
      rate: reward.rate.toString(),
      baseAmount: reward.baseAmount.toString(),
      amount: reward.amount.toString(),
      financial: rewardFinancialPayload(reward),
      paymentProof: paymentProofFromNotes(adminNotes),
    };
  });

  const currentLevel = successfulThisMonth
    ? [...rewardLevels].reverse().find((level) => level.minSuccessfulReferrals <= successfulThisMonth) || null
    : null;
  const nextLevel = rewardLevels.find((level) => level.minSuccessfulReferrals > successfulThisMonth) || null;

  const code = formatAmbassadorReferralCode(user.ambassador!.referralNumber);
  return NextResponse.json({
    ambassador: {
      id: user.ambassador!.id,
      name: user.name || user.email,
      email: user.email,
      code,
      referralUrl: buildAmbassadorReferralUrl(request.nextUrl.origin, user.ambassador!.referralNumber),
      joinedAt: user.ambassador!.createdAt,
      phone: user.phone || user.ambassador!.phone,
      age: user.ambassador!.age,
      country: user.ambassador!.country,
      contactMethod: user.ambassador!.contactMethod,
      payoutMethod: user.ambassador!.payoutMethod,
      payoutDetails: user.ambassador!.payoutDetails,
    },
    isAdminPreview: user.isAdminPreview,
    stats: {
      referrals: referrals.length,
      followUp: rawReferrals.filter((item) =>
        ["NEW", "CONTACTED", "INTERESTED", "AWAITING_RESPONSE"].includes(item.status) &&
        !["REJECTED", "CANCELLED"].includes(item.adminDecision || ""),
      ).length,
      converted: rawReferrals.filter((item) => item.status === "CONVERTED").length,
      qualified: rawReferrals.filter((item) => item.status === "INTERESTED").length,
      commissionsByCurrency: Array.from(summaries.values()).map((item) => ({
        currency: item.currency,
        pending: item.pending.toFixed(2),
        approved: item.approved.toFixed(2),
        paid: item.paid.toFixed(2),
        cancelled: item.cancelled.toFixed(2),
      })),
      rewardsByCurrency: Array.from(rewardSummaries.values()).map((item) => ({
        currency: item.currency,
        total: item.total.toFixed(2),
        expected: item.expected.toFixed(2),
        earned: item.earned.toFixed(2),
        paid: item.paid.toFixed(2),
        recoveryDue: item.recoveryDue.toFixed(2), recovered: item.recovered.toFixed(2), settled: item.settled.toFixed(2), creditDue: item.creditDue.toFixed(2),
      })),
      rewardLevels: rewardLevels.map((level) => ({
        id: level.id,
        name: level.name,
        minSuccessfulReferrals: level.minSuccessfulReferrals,
        rate: level.rate.toString(),
      })),
      monthlyLevel: {
        successfulReferrals: successfulThisMonth,
        name: currentLevel?.name || "البداية",
        rate: currentLevel?.rate.toString() || "0",
        nextRate: nextLevel?.rate.toString() || null,
        nextTarget: nextLevel?.minSuccessfulReferrals || null,
        remaining: nextLevel ? Math.max(0, nextLevel.minSuccessfulReferrals - successfulThisMonth) : 0,
      },
    },
    referrals,
    rewards,
  });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return invalidOriginResponse();

  const user = await currentAmbassador(request);
  if (!user) return NextResponse.json({ error: "الحساب غير متاح" }, { status: 401 });
  if (!user.ambassador!.profileCompletedAt) {
    return NextResponse.json({ error: "أكمل ملفك أولًا" }, { status: 428 });
  }

  const limit = await consumeRateLimit(request, {
    action: "ambassador-direct-referral",
    subject: user.id,
    limit: 30,
    windowMs: 60 * 60 * 1000,
  });
  if (!limit.allowed) return rateLimitResponse(limit);

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const parsedPhone = validatePhone(body?.phone);
  if (!parsedPhone.ok) return NextResponse.json({ error: "INVALID_PHONE", message: PHONE_ERROR_AR }, { status: 400 });
  const phone = parsedPhone.phone || "";
  const contactMethod = (typeof body?.contactMethod === "string" ? body.contactMethod.trim() : "") || phone || email;
  const company = typeof body?.company === "string" ? body.company.trim() : "";
  const needs = typeof body?.needs === "string" ? body.needs.trim() : "";
  const extraNotes = typeof body?.notes === "string" ? body.notes.trim() : "";

  if (
    !name ||
    name.length > 120 ||
    (!email && !phone) ||
    email.length > 254 ||
    (Boolean(email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ||
    phone.length > 40 || (Boolean(phone) && phone.replace(/\D/g, "").length < 8) ||
    !contactMethod ||
    contactMethod.length > 160 ||
    company.length > 160 ||
    !needs ||
    needs.length > 2000 ||
    extraNotes.length > 2000
  ) {
    return NextResponse.json(
      { error: "INVALID_REFERRAL", message: "أدخل اسم العميل واحتياجه وبريدًا إلكترونيًا صحيحًا أو رقم هاتف صحيحًا." },
      { status: 400 },
    );
  }

  const phoneCandidates = phoneIdentityCandidates(phone);
  if ((email && email === user.email.trim().toLowerCase()) || (phone && user.phone && phoneCandidates.includes(normalizePhone(user.phone)))) {
    return NextResponse.json(
      { error: "SELF_REFERRAL", message: "لا يمكنك تسجيل حسابك كإحالة عميل." },
      { status: 409 },
    );
  }

  const [existingReferral, existingUser] = await Promise.all([
    findDuplicateReferral(db, email, phone),
    db.user.findFirst({
      where: { OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone: { in: phoneCandidates } }] : [])] },
      select: { id: true, role: true },
    }),
  ]);

  if (existingReferral) {
    return NextResponse.json(
      {
        error: "DUPLICATE_REFERRAL_EMAIL",
        message: existingReferral.ambassadorId === user.ambassador!.id
          ? "بيانات التواصل هذه مسجلة بالفعل ضمن إحالاتك. تابع الإحالة الحالية بدل إنشاء نسخة جديدة."
          : "بيانات التواصل هذه مسجلة بالفعل كإحالة في CyberWeel ولا يمكن إنشاء إحالة مكررة.",
      },
      { status: 409 },
    );
  }

  if (existingUser) {
    return NextResponse.json(
      { error: "EXISTING_ACCOUNT_EMAIL", message: "بيانات التواصل هذه مرتبطة بحساب موجود في CyberWeel ولا يمكن تسجيله كإحالة جديدة." },
      { status: 409 },
    );
  }

  const notes = extraNotes ? `${needs}\n\nملاحظات السفير: ${extraNotes}` : needs;
  const ambassadorCode = formatAmbassadorReferralCode(user.ambassador!.referralNumber);
  const ambassadorName = user.name || user.email;

  const referral = await db.$transaction(async (tx) => {
    await lockReferralIdentity(tx, email, phone);
    if (await findDuplicateReferral(tx, email, phone)) return null;
    const createdReferral = await tx.partnerReferral.create({
      data: {
        ambassadorId: user.ambassador!.id,
        name,
        email: email || null,
        phone: phone || null,
        company: company || null,
        contactMethod,
        notes,
        source: "إضافة مباشرة من السفير",
        sourcePath: "/ambassador/dashboard",
      },
    });

    await tx.adminNotification.create({
      data: {
        title: "إحالة مباشرة جديدة من سفير",
        body: `${ambassadorName} (${ambassadorCode}) أرسل إحالة جديدة للعميل ${name}.`,
        href: "/admin/referrals",
        kind: "AMBASSADOR_DIRECT_REFERRAL",
      },
    });

    return createdReferral;
  });

  if (!referral) return NextResponse.json({
    error: "DUPLICATE_REFERRAL_EMAIL",
    message: "بيانات التواصل هذه مسجلة بالفعل كإحالة في CyberWeel ولا يمكن إنشاء إحالة مكررة.",
  }, { status: 409 });
  return NextResponse.json({ referral: serializeReferral(referral) }, { status: 201 });
}