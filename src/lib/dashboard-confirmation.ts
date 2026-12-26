import { translateDashboardText } from "./dashboard-i18n";

/** Confirmation copy must follow the UI language; the decision remains the browser's normal explicit confirmation. */
export function confirmDashboardAction(message: string) {
  const lang = document.documentElement.lang === "en" ? "en" : "ar";
  return window.confirm(translateDashboardText(message, lang));
}
