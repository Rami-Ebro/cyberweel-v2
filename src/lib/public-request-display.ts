import type { DashboardLang } from "./dashboard-i18n";

const standardFields: Record<string, readonly [string, string]> = {
  name: ["اسمك", "Your name"],
  organization: ["المؤسّسة (اختياري)", "Organization (optional)"],
  email: ["البريد", "Email"],
  today: ["أين أنت اليوم؟", "Where are you today?"],
  figuring: ["ماذا تحاول أن تفهم؟", "What are you trying to figure out?"],
  next: ["كيف تبدو المرحلة التالية بالنسبة إليك؟", "What does the next stage look like to you?"],
  message: ["رسالتك", "Your message"],
  expertise: ["خبرتك", "Your expertise"],
  link: ["معرض أعمال / رابط (اختياري)", "Portfolio / link (optional)"],
  collaboration: ["كيف تودّ التعاون؟", "How would you like to collaborate?"],
};
const historicalLabels: Record<string, readonly string[]> = {
  name: ["الاسم", "Name", "الاسم الكامل", "Full name"],
  email: ["البريد الإلكتروني", "Email address"],
  message: ["الرسالة", "Message"],
};
const standardSubjects = [
  ["رسالة عامة — CyberWeel", "General Enquiry — CyberWeel"],
  ["مشروع أو تحدٍ جديد — CyberWeel", "New Project or Challenge — CyberWeel"],
] as const;

/** Translate the form's known labels, never the submitted values. */
export function publicRequestFieldLabel(name: string, label: string, lang: DashboardLang) {
  const pair = Object.hasOwn(standardFields, name) ? standardFields[name] : undefined;
  const aliases = Object.hasOwn(historicalLabels, name) ? historicalLabels[name] : [];
  if (!pair || (!pair.includes(label) && !aliases.includes(label))) return label;
  return pair[lang === "en" ? 1 : 0];
}
export function publicRequestSubject(subject: string, lang: DashboardLang) {
  const pair = standardSubjects.find(candidate => candidate.some(value => value === subject));
  return pair ? pair[lang === "en" ? 1 : 0] : subject;
}
