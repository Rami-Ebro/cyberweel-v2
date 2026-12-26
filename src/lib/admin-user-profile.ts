import { validatePhone, PHONE_ERROR_AR } from "@/lib/partner-contact";
import { db } from "@/lib/db";
import { normalizeEmail, phoneIdentityCandidates } from "@/lib/partner-auth";
import { findNameConflict, normalizeDisplayName } from "@/lib/user-identity";

export class AdminUserProfileError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export async function validatedAdminUserProfile(input: {
  userId: string;
  name: unknown;
  email: unknown;
  phone: unknown;
  rolePhone?: string | null;
}) {
  const name = typeof input.name === "string" ? normalizeDisplayName(input.name) : "";
  const email = typeof input.email === "string" ? normalizeEmail(input.email) : "";
  const current = await db.user.findUnique({ where: { id: input.userId }, select: { phone: true } });
  if (!current) throw new AdminUserProfileError("الحساب غير موجود", 404);
  const unchangedRolePhone = !current.phone && typeof input.rolePhone === "string" && input.rolePhone.length > 0 && input.phone === input.rolePhone;
  const parsedPhone = validatePhone(unchangedRolePhone ? undefined : input.phone, { previous: current.phone });
  if (!parsedPhone.ok) throw new AdminUserProfileError(PHONE_ERROR_AR);
  const phone = parsedPhone.phone;

  if (name.length < 2) throw new AdminUserProfileError("الاسم مطلوب (حرفان على الأقل)");
  if (!email.includes("@") || email.length > 254) throw new AdminUserProfileError("البريد الإلكتروني غير صالح");

  const [nameConflict, emailOwner, phoneOwner] = await Promise.all([
    findNameConflict(name, input.userId),
    db.user.findFirst({ where: { email, id: { not: input.userId } }, select: { id: true } }),
    phone && phone !== current.phone ? db.user.findFirst({ where: { phone: { in: phoneIdentityCandidates(phone) }, id: { not: input.userId } }, select: { id: true } }) : null,
  ]);

  if (nameConflict) throw new AdminUserProfileError("هذا الاسم مستخدم بالفعل، يرجى اختيار اسم آخر.", 409);
  if (emailOwner) throw new AdminUserProfileError("البريد الإلكتروني مستخدم في حساب آخر.", 409);
  if (phoneOwner) throw new AdminUserProfileError("رقم الهاتف مستخدم في حساب آخر.", 409);

  return { name, email, phone: phone || null };
}
