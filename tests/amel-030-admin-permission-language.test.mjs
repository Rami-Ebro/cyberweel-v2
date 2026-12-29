import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server.js";
import * as permission from "../src/lib/admin-permission-message.ts";
import * as pagination from "../src/lib/project-pagination.ts";

const root = new URL("../", import.meta.url);
const source = filename => readFileSync(new URL(filename, root), "utf8");
const unauthorized = () => assert.fail("Unexpected data access or side effect");
const none = async () => null;
const no = async () => false;
const request = (url, method, lang, body = {}, foreign = false) => new NextRequest("https://qa.example.invalid" + url, {
  method,
  headers: { origin: foreign ? "https://foreign.example.invalid" : "https://qa.example.invalid", "content-type": "application/json", ...(lang === undefined ? {} : { cookie: "cyberweel-lang=" + lang }) },
  ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
});
function load(filename, access = null, env = {}) {
  const mod = { exports: {} };
  const compiled = ts.transpileModule(source(filename), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const deps = {
    "next/server": { NextRequest, NextResponse },
    "@prisma/client": { Prisma },
    "@/lib/admin-permission-message": permission,
    "@/lib/admin-permissions": {
      canAdmin: async (_r, name) => Boolean(access?.isOwner || access?.permissions.includes(name)),
      currentAdminAccess: async () => access, currentAdminAccount: none,
      ADMIN_PERMISSIONS: [],
    },
    "@/lib/admin-auth": { hasAdminPermission: no },
    "@/lib/partner-auth": { PARTNER_SESSION_COOKIE: "qa_session", readPartnerSession: none },
    "@/lib/request-security": {
      hasTrustedOrigin: r => r.headers.get("origin") === r.nextUrl.origin,
      safeSecretEqual: () => false,
      consumeRateLimit: async () => ({ allowed: true }),
    },
    "@/lib/project-pagination": pagination,
    "@/lib/db": { db: new Proxy({}, { get: unauthorized }) },
    "@vercel/blob/client": { handleUpload: async options => options.onBeforeGenerateToken("qa", null) },
    "@vercel/blob": { get: unauthorized, put: unauthorized },
  };
  runInNewContext(compiled, { module: mod, exports: mod.exports, URL, Headers, console, Buffer, process: { env },
    require(name) {
      // Only code in the denied branch executes. All other app dependencies are
      // inert; an accidental DB access or provider operation immediately fails.
      if (Object.hasOwn(deps, name)) return deps[name];
      return new Proxy({}, { get: () => unauthorized });
    },
  }, { filename });
  return mod.exports;
}

const admin = "src/app/api/admin/";
const cases = [
  ["account","GET",401],["account","PATCH",401],
  ["ambassadors","GET",403],["ambassadors","PATCH",403],
  ["audit-log","GET",401],["clients","GET",403],["clients","POST",403],["clients","PATCH",403],
  ["clients/[clientId]","GET",403],["clients/[clientId]","POST",403],["clients/[clientId]","PATCH",403],
  ["clients/[clientId]/invite","POST",403],["clients/[clientId]/project-files/complete","POST",403],
  ["clients/[clientId]/project-files/upload","POST",403,{}, { BLOB_READ_WRITE_TOKEN: "synthetic-only" }],
  ["financial-adjustments","GET",403],["financial-adjustments","POST",403,{kind:"refund",verb:"approve"}],
  ["invoices","GET",403],["invoices","POST",403],["mail-delivery","GET",403],["mail-delivery","POST",403],
  ["notifications","GET",403],["notifications","PATCH",403],["partners","GET",403],
  ["partners","PATCH",403,{entity:"project_update",id:"qa"}],
  ["project-execution","POST",403],["project-stages","GET",403],["project-stages","POST",403],
  ["projects","POST",403],["projects/auto-link-referral","POST",403],["qr","GET",401],
  ["referrals","GET",403],["referrals","PATCH",403],["requests","GET",403],
  ["rewards","GET",403],["rewards","POST",403],["rewards/payment-proof-upload","POST",403],
  ["setup","POST",404],["setup","POST",401,{}, { ADMIN_SETUP_ENABLED:"true" }],
  ["stage-partner-assignments","GET",403],["stage-partner-assignments","POST",403],
  ["stage-partner-assignments/payment-proof-upload","POST",403],["team","GET",403],["team","POST",403],["team","PATCH",403],
];
const arabic = /\p{Script=Arabic}/u;
function assertLocalized(response, json, expectedStatus, lang) {
  assert.equal(response.status, expectedStatus);
  assert.equal(typeof json.message, "string");
  assert.ok(json.message.length > 0);
  assert.ok(["FORBIDDEN", "UNAUTHORIZED", "INVALID_ORIGIN", "NOT_FOUND"].includes(json.code));
  assert.equal(arabic.test(json.message), lang !== "en");
  if (lang === "en") assert.doesNotMatch(JSON.stringify(json), arabic);
}

for (const [family, method, status, body, env] of cases) {
  test(`AMEL-030 ${method} admin/${family} denial is bilingual (${status})`, async () => {
    const route = load(admin + family + "/route.ts", null, env);
    for (const lang of ["ar", "en", undefined, "invalid"]) {
      const req = request("/api/admin/" + family.replace("[clientId]", "qa-client"), method, lang, body);
      const response = await route[method](req, { params: Promise.resolve({clientId:"qa-client"}) });
      assertLocalized(response, await response.json(), status, lang);
    }
  });
}

test("AMEL-030 restricted project pagination/detail and request attachment remain denied; codes not translated", async () => {
  const limited = { userId:"qa",isOwner:false,permissions:["overview"] };
  const route=load(admin+"partners/route.ts", limited);
  const attachments=load(admin+"requests/route.ts", {...limited,permissions:["referrals"]});
  for (const lang of ["ar","en"]) {
    for (const suffix of ["?scope=projects&view=summary&page=1", "?scope=projects&view=detail&projectId=qa", "?partnerId=qa"]) {
      const r=await route.GET(request("/api/admin/partners"+suffix,"GET",lang));
      assertLocalized(r,await r.json(),403,lang);
    }
    const r=await attachments.GET(request("/api/admin/requests?id=qa&attachment=0","GET",lang));
    const j=await r.json(); assertLocalized(r,j,403,lang);
    assert.equal(j.error,"FORBIDDEN");
    assert.equal(r.headers.get("cache-control"),"private, no-store");
  }
});

test("AMEL-030 preserve origin rejection and project-specific denial text", async () => {
  const route=load(admin+"projects/route.ts");
  for (const lang of ["ar","en"]) {
    const r=await route.POST(request("/api/admin/projects","POST",lang,{},true));
    const j=await r.json();assertLocalized(r,j,403,lang);assert.equal(j.code,"INVALID_ORIGIN");
    const denied=await route.POST(request("/api/admin/projects","POST",lang));
    const d=await denied.json();
    assert.equal(d.message,lang==="en"?"You do not have permission to manage projects.":"لا تملك صلاحية إدارة المشاريع");
    assert.equal(d.error,d.message);
  }
});

test("AMEL-030 source audit: every direct admin 401/403 response uses bilingual permission helper", () => {
  const files = readdirSync(new URL(admin, root), {recursive:true}).filter(file => path.basename(file)==="route.ts");
  assert.equal(files.length,26);
  for (const file of files) {
    const content=source(admin+file);
    assert.match(content,/import \{ adminPermissionError \}/);
    assert.doesNotMatch(content,/invalidOriginResponse\(\)/);
    for (const line of content.split("\n").filter(l=>/status:\s*40[13]\b/.test(l))) {
      assert.match(line,/adminPermissionError\(request,/,file+": "+line);
    }
  }
});

test("AMEL-030 preserves existing machine-readable error code while providing message", () => {
  const en=request("/api/admin/referrals","GET","en");
  assert.deepEqual(permission.adminPermissionError(en,"action","FORBIDDEN",true),{error:"FORBIDDEN",code:"FORBIDDEN",message:"You do not have permission to perform this action."});
  assert.equal(permission.isEnglishAdminPermissionMessage("You do not have permission to manage projects."),true);
  assert.equal(permission.isEnglishAdminPermissionMessage("untrusted arbitrary English text"),false);
});
