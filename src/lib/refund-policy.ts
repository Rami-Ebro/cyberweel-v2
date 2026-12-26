import { Prisma } from "@prisma/client";

/** Financial arithmetic stays Decimal; currency amounts have exactly 2 places. */
export const moneyDecimal = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value);
const zero = new Prisma.Decimal(0);
export function parseRefundAmount(value: unknown) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(value)) throw new Error("REFUND_INVALID_AMOUNT");
  const amount = new Prisma.Decimal(value);
  if (amount.lte(0)) throw new Error("REFUND_INVALID_AMOUNT");
  return amount;
}

export function calculateRewardReversal(input: {
  original: Prisma.Decimal.Value; base: Prisma.Decimal.Value; rate: Prisma.Decimal.Value;
  cumulativeRefund: Prisma.Decimal.Value; priorReversal: Prisma.Decimal.Value; correction?: boolean;
}) {
  const original = moneyDecimal(input.original), base = moneyDecimal(input.base), rate = moneyDecimal(input.rate);
  const refunded = moneyDecimal(input.cumulativeRefund), prior = moneyDecimal(input.priorReversal);
  const rounded = (value: Prisma.Decimal) => value.mul(rate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  if (base.lte(0) || rate.lte(0) || rate.gt(100) || !rounded(base).eq(original) || refunded.lt(0) || refunded.gt(base) || prior.lt(0))
    throw new Error("REFUND_REWARD_MISMATCH");
  const net = rounded(base.sub(refunded)), delta = original.sub(net).sub(prior);
  if ((!input.correction && delta.lt(0)) || (input.correction && delta.gt(0))) throw new Error("REFUND_REWARD_MISMATCH");
  return { net, delta };
}

type MonetaryReward = {
  amount: Prisma.Decimal.Value;
  status: string;
  settlementAmount: Prisma.Decimal.Value | null;
  reversals: Array<{ amount: Prisma.Decimal.Value }>;
  recoveries: Array<{ amount: Prisma.Decimal.Value; status: string }>;
};

/** Original earned/paid history is retained; display and settlement use these balances. */
export function rewardFinancialBalance(reward: MonetaryReward) {
  const gross = moneyDecimal(reward.amount);
  const reversed = reward.reversals.reduce((sum, row) => sum.add(row.amount), zero);
  if (reversed.lt(0) || reversed.gt(gross)) throw new Error("REFUND_REWARD_MISMATCH");
  const net = reward.status === "CANCELLED" ? zero : gross.sub(reversed);
  const settled = reward.status === "PAID" ? moneyDecimal(reward.settlementAmount ?? reward.amount) : zero;
  const recovered = reward.recoveries.filter(row => row.status === "EXECUTED").reduce((sum, row) => sum.add(row.amount), zero);
  const recoveryDue = Prisma.Decimal.max(zero, settled.sub(net).sub(recovered));
  const retained = settled.sub(recovered);
  const payable = reward.status === "EARNED" ? net : zero;
  // Corrections may leave a PAID reward underpaid, but no automatic payout or offset.
  const creditDue = reward.status === "PAID" ? Prisma.Decimal.max(zero, net.sub(retained)) : zero;
  return { gross, reversed, net, settled, recovered, recoveryDue, retained, payable, creditDue };
}

export function rewardFinancialPayload(reward: MonetaryReward) {
  const f = rewardFinancialBalance(reward);
  return { hasAdjustments: reward.reversals.length>0, grossAmount: f.gross.toFixed(2), reversedAmount: f.reversed.toFixed(2), netAmount: f.net.toFixed(2),
    settledAmount: f.settled.toFixed(2), recoveredAmount: f.recovered.toFixed(2), recoveryDue: f.recoveryDue.toFixed(2), retainedAmount: f.retained.toFixed(2), payableAmount: f.payable.toFixed(2), creditDue: f.creditDue.toFixed(2) };
}

export function invoiceFinancialPayload(invoice: { amount: Prisma.Decimal.Value; status: string; type: string; refunds: Array<{ amount: Prisma.Decimal.Value; status: string; corrections?:Array<{amount:Prisma.Decimal.Value;status:string}> }> }) {
  const collected = invoice.status === "PAID" && invoice.type === "STANDARD" ? moneyDecimal(invoice.amount) : zero;
  const executed = invoice.refunds.filter(row=>row.status==="EXECUTED");
  const grossRefunded = executed.reduce((sum,row)=>sum.add(row.amount),zero);
  const restored = executed.flatMap(row=>row.corrections??[]).filter(row=>row.status==="EXECUTED").reduce((sum,row)=>sum.add(row.amount),zero);
  const refunded = grossRefunded.sub(restored);
  return { collectedAmount: collected.toFixed(2), refundedAmount: refunded.toFixed(2), grossRefundedAmount:grossRefunded.toFixed(2), correctedAmount:restored.toFixed(2), netCollectedAmount: collected.sub(refunded).toFixed(2) };
}
