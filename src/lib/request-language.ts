import { cookies } from "next/headers";
import type { Metadata } from "next";
import type { Lang, ViewId } from "./site-data";
import { publicPageTitle } from "./public-page-title";

/** A non-sensitive locale preference only; authentication is unaffected. */
export async function requestLanguage(): Promise<Lang> {
  return (await cookies()).get("cyberweel-lang")?.value === "en" ? "en" : "ar";
}

const englishDescriptions: Record<ViewId, string> = {
  home: "CyberWeel helps businesses understand digital and operational challenges, make clearer decisions, and build the websites, systems, automation and protection they need.",
  partner: "Explore collaboration opportunities with CyberWeel as a delivery partner or ambassador and apply to join a professional network.",
  about: "Learn how CyberWeel understands the problem, simplifies the decision, and delivers practical digital solutions.",
  contact: "Contact CyberWeel to discuss a website, system, automation, AI, cybersecurity or an operational challenge.",
  "how-we-help": "Explore CyberWeel solutions for websites, custom systems, automation, AI, cybersecurity and business decision support.",
  "share-challenge": "Describe your challenge so CyberWeel can understand your situation and help choose the right digital or operational next step.",
};

export async function localizedPublicMetadata(view: ViewId, arabic: Metadata): Promise<Metadata> {
  if (await requestLanguage() === "ar") return arabic;
  const title = publicPageTitle(view, "en").replace(/ · CyberWeel$/, "");
  const description = englishDescriptions[view];
  return { ...arabic, title, description, openGraph: { ...arabic.openGraph, title, description, locale: "en_US", alternateLocale: ["ar_AR"] } };
}
