import { createHmac, timingSafeEqual } from "node:crypto";

const TOLERANCE = 300;
export const MAX_WEBHOOK_BYTES = 64 * 1024;
const statuses = {
  "email.delivered": "DELIVERED",
  "email.bounced": "BOUNCED",
  "email.delivery_delayed": "DELAYED",
  "email.failed": "FAILED_DELIVERY",
  "email.complained": "COMPLAINED",
  "email.suppressed": "SUPPRESSED",
} as const;
export type WebhookStatus = typeof statuses[keyof typeof statuses];
export type SignedMailEvidence = { eventId: string; providerId: string; event: keyof typeof statuses; status: WebhookStatus; occurredAt: Date };

export function verifyResendSignature(body: Uint8Array, headers: Pick<Headers,"get">, secret: string | undefined, now = Date.now()) {
  if (!secret || !/^whsec_[A-Za-z0-9+/]+={0,2}$/.test(secret) || body.byteLength > MAX_WEBHOOK_BYTES) return false;
  const key = Buffer.from(secret.slice(6), "base64");
  if (key.length < 16 || key.toString("base64").replace(/=+$/, "") !== secret.slice(6).replace(/=+$/, "")) return false;
  const id = headers.get("svix-id"), stamp = headers.get("svix-timestamp"), signatures = headers.get("svix-signature");
  if (!id || !/^[A-Za-z0-9_-]{1,160}$/.test(id) || !stamp || !/^\d{1,12}$/.test(stamp) || !signatures || signatures.length > 4096) return false;
  const seconds = Number(stamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(Math.floor(now / 1000) - seconds) > TOLERANCE) return false;
  const expected = createHmac("sha256", key).update(id + "." + stamp + ".").update(body).digest();
  let valid = false;
  for (const entry of signatures.trim().split(/\s+/)) {
    if (!/^v1,[A-Za-z0-9+/]{43}=$/.test(entry)) continue;
    const sig = Buffer.from(entry.slice(3), "base64");
    if (sig.length === expected.length && timingSafeEqual(sig, expected)) valid = true;
  }
  return valid;
}
export function parseResendEvidence(body: Uint8Array, eventId: string, now = Date.now()): SignedMailEvidence | null {
  const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  if (!value || typeof value !== "object" || typeof value.type !== "string") throw new Error("INVALID_EVENT");
  if (!Object.hasOwn(statuses, value.type)) return null;
  const event = value.type as keyof typeof statuses;
  const providerId = value.data?.email_id;
  if (typeof providerId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(providerId) ||
      typeof value.created_at !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value.created_at)) throw new Error("INVALID_EVENT");
  const occurredAt = new Date(value.created_at);
  if (!Number.isFinite(occurredAt.getTime()) || occurredAt.getTime() > now + TOLERANCE * 1000) throw new Error("INVALID_EVENT");
  return { eventId, providerId, event, status: statuses[event], occurredAt };
}
const ranks: Record<string,number> = { ACCEPTED: 0, DELAYED: 1, DELIVERED: 2, FAILED_DELIVERY: 3, BOUNCED: 4, SUPPRESSED: 5, COMPLAINED: 6 };
export function shouldApplyEvidence(current: { status: string; providerEventAt: Date | null; providerEventId: string | null }, next: SignedMailEvidence) {
  if (current.providerEventId === next.eventId) return false;
  if (current.providerEventAt && current.providerEventAt > next.occurredAt) return false;
  // Never regress delivery or terminal negative evidence to an earlier lifecycle
  // stage, even if resent events have different timestamps.
  if ((ranks[current.status] ?? 0) >= 2 && ranks[next.status] < (ranks[current.status] ?? 0)) return false;
  if (current.providerEventAt?.getTime() === next.occurredAt.getTime() && ranks[next.status] <= (ranks[current.status] ?? 0)) return false;
  return true;
}
