import type { Lang, ViewId } from "./site-data";

const titles: Record<ViewId, Record<Lang, string>> = {
  home: { ar: "حلول رقمية عملية للأعمال", en: "Practical digital solutions for businesses" },
  "how-we-help": { ar: "كيف نساعدك: مواقع، أنظمة، أتمتة وذكاء اصطناعي", en: "How we help: websites, systems, automation and AI" },
  "share-challenge": { ar: "شاركنا تحديك الرقمي أو التشغيلي", en: "Share your digital or operational challenge" },
  partner: { ar: "انضم إلى CyberWeel كشريك تنفيذ أو سفير", en: "Join CyberWeel as a delivery partner or ambassador" },
  about: { ar: "عن CyberWeel: وضوح في القرار وتنفيذ عملي", en: "About CyberWeel: clear decisions, practical delivery" },
  contact: { ar: "تواصل مع CyberWeel", en: "Contact CyberWeel" },
};

export function publicPageTitle(view: ViewId, lang: Lang) {
  return `${titles[view][lang]} · CyberWeel`;
}
