import { db } from "@/lib/db";
import { fingerprint, hashPassword } from "@/lib/partner-auth";
import {
  consumeRateLimit,
  hasTrustedOrigin,
  invalidOriginResponse,
  rateLimitResponse,
} from "@/lib/request-security";
import { NextRequest, NextResponse } from "next/server";
import { canUsePasswordAccess } from "@/lib/password-access";

export async function POST(request: NextRequest) {
  if (!hasTrustedOrigin(request)) return invalidOriginResponse();
  const rateLimit = await consumeRateLimit(request, {
    action: "password-reset-submit",
    limit: 10,
    windowMs: 60 * 60 * 1000,
  });
  if (!rateLimit.allowed) return rateLimitResponse(rateLimit);

  const body = await request.json().catch(() => null);
  const token = typeof body?.token === "string" ? body.token : "";
  const password = typeof body?.password === "string" ? body.password : "";

  if (token.length < 32 || token.length > 256 || password.length < 8 || password.length > 256) {
    return NextResponse.json({ error: "الرابط غير صالح أو كلمة المرور قصيرة" }, { status: 400 });
  }

  const resetToken = await db.passwordResetToken.findUnique({
    where: { tokenHash: fingerprint(token) },
    include: { user: { select: { id: true, role: true } } },
  });

  if (
    !resetToken ||
    resetToken.usedAt ||
    resetToken.expiresAt <= new Date() ||
    !canUsePasswordAccess(resetToken.user.role)
  ) {
    return NextResponse.json({ error: "الرابط منتهي أو تم استخدامه مسبقًا" }, { status: 400 });
  }

  const passwordHash = hashPassword(password);
  const reset = await db.$transaction(async (tx) => {
    // Serialize all outstanding reset tokens for the same user. The conditional
    // claim is re-evaluated after the lock, including concurrent requests.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${resetToken.userId} FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: resetToken.userId }, select: { role: true } });
    if (!user || !canUsePasswordAccess(user.role)) return false;
    const now = new Date();
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: resetToken.id, userId: resetToken.userId, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) return false;
    await tx.user.update({ where: { id: resetToken.userId }, data: { passwordHash } });
    await tx.passwordResetToken.updateMany({
      where: { userId: resetToken.userId, id: { not: resetToken.id }, usedAt: null },
      data: { usedAt: now },
    });
    // Password binding invalidates all prior sessions even if a concurrent
    // login inserts one using the previous credential snapshot.
    await tx.authSession.deleteMany({ where: { userId: resetToken.userId } });
    return true;
  });
  if (!reset) return NextResponse.json({ error: "الرابط منتهي أو تم استخدامه مسبقًا" }, { status: 400 });

  return NextResponse.json({ ok: true });
}
