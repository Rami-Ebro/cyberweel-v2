import * as permissionMessages from "../src/lib/admin-permission-message.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { NextRequest, NextResponse } from "next/server.js";
import * as phonePolicy from "../src/lib/partner-contact.ts";
import { assessPartnerApplicationIdentity } from "../src/lib/partner-application-identity.ts";

const require = createRequire(import.meta.url);
const { validatePhone, PHONE_ERROR_AR, partnerContactError } = phonePolicy;
const src = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const fail = () => assert.fail("Unexpected dependency or write");
const mocksBase = {
  "@/lib/admin-permission-message": permissionMessages,
  "@/lib/partner-contact": phonePolicy,
  "next/server": { NextRequest, NextResponse },
  "@/lib/request-security": { hasTrustedOrigin: () => true, invalidOriginResponse: () => NextResponse.json({}, { status: 403 }), consumeRateLimit: async () => ({ allowed: true }), rateLimitResponse: fail },
};
function load(path, mocks = {}) {
  const mod = { exports: {} };
  const source = ts.transpileModule(src(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const all = { ...mocksBase, ...mocks };
  new Function("require", "module", "exports", source)(id => id in all ? all[id] : id.startsWith("@/") ? fail() : require(id), mod, mod.exports);
  return mod.exports;
}
const req = (body, method = "POST", path = "/api/applications") => new NextRequest(`http://localhost${path}`, { method, headers: { "Content-Type": "application/json", origin: "http://localhost" }, body: JSON.stringify(body) });

test("strict raw validation rejects letters, short phones, malformed symbols and wrong JSON types", () => {
  for (const raw of ["abc", "abc12345678", "12345678abc", "+1234567", "123+45678", "+", "12345678#", "1".repeat(41), 123456789, {}, [], true]) {
    assert.deepEqual(validatePhone(raw), { ok: false, code: "INVALID_PHONE" }, String(raw));
  }
});
test("Arabic, Persian and English digit strings canonicalize identically; leading zeroes survive", () => {
  for (const raw of ["٠٩٨٧٦٥٤٣٢١", "۰۹۸۷۶۵۴۳۲۱", "0987654321", "٠٩87 654-321"]) assert.deepEqual(validatePhone(raw), { ok: true, phone: "0987654321" });
  assert.deepEqual(validatePhone("+٩٦٣ (١١) ١٢٣-٤٥٦٧"), { ok: true, phone: "+963111234567" });
});
test("optional blank stays optional, required blank fails, legacy unchanged stays byte-for-byte", () => {
  for (const raw of ["", "  ", null, undefined]) {
    assert.deepEqual(validatePhone(raw), { ok: true, phone: null });
    assert.equal(validatePhone(raw, { required: true }).ok, false);
  }
  for (const previous of ["abc", "٠٩٨٧٦٥٤٣٢١", "123", " +963 999 999 999 "]) {
    assert.deepEqual(validatePhone(previous, { previous }), { ok: true, phone: previous });
    assert.deepEqual(validatePhone(undefined, { previous }), { ok: true, phone: previous });
  }
  assert.equal(validatePhone("abc!", { previous: "abc" }).ok, false);
  assert.deepEqual(validatePhone("٠٩٨٧٦٥٤٣٢١", { previous: "abc" }), { ok: true, phone: "0987654321" });
  assert.equal(partnerContactError("QA", "x@example.test", "abc"), "phone");
});
test("identity candidates recognize previously stored Arabic/Persian exact digit forms", () => {
  const { normalizePhone, phoneIdentityCandidates } = load("src/lib/partner-auth.ts");
  assert.equal(normalizePhone("٠٩٨٧٦٥٤٣٢١"), "0987654321");
  const candidates = phoneIdentityCandidates("+963111234567");
  assert.ok(candidates.includes("+٩٦٣١١١٢٣٤٥٦٧"));
  assert.ok(candidates.includes("+۹۶۳۱۱۱۲۳۴۵۶۷"));
});

function applications() {
  let writes = [];
  const db = { user: { findUnique: async () => null, findMany: async () => [] },
    collaborationApplication: { findFirst: async () => null },
    $transaction: async callback => callback({ $queryRaw: async () => [], collaborationApplication: { findFirst: async () => null, create: async ({ data }) => { writes.push(data); return {id:"qa"}; } }, adminNotification: { create: async () => ({}) } }) };
  const route = load("src/app/api/applications/route.ts", {
    "@/lib/db": { db }, "@/lib/user-identity": { findNameConflict: async () => null, NAME_TAKEN_MESSAGE: "", normalizeDisplayName: s=>s.trim(), normalizeEmail: s=>s.trim().toLowerCase(), phoneIdentityCandidates: s=>[s] },
    "@/lib/admin-audit": { writeAdminAudit: async()=>{} }, "@/lib/partner-application-identity": { assessPartnerApplicationIdentity },
  });
  return { route,writes };
}
for (const raw of ["abc", "abc12345678", "123", 123456789, "&123456789"]) {
  test(`Ambassador application rejects ${JSON.stringify(raw)} before creating a record even with valid email`, async () => {
    const {route,writes}=applications();
    const r = await route.POST(req({type:"AMBASSADOR",name:"QA",email:"qa@example.test",phone:raw,age:30,market:"QA"}));
    assert.equal(r.status,400);assert.equal((await r.json()).field,"phone");assert.equal(writes.length,0);
  });
}
for (const [raw, expected] of [["٠٩٨٧٦٥٤٣٢١","0987654321"],["+963 111 234 567","+963111234567"],["",null]]) {
  test(`Ambassador valid optional phone persists canonical value: ${JSON.stringify(raw)}`, async () => {
    const {route,writes}=applications();
    const r=await route.POST(req({type:"AMBASSADOR",name:"QA",email:"qa@example.test",phone:raw,age:30,market:"QA"}));
    assert.equal(r.status,201);assert.equal(writes[0].phone,expected);
  });
}
for (const type of ["PARTNER","AMBASSADOR"]) {
  test(`${type} invalid letters cannot reach DB writes`, async () => {
    const {route,writes}=applications();
    const r=await route.POST(req({type,name:"QA",email:"qa@example.test",phone:"x123456789",age:30,market:"QA"}));
    assert.equal(r.status,400);assert.equal(writes.length,0);
  });
}
for (const path of ["src/app/api/referrals/route.ts","src/app/api/referrals/check-identity/route.ts"]) {
  test(`${path} rejects invalid optional phone before identity lookup or persistence`, async () => {
    const route=load(path, {
      "@/lib/db":{db:new Proxy({}, {get:fail})}, "@/lib/partner-auth":{normalizeEmail:s=>s.trim().toLowerCase(),phoneIdentityCandidates:fail},
      "@/lib/partner-referral":{parseAmbassadorReferralCode:()=>null,parsePartnerReferralCode:()=>null},
      "@/lib/referral-tracking":{REFERRAL_CODE_COOKIE:"ref",LEGACY_PARTNER_REFERRAL_COOKIE:"legacy"},
      "@/lib/referral-identity-lock":{lockReferralIdentity:fail,findDuplicateReferral:fail},
    });
    const r=await route.POST(req({name:"QA",email:"qa@example.test",phone:"abc",notes:"QA"}));
    assert.equal(r.status,400);assert.equal((await r.json()).code,"INVALID_PHONE");
  });
}
test("AI lead rejects mixed letters before creating a lead", async () => {
  const route=load("src/app/api/ai/lead/route.ts",{
    "@/lib/db":{db:new Proxy({}, {get:fail})}, "@/lib/ai/privacy":{cleanPlainText:s=>s,containsArabic:()=>false,normalizeArabicSummary:s=>s},
    "@/lib/referral-identity-lock":{lockReferralIdentity:fail,findDuplicateReferral:fail}
  });
  const r=await route.POST(req({name:"QA",email:"qa@example.test",phone:"abc12345678",need:"QA",languageName:"English",languageCode:"en",arabicSummary:"QA"}));
  assert.equal(r.status,400);assert.equal((await r.json()).error,"INVALID_PHONE");
});
test("contact form validates before sending any email", async () => {
  const route=load("src/app/api/contact/route.ts", {"@/lib/upload-security":{validateUploadedFile:fail},"@/lib/db":{db:new Proxy({}, {get:fail})},"@/lib/referral-identity-lock":{},"@/lib/partner-auth":{},"@/lib/partner-referral":{},"@/lib/referral-tracking":{},"@/lib/email-delivery-monitor":{sendPublicRequestMail:fail}});
  const data=new FormData();data.set("fields",JSON.stringify([{name:"phone",label:"Phone",value:"abc"}]));
  const r=await route.POST(new NextRequest("http://localhost/api/contact",{method:"POST",body:data}));
  assert.equal(r.status,400);assert.equal((await r.json()).error,"INVALID_PHONE");
});
test("admin account update preserves an unchanged malformed legacy number but rejects a changed one", async () => {
  const writes=[];
  const db={user:{findUnique:async()=>({phone:"abc"}),findFirst:async()=>null}};
  const route=load("src/lib/admin-user-profile.ts",{
    "@/lib/db":{db},"@/lib/partner-auth":{normalizeEmail:s=>s.trim(),phoneIdentityCandidates:s=>[s]}, "@/lib/user-identity":{findNameConflict:async()=>null,normalizeDisplayName:s=>s.trim()},
  });
  const baseline={userId:"qa",name:"QA Admin",email:"qa@example.test"};
  assert.equal((await route.validatedAdminUserProfile({...baseline,phone:"abc"})).phone,"abc");
  await assert.rejects(route.validatedAdminUserProfile({...baseline,phone:"abc12345678"}),{message:PHONE_ERROR_AR});
  assert.equal((await route.validatedAdminUserProfile({...baseline,phone:"٠٩٨٧٦٥٤٣٢١"})).phone,"0987654321");
  assert.equal(writes.length,0);
});
test("every identified new phone writer calls the shared validator and acceptance preserves legacy input records", () => {
  for (const path of ["src/app/api/admin/clients/route.ts","src/app/api/admin/team/route.ts","src/app/api/account/settings/route.ts","src/app/api/admin/account/route.ts","src/app/api/profile/route.ts","src/app/api/ambassador/dashboard/route.ts","src/lib/admin-user-profile.ts","src/lib/accept-collaboration.ts"]) assert.match(src(path),/validatePhone\(/,path);
  assert.match(src("src/app/api/account/settings/route.ts"),/previous: user.phone/);
  assert.match(src("src/app/api/admin/clients/route.ts"),/previous: client.phone/);
  assert.match(src("src/components/sections/collaboration-application-form.tsx"),/const parsedPhone = validatePhone\(form.get\("phone"\)\)/);
});

test("legacy approved application keeps its original record but cannot create a malformed new account phone", async () => {
  const application = { id:"qa-app", type:"AMBASSADOR", status:"PENDING", name:"QA", email:"legacy@example.test", phone:"abc12345678", age:30 };
  let userWrite, ambassadorWrite, applicationWrite;
  const tx={
    collaborationApplication:{ findUnique:async()=>application, updateMany:async({data})=>{applicationWrite=data;return {count:1};} },
    user:{ findUnique:async()=>null, findMany:fail, create:async({data})=>{userWrite=data;return {id:"qa-user",...data};} },
    ambassador:{ findUnique:async()=>null, create:async({data})=>{ambassadorWrite=data;return {id:"qa-ambassador",...data};} },
    adminNotification:{create:async()=>({})},
  };
  const decision=load("src/lib/accept-collaboration.ts",{
    "@/lib/db":{db:{$transaction:async cb=>cb(tx)}},
    "@/lib/partner-auth":{hashPassword:()=> "test-hash",normalizeEmail:s=>s,normalizePhone:s=>s,phoneIdentityCandidates:fail},
    "@/lib/user-identity":{assertNameAvailable:async()=>{},normalizeDisplayName:s=>s,NAME_TAKEN_MESSAGE:""},
    "@/lib/admin-audit":{writeAdminAudit:async()=>{}},
  });
  const out=await decision.decideCollaborationApplication({applicationId:"qa-app",type:"AMBASSADOR",status:"ACCEPTED",notes:"",password:"test-password",decidedById:"qa-admin"});
  assert.equal(out.ok,true);
  assert.equal(userWrite.phone,null);
  assert.equal(ambassadorWrite.phone,null);
  assert.equal(application.phone,"abc12345678");
  assert.equal(Object.hasOwn(applicationWrite,"phone"),false);
});

test("account settings reject a malformed changed number and preserve legacy unchanged, without bypassing reauthentication", async () => {
  let user={id:"qa-account",name:"QA",email:"qa@example.test",phone:"abc",role:"CLIENT",passwordHash:"test",isActive:true};
  let writes=0,authChecks=0;
  const db={user:{findUnique:async()=>user,findFirst:async()=>null,update:async({data})=>{writes++;user={...user,...data};return user;}}};
  const route=load("src/app/api/account/settings/route.ts",{
    "@/lib/db":{db},
    "@/lib/account-access":{accountAccessSelect:{},hasUnifiedAccountAccess:()=>true},
    "@/lib/account-security":{MAX_ACCOUNT_PASSWORD_LENGTH:256,requireCurrentPasswordForSensitiveAccountChange:async()=>{authChecks++;return null;}},
    "@/lib/partner-auth":{PARTNER_SESSION_COOKIE:"session",readPartnerSession:()=>({userId:"qa-account"}),normalizeEmail:s=>s,phoneIdentityCandidates:s=>[s],hashPassword:fail},
  });
  const common={name:"QA account",email:"qa@example.test"};
  const invalid=await route.PATCH(req({...common,phone:"abc12345678"},"PATCH","/api/account/settings"));
  assert.equal(invalid.status,400);assert.equal(writes,0);assert.equal(authChecks,0);
  const unchanged=await route.PATCH(req({...common,phone:"abc"},"PATCH","/api/account/settings"));
  assert.equal(unchanged.status,200);assert.equal(user.phone,"abc");assert.equal(authChecks,0);
  const valid=await route.PATCH(req({...common,phone:"٠٩٨٧٦٥٤٣٢١"},"PATCH","/api/account/settings"));
  assert.equal(valid.status,200);assert.equal(user.phone,"0987654321");assert.equal(authChecks,1);
});
