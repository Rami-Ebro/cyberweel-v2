import { PARTNER_SESSION_COOKIE, partnerSessionCookieOptions, revokePartnerSession } from "@/lib/partner-auth";
import { hasTrustedOrigin, invalidOriginResponse } from "@/lib/request-security";
import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return invalidOriginResponse();
  await revokePartnerSession(request.cookies.get(PARTNER_SESSION_COOKIE)?.value);
  const response = NextResponse.json({ ok: true });
  response.cookies.set(PARTNER_SESSION_COOKIE, "", { ...partnerSessionCookieOptions(), maxAge: 0 });
  response.cookies.set("cw_admin_session", "", { ...partnerSessionCookieOptions(), maxAge: 0 });
  return response;
}
