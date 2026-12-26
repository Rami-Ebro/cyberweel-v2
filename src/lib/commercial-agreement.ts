import type { Prisma } from "@prisma/client";

type AgreementDb = Pick<Prisma.TransactionClient, "$queryRaw">;
export type AgreementState = { version: string; snapshot: Prisma.InputJsonObject; acceptedAt: Date | null; actorId: string | null; ready: boolean };
export async function commercialAgreementState(db: AgreementDb, projectId: string): Promise<AgreementState | null> {
  const rows=await db.$queryRaw<AgreementState[]>`
    SELECT md5(s.snapshot::text) AS version, s.snapshot, a."acceptedAt", a."actorId",
      length(trim(COALESCE(s.snapshot->>'agreementDetails','')))>0 AS ready
    FROM (SELECT "commercialAgreementSnapshot"(${projectId}) AS snapshot) s
    LEFT JOIN "CommercialAgreementAcceptance" a ON a."projectId"=${projectId} AND a.snapshot=s.snapshot
    WHERE s.snapshot IS NOT NULL`;
  return rows[0] ?? null;
}
export async function requireCommercialAgreement(db: AgreementDb, projectId: string) {
  const state=await commercialAgreementState(db,projectId);
  if (!state?.acceptedAt) throw new Error("COMMERCIAL_AGREEMENT_NOT_ACCEPTED");
  return state;
}
export const commercialAgreementRequired="يجب قبول الاتفاق التجاري الحالي من حساب العميل قبل إصدار فاتورة جديدة.";
