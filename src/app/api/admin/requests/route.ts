import { adminPermissionError } from "@/lib/admin-permission-message";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentAdminAccess } from "@/lib/admin-permissions";

const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: NextRequest) {
  const access = await currentAdminAccess(request);
  if (!access || !(access.isOwner || access.permissions.includes("referrals"))) return NextResponse.json(adminPermissionError(request, "action", "FORBIDDEN", true), { status: 403, headers });
  const canDownload = access.isOwner || access.permissions.includes("files");
  const id = request.nextUrl.searchParams.get("id");
  const attachment = request.nextUrl.searchParams.get("attachment");
  if (attachment !== null) {
    if (!canDownload) return NextResponse.json(adminPermissionError(request, "action", "FORBIDDEN", true), { status: 403, headers });
    if (!id || !/^[0-2]$/.test(attachment)) return NextResponse.json({ error: "INVALID" }, { status: 400, headers });
    const row = await db.publicRequest.findUnique({ where: { id }, select: { attachments: true } });
    const file = Array.isArray(row?.attachments) ? row.attachments[Number(attachment)] : null;
    if (!file || typeof file !== "object" || Array.isArray(file) || typeof file.content !== "string" || typeof file.filename !== "string") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers });
    const bytes = Uint8Array.from(Buffer.from(file.content, "base64"));
    return new Response(bytes, { headers: { ...headers, "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}` } });
  }
  const cursor = request.nextUrl.searchParams.get("cursor");
  const rows = await db.publicRequest.findMany({
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 21,
    select: { id: true, kind: true, subject: true, fields: true, attachmentNames: true, deliveryStatus: true, createdAt: true, referralId: true },
  });
  return NextResponse.json({ requests: rows.slice(0, 20).map((row) => ({ ...row, attachmentNames: canDownload ? row.attachmentNames : [] })), canDownload, nextCursor: rows.length > 20 ? rows[19].id : null }, { headers });
}
