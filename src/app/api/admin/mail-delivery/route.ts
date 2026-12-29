import { adminPermissionError } from "@/lib/admin-permission-message";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { currentAdminAccess } from "@/lib/admin-permissions";
import { hasTrustedOrigin } from "@/lib/request-security";
import { runMailDeliveryMaintenance } from "@/lib/email-delivery-monitor";

const headers = { "Cache-Control": "private, no-store" };
export const maxDuration = 60;
export async function GET(request: NextRequest) {
  if (!(await currentAdminAccess(request))?.isOwner) return NextResponse.json(adminPermissionError(request, "action", "FORBIDDEN", true), { status: 403, headers });
  const rows = await db.emailDelivery.findMany({ orderBy: { createdAt: "desc" }, take: 100, select: { id: true, kind: true, status: true, attempts: true, providerEvent: true, providerEventAt: true, errorCode: true, nextAttemptAt: true, acceptedAt: true, deliveredAt: true, lastCheckedAt: true, createdAt: true } });
  const counts = await db.emailDelivery.groupBy({ by: ["status"], _count: { _all: true } });
  return NextResponse.json({ deliveries: rows, counts }, { headers });
}
export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });
  if (!(await currentAdminAccess(request))?.isOwner) return NextResponse.json(adminPermissionError(request, "action", "FORBIDDEN", true), { status: 403, headers });
  return NextResponse.json(await runMailDeliveryMaintenance(), { headers });
}
