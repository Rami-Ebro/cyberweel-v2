import { db } from "@/lib/db";
import { formatPartnerReferralCode, parsePartnerReferralCode } from "@/lib/partner-referral";
import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const REFERRAL_COOKIE = "cyberweel_partner_referral";
const WHATSAPP_NUMBER = "963982799800";

export async function GET(request: NextRequest) {
  const context = request.nextUrl.searchParams.get("context")?.trim() || "";
  const partnerSupport = context === "partner-support";
  const partnerId = request.cookies.get(REFERRAL_COOKIE)?.value;
  let referralCode: string | null = null;

  if (!partnerSupport && partnerId) {
    const partner = await db.partner.findFirst({
      where: { id: partnerId, status: "ACTIVE" },
      select: { referralNumber: true },
    });

    if (partner) {
      referralCode = formatPartnerReferralCode(partner.referralNumber);
    }
  }

  if (!partnerSupport && !referralCode) {
    const referer = request.headers.get("referer");

    if (referer) {
      const code = new URL(referer).searchParams.get("ref");
      const referralNumber = code ? parsePartnerReferralCode(code) : null;

      if (referralNumber) {
        const partner = await db.partner.findFirst({
          where: { referralNumber, status: "ACTIVE" },
          select: { referralNumber: true },
        });

        if (partner) {
          referralCode = formatPartnerReferralCode(partner.referralNumber);
        }
      }
    }
  }

  const en = request.cookies.get("cyberweel-lang")?.value === "en";
  const message = en
    ? (partnerSupport
      ? "Hello CyberWeel team, I am an execution partner and need help with my account or an assigned project."
      : referralCode
        ? `Hello, I would like to discuss my project with CyberWeel.\nReferral code: ${referralCode}`
        : "Hello, I would like to discuss my project with CyberWeel.")
    : (partnerSupport
      ? "مرحبًا فريق CyberWeel، أنا شريك تنفيذ وأحتاج إلى مساعدة بخصوص حسابي أو أحد المشاريع المسندة إلي."
      : referralCode
        ? `مرحبًا، أرغب في مناقشة مشروعي مع CyberWeel.\nرمز الإحالة: ${referralCode}`
        : "مرحبًا، أرغب في مناقشة مشروعي مع CyberWeel.");

  const whatsappUrl = new URL("https://api.whatsapp.com/send");
  whatsappUrl.searchParams.set("phone", WHATSAPP_NUMBER);
  whatsappUrl.searchParams.set("text", message);
  whatsappUrl.searchParams.set("app_absent", "0");

  const response = NextResponse.redirect(whatsappUrl, 302);
  response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
  return response;
}
