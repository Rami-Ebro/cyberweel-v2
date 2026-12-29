import { adminPermissionError } from "@/lib/admin-permission-message";
import { validatePhone, PHONE_ERROR_AR } from "@/lib/partner-contact";
import { MAX_ACCOUNT_PASSWORD_LENGTH, requireCurrentPasswordForSensitiveAccountChange } from "@/lib/account-security";
import { currentAdminAccess, currentAdminAccount } from "@/lib/admin-permissions";
import { AdminUserProfileError, validatedAdminUserProfile } from "@/lib/admin-user-profile";
import { db } from "@/lib/db";
import { hashPassword, normalizeEmail, PARTNER_SESSION_COOKIE, partnerSessionCookieOptions, readPartnerSession } from "@/lib/partner-auth";
import { hasTrustedOrigin } from "@/lib/request-security";
import { NextRequest, NextResponse } from "next/server";

async function currentAdmin(request: NextRequest) {
  const session = await readPartnerSession(request.cookies.get(PARTNER_SESSION_COOKIE)?.value);
  if (!session) return null;
  return db.user.findFirst({
    where: { id: session.userId, role: "ADMIN" },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      passwordHash: true,
      createdAt: true,
      adminProfile: { select: { isOwner: true } },
    },
  });
}

export async function GET(request: NextRequest) {
  const admin = await currentAdminAccount(request);
  if (!admin) return NextResponse.json(adminPermissionError(request, "forbidden", "UNAUTHORIZED"), { status: 401 });
  return NextResponse.json({
    admin: {
      id: admin.userId,
      name: admin.name,
      email: admin.email,
      phone: admin.phone,
      createdAt: admin.createdAt,
      isOwner: admin.isOwner,
      permissions: admin.permissions,
    },
  });
}

export async function PATCH(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return NextResponse.json(adminPermissionError(request, "origin", "INVALID_ORIGIN"), { status: 403 });

  const [admin, access] = await Promise.all([currentAdmin(request), currentAdminAccess(request)]);
  if (!admin || !access) return NextResponse.json(adminPermissionError(request, "forbidden", "UNAUTHORIZED"), { status: 401 });

  const body = await request.json().catch(() => null);
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
  const requestedEmail = typeof body?.email === "string" ? normalizeEmail(body.email) : admin.email;
  const parsedPhone = validatePhone(body?.phone, { previous: admin.phone });
  if (!parsedPhone.ok) return NextResponse.json({ error: PHONE_ERROR_AR, code: "INVALID_PHONE" }, { status: 400 });
  const requestedPhone = parsedPhone.phone;

  if (newPassword && (newPassword.length < 8 || newPassword.length > MAX_ACCOUNT_PASSWORD_LENGTH)) {
    return NextResponse.json({ error: "كلمة المرور الجديدة يجب أن تكون بين 8 و256 حرفًا" }, { status: 400 });
  }

  const identityChanged = requestedEmail !== admin.email || requestedPhone !== admin.phone;
  if (identityChanged || newPassword) {
    const reauthResponse = await requireCurrentPasswordForSensitiveAccountChange({
      request,
      userId: admin.id,
      passwordHash: admin.passwordHash,
      currentPassword,
    });
    if (reauthResponse) return reauthResponse;
  }

  try {
    const profile = await validatedAdminUserProfile({
      userId: admin.id,
      name: body?.name ?? admin.name,
      email: requestedEmail,
      phone: requestedPhone,
    });
    const updated = await db.user.update({
      where: { id: admin.id },
      data: {
        ...profile,
        ...(newPassword ? { passwordHash: hashPassword(newPassword) } : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        createdAt: true,
        adminProfile: { select: { isOwner: true } },
      },
    });
    const response = NextResponse.json({
      reauthenticate: Boolean(newPassword),
      admin: {
        id: updated.id,
        name: updated.name,
        email: updated.email,
        phone: updated.phone,
        createdAt: updated.createdAt,
        isOwner: access.isOwner,
        permissions: access.permissions,
      },
    });
    if (newPassword) response.cookies.set(PARTNER_SESSION_COOKIE, "", { ...partnerSessionCookieOptions(), maxAge: 0 });
    return response;
  } catch (error) {
    if (error instanceof AdminUserProfileError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "تعذر حفظ بيانات الحساب" }, { status: 409 });
  }
}
