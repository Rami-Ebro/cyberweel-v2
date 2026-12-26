import { NextRequest, NextResponse } from "next/server";
import { safeSecretEqual } from "@/lib/request-security";
import { runMailDeliveryMaintenance } from "@/lib/email-delivery-monitor";
export const maxDuration = 60;
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32 || !safeSecretEqual(request.headers.get("authorization"), "Bearer " + secret)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return NextResponse.json(await runMailDeliveryMaintenance(), { headers: { "Cache-Control": "no-store" } });
}
