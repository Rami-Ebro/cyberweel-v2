import { adminPermissionError } from "@/lib/admin-permission-message";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentAdminAccess } from "@/lib/admin-permissions";
import { hasTrustedOrigin } from "@/lib/request-security";
import { adminNotificationScope, unreadAdminNotifications } from "@/lib/admin-notification-scope";

const privateHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const access = await currentAdminAccess(request);
  const scope = access && adminNotificationScope(access);
  if (!access || !scope) return NextResponse.json(adminPermissionError(request, "action", "FORBIDDEN", true), { status: 403, headers: privateHeaders });

  const [rows, unread] = await Promise.all([
    db.adminNotification.findMany({
      where: scope,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
      select: {
        id: true,
        title: true,
        body: true,
        href: true,
        kind: true,
        createdAt: true,
        readAt: true,
        reads: { where: { userId: access.userId }, select: { readAt: true } },
      },
    }),
    db.adminNotification.count({ where: unreadAdminNotifications(scope, access.userId) }),
  ]);
  const notifications = rows.map(({ reads, readAt, ...notification }) => ({
    ...notification,
    readAt: reads[0]?.readAt || readAt,
  }));
  return NextResponse.json({ notifications, unread }, { headers: privateHeaders });
}

export async function PATCH(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
  const access = await currentAdminAccess(request);
  const scope = access && adminNotificationScope(access);
  if (!access || !scope) return NextResponse.json(adminPermissionError(request, "action", "FORBIDDEN", true), { status: 403, headers: privateHeaders });

  const body = await request.json().catch(() => null);
  const readAt = new Date();
  if (body?.all === true) {
    // Query snapshot captures only currently visible unread rows; do not compare
    // app-server and database clocks, which can differ on historical timestamps.
    const unread = unreadAdminNotifications(scope, access.userId);
    const snapshots = await db.adminNotification.findMany({
      where: unread,
      select: { id: true },
    });
    // Use bounded batch sizes to avoid parameter limits; duplicate clicks/concurrent
    // devices for the same account are idempotent by the compound primary key.
    for (let offset = 0; offset < snapshots.length; offset += 500) {
      await db.adminNotificationRead.createMany({
        data: snapshots.slice(offset, offset + 500).map(({ id }) => ({ notificationId: id, userId: access.userId, readAt })),
        skipDuplicates: true,
      });
    }
  } else if (typeof body?.id === "string" && body.id.length > 0 && body.id.length <= 160) {
    const row = await db.adminNotification.findFirst({
      where: { AND: [scope, { id: body.id }] },
      select: { id: true, readAt: true },
    });
    if (!row) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: privateHeaders });
    if (!row.readAt) {
      await db.adminNotificationRead.createMany({
        data: [{ notificationId: row.id, userId: access.userId, readAt }],
        skipDuplicates: true,
      });
    }
  } else {
    return NextResponse.json({ error: "INVALID" }, { status: 400, headers: privateHeaders });
  }
  return NextResponse.json({ ok: true, readAt }, { headers: privateHeaders });
}
