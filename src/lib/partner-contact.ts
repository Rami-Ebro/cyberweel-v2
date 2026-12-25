export function partnerPhoneDigits(input: string) {
  return input.trim().replace(/[٠-٩۰-۹]/g, digit => String(digit.charCodeAt(0) % 16));
}

export function partnerContactError(name: string, email: string, phone: string) {
  if (!name.trim() || name.trim().length > 120) return "name";
  if (email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "email";
  const value = partnerPhoneDigits(phone);
  if (value.length > 40 || !/^\+?[\d ().-]+$/.test(value) || value.replace(/\D/g, "").length < 8) return "phone";
  return null;
}
