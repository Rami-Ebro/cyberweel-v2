import * as permissionMessages from "../src/lib/admin-permission-message.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server.js";

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = source("src/app/admin/referrals/page.tsx");
const routeSource = source("src/app/api/admin/referrals/route.ts");
const revision = new Date("2026-12-25T00:00:00.000Z");
const baseDraft = { id: "qa-referral", expectedUpdatedAt: revision.toISOString(), status: "INTERESTED", adminDecision: "PENDING_REVIEW", adminNotes: "  QA only  ", commissionType: null, commissionAmount: null, commissionRate: null, commissionCurrency: "USD", commissionStatus: "VERIFYING" };

function fixture() {
  let row = { ...baseDraft, updatedAt: revision, status: "NEW", adminDecision: null, convertedClientId: null, convertedClient: null, clientProject: null, source: "AI_CHAT", partnerId: null, adminNotes: null };
  let writes = 0;
  const db = {
    partnerReferral: {
      findUnique: async () => row,
      update: async ({ where, data }) => {
        assert.equal(where.id, "qa-referral");
        assert.equal(where.updatedAt.toISOString(), row.updatedAt.toISOString());
        assert.ok(data.updatedAt.getTime() > row.updatedAt.getTime());
        assert.equal(Object.hasOwn(data, "convertedClientId"), false);
        writes++;
        row = { ...row, ...data };
        return row;
      },
      findMany: async () => [row],
    },
    ambassador: { findMany: async () => [] },
    $transaction: async callback => callback(db),
  };
  const mod = { exports: {} };
  runInNewContext(ts.transpileModule(routeSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    module: mod, exports: mod.exports, console,
    require(name) {
      if (name === "@/lib/admin-permission-message") return permissionMessages;
      if (name === "@prisma/client") return { Prisma };
      if (name === "@/lib/stage-invoice-link") return { lockProject: async () => assert.fail("No project exists in this fixture") };
      if (name === "next/server") return { NextRequest, NextResponse };
      if (name === "@/lib/db") return { db };
      if (name === "@/lib/admin-permissions") return { currentAdminAccess: async () => ({ userId: "qa-admin", isOwner: true, permissions: [] }) };
      if (name === "@/lib/request-security") return { hasTrustedOrigin: () => true, invalidOriginResponse: () => NextResponse.json({}, { status: 403 }) };
      assert.fail(`Unexpected dependency ${name}; no client or invitation dependency is allowed`);
    },
  });
  const patch = (body) => mod.exports.PATCH(new NextRequest("http://localhost/api/admin/referrals", {
    method: "PATCH", headers: { "Content-Type": "application/json", origin: "http://localhost" }, body: JSON.stringify(body),
  }));
  const get = () => mod.exports.GET(new NextRequest("http://localhost/api/admin/referrals"));
  return { patch, get, writes: () => writes };
}

for (const decision of ["PENDING_REVIEW", "ACCEPTED"]) {
  test(`Saving interested + ${decision} persists on a fresh GET without conversion`, async () => {
    const f = fixture();
    const result = await f.patch({ ...baseDraft, adminDecision: decision });
    assert.equal(result.status, 200);
    assert.equal((await result.json()).referral.adminNotes, "QA only");
    const fresh = (await (await f.get()).json()).referrals[0];
    assert.equal(fresh.status, "INTERESTED");
    assert.equal(fresh.adminDecision, decision);
    assert.equal(fresh.convertedClientId, null);
    assert.equal(fresh.commissionStatus, "VERIFYING");
    assert.equal(f.writes(), 1);
  });
}

test("Conversion status is still rejected without an existing linked client", async () => {
  const f = fixture();
  assert.equal((await f.patch({ ...baseDraft, status: "CONVERTED", adminDecision: "ACCEPTED" })).status, 409);
  assert.equal(f.writes(), 0);
});

test("Commission remains financially gated even when referral is accepted", async () => {
  const f = fixture();
  const result = await f.patch({ ...baseDraft, adminDecision: "ACCEPTED", commissionStatus: "DUE", commissionType: "FIXED", commissionAmount: "50" });
  assert.equal(result.status, 409);
  assert.equal((await result.json()).error, "FINANCIAL_CONDITION_NOT_MET");
  assert.equal(f.writes(), 0);
});

test("UI save is always visible and independent of conversion eligibility", () => {
  const footer = page.split("<footer")[1].split("</footer>")[0];
  assert.match(footer, /disabled=\{!hasUnsavedChanges \|\| editingLocked \|\| revisionConflict\}/);
  assert.doesNotMatch(footer, /canConvert/);
  assert.match(footer, /تعديلات غير محفوظة/);
  assert.match(page, /const result = await onSave\(referral, edits\)/);
  assert.match(page, /if \(result === "saved"\) setDraftOverride\(null\)/);
  assert.match(page, /window.addEventListener\("beforeunload", warn\)/);
  assert.match(page, /if \(!canChangeFilters\(\)\) return/);
});

test("Conversion needs the persisted approved status and a separate explicit click; invite opt-in only", () => {
  assert.match(page, /const canConvert = referral.status === "INTERESTED" && referral.adminDecision === "ACCEPTED".*!hasUnsavedChanges/);
  assert.match(page, /const \[sendInvite, setSendInvite\] = useState\(false\)/);
  const conversion = page.split("async function convertToClient()")[1].split("if (collapsed)")[0];
  assert.doesNotMatch(conversion, /method: "PATCH"/);
  assert.match(conversion, /conversionInFlight.current/);
  assert.match(conversion, /referralId: referral.id, expectedUpdatedAt: referral.updatedAt, sendInvite/);
  assert.doesNotMatch(conversion, /sendInvite: true/);
  assert.match(page, /onSubmit=\{\(event\) => event.preventDefault\(\)\}/);
  assert.match(page, /type="button" onClick=\{\(\) => void convertToClient\(\)\}/);
});
