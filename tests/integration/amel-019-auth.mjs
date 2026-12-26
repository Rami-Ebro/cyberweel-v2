import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { createHash, randomBytes, scryptSync } from "node:crypto";

assert.equal(process.env.DATABASE_URL, "postgresql://qa019@127.0.0.1:55419/qa019?schema=public", "refusing non-isolated database");
const db = new PrismaClient();
const url = "http://127.0.0.1:3419";
const origin = "http://localhost:3419";
const prefix = "amel019-auth-" + randomBytes(6).toString("hex");
const pw = "Amel019-auth-QA!42", pw2 = "Amel019-auth-changed-QA!42";
const hashPassword = password => {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + scryptSync(password, salt, 64).toString("hex");
};
const fingerprint = v => createHash("sha256").update(v).digest("hex");
const ids = [];
let count = 0;
const pass = label => { console.log("PASS | " + label); count++; };
const req = async (path, body, cookie, method = "POST", customOrigin = origin) => {
  const headers = { origin: customOrigin, "content-type": "application/json", "x-forwarded-for": "192.0.2.119", "x-vercel-forwarded-for": "192.0.2.119" };
  if (cookie) headers.cookie = cookie;
  const r = await fetch(url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  return { status: r.status, data: await r.json(), cookie: r.headers.get("set-cookie")?.split(";")[0] };
};
const get = (path, cookie) => req(path, undefined, cookie, "GET");
const login = async (email, password = pw, remember = true) => {
  const result = await req("/api/partner/login", { identifier: email, password, remember });
  assert.equal(result.status, 200, JSON.stringify(result.data)); assert.match(result.cookie, /^cyberweel_partner_session=[0-9a-f]{64}$/);
  return result.cookie;
};
const session = async cookie => (await get("/api/account/session", cookie)).data.authenticated;
const profile = { capability: "AMBASSADOR", age: 31, phone: "+12025550101", country: "QA", contactMethod: "Email", payoutMethod: "OTHER", payoutDetails: "Synthetic destination only" };
const resetToken = async userId => {
  const token = randomBytes(32).toString("hex");
  await db.passwordResetToken.create({ data: { userId, tokenHash: fingerprint(token), expiresAt: new Date(Date.now() + 60_000) } });
  return token;
};
try {
  const info = await db.$queryRaw`SELECT current_database() AS db, inet_server_port() AS port`;
  assert.equal(info[0].db, "qa019"); assert.equal(info[0].port, 55419);
  const ambassador = await db.user.create({ data: {
    name: prefix, email: prefix + "@example.invalid", role: "AMBASSADOR", phone: profile.phone, passwordHash: hashPassword(pw),
    ambassador: { create: { status: "ACTIVE" } },
  }, include: { ambassador: true } }); ids.push(ambassador.id);
  const a = await login(ambassador.email), b = await login(ambassador.email);
  assert.equal(await session(a), true); assert.equal(await session(b), true);
  const raw = a.split("=")[1];
  const stored = await db.authSession.findUnique({ where: { tokenHash: fingerprint(raw) } });
  assert.equal(stored.userId, ambassador.id); assert.notEqual(stored.passwordBinding, ambassador.passwordHash); assert.notEqual(stored.tokenHash, raw);
  assert.equal(await session("cyberweel_partner_session=" + raw.slice(0,63) + (raw[63] === "a" ? "b" : "a")), false);
  assert.equal(await session("cyberweel_partner_session=eyJ1c2VySWQiOiJhIn0.fake.signature"), false);
  pass("registered opaque tokens, no raw bearer/hash in session row, tampered and legacy rejected");
  assert.equal((await req("/api/profile", profile, a)).status, 200); pass("first onboarding remains possible without password confirmation");
  assert.equal((await req("/api/profile", { ...profile, country: "QA changed" }, a)).status, 200); pass("ordinary completed-profile edit remains possible");
  const changed = { ...profile, country: "QA changed", phone: "+12025550102", payoutDetails: "Another synthetic destination" };
  for(const payload of [changed, { ...changed, currentPassword: "wrong-password" }]) assert.equal((await req("/api/profile", payload, a)).status, 400);
  let persisted = await db.user.findUnique({ where: { id: ambassador.id }, include: { ambassador: true } });
  assert.equal(persisted.phone, profile.phone); assert.equal(persisted.ambassador.payoutDetails, profile.payoutDetails);
  pass("changed phone and payout rejected with missing or wrong current password and no writes");
  assert.equal((await req("/api/profile", { ...changed, currentPassword: pw }, a)).status, 200);
  persisted = await db.user.findUnique({ where: { id: ambassador.id }, include: { ambassador: true } });
  assert.equal(persisted.phone, changed.phone); assert.equal(persisted.ambassador.payoutDetails, changed.payoutDetails);
  assert.equal(persisted.ambassador.phone, changed.phone); pass("reauthenticated change succeeds, role/account phone synchronized");
  await db.user.update({ where: { id: ambassador.id }, data: { isActive: false } });
  assert.equal((await get("/api/profile?capability=AMBASSADOR", a)).status, 401);
  assert.equal(await session(a), false); pass("inactive profile and session denied");
  await db.user.update({ where: { id: ambassador.id }, data: { isActive: true } });
  assert.equal(await session(a), false);assert.equal(await session(b), false); pass("reactivation cannot revive old cookies");
  const logoutA = await login(ambassador.email), logoutB = await login(ambassador.email);
  assert.equal((await req("/api/partner/logout", {}, logoutA, "POST", "https://untrusted.invalid")).status, 403);
  assert.equal(await session(logoutA), true); pass("cross-origin logout rejected");
  assert.equal((await req("/api/partner/logout", {}, logoutA)).status, 200);
  assert.equal(await session(logoutA), false); assert.equal(await session(logoutB), true);
  assert.equal(await db.authSession.findUnique({ where: { tokenHash: fingerprint(raw) } }), null);
  pass("logout revokes copied token server-side, other device remains active");
  const c = await login(ambassador.email);
  const edit = await req("/api/account/settings", { name: prefix, email: ambassador.email, phone: changed.phone, currentPassword: pw, newPassword: pw2 }, logoutB, "PATCH");
  assert.equal(edit.status, 200); assert.equal(edit.data.reauthenticate, true);
  assert.equal(await session(logoutB), false); assert.equal(await session(c), false);
  pass("self password change invalidates all pre-change sessions");
  const d = await login(ambassador.email, pw2);
  const token = await resetToken(ambassador.id);
  const results = await Promise.all([req("/api/partner/reset-password", { token, password: pw }), req("/api/partner/reset-password", { token, password: pw })]);
  assert.deepEqual(results.map(x=>x.status).sort(), [200,400]); assert.equal(await session(d), false);
  pass("concurrent same-token reset has one winner and invalidates pre-reset session");
  const e = await login(ambassador.email);
  const t1 = await resetToken(ambassador.id), t2 = await resetToken(ambassador.id);
  const second = await Promise.all([req("/api/partner/reset-password", { token:t1, password:pw2 }), req("/api/partner/reset-password", { token:t2, password:pw2 })]);
  assert.deepEqual(second.map(x=>x.status).sort(), [200,400]); assert.equal(await session(e), false);
  pass("concurrent different-token resets for one user serialize and invalidate all outstanding links");
  const f = await login(ambassador.email,pw2);
  await db.authSession.update({where:{tokenHash:fingerprint(f.split("=")[1])},data:{expiresAt:new Date(Date.now()-1000)}});
  assert.equal(await session(f), false);pass("expired remembered session denied");
  console.log("AUTH INTEGRATION PASSED:", count);
} finally {
  if(ids.length) await db.user.deleteMany({ where: { id: { in: ids }, email:{ startsWith:prefix } } });
  await db.$disconnect();
}
