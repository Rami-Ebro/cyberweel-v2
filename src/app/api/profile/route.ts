import { requireCurrentPasswordForSensitiveAccountChange } from "@/lib/account-security";
import { validatePhone } from "@/lib/partner-contact";
import { db } from "@/lib/db";
import { PARTNER_SESSION_COOKIE, phoneIdentityCandidates, readPartnerSession } from "@/lib/partner-auth";
import { hasTrustedOrigin, invalidOriginResponse } from "@/lib/request-security";
import { NextRequest, NextResponse } from "next/server";

function value(input: unknown, max = 1000) {
  return typeof input === "string" ? input.trim().slice(0, max) : "";
}

export async function GET(request: NextRequest) {
  const session = await readPartnerSession(request.cookies.get(PARTNER_SESSION_COOKIE)?.value);
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const user = await db.user.findUnique({
    where: { id: session.userId },
    select: {
      email: true,
      phone: true,
      role: true,
      isActive: true,
      partner: {
        select: {
          status: true,
          profileCompletedAt: true,
          age: true,
          educationLevel: true,
          educationSpecialty: true,
          phone: true,
          specialty: true,
          experience: true,
          availability: true,
          portfolioUrl: true,
        },
      },
      ambassador: {
        select: {
          id: true,
          status: true,
          profileCompletedAt: true,
          age: true,
          phone: true,
          country: true,
          contactMethod: true,
          payoutMethod: true,
          payoutDetails: true,
        },
      },
    },
  });
  if (!user?.isActive) {
    return NextResponse.json({ error: "INVALID_ROLE" }, { status: 403 });
  }

  const requested = request.nextUrl.searchParams.get("capability");
  const role =
    requested === "PARTNER" && user.partner?.status === "ACTIVE"
      ? "PARTNER"
      : requested === "AMBASSADOR" && user.ambassador?.status === "ACTIVE"
        ? "AMBASSADOR"
        : user.role === "PARTNER" && user.partner?.status === "ACTIVE"
          ? "PARTNER"
          : user.role === "AMBASSADOR" && user.ambassador?.status === "ACTIVE"
            ? "AMBASSADOR"
            : user.partner?.status === "ACTIVE"
              ? "PARTNER"
              : user.ambassador?.status === "ACTIVE"
                ? "AMBASSADOR"
                : null;

  if (!role) return NextResponse.json({ error: "INVALID_ROLE" }, { status: 403 });

  return NextResponse.json({
    role,
    accountEmail: user.email,
    profile: role === "AMBASSADOR"
      ? { ...user.ambassador, phone: user.phone || user.ambassador?.phone || null }
      : user.partner,
  });
}

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return invalidOriginResponse();

  const session = await readPartnerSession(request.cookies.get(PARTNER_SESSION_COOKIE)?.value);
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const user = await db.user.findUnique({
    where: { id: session.userId },
    include: { partner: true, ambassador: true },
  });
  if (!user?.isActive) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const requested = body?.capability;
  const capability =
    requested === "PARTNER" && user.partner?.status === "ACTIVE"
      ? "PARTNER"
      : requested === "AMBASSADOR" && user.ambassador?.status === "ACTIVE"
        ? "AMBASSADOR"
        : user.role === "PARTNER" && user.partner?.status === "ACTIVE"
          ? "PARTNER"
          : user.role === "AMBASSADOR" && user.ambassador?.status === "ACTIVE"
            ? "AMBASSADOR"
            : null;

  if (capability === "PARTNER" && user.partner) {
    const age = Number(body?.age);
    const selectedEducationLevel = value(body?.educationLevel, 120);
    const educationLevel = selectedEducationLevel === "أخرى" ? value(body?.educationLevelOther, 120) : selectedEducationLevel;
    const educationSpecialty = value(body?.educationSpecialty, 160);
    const specialty = value(body?.specialty);
    const experience = value(body?.experience, 5000);
    const availability = value(body?.availability);
    const parsedPhone = validatePhone(body?.phone, { required: true, previous: user.partner.phone });
    if (!parsedPhone.ok) return NextResponse.json({ error: "INVALID_PHONE" }, { status: 400 });
    const phone = parsedPhone.phone;
    if (!Number.isInteger(age) || age < 1 || age > 120 || !educationLevel || !specialty || !experience || !availability || !phone) {
      return NextResponse.json({ error: "REQUIRED_FIELDS" }, { status: 400 });
    }
    await db.partner.update({
      where: { id: user.partner.id },
      data: {
        age,
        educationLevel,
        educationSpecialty: educationSpecialty || null,
        specialty,
        experience,
        availability,
        phone,
        portfolioUrl: value(body?.portfolioUrl, 500) || null,
        profileCompletedAt: new Date(),
      },
    });
    return NextResponse.json({ ok: true, redirectTo: "/partner/dashboard" });
  }

  if (capability === "AMBASSADOR" && user.ambassador) {
    // Reauthenticate before taking the user-row lock; the rate limiter uses a
    // separate database operation and must not wait on a held connection.
    const initialPhone = user.phone || user.ambassador.phone;
    const initialParsedPhone = validatePhone(body?.phone, { required: true, previous: initialPhone });
    if (!initialParsedPhone.ok) return NextResponse.json({ error: "INVALID_PHONE" }, { status: 400 });
    const initialSensitive = initialParsedPhone.phone !== initialPhone ||
      value(body?.payoutMethod) !== user.ambassador.payoutMethod ||
      value(body?.payoutDetails, 2000) !== user.ambassador.payoutDetails;
    const reauthenticated = Boolean(user.ambassador.profileCompletedAt && initialSensitive);
    const reauthError = "أدخل كلمة المرور الحالية الصحيحة لتغيير رقم الهاتف أو بيانات استلام المكافآت.";
    if (reauthenticated) {
      const reauth = await requireCurrentPasswordForSensitiveAccountChange({
        request, userId: user.id, passwordHash: user.passwordHash,
        currentPassword: typeof body?.currentPassword === "string" ? body.currentPassword : "",
        errorMessage: reauthError,
      });
      if (reauth) return reauth;
    }
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
      const current = await tx.user.findUnique({ where: { id: user.id }, include: { ambassador: true } });
      if (!current?.isActive || current.passwordHash !== user.passwordHash || current.ambassador?.status !== "ACTIVE") return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
      const age = body?.age === undefined && current.ambassador.profileCompletedAt ? current.ambassador.age : Number(body?.age);
      const priorPhone = current.phone || current.ambassador.phone;
      const parsedPhone = validatePhone(body?.phone, { required: true, previous: priorPhone });
      if (!parsedPhone.ok) return NextResponse.json({ error: "INVALID_PHONE" }, { status: 400 });
      const phone = parsedPhone.phone;
      const country = value(body?.country);
      const contactMethod = value(body?.contactMethod);
      const payoutMethod = value(body?.payoutMethod);
      const payoutDetails = value(body?.payoutDetails, 2000);
      if (age === null || !Number.isInteger(age) || age < 1 || age > 120 || !phone || !country || !contactMethod || !payoutMethod || !payoutDetails) {
        return NextResponse.json({ error: "REQUIRED_FIELDS" }, { status: 400 });
      }
      if (payoutMethod === "شام كاش") {
        const shamCashAccount = payoutDetails.split(/\r?\n/).find((line) => line.startsWith("البيانات: "))?.slice("البيانات: ".length).trim() || "";
        if (!/^\d{16}$/.test(shamCashAccount)) {
          return NextResponse.json({ error: "INVALID_SHAM_CASH_ACCOUNT" }, { status: 400 });
        }
      }

      const phoneChanged = phone !== priorPhone;
      const sensitiveChange = phoneChanged || payoutMethod !== current.ambassador.payoutMethod || payoutDetails !== current.ambassador.payoutDetails;
      // An initially incomplete profile may have been completed concurrently.
      // Fail closed if the locked snapshot now requires reauthentication.
      if (current.ambassador.profileCompletedAt && sensitiveChange && !reauthenticated) {
        return NextResponse.json({ error: reauthError }, { status: 400 });
      }
      const phoneOwner = phoneChanged ? await tx.user.findFirst({
        where: {
          id: { not: current.id },
          phone: { in: phoneIdentityCandidates(phone) },
        },
        select: { id: true },
      }) : null;
      if (phoneOwner) {
        return NextResponse.json({ error: "PHONE_EXISTS" }, { status: 409 });
      }

      if (phoneChanged) await tx.user.update({ where: { id: current.id }, data: { phone } });
      await tx.ambassador.update({
        where: { id: current.ambassador.id },
        data: {
          age,
          ...(phoneChanged ? { phone } : {}),
          country,
          contactMethod,
          payoutMethod,
          payoutDetails,
          profileCompletedAt: current.ambassador.profileCompletedAt ?? new Date(),
        },
      });
      return NextResponse.json({ ok: true, redirectTo: "/ambassador/dashboard" });
    });
  }

  return NextResponse.json({ error: "INVALID_ROLE" }, { status: 403 });
}
