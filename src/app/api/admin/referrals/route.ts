import { adminPermissionError } from "@/lib/admin-permission-message";
import { db } from "@/lib/db";
import { currentAdminAccess } from "@/lib/admin-permissions";
import { hasTrustedOrigin } from "@/lib/request-security";
import { Prisma } from "@prisma/client";
import { lockProject } from "@/lib/stage-invoice-link";
import { NextRequest, NextResponse } from "next/server";

const REFERRAL_STATUSES = ["NEW", "CONTACTED", "INTERESTED", "AWAITING_RESPONSE", "NOT_INTERESTED", "CONVERTED"] as const;
const DECISIONS = ["PENDING_REVIEW", "ACCEPTED", "REJECTED", "CONVERTED_TO_CLIENT", "CANCELLED"] as const;
const COMMISSION_STATUSES = ["VERIFYING", "ON_HOLD", "NOT_ELIGIBLE", "DUE", "PAID"] as const;
const COMMISSION_TYPES = ["FIXED", "PERCENTAGE"] as const;

function hasReferralAccess(access: Awaited<ReturnType<typeof currentAdminAccess>>) {
  return Boolean(access && (access.isOwner || access.permissions.includes("referrals")));
}

function decimalInput(value: unknown, maxIntegerDigits = 10) {
  if (value === null || value === "" || value === undefined) return null;
  const normalized = String(value).trim();
  return new RegExp(`^\\d{1,${maxIntegerDigits}}(?:\\.\\d{1,2})?$`).test(normalized) ? normalized : undefined;
}

function netPaidAmount(invoices: Array<{ amount: Prisma.Decimal; type: string; refunds: Array<{amount: Prisma.Decimal; corrections:Array<{amount:Prisma.Decimal}>}> }>) {
  return Prisma.Decimal.max(0,invoices.reduce((sum, invoice) => {
    const collected=invoice.type === "RETURN" ? invoice.amount.negated() : invoice.amount;
    return invoice.refunds.reduce((total,refund)=>refund.corrections.reduce((subtotal,correction)=>subtotal.add(correction.amount),total.sub(refund.amount)),sum.add(collected));
  },new Prisma.Decimal(0))).toNumber();
}

function referralPayload(referral: ReferralResult) {
  const paidAmount = netPaidAmount(referral.clientProject?.invoices || []);
  const project = referral.clientProject
    ? {
        id: referral.clientProject.id,
        title: referral.clientProject.title,
        currency: referral.clientProject.currency,
        paidAmount,
        hasPaidInvoice: paidAmount > 0,
      }
    : null;
  return {
    ...referral,
    commissionAmount: referral.commissionAmount?.toString() || null,
    commissionRate: referral.commissionRate?.toString() || null,
    commissionBaseAmount: referral.commissionBaseAmount?.toString() || null,
    clientProject: project,
  };
}

const referralInclude = {
  ambassador: { select: { user: { select: { name: true, email: true } } } },
  partner: { select: { user: { select: { name: true, email: true } } } },
  updatedBy: { select: { name: true, email: true } },
  convertedClient: { select: { id: true, name: true, email: true } },
  clientProject: {
    select: {
      id: true,
      title: true,
      currency: true,
      invoices: {
        where: { status: "PAID" as const },
        select: { amount: true, type: true, refunds: { where: { status: "EXECUTED" }, select: { amount: true, corrections:{where:{status:"EXECUTED"},select:{amount:true}} } } },
      },
    },
  },
} satisfies Prisma.PartnerReferralInclude;

type ReferralResult = Prisma.PartnerReferralGetPayload<{ include: typeof referralInclude }>;

export async function GET(request: NextRequest) {
  const access = await currentAdminAccess(request);
  if (!hasReferralAccess(access)) return NextResponse.json(adminPermissionError(request, "action", "FORBIDDEN", true), { status: 403 });

  const query = request.nextUrl.searchParams;
  const status = query.get("status");
  const ambassadorId = query.get("ambassadorId");
  const search = query.get("search");
  const from = query.get("from");
  const to = query.get("to");
  const contactMethod = query.get("contactMethod");
  const source = query.get("source");

  function validDate(value: string | null) {
    if (!value) return true;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + "T00:00:00.000Z");
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }
  if (status && !REFERRAL_STATUSES.includes(status as typeof REFERRAL_STATUSES[number])) {
    return NextResponse.json({ error: "حالة التواصل المحددة غير صالحة." }, { status: 400 });
  }
  if (!validDate(from) || !validDate(to) || (from && to && from > to)) {
    return NextResponse.json({ error: "نطاق التاريخ غير صالح؛ تحقق من تاريخ البداية والنهاية." }, { status: 400 });
  }

  const mode = query.get("mode");
  if (mode === "detail") {
    const id = query.get("id");
    if (!id || id.length > 160) return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
    const referral = await db.partnerReferral.findUnique({ where: { id }, include: referralInclude });
    return referral ? NextResponse.json({ referral: referralPayload(referral) }) : NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  const where: Prisma.PartnerReferralWhereInput = {
        ...(status ? { status: status as never } : {}),
        ...(ambassadorId ? { ambassadorId } : {}),
        ...(contactMethod ? { contactMethod: { contains: contactMethod, mode: "insensitive" } } : {}),
        ...(source ? { source: { contains: source, mode: "insensitive" } } : {}),
        ...(from || to ? { createdAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(`${to}T23:59:59.999Z`) } : {}) } } : {}),
        ...(search ? { OR: [
          { name: { contains: search, mode: "insensitive" } },
          { email: { contains: search, mode: "insensitive" } },
          { phone: { contains: search } },
        ] } : {}),
      };
  const ambassadorOptions = () => db.ambassador.findMany({
    orderBy: { createdAt: "desc" },
    select: { id: true, user: { select: { name: true, email: true } } },
  });
  if (mode === "summary") {
    const pageValue = query.get("page");
    if (pageValue !== null) {
      if (!/^[1-9]\d*$/.test(pageValue) || !Number.isSafeInteger(Number(pageValue)) ||
          Number(pageValue) > Math.floor(2147483647 / 15) || query.has("cursorId") || query.has("cursorDate")) {
        return NextResponse.json({ error: "INVALID_PAGE" }, { status: 400 });
      }
      // Count and the selected page must observe the same snapshot when concurrent
      // inserts or deletions change the number of matching referrals.
      const [snapshot, ambassadors] = await Promise.all([
        db.$transaction(async (tx) => {
          const total = await tx.partnerReferral.count({ where });
          const pageCount = Math.max(1, Math.ceil(total / 15));
          const page = Math.min(Number(pageValue), pageCount);
          const referrals = await tx.partnerReferral.findMany({
            where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * 15, take: 15,
            select: { id: true, name: true, status: true, adminDecision: true, updatedAt: true, createdAt: true,
              convertedClient: { select: { id: true, name: true, email: true } } },
          });
          return { referrals, total, page, pageCount };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }),
        query.get("options") === "1" ? ambassadorOptions() : Promise.resolve([]),
      ]);
      return NextResponse.json({ ...snapshot, ambassadors });
    }
    const cursorId = query.get("cursorId");
    const cursorDate = query.get("cursorDate");
    const date = cursorDate ? new Date(cursorDate) : null;
    if ((cursorId || cursorDate) && (!cursorId || cursorId.length > 160 || !date || !Number.isFinite(date.getTime()))) {
      return NextResponse.json({ error: "INVALID_CURSOR" }, { status: 400 });
    }
    const pageWhere: Prisma.PartnerReferralWhereInput = date && cursorId ? { AND: [where, { OR: [{ createdAt: { lt: date } }, { createdAt: date, id: { lt: cursorId } }] }] } : where;
    const [rows, total, ambassadors] = await Promise.all([
      db.partnerReferral.findMany({
        where: pageWhere, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 16,
        select: { id: true, name: true, status: true, adminDecision: true, updatedAt: true, createdAt: true,
          convertedClient: { select: { id: true, name: true, email: true } } },
      }),
      db.partnerReferral.count({ where }),
      cursorId ? Promise.resolve([]) : ambassadorOptions(),
    ]);
    const referrals = rows.slice(0, 15);
    const last = referrals.at(-1);
    const nextCursor = rows.length > 15 && last ? { id: last.id, createdAt: last.createdAt } : null;
    return NextResponse.json({ referrals, total, nextCursor, ambassadors });
  }
  const [referrals, ambassadors] = await Promise.all([
    db.partnerReferral.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 500,
      include: referralInclude,
    }),
    ambassadorOptions(),
  ]);

  return NextResponse.json({ referrals: referrals.map(referralPayload), ambassadors });
}

// DateTime is stored at millisecond precision. Never reuse a revision even
// when two requests finish in the same millisecond or the clock moves back.
function parseRevision(value: unknown) {
  if (typeof value !== "string") return null;
  const revision = new Date(value);
  return Number.isFinite(revision.getTime()) && revision.toISOString() === value ? revision : null;
}

type CommissionFields = Pick<ReferralResult, "commissionType" | "commissionAmount" | "commissionRate" | "commissionBaseAmount" | "commissionCurrency" | "commissionStatus">;
function equalDecimal(a: string | Prisma.Decimal | null, b: string | Prisma.Decimal | null) {
  return a === null || b === null ? a === b : new Prisma.Decimal(a).eq(b);
}

function financialData(referral: CommissionFields) {
  return Boolean(referral.commissionType || referral.commissionAmount || referral.commissionRate ||
    referral.commissionBaseAmount || ["DUE", "PAID"].includes(referral.commissionStatus));
}

export async function PATCH(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
  const access = await currentAdminAccess(request);
  if (!hasReferralAccess(access) || !access) return NextResponse.json(adminPermissionError(request, "action", "FORBIDDEN", true), { status: 403 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body.id !== "string" || !body.id || body.id.length > 160) {
    return NextResponse.json({ error: "INVALID" }, { status: 400 });
  }
  const has = (key: string) => Object.hasOwn(body, key);
  const expectedUpdatedAt = parseRevision(body.expectedUpdatedAt);
  if (!expectedUpdatedAt) return NextResponse.json({ error: "INVALID_REVISION" }, { status: 400 });
  if (has("status") && !REFERRAL_STATUSES.includes(body.status)) {
    return NextResponse.json({ error: "INVALID" }, { status: 400 });
  }
  if (has("adminDecision") && !DECISIONS.includes(body.adminDecision)) {
    return NextResponse.json({ error: "INVALID_DECISION" }, { status: 400 });
  }
  if (has("adminNotes") && body.adminNotes !== null && typeof body.adminNotes !== "string") {
    return NextResponse.json({ error: "INVALID" }, { status: 400 });
  }
  if (has("commissionStatus") && !COMMISSION_STATUSES.includes(body.commissionStatus)) {
    return NextResponse.json({ error: "INVALID_COMMISSION_STATUS" }, { status: 400 });
  }
  if (has("commissionType") && body.commissionType !== null && !COMMISSION_TYPES.includes(body.commissionType)) {
    return NextResponse.json({ error: "INVALID_COMMISSION" }, { status: 400 });
  }
  const inputAmount = decimalInput(body.commissionAmount);
  const inputRate = decimalInput(body.commissionRate, 3);
  const inputBaseAmount = decimalInput(body.commissionBaseAmount);
  if (inputAmount === undefined || inputRate === undefined || inputBaseAmount === undefined || (inputRate && Number(inputRate) > 100)) {
    return NextResponse.json({ error: "INVALID_COMMISSION" }, { status: 400 });
  }
  const inputCurrency = has("commissionCurrency") && typeof body.commissionCurrency === "string"
    ? body.commissionCurrency.trim().toUpperCase() : null;
  if (has("commissionCurrency") && (!inputCurrency || !/^[A-Z]{3}$/.test(inputCurrency))) {
    return NextResponse.json({ error: "INVALID_CURRENCY" }, { status: 400 });
  }

  const conflict = () => NextResponse.json({ error: "EDIT_CONFLICT" }, { status: 409 });
  try {
    return await db.$transaction(async (tx) => {
      // Keep the same project -> referral lock order as financial operations.
      // Re-read under the project lock: invoices/refunds are not represented in
      // the referral's revision and cannot safely be taken from an older read.
      const first = await tx.partnerReferral.findUnique({ where: { id: body.id }, include: referralInclude });
      if (!first) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
      if (first.updatedAt.getTime() !== expectedUpdatedAt.getTime()) return conflict();
      const projectId = first.clientProject?.id;
      if (projectId) await lockProject(tx, projectId);
      const referral = await tx.partnerReferral.findUnique({ where: { id: first.id }, include: referralInclude });
      if (!referral || referral.updatedAt.getTime() !== expectedUpdatedAt.getTime() || referral.clientProject?.id !== projectId) return conflict();

      // Patch only submitted fields, not the caller's old full form snapshot.
      // The old API sent financial fields with every notes edit; identical
      // legacy fields are tolerated but never recalculate historical amounts.
      const status = (has("status") ? body.status : referral.status) as typeof REFERRAL_STATUSES[number];
      const decision = (has("adminDecision") ? body.adminDecision : referral.adminDecision) as typeof DECISIONS[number] | null;
      const notes = has("adminNotes") ? (typeof body.adminNotes === "string" ? body.adminNotes.trim().slice(0, 5000) || null : null) : referral.adminNotes;
      const operationChanged = status !== referral.status || decision !== referral.adminDecision;
      const type = (has("commissionType") ? body.commissionType : referral.commissionType) as typeof COMMISSION_TYPES[number] | null;
      const fixedAmount = has("commissionAmount") ? inputAmount : referral.commissionAmount?.toString() ?? null;
      const commissionRate = has("commissionRate") ? inputRate : referral.commissionRate?.toString() ?? null;
      const commissionStatus = (has("commissionStatus") ? body.commissionStatus : referral.commissionStatus) as typeof COMMISSION_STATUSES[number];
      const projectCurrency = referral.clientProject?.currency || referral.commissionCurrency || "USD";
      const requestedCurrency = inputCurrency ?? referral.commissionCurrency;
      const baseAmountChanged = has("commissionBaseAmount") && !equalDecimal(inputBaseAmount, referral.commissionBaseAmount);
      const financeChanged = type !== referral.commissionType ||
        !equalDecimal(fixedAmount, referral.commissionAmount) ||
        !equalDecimal(commissionRate, referral.commissionRate) ||
        commissionStatus !== referral.commissionStatus || requestedCurrency !== referral.commissionCurrency;
      const isApproved = decision === "ACCEPTED" || decision === "CONVERTED_TO_CLIENT" || status === "CONVERTED";
      const isRejected = decision === "REJECTED" || decision === "CANCELLED";

      // There is deliberately no legacy paid-commission correction pathway
      // here. A fresh revision, admin role or hidden form field cannot reverse,
      // alter or recalculate a settled commission. Notes-only edits are safe.
      if (referral.commissionStatus === "PAID" &&
          (baseAmountChanged || financeChanged || (operationChanged && (!isApproved || isRejected ||
            (decision !== referral.adminDecision && decision !== "ACCEPTED" && decision !== "CONVERTED_TO_CLIENT"))))) {
        return NextResponse.json({ error: "PAID_COMMISSION_LOCKED" }, { status: 409 });
      }
      // The base amount is derived from the paid invoices, never client-set.
      if (baseAmountChanged) return NextResponse.json({ error: "INVALID_COMMISSION" }, { status: 400 });
      if (operationChanged) {
        if ((status === "CONVERTED" || decision === "CONVERTED_TO_CLIENT") && !referral.convertedClientId) {
          return NextResponse.json({ error: "USE_CLIENT_CONVERSION" }, { status: 409 });
        }
        if (referral.convertedClientId && status !== "CONVERTED") {
          return NextResponse.json({ error: "CONVERTED_STATUS_LOCKED" }, { status: 409 });
        }
      }

      const financialFields: Prisma.PartnerReferralUncheckedUpdateInput = {};
      if (financeChanged) {
        // Partner referral commissions have no evidence-backed payment
        // workflow here. Do not substitute an execution-stage fee.
        if ((referral.partnerId || referral.source === "PARTNER") && commissionStatus === "PAID") {
          return NextResponse.json({
            error: "لا يمكن تسجيل عمولة إحالة شريك كمدفوعة من هذا المسار؛ لا يدعم إثبات الدفع المعتمد.",
            code: "LEGACY_PARTNER_PAYMENT_DISABLED",
          }, { status: 409 });
        }
        const hasCommissionData = Boolean(type || fixedAmount || commissionRate || ["DUE", "PAID"].includes(commissionStatus));
        if (hasCommissionData && !isApproved) {
          return NextResponse.json({ error: "REFERRAL_NOT_APPROVED" }, { status: 409 });
        }
        if (isRejected && ["DUE", "PAID"].includes(commissionStatus)) {
          return NextResponse.json({ error: "CONFLICTING_STATUSES" }, { status: 409 });
        }
        const paidAmount = netPaidAmount(referral.clientProject?.invoices || []);
        if (["DUE", "PAID"].includes(commissionStatus) && paidAmount <= 0) {
          return NextResponse.json({ error: "FINANCIAL_CONDITION_NOT_MET" }, { status: 409 });
        }
        let amount: string | null = null;
        let rate: string | null = null;
        let baseAmount: string | null = null;
        if (type === "FIXED") {
          if (!fixedAmount || Number(fixedAmount) <= 0) return NextResponse.json({ error: "COMMISSION_AMOUNT_REQUIRED" }, { status: 400 });
          amount = fixedAmount;
        } else if (type === "PERCENTAGE") {
          if (!commissionRate || Number(commissionRate) <= 0) return NextResponse.json({ error: "COMMISSION_RATE_REQUIRED" }, { status: 400 });
          if (paidAmount <= 0) return NextResponse.json({ error: "FINANCIAL_CONDITION_NOT_MET" }, { status: 409 });
          rate = commissionRate;
          baseAmount = paidAmount.toFixed(2);
          amount = (paidAmount * Number(commissionRate) / 100).toFixed(2);
        }
        if (commissionStatus === "PAID" && (!amount || Number(amount) <= 0)) {
          return NextResponse.json({ error: "COMMISSION_AMOUNT_REQUIRED" }, { status: 409 });
        }
        if (commissionStatus === "PAID" && referral.commissionStatus !== "DUE") {
          return NextResponse.json({ error: "COMMISSION_NOT_DUE" }, { status: 409 });
        }
        Object.assign(financialFields, {
          commissionType: type, commissionAmount: amount, commissionRate: rate, commissionBaseAmount: baseAmount,
          commissionCurrency: amount ? (inputCurrency ?? (financialData(referral) ? referral.commissionCurrency : projectCurrency)) : projectCurrency,
          commissionStatus,
        });
      } else if (operationChanged && financialData(referral) && (!isApproved || isRejected)) {
        // A status/decision-only edit must never silently clear a commission.
        return NextResponse.json({ error: isRejected && ["DUE", "PAID"].includes(referral.commissionStatus)
          ? "CONFLICTING_STATUSES" : "REFERRAL_NOT_APPROVED" }, { status: 409 });
      } else if (operationChanged && isRejected && !financialData(referral)) {
        // Keep rejection semantics for ordinary referrals with no money recorded.
        financialFields.commissionStatus = "NOT_ELIGIBLE";
      }

      if (projectId && (financeChanged || Object.keys(financialFields).length > 0) &&
          await tx.invoiceRefund.count({ where: { originalInvoice: { projectId }, status: { in: ["APPROVED", "EXECUTED"] } } })) {
        return NextResponse.json({ error: "العمولات المرتبطة بالمرتجع تُدار من سجل التسوية المعتمد فقط." }, { status: 409 });
      }

      const data: Prisma.PartnerReferralUncheckedUpdateInput = { ...financialFields };
      if (status !== referral.status) data.status = status;
      if (decision !== referral.adminDecision) data.adminDecision = decision;
      if (notes !== referral.adminNotes) data.adminNotes = notes;
      if (Object.keys(data).length === 0) return NextResponse.json({ referral: referralPayload(referral) });
      // The database update predicate is the actual compare-and-swap, not the
      // earlier application-level check. PostgreSQL rechecks this predicate
      // after a concurrent row lock wait, so only one same-revision write wins.
      const updated = await tx.partnerReferral.update({
        where: { id: referral.id, updatedAt: expectedUpdatedAt },
        data: { ...data, updatedById: access.userId, updatedAt: new Date(Math.max(Date.now(), referral.updatedAt.getTime() + 1)) },
        include: referralInclude,
      });
      return NextResponse.json({ referral: referralPayload(updated) });
    });
  } catch (error) {
    // P2025: CAS failed after a concurrent change/deletion. P2034: concurrent
    // serialization/deadlock rollback. Never auto-retry against a new revision.
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2025" || error.code === "P2034")) return conflict();
    throw error;
  }
}
