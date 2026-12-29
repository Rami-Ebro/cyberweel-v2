import * as permissionMessages from "../src/lib/admin-permission-message.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server.js";

// Execute the actual route with explicit storage doubles. These tests verify
// the request contract and CAS predicates; separate real PG tests verify locks
// and concurrent database writes. No real network or credentials here.
const src = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const origin = "http://localhost";
const request = (body, method = "PATCH", path = "/api/admin/referrals", from = origin) =>
  new NextRequest(origin + path, { method, headers: { origin: from, "content-type": "application/json" }, body: JSON.stringify(body) });
function load(path, mocks) {
  const mod = { exports: {} };
  runInNewContext(ts.transpileModule(src(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    module: mod, exports: mod.exports, console, Date,
    require(name) {
      if (name === "@/lib/admin-permission-message") return permissionMessages;
      if (name === "@prisma/client") return { Prisma };
      if (name === "next/server") return { NextRequest, NextResponse };
      assert.ok(Object.hasOwn(mocks, name), name);
      return mocks[name];
    },
  });
  return mod.exports;
}
const revision = new Date("2090-01-01T00:00:00.000Z"); // deliberately ahead of clock
const refBase = {
  id: "synthetic-ref", updatedAt: revision, name: "QA", email: "qa@example.invalid",
  status: "INTERESTED", adminDecision: "ACCEPTED", adminNotes: null,
  source: "AMBASSADOR", partnerId: null, convertedClientId: null,
  commissionType: "FIXED", commissionAmount: new Prisma.Decimal(200), commissionRate: null,
  commissionBaseAmount: null, commissionCurrency: "USD", commissionStatus: "PAID",
  clientProject: { id: "synthetic-project", currency: "USD", invoices: [{ amount: new Prisma.Decimal(1000), type: "STANDARD", refunds: [] }] },
};
function fixture(overrides = {}, options = {}) {
  let row = { ...refBase, ...overrides };
  let reads = 0;
  const writes = [], locks = [], refundChecks = [];
  const db = {
    $transaction: async callback => callback(db),
    partnerReferral: {
      findUnique: async () => { reads++; return { ...row }; },
      update: async ({ where, data }) => {
        assert.equal(where.id, row.id);
        options.beforeCAS?.(row);
        if (where.updatedAt.getTime() !== row.updatedAt.getTime()) {
          throw new Prisma.PrismaClientKnownRequestError("Synthetic CAS miss", { code: "P2025", clientVersion: "test" });
        }
        assert.ok(data.updatedAt > row.updatedAt, "revision must advance even when wall-clock has not");
        writes.push({ where, data });
        row = { ...row, ...data };
        return row;
      },
    },
    invoiceRefund: { count: async args => { refundChecks.push(args); return options.refundCount ?? 0; } },
  };
  const route = load("src/app/api/admin/referrals/route.ts", {
    "@/lib/db": { db },
    "@/lib/admin-permissions": { currentAdminAccess: async () => options.access ?? { userId: "qa-admin", isOwner: true, permissions: [] } },
    "@/lib/stage-invoice-link": { lockProject: async (_tx, id) => { locks.push(id); options.duringProjectLock?.(row); } },
    "@/lib/request-security": { hasTrustedOrigin: r => r.headers.get("origin") === origin, invalidOriginResponse: () => NextResponse.json({}, { status: 403 }) },
  });
  return {
    patch: (values, expectedUpdatedAt = revision.toISOString()) => route.PATCH(request({ id: row.id, expectedUpdatedAt, ...values })),
    raw: body => route.PATCH(request(body)),
    row: () => row, writes, reads: () => reads, locks, refundChecks,
  };
}
test("missing or non-canonical revision rejected before any data access", async () => {
  const f = fixture();
  for (const body of [{ id: refBase.id, adminNotes: "draft" }, { id: refBase.id, adminNotes: "draft", expectedUpdatedAt: "2090-01-01" }, { id: refBase.id, expectedUpdatedAt: null }]) {
    const r = await f.raw(body);
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error, "INVALID_REVISION");
  }
  assert.equal(f.reads(), 0);
});
test("stale notes or legacy full snapshot cannot reverse paid settlement", async () => {
  const f = fixture({ updatedAt: new Date(revision.getTime() + 1) });
  const r = await f.patch({ adminNotes: "older note", commissionAmount: "100", commissionStatus: "DUE" });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, "EDIT_CONFLICT");
  assert.equal(f.writes.length, 0);
  assert.equal(f.row().commissionStatus, "PAID");
  assert.equal(f.row().commissionAmount.toString(), "200");
});
for (const change of [
  { commissionStatus: "DUE" }, { commissionStatus: "VERIFYING" }, { commissionStatus: "NOT_ELIGIBLE" },
  { commissionAmount: "199.99" }, { commissionBaseAmount: "150" }, { commissionType: null }, { commissionRate: "50" }, { commissionCurrency: "EUR" },
  { adminDecision: "REJECTED" }, { adminDecision: "CANCELLED" }, { adminDecision: "PENDING_REVIEW" },
]) {
  test(`fresh paid referral rejects ${JSON.stringify(change)}`, async () => {
    const f = fixture();
    const r = await f.patch(change);
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error, "PAID_COMMISSION_LOCKED");
    assert.equal(f.writes.length, 0);
  });
}
test("paid note-only edit preserves amount, status, rate, legacy base and currency even after refund; exact CAS advances revision", async () => {
  const f = fixture({ commissionType: "PERCENTAGE", commissionRate: new Prisma.Decimal(20), commissionBaseAmount: new Prisma.Decimal(1000) }, { refundCount: 1 });
  const r = await f.patch({ adminNotes: "  QA notes  " });
  assert.equal(r.status, 200);
  const write = f.writes[0];
  assert.equal(write.where.updatedAt.toISOString(), revision.toISOString());
  assert.equal(write.data.updatedAt.toISOString(), "2090-01-01T00:00:00.001Z");
  assert.deepEqual(Object.keys(write.data).sort(), ["adminNotes","updatedAt","updatedById"]);
  assert.equal(f.row().commissionAmount.toString(), "200");
  assert.equal(f.row().commissionBaseAmount.toString(), "1000");
  assert.equal(f.row().commissionStatus, "PAID");
  assert.equal(f.row().adminNotes, "QA notes");
  assert.equal(f.refundChecks.length, 0);
});
test("legacy identical paid finance fields cannot trigger recomputation on notes save", async () => {
  const f = fixture({ commissionType: "PERCENTAGE", commissionRate: new Prisma.Decimal(20), commissionBaseAmount: new Prisma.Decimal(1000),
    clientProject: { id: "synthetic-project", currency: "USD", invoices: [{ amount: new Prisma.Decimal(3000), type: "STANDARD", refunds: [] }] } });
  const r = await f.patch({ adminNotes: "safe note", commissionType: "PERCENTAGE", commissionAmount: "200.00", commissionRate: "20.00", commissionCurrency: "USD", commissionStatus: "PAID" });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(f.writes[0].data).sort(), ["adminNotes","updatedAt","updatedById"]);
  assert.equal(f.row().commissionAmount.toString(), "200");
  assert.equal(f.row().commissionBaseAmount.toString(), "1000");
});
test("fresh due settlement remains available, using project lock and immutable financial preconditions", async () => {
  const f = fixture({ commissionStatus: "DUE" });
  const r = await f.patch({ commissionStatus: "PAID" });
  assert.equal(r.status, 200);
  assert.deepEqual(f.locks, ["synthetic-project"]);
  assert.equal(f.reads(), 2);
  assert.equal(f.row().commissionStatus, "PAID");
  assert.equal(f.row().commissionAmount, "200");
});
test("re-reads after project lock and refuses stale revision or changed linkage", async () => {
  for (const duringProjectLock of [
    row => { row.updatedAt = new Date(row.updatedAt.getTime()+1); },
    row => { row.clientProject = null; },
  ]) {
    const f = fixture({ commissionStatus: "DUE" }, { duringProjectLock });
    const r = await f.patch({ commissionStatus: "PAID" });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error, "EDIT_CONFLICT");
    assert.equal(f.writes.length, 0);
  }
});
test("database CAS miss returns conflict, not an automatic retry", async () => {
  const f = fixture({ clientProject: null }, { beforeCAS: row => { row.updatedAt = new Date(row.updatedAt.getTime()+1); } });
  const r = await f.patch({ adminNotes: "draft A" });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, "EDIT_CONFLICT");
  assert.equal(f.writes.length, 0);
  assert.equal(f.row().adminNotes, null);
});
test("unauthorized client-only permission is rejected before lookup", async () => {
  const f = fixture({}, { access: { isOwner: false, permissions: ["clients"], userId: "restricted" } });
  assert.equal((await f.patch({ adminNotes: "forbidden" })).status, 403);
  assert.equal(f.reads(), 0);
});

function conversionFixture({ stale = false, loseCAS = false, referralPermission = true } = {}) {
  let referral = { ...refBase }, writes = 0, invitations = 0, txCount = 0, predicate;
  const db = {
    user: {
      findUnique: async () => null, findFirst: async () => null,
      create: async ({ data }) => ({ id: "synthetic-client", ...data }),
    },
    partnerReferral: {
      findUnique: async () => ({ ...referral }),
      updateMany: async ({ where, data }) => {
        predicate = where;
        if (loseCAS) referral = { ...referral, updatedAt: new Date(referral.updatedAt.getTime() + 1), adminDecision: "CANCELLED" };
        if (where.updatedAt.getTime() !== referral.updatedAt.getTime() || where.adminDecision !== referral.adminDecision) return { count: 0 };
        assert.deepEqual(Object.keys(data).sort(), ["adminDecision","convertedAt","convertedClientId","status","updatedAt"]);
        referral = { ...referral, ...data };
        return { count: 1 };
      },
    },
    $transaction: async callback => {
      txCount++;
      const result = await callback(db); // only committed writes count
      writes++;
      return result;
    },
  };
  if (stale) referral.updatedAt = new Date(referral.updatedAt.getTime() + 1);
  const route = load("src/app/api/admin/clients/route.ts", {
    "@/lib/db": { db },
    "@/lib/admin-permissions": { canAdmin: async (_, permission) => permission === "clients" || referralPermission },
    "@/lib/partner-contact": { validatePhone: () => ({ ok: true, phone: "" }), PHONE_ERROR_AR: "" },
    "@/lib/partner-auth": { hashPassword: () => "qa", normalizeEmail: v => v.trim().toLowerCase(), phoneIdentityCandidates: v => [v] },
    "@/lib/client-invitation": { sendClientInvitation: async () => { invitations++; return { sent: true }; } },
    "@/lib/partner-referral": {},
    "@/lib/user-identity": { findNameConflict: async () => null, normalizeDisplayName: v => v.trim(), NAME_TAKEN_MESSAGE: "" },
    "@/lib/request-security": { hasTrustedOrigin: r => r.headers.get("origin") === origin, invalidOriginResponse: () => NextResponse.json({}, { status: 403 }) },
  });
  const base = { name: "Synthetic client", email: "client@example.invalid", referralId: referral.id, expectedUpdatedAt: revision.toISOString(), sendInvite: true };
  return { post: overrides => route.POST(request({ ...base, ...overrides }, "POST", "/api/admin/clients")),
    state: () => ({ writes, invitations, txCount, predicate, referral }) };
}
test("conversion requires an exact revision and referrals permission, without changing direct client creation", async () => {
  for (const [opts, body, status] of [
    [{}, { expectedUpdatedAt: undefined }, 400],
    [{ referralPermission: false }, {}, 403],
    [{ stale: true }, {}, 409],
  ]) {
    const f = conversionFixture(opts);
    assert.equal((await f.post(body)).status, status);
    assert.equal(f.state().txCount, 0);
    assert.equal(f.state().invitations, 0);
  }
  const f = conversionFixture({ referralPermission: false });
  assert.equal((await f.post({ referralId: "", expectedUpdatedAt: undefined, sendInvite: false })).status, 201);
  assert.equal(f.state().writes, 1);
});
test("concurrent conversion CAS failure rolls back client and skips invite", async () => {
  const f = conversionFixture({ loseCAS: true });
  const r = await f.post({});
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, "EDIT_CONFLICT");
  assert.equal(f.state().writes, 0);
  assert.equal(f.state().invitations, 0);
  assert.equal(f.state().predicate.convertedClientId, null);
  assert.equal(f.state().predicate.updatedAt.toISOString(), revision.toISOString());
});
test("approved conversion CAS succeeds with monotonic revision; paid commission stays unchanged", async () => {
  const f = conversionFixture();
  const r = await f.post({ sendInvite: false });
  assert.equal(r.status, 201);
  assert.equal(f.state().referral.updatedAt.toISOString(), "2090-01-01T00:00:00.001Z");
  assert.equal(f.state().referral.commissionAmount.toString(), "200");
  assert.equal(f.state().referral.commissionStatus, "PAID");
});
test("referral conflict UI keeps drafts, performs explicit review and sends only edited fields on save", () => {
  const page = src("src/app/admin/referrals/page.tsx");
  const draftType = page.split("type ReferralDraft = {")[1].split("};")[0];
  assert.doesNotMatch(draftType, /commission/);
  assert.match(page, /expectedUpdatedAt: referral.updatedAt, \.\.\.values/);
  assert.match(page, /reportedConflict \|\| summaryUpdatedAt !== referral.updatedAt/);
  assert.match(page, /const result = await onSave\(referral, edits\)/);
  const review = page.split("async function reviewLatest()")[1].split("const owner = ")[0];
  assert.match(review, /setReviewCandidate\(await onFetchLatest\(referral.id\)\)/);
  assert.match(review, /keepEdits \? \{ \.\.\.latest, \.\.\.edits \} : latest/);
  assert.doesNotMatch(review, /onSave\(/); // explicit second save, not auto-retry
});
