import { Prisma } from "@prisma/client";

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
/** Read the same immutable agreement snapshots for all already-authorized projects
 * in one round trip. Materialization evaluates each snapshot once. */
export async function commercialAgreementStates(db: AgreementDb, projectIds: string[]): Promise<Map<string, AgreementState | null>> {
  const ids = [...new Set(projectIds)];
  const result = new Map<string, AgreementState | null>(ids.map(id => [id, null]));
  if (!ids.length) return result;
  const rows = await db.$queryRaw<Array<AgreementState & { projectId: string }>>(Prisma.sql`
    WITH snapshots AS MATERIALIZED (
      SELECT p.id AS "projectId", "commercialAgreementSnapshot"(p.id) AS snapshot
      FROM "ClientProject" p WHERE p.id IN (${Prisma.join(ids)})
    )
    SELECT s."projectId", md5(s.snapshot::text) AS version, s.snapshot, a."acceptedAt", a."actorId",
      length(trim(COALESCE(s.snapshot->>'agreementDetails','')))>0 AS ready
    FROM snapshots s
    LEFT JOIN "CommercialAgreementAcceptance" a ON a."projectId"=s."projectId" AND a.snapshot=s.snapshot
    WHERE s.snapshot IS NOT NULL
  `);
  for (const { projectId, ...state } of rows) result.set(projectId, state);
  return result;
}
export async function requireCommercialAgreement(db: AgreementDb, projectId: string) {
  const state=await commercialAgreementState(db,projectId);
  if (!state?.acceptedAt) throw new Error("COMMERCIAL_AGREEMENT_NOT_ACCEPTED");
  return state;
}
export const commercialAgreementRequired="يجب قبول الاتفاق التجاري الحالي من حساب العميل قبل إصدار فاتورة جديدة.";
