import type { Prisma } from "@prisma/client";

type StageIdentity = { id: string; amount: { toString(): string }; currency: string };
type InvoiceIdentity = { id: string; stageId?: string | null; amount: { toString(): string }; currency: string; status: string; paidAt?: Date | null };

/** New invoices have a durable unique stageId. Historical rows are never
 * rewritten; only use their previous ordering if there is a complete,
 * amount/currency-consistent mapping of issued invoices to stages. */
export function mapStageInvoices<I extends InvoiceIdentity>(stages: StageIdentity[], invoices: I[]) {
  const result = new Map<string, I>();
  if (!stages.length) return result;
  if (invoices.length > stages.length) return null;
  const matches = (stage: StageIdentity, invoice: I) =>
    Number(stage.amount) === Number(invoice.amount) && stage.currency === invoice.currency;
  // Explicit links are authoritative; do not let an earlier unlinked row
  // claim their stage. Reject an ambiguous legacy equal-price match.
  for (const invoice of invoices.filter(item => item.stageId)) {
    const stage = stages.find(item => item.id === invoice.stageId);
    if (!stage || result.has(stage.id) || !matches(stage, invoice)) return null;
    result.set(stage.id, invoice);
  }
  for (const [index, invoice] of invoices.entries()) {
    if (invoice.stageId) continue;
    const stage = stages[index];
    if (!stage || result.has(stage.id) || !matches(stage, invoice) ||
        stages.filter(item => !result.has(item.id) && matches(item, invoice)).length !== 1) return null;
    result.set(stage.id, invoice);
  }
  return result;
}

export async function lockProject(tx: Prisma.TransactionClient, projectId: string) {
  await tx.$queryRaw`SELECT "id" FROM "ClientProject" WHERE "id" = ${projectId} FOR UPDATE`;
}

export async function stageHasPaidInvoice(tx: Pick<Prisma.TransactionClient, "projectStage" | "clientInvoice">, projectId: string, stageId: string) {
  const [stages, invoices] = await Promise.all([
    tx.projectStage.findMany({
      where: { projectId }, orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: { id: true, amount: true, currency: true },
    }),
    tx.clientInvoice.findMany({
      where: { projectId, type: "STANDARD" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, stageId: true, amount: true, currency: true, status: true, paidAt: true },
    }),
  ]);
  const invoice = mapStageInvoices(stages, invoices)?.get(stageId);
  return Boolean(invoice?.status === "PAID" && invoice.paidAt);
}
