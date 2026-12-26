import { db } from "@/lib/db";
import { currentClientAccess } from "@/lib/client-access";
import { NextRequest, NextResponse } from "next/server";
import { hasTrustedOrigin, invalidOriginResponse } from "@/lib/request-security";

const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: NextRequest) {
  const client = await currentClientAccess(request);
  if (!client) return NextResponse.json({ error: "FORBIDDEN" }, { status: 401, headers });
  const cursor = request.nextUrl.searchParams.get("cursor");
  if (cursor && !(await db.clientNotification.findFirst({ where: { id: cursor, clientId: client.id }, select: { id: true } })))
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers });
  const [rows, unread] = await Promise.all([
    db.clientNotification.findMany({ where: { clientId: client.id }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 31, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) }),
    db.clientNotification.count({ where: { clientId: client.id, readAt: null } }),
  ]);
  return NextResponse.json({ notifications: rows.slice(0, 30), unread, nextCursor: rows.length > 30 ? rows[29].id : null }, { headers });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return invalidOriginResponse();
  const client = await currentClientAccess(request);
  if (!client) return NextResponse.json({ error: "FORBIDDEN" }, { status: 401, headers });
  const body = await request.json().catch(() => null);
  const id = typeof body?.notificationId === "string" ? body.notificationId : "";
  if (!id || id.length > 160) return NextResponse.json({ error: "INVALID" }, { status: 400, headers });
  const result = await db.$transaction(async (tx) => {
    await tx.clientNotification.updateMany({ where: { id, clientId: client.id, readAt: null }, data: { readAt: new Date() } });
    const row = await tx.clientNotification.findFirst({ where: { id, clientId: client.id }, select: { readAt: true } });
    if (!row) return null;
    const unread = await tx.clientNotification.count({ where: { clientId: client.id, readAt: null } });
    return { ok: true, readAt: row.readAt, unread };
  });
  return result ? NextResponse.json(result, { headers }) : NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers });
}
