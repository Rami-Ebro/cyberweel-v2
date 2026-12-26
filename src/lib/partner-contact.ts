export const PHONE_ERROR_AR = "أدخل رقم هاتف صحيحًا من 8 أرقام على الأقل دون حروف.";
export const PHONE_ERROR_EN = "Enter a valid phone number with at least 8 digits and no letters.";

export function partnerPhoneDigits(input: string) {
  return input.trim().replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) % 16));
}

type PhoneResult = { ok: true; phone: string | null } | { ok: false; code: "INVALID_PHONE" };

/** Validate raw input before removing separators. An unchanged stored value is
 * preserved byte-for-byte; callers must derive previous from the database. */
export function validatePhone(input: unknown, options: { required?: boolean; previous?: string | null } = {}): PhoneResult {
  if (input !== undefined && input !== null && typeof input !== "string") return { ok: false, code: "INVALID_PHONE" };
  const raw = typeof input === "string" ? input : "";
  if (options.previous !== undefined && input === undefined && !options.required) return { ok: true, phone: options.previous };
  if (typeof options.previous === "string" && options.previous.length > 0 && raw === options.previous) {
    return { ok: true, phone: options.previous };
  }
  const value = partnerPhoneDigits(raw);
  if (!value) return options.required ? { ok: false, code: "INVALID_PHONE" } : { ok: true, phone: null };
  if (value.length > 40 || !/^\+?[\d ().-]+$/.test(value)) return { ok: false, code: "INVALID_PHONE" };
  const digits = value.replace(/\D/g, "");
  if (digits.length < 8) return { ok: false, code: "INVALID_PHONE" };
  return { ok: true, phone: (value.startsWith("+") ? "+" : "") + digits };
}

export function partnerContactError(name: string, email: string, phone: string) {
  if (!name.trim() || name.trim().length > 120) return "name";
  if (email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "email";
  if (!validatePhone(phone, { required: true }).ok) return "phone";
  return null;
}
