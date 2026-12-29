import * as permissionMessages from "../src/lib/admin-permission-message.ts";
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
function fixture(access = { isOwner: true, permissions: [] }, data = []) {
  const reads = [];
  const mod = { exports: {} };
  const mocks = {
    "@/lib/admin-permission-message": permissionMessages,
    "next/server": { NextRequest, NextResponse },
    "@prisma/client": { Prisma },
    "@/lib/stage-invoice-link": { lockProject: async () => assert.fail("GET never locks project") },
    "@/lib/db": { db: { partnerReferral: { findMany: async args => {
      reads.push(args);
      if (!args.select) return [];
      const cursor = args.where.AND?.[1]?.OR?.[1]?.id?.lt;
      return data.filter(row => !cursor || row.id < cursor).slice(args.skip ?? 0, (args.skip ?? 0) + args.take);
    }, count: async () => data.length, findUnique: async args => { reads.push(args); return null; } }, ambassador: { findMany: async () => [] } } },
    "@/lib/admin-permissions": { currentAdminAccess: async () => access },
    "@/lib/request-security": { hasTrustedOrigin: () => false, invalidOriginResponse: () => NextResponse.json({}, { status: 403 }) },
  };
  const db = mocks["@/lib/db"].db;
  db.$transaction = async (work, options) => {
    assert.equal(options.isolationLevel, Prisma.TransactionIsolationLevel.RepeatableRead);
    return work(db);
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
  assert.ok(page.includes('loading ? tr("جارٍ تحميل الإحالات...") : loaded ?'));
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


test("summary pages traverse 1000 equal-timestamp records with stable ID order, narrow projection and no legacy cap", async () => {
  const rows = Array.from({length:1000}, (_,i)=>({id:String(999-i).padStart(4,"0"),name:"QA",status:"NEW",createdAt:"2026-12-25T00:00:00.000Z",updatedAt:"2026-12-25T00:00:00.000Z"}));
  const f = fixture({isOwner:false,permissions:["referrals"]},rows);
  const seen = [];
  let nextCursor = null;
  do {
    const response = await f.get({mode:"summary",status:"NEW",...(nextCursor ? {cursorId:nextCursor.id,cursorDate:nextCursor.createdAt} : {})});
    assert.equal(response.status,200);
    const page = await response.json();
    assert.equal(page.total,1000);
    assert.ok(page.referrals.length<=15);
    seen.push(...page.referrals.map(row=>row.id));
    nextCursor=page.nextCursor;
  } while(nextCursor);
  assert.deepEqual(seen,rows.map(row=>row.id));
  for (const read of f.reads) {
    assert.equal(read.take,16);
    assert.deepEqual(JSON.parse(JSON.stringify(read.orderBy)),[{createdAt:"desc"},{id:"desc"}]);
    assert.equal(read.select.adminNotes,undefined);
    assert.equal(read.select.clientProject,undefined);
    assert.equal(read.select.commissionAmount,undefined);
  }
  assert.equal((await f.get({mode:"summary",cursorDate:"bad",cursorId:"x"})).status,400);
  const denied=fixture({isOwner:false,permissions:["clients"]},rows);
  assert.equal((await denied.get({mode:"summary"})).status,403);
  assert.equal((await denied.get({mode:"detail",id:"x"})).status,403);
  assert.equal(denied.reads.length,0);
  assert.equal((await f.get({mode:"detail",id:"missing"})).status,404);
  assert.equal(f.reads.at(-1).where.id,"missing");
  assert.ok(f.reads.at(-1).include.clientProject);
});

test("numbered page jumps preserve filters and stable order; 1000 referrals accessible with bounded page size", async () => {
  const rows=Array.from({length:1000},(_,i)=>({id:String(999-i).padStart(4,"0"),name:"QA",status:"NEW",createdAt:"2026-12-25T00:00:00.000Z"}));
  const f=fixture({isOwner:false, permissions:["referrals"]}, rows);
  for(const page of [1, 40, 67, 2]){
    const r=await f.get({mode:"summary",page:String(page),search:"QA",status:"NEW"});
    const payload=await r.json();
    assert.equal(r.status,200);
    assert.equal(payload.page,page);
    assert.equal(payload.pageCount,67);
    assert.equal(payload.total,1000);
    assert.deepEqual(payload.referrals.map(x=>x.id),rows.slice((page-1)*15,page*15).map(x=>x.id));
    const read=f.reads.at(-1);
    assert.equal(read.take,15);assert.equal(read.skip,(page-1)*15);
    assert.equal(read.where.status,"NEW");assert.equal(read.where.OR[0].name.contains,"QA");
  }
  assert.equal((await f.get({mode:"summary",page:"0"})).status,400);
  assert.equal((await f.get({mode:"summary",page:"1.5"})).status,400);
  assert.equal((await f.get({mode:"summary",page:"1",cursorId:"x"})).status,400);
  const clamped=await f.get({mode:"summary",page:"999"});
  assert.equal(clamped.status,200);
  assert.equal((await clamped.json()).page,67);
  const denied=fixture({isOwner:false,permissions:["clients"]},rows);
  assert.equal((await denied.get({mode:"summary",page:"2"})).status,403);
});
