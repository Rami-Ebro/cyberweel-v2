import { db } from "@/lib/db";
import { MAX_MAIL_ATTEMPTS, providerEvidence, retryAt, sendProviderMail } from "@/lib/email-provider";
import type { Prisma } from "@prisma/client";

const publicKind = "PUBLIC_REQUEST";
const claimable = ["PENDING", "RETRY"];
const pollable = ["ACCEPTED", "DELAYED", "DELIVERED"];
const escapeHtml = (v: string) => v.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
type PublicContent = { subject: string; fields: Prisma.JsonValue; attachments: Prisma.JsonValue };
function publicMail(row: PublicContent) {
  const fields = row.fields as { name: string; label: string; value: string }[];
  const attachments = row.attachments as { filename: string; content: string; content_type: string }[];
  const replyTo = fields.find(f => f.name === "email")?.value;
  return {
    from: process.env.CONTACT_FROM_EMAIL || "CyberWeel <onboarding@resend.dev>",
    to: [process.env.CONTACT_TO_EMAIL || "hello@cyberweel.com"], subject: row.subject,
    text: fields.map(f => `${f.label}:\n${f.value}`).join("\n\n"),
    html: fields.map(f => `<p><strong>${escapeHtml(f.label)}</strong><br>${escapeHtml(f.value).replace(/\n/g, "<br>")}</p>`).join(""),
    ...(replyTo ? { reply_to: replyTo } : {}), ...(attachments.length ? { attachments } : {}),
  };
}
export async function sendPublicRequestMail(requestId: string) {
  const now = new Date();
  const row = await db.emailDelivery.findUnique({ where: { kind_referenceId: { kind: publicKind, referenceId: requestId } } });
  if (!row || !claimable.includes(row.status) || row.attempts >= MAX_MAIL_ATTEMPTS || row.nextAttemptAt && row.nextAttemptAt > now) return null;
  // Compare-and-set is the send lease. A crashed sender remains SENDING, never
  // automatically re-claimed because an external acceptance may already exist.
  const claim = await db.emailDelivery.updateMany({
    where: { id: row.id, status: row.status, attempts: row.attempts, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
    data: { status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: now, nextAttemptAt: null },
  });
  if (claim.count !== 1) return null;
  const request = await db.publicRequest.findUnique({ where: { id: requestId }, select: { subject: true, fields: true, attachments: true } });
  const result = request
    ? await sendProviderMail(publicMail(request), process.env.RESEND_API_KEY, "public-request/" + requestId)
    : { status: "FAILED" as const, errorCode: "REQUEST_NOT_FOUND" };
  const next = result.status === "RETRY" ? retryAt(row.attempts + 1) : null;
  const status = result.status === "RETRY" && !next ? "FAILED" : result.status;
  // The delivery row and public receipt agree or remain honestly unresolved.
  await db.$transaction(async tx => {
    const updated = await tx.emailDelivery.updateMany({
      where: { id: row.id, status: "SENDING", attempts: row.attempts + 1 },
      data: { status, providerId: "providerId" in result ? result.providerId : undefined, errorCode: result.errorCode, nextAttemptAt: next, acceptedAt: status === "ACCEPTED" ? new Date() : null },
    });
    if (updated.count !== 1) throw new Error("DELIVERY_CLAIM_LOST");
    if (request) await tx.publicRequest.update({ where: { id: requestId }, data: { deliveryStatus: status === "RETRY" ? "FAILED" : status, providerAcceptedAt: status === "ACCEPTED" ? new Date() : null } });
  });
  return status === "RETRY" ? "FAILED" : status;
}
export async function beginAccountMail(referenceId: string, kind: "INVITATION" | "PASSWORD_RESET") {
  await db.emailDelivery.create({ data: { kind, referenceId, status: "SENDING", attempts: 1, lastAttemptAt: new Date() } });
}
export async function finishAccountMail(referenceId: string, kind: "INVITATION" | "PASSWORD_RESET", result: { sent: boolean; providerId?: string; uncertain?: boolean; error?: string }) {
  // The reference is a random token record ID, not a raw token or link. No recipient/body is saved.
  await db.emailDelivery.updateMany({ where: { kind, referenceId, status: "SENDING" }, data: {
    status: result.sent && result.providerId ? "ACCEPTED" : result.uncertain ? "UNKNOWN" : "FAILED",
    providerId: result.providerId, acceptedAt: result.sent && result.providerId ? new Date() : null,
    errorCode: result.sent ? null : result.error || "EMAIL_SEND_FAILED",
  } });
}
async function checkProvider(id: string, providerId: string) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey || !/^[a-zA-Z0-9_-]{1,128}$/.test(providerId)) return false;
  const now = new Date();
  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails/" + encodeURIComponent(providerId), { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(5000), redirect: "error" });
  } catch { return false; }
  if (!response.ok) return false;
  const data = await response.json().catch(() => null);
  if (data?.id !== providerId) return false;
  const status = providerEvidence(data.last_event);
  if (!status) return false;
  await db.$transaction(async tx => {
    const row = await tx.emailDelivery.findUnique({ where: { id }, select: { status: true, kind: true, referenceId: true, deliveredAt: true, providerEventAt: true } });
    if (!row || row.providerEventAt || !pollable.includes(row.status)) return;
    // Sent/opened/clicked are not delivery evidence; never downgrade confirmed delivery.
    const resolved = row.status === "DELIVERED" && ["ACCEPTED", "DELAYED"].includes(status) ? "DELIVERED" : status;
    const changed = await tx.emailDelivery.updateMany({ where: { id, status: row.status, providerEventAt: null }, data: {
      status: resolved, providerEvent: data.last_event, lastCheckedAt: now,
      ...(status === "DELIVERED" && !row.deliveredAt ? { deliveredAt: now } : {}),
    } });
    if (changed.count && row.kind === publicKind) await tx.publicRequest.updateMany({ where: { id: row.referenceId }, data: { deliveryStatus: resolved } });
  });
  return true;
}
export async function runMailDeliveryMaintenance() {
  const now = new Date();
  // Only stale in-flight sends are classified UNKNOWN; never re-send them.
  const interruptedBefore = new Date(now.getTime() - 15 * 60_000);
  const interrupted = await db.emailDelivery.findMany({
    where: { status: "SENDING", lastAttemptAt: { lt: interruptedBefore } },
    select: { id: true, kind: true, referenceId: true }, take: 100,
  });
  for (const row of interrupted) await db.$transaction(async tx => {
    const changed = await tx.emailDelivery.updateMany({
      where: { id: row.id, status: "SENDING", lastAttemptAt: { lt: interruptedBefore } },
      data: { status: "UNKNOWN", errorCode: "SENDER_INTERRUPTED" },
    });
    if (changed.count === 1 && row.kind === publicKind)
      await tx.publicRequest.updateMany({ where: { id: row.referenceId }, data: { deliveryStatus: "UNKNOWN" } });
  });
  const due = await db.emailDelivery.findMany({ where: { kind: publicKind, status: { in: claimable }, attempts: { lt: MAX_MAIL_ATTEMPTS }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] }, orderBy: { createdAt: "asc" }, take: 3, select: { referenceId: true } });
  let attempted = 0, checked = 0;
  for (const row of due) { try { if (await sendPublicRequestMail(row.referenceId)) attempted++; } catch { /* never release an uncertain claim */ } }
  if (process.env.RESEND_WEBHOOK_SECRET) return { attempted, checked };
  const polling = await db.emailDelivery.findMany({ where: { status: { in: pollable }, providerId: { not: null }, providerEventAt: null, createdAt: { gte: new Date(now.getTime() - 30 * 86400_000) }, OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: new Date(now.getTime() - 5 * 60_000) } }] }, orderBy: [{ lastCheckedAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }], take: 5, select: { id: true, providerId: true, lastCheckedAt: true } });
  for (const row of polling) {
    try {
      const claim = await db.emailDelivery.updateMany({ where: { id: row.id, lastCheckedAt: row.lastCheckedAt, status: { in: pollable }, providerEventAt: null }, data: { lastCheckedAt: now } });
      if (claim.count === 1 && await checkProvider(row.id, row.providerId!)) checked++;
    } catch { /* unresolved, not proof */ }
  }
  return { attempted, checked };
}
