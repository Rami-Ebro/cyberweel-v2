/** Localize denial text without changing authorization, status, or legacy machine codes.
 * The site's explicit language cookie is the only locale input; Arabic is the default.
 */
const permissionMessages = {
  forbidden: { ar: "غير مصرح", en: "Unauthorized" },
  action: { ar: "لا تملك صلاحية تنفيذ هذه العملية.", en: "You do not have permission to perform this action." },
  signin: { ar: "يرجى تسجيل الدخول للمتابعة.", en: "Sign in to continue." },
  projects: { ar: "لا تملك صلاحية إدارة المشاريع", en: "You do not have permission to manage projects." },
  partners: { ar: "لا تملك صلاحية إدارة الشركاء", en: "You do not have permission to manage partners." },
  partnerApplications: { ar: "لا تملك صلاحية إدارة طلبات الشركاء", en: "You do not have permission to manage partner applications." },
  clients: { ar: "لا تملك صلاحية إدارة العملاء", en: "You do not have permission to manage clients." },
  invoices: { ar: "لا تملك صلاحية إدارة الفواتير", en: "You do not have permission to manage invoices." },
  referrals: { ar: "لا تملك هذه الصلاحية", en: "You do not have permission to perform this action." },
  unavailableClient: { ar: "غير مصرح أو العميل غير موجود", en: "You are not authorized, or the client was not found." },
  unavailableAccount: { ar: "الحساب غير متاح", en: "This account is unavailable." },
  origin: { ar: "طلب غير صالح", en: "The request is invalid." },
  notFound: { ar: "غير موجود", en: "Not Found" },
} as const;

type PermissionMessage = keyof typeof permissionMessages;
type PermissionCode = "FORBIDDEN" | "UNAUTHORIZED" | "INVALID_ORIGIN" | "NOT_FOUND";
type LocaleRequest = { cookies: { get(name: string): { value: string } | undefined } };

export function adminPermissionError(
  request: LocaleRequest,
  kind: PermissionMessage,
  code: PermissionCode = "FORBIDDEN",
  preserveLegacyCode = false,
) {
  const language = request.cookies.get("cyberweel-lang")?.value === "en" ? "en" : "ar";
  const message = permissionMessages[kind][language];
  return { error: preserveLegacyCode ? code : message, code, message };
}

/** Keep known server-localized English messages instead of replacing them with a generic fallback. */
export function isEnglishAdminPermissionMessage(value: string) {
  return Object.values(permissionMessages).some(pair => pair.en === value);
}
