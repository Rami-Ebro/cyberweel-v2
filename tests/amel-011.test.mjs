import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server.js";

const src = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = src("src/app/admin/referrals/page.tsx");
const routeSource = src("src/app/api/admin/referrals/route.ts");
function fixture(access = { isOwner: true, permissions: [] }) {
  const reads = [];
  const mod = { exports: {} };
  const mocks = {
    "next/server": { NextRequest, NextResponse },
    "@prisma/client": { Prisma },
    "@/lib/stage-invoice-link": { lockProject: async () => assert.fail("GET never locks project") },
    "@/lib/db": { db: { partnerReferral: { findMany: async args => { reads.push(args); return []; } }, ambassador: { findMany: async () => [] } } },
    "@/lib/admin-permissions": { currentAdminAccess: async () => access },
    "@/lib/request-security": { hasTrustedOrigin: () => false, invalidOriginResponse: () => NextResponse.json({}, { status: 403 }) },
  };
  runInNewContext(ts.transpileModule(routeSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module: mod, exports: mod.exports, require(name) { assert.ok(name in mocks, name); return mocks[name]; } });
  return { reads, get: params => mod.exports.GET(new NextRequest(`https://localhost/api/admin/referrals?${new URLSearchParams(params)}`)) };
}
test("all seven referral filters restore applied values when the panel remounts", () => {
  for (const key of ["search", "status", "ambassadorId", "source", "contactMethod", "from", "to"]) {
    assert.ok(page.includes(`name="${key}" defaultValue={appliedFilters.${key}}`), key);
  }
  assert.match(page, /Object.values\(appliedFilters\).filter\(Boolean\).length/);
});
test("only a successful non-aborted response commits values and list; reset uses empty filters", () => {
  const load = page.split("async function load(")[1].split("useEffect(")[0];
  assert.ok(load.indexOf("signal.throwIfAborted()") < load.indexOf("setAppliedFilters(filters)"));
  assert.ok(load.indexOf("if (!response.ok)") < load.indexOf("setAppliedFilters(filters)"));
  assert.match(page, /function resetFilters\(\) \{\s*applyFilters\(emptyFilters\)/);
  assert.match(page, /if \(!canChangeFilters\(\)\) return/);
  assert.doesNotMatch(page, /url.searchParams.set\("(search|contactMethod)"/);
});
test("loading and failed initial request are not presented as empty results", () => {
  assert.ok(page.includes('loading ? "جارٍ تحميل الإحالات..." : loaded ?'));
  assert.match(page, /loaded && !loading && !items.length/);
  assert.match(page, /aria-busy=\{loading\}/);
});
test("all valid filters are combined and date endpoints remain inclusive", async () => {
  const f = fixture({ isOwner: false, permissions: ["referrals"] });
  const response = await f.get({ status: "INTERESTED", ambassadorId: "qa1", source: "DIRECT", search: "QA", contactMethod: "email", from: "2026-12-01", to: "2026-12-25" });
  assert.equal(response.status, 200);
  const where = f.reads[0].where;
  assert.equal(where.status, "INTERESTED");
  assert.equal(where.ambassadorId, "qa1");
  assert.equal(where.source.contains, "DIRECT");
  assert.equal(where.contactMethod.contains, "email");
  assert.equal(where.OR[0].name.contains, "QA");
  assert.equal(where.createdAt.gte.toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(where.createdAt.lte.toISOString(), "2026-12-25T23:59:59.999Z");
});
for (const filter of [{ status: "WRONG" }, { from: "garbage" }, { from: "2026-02-30" }, { from: "2026-12-26", to: "2026-12-01" }, { to: "2026-13-01" }]) {
  test(`reject invalid filter ${JSON.stringify(filter)} before querying`, async () => {
    const f = fixture();
    assert.equal((await f.get(filter)).status, 400);
    assert.equal(f.reads.length, 0);
  });
}
test("referral permissions remain enforced before applying filters", async () => {
  const f = fixture({ isOwner: false, permissions: ["clients"] });
  assert.equal((await f.get({ status: "NEW" })).status, 403);
  assert.equal(f.reads.length, 0);
});
