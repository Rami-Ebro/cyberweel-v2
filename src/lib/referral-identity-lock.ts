import type { Prisma } from "@prisma/client";
import { phoneIdentityCandidates } from "@/lib/partner-auth";

/** Serialize all writers to a contact identity, without changing or adding a
 * uniqueness constraint to historical referral rows. Sort to prevent cycles
 * when two requests share only one of their contact identifiers. */
export async function lockReferralIdentity(tx: Prisma.TransactionClient, email: string, phone: string) {
  const candidates = phoneIdentityCandidates(phone);
  const keys = [
    ...(email ? ["cw-ref-email:" + email.toLowerCase()] : []),
    ...candidates.map(value => "cw-ref-phone:" + value),
  ].sort();
  for (const key of new Set(keys)) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text AS locked`;
  }
}

export async function findDuplicateReferral(tx: Pick<Prisma.TransactionClient, "partnerReferral">, email: string, phone: string) {
  return tx.partnerReferral.findFirst({
    where: { OR: [
      ...(email ? [{ email: { equals: email, mode: "insensitive" as const } }] : []),
      ...(phone ? [{ phone: { in: phoneIdentityCandidates(phone) } }] : []),
    ] },
    select: { id: true, ambassadorId: true },
  });
}
