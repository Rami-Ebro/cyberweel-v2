import { adminPermissionError } from "@/lib/admin-permission-message";
import { validatePhone, PHONE_ERROR_AR } from "@/lib/partner-contact";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ADMIN_PERMISSIONS, currentAdminAccess } from "@/lib/admin-permissions";
import { hashPassword, normalizeEmail, phoneIdentityCandidates } from "@/lib/partner-auth";
import { AdminUserProfileError, validatedAdminUserProfile } from "@/lib/admin-user-profile";
import { writeAdminAudit } from "@/lib/admin-audit";

async function requireOwner(request: NextRequest) {
  const access = await currentAdminAccess(request);
  return access?.isOwner ? access : null;
}

function validPermissions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item) => typeof item === "string" && ADMIN_PERMISSIONS.includes(item as (typeof ADMIN_PERMISSIONS)[number]),
  ) as string[];
}

export async function GET(request: NextRequest) {
  const owner = await requireOwner(request);
  if (!owner) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });

  const members = await db.user.findMany({
    where: { role: "ADMIN" },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      createdAt: true,
      adminProfile: { select: { isOwner: true, isActive: true, permissions: true, lastLoginAt: true } },
    },
  });

  return NextResponse.json({ members, permissions: ADMIN_PERMISSIONS, currentUserId: owner.userId });
}

export async function POST(request: NextRequest) {
  const owner = await requireOwner(request);
  if (!owner) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const identifier = typeof body?.identifier === "string" ? body.identifier.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const permissions = validPermissions(body?.permissions);

  if (name.length < 2 || !identifier || password.length < 8) {
    return NextResponse.json({ error: "الاسم وبيانات الدخول وكلمة مرور من 8 أحرف مطلوبة" }, { status: 400 });
  }

  const isEmail = identifier.includes("@");
  const parsedPhone = validatePhone(isEmail ? null : identifier, { required: !isEmail });
  if (!parsedPhone.ok) return NextResponse.json({ error: PHONE_ERROR_AR, code: "INVALID_PHONE" }, { status: 400 });
  const phone = parsedPhone.phone;
  const email = isEmail ? normalizeEmail(identifier) : `${(phone || "").replace("+", "")}@phone.cyberweel.local`;

  const exists = await db.user.findFirst({ where: { OR: [{ email }, ...(phone ? [{ phone: { in: phoneIdentityCandidates(phone) } }] : [])] }, select: { id: true } });
  if (exists) return NextResponse.json({ error: "البريد أو رقم واتساب مستخدم مسبقًا" }, { status: 409 });

  const member = await db.$transaction(async (tx) => { const created = await tx.user.create({ data: {
      name,
      email,
      phone,
      passwordHash: hashPassword(password),
      role: "ADMIN",
      adminProfile: { create: { isOwner: false, isActive: true, permissions } },
    },
    select: { id: true, name: true, email: true, phone: true, adminProfile: true } }); await writeAdminAudit(tx, { actorId: owner.userId, action: "ADMIN_MEMBER_CREATED", category: "POSITIVE", entityType: "ADMIN_USER", entityId: created.id, entityLabel: created.name || created.email, after: { name: created.name, email: created.email, phone: created.phone, permissions } }); return created; });

  return NextResponse.json({ member }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const owner = await requireOwner(request);
  if (!owner) return NextResponse.json(adminPermissionError(request, "forbidden", "FORBIDDEN"), { status: 403 });

  const body = await request.json().catch(() => null);
  const userId = typeof body?.userId === "string" ? body.userId : "";
  if (!userId || userId === owner.userId) return NextResponse.json({ error: "لا يمكن تعديل حساب المالك الرئيسي هنا" }, { status: 400 });

  const target = await db.user.findFirst({
    where: { id: userId, role: "ADMIN" },
    select: { id: true, name: true, email: true, phone: true, adminProfile: { select: { isOwner: true, isActive: true, permissions: true } } },
  });
  if (!target) return NextResponse.json({ error: "حساب الإدارة غير موجود" }, { status: 404 });
  if (target.adminProfile?.isOwner) {
    return NextResponse.json({ error: "لا يمكن تعديل حساب مالك آخر" }, { status: 400 });
  }

  const permissions = Array.isArray(body?.permissions) ? validPermissions(body.permissions) : undefined;
  const isActive = typeof body?.isActive === "boolean" ? body.isActive : undefined;
  const password = typeof body?.password === "string" ? body.password : "";

  if (password && password.length < 8) return NextResponse.json({ error: "كلمة المرور يجب أن تكون 8 أحرف على الأقل" }, { status: 400 });

  let profile: { name: string; email: string; phone: string | null } | undefined;
  if (body?.profile === true) {
    try {
      profile = await validatedAdminUserProfile({ userId, name: body?.name, email: body?.email, phone: body?.phone });
    } catch (error) {
      if (error instanceof AdminUserProfileError) return NextResponse.json({ error: error.message }, { status: error.status });
      throw error;
    }
  }

  const updated = await db.$transaction(async (tx) => { const member = await tx.user.update({ where: { id: userId }, data: {
      ...(profile || {}),
      ...(password ? { passwordHash: hashPassword(password) } : {}),
      adminProfile: {
        upsert: {
          create: { permissions: permissions || [], isActive: isActive ?? true },
          update: {
            ...(permissions ? { permissions } : {}),
            ...(isActive !== undefined ? { isActive } : {}),
          },
        },
      },
    },
    select: { id: true, name: true, email: true, phone: true, adminProfile: true } });
    const removedPermissions = (target.adminProfile?.permissions || []).filter((permission) => !(permissions || target.adminProfile?.permissions || []).includes(permission));
    const sensitive = isActive === false || removedPermissions.length > 0;
    await writeAdminAudit(tx, { actorId: owner.userId, action: removedPermissions.length ? "ADMIN_PERMISSIONS_UPDATED" : isActive === false ? "ADMIN_ACCOUNT_SUSPENDED" : isActive === true ? "ADMIN_ACCOUNT_ACTIVATED" : "ADMIN_PROFILE_UPDATED", category: sensitive ? "SENSITIVE" : isActive === true ? "POSITIVE" : "NORMAL", entityType: "ADMIN_USER", entityId: userId, entityLabel: member.name || member.email, before: { name: target.name, email: target.email, phone: target.phone, isActive: target.adminProfile?.isActive, permissions: target.adminProfile?.permissions }, after: { name: member.name, email: member.email, phone: member.phone, isActive: member.adminProfile?.isActive, permissions: member.adminProfile?.permissions } }); return member; });

  return NextResponse.json({ member: updated });
}
