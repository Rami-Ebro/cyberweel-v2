import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { MAX_WEBHOOK_BYTES, parseResendEvidence, shouldApplyEvidence, verifyResendSignature } from "@/lib/resend-webhook";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
async function boundedBody(request: NextRequest) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      size += result.value.byteLength;
      if (size > MAX_WEBHOOK_BYTES) { await reader.cancel(); return null; }
      chunks.push(result.value);
    }
    return Buffer.concat(chunks, size);
  } finally { reader.releaseLock(); }
}
export async function POST(request: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503, headers });
  let body;
  try { body = await boundedBody(request); } catch { body = null; }
  if (!body) return NextResponse.json({ error: "INVALID" }, { status: 400, headers });
  if (!verifyResendSignature(body, request.headers, secret)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers });
  let evidence;
  try { evidence = parseResendEvidence(body, request.headers.get("svix-id")!); }
  catch { return NextResponse.json({ error: "INVALID" }, { status: 400, headers }); }
  if (!evidence) return NextResponse.json({ ok: true }, { headers });
  try {
    const applied = await db.$transaction(async tx => {
      const row = await tx.emailDelivery.findUnique({ where: { providerId: evidence.providerId }, select: { id: true, kind: true, referenceId: true, status: true, providerEventAt: true, providerEventId: true, deliveredAt: true } });
      // The webhook can race the sender's provider-ID persistence. Do not guess
      // the recipient or create a record for an unrecognised provider ID.
      if (!row) return false;
      if (!shouldApplyEvidence(row, evidence)) return true;
      const changed = await tx.emailDelivery.updateMany({ where: { id: row.id, status: row.status, providerEventAt: row.providerEventAt, providerEventId: row.providerEventId }, data: {
        status: evidence.status, providerEvent: evidence.event.slice(6), providerEventAt: evidence.occurredAt, providerEventId: evidence.eventId,
        lastCheckedAt: new Date(),
        ...(evidence.status === "DELIVERED" && !row.deliveredAt ? { deliveredAt: evidence.occurredAt } : {}),
      } });
      if (changed.count !== 1) return false;
      if (row.kind === "PUBLIC_REQUEST") await tx.publicRequest.updateMany({ where: { id: row.referenceId }, data: { deliveryStatus: evidence.status } });
      return true;
    });
    return NextResponse.json(applied ? { ok: true } : { error: "RETRY_LATER" }, { status: applied ? 200 : 503, headers });
  } catch {
    return NextResponse.json({ error: "RETRY_LATER" }, { status: 503, headers });
  }
}
