import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { NextRequest, NextResponse } from "next/server.js";
import { validatePhone } from "../src/lib/partner-contact.ts";
const require = createRequire(import.meta.url);
const source = readFileSync(new URL("../src/app/api/contact/route.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const key = "956841fa-0df9-4b26-b0cb-a8491364000f";
function harness({provider="reject", saveFails=false, updateFails=false}={}) {
  const rows = new Map(); const events=[]; const referrals=[];
  const db = {
    publicRequest: {
      findUnique: async ({where}) => rows.get(where.id) || null,
      findFirst: async ({where}) => [...rows.values()].find(row=>row.payloadHash===where.payloadHash)||null,
      create: async ({data}) => { const row={...data,deliveryStatus:"PENDING"}; rows.set(data.id,row); return row; },
      update: async ({where,data}) => { if(updateFails) throw Error("synthetic update failure"); Object.assign(rows.get(where.id),data); events.push("status"); }
    },
    emailDelivery: {create:async()=>({})},
    user: {findFirst:async()=>null},
    partnerReferral: {create: async ({data})=>{ referrals.push(data);return {id:"ref-1"};}},
    adminNotification: {create:async()=>{events.push("notification");}},
    $queryRaw:async()=>[],
    $transaction: async callback=>{if(saveFails)throw Error("synthetic rollback");const result=await callback(db);events.push("committed");return result;}
  };
  const mocks = {
    "@/lib/db":{db},"@/lib/partner-contact":{validatePhone},
    "@/lib/request-security":{hasTrustedOrigin:()=>true,invalidOriginResponse:()=>NextResponse.json({},{status:403}),consumeRateLimit:async()=>({allowed:true}),rateLimitResponse:()=>NextResponse.json({},{status:429})},
    "@/lib/upload-security":{validateUploadedFile:()=>true},
    "@/lib/referral-identity-lock":{ lockReferralIdentity:async()=>{},findDuplicateReferral:async()=>null },
    "@/lib/partner-auth":{phoneIdentityCandidates:()=>[]},
    "@/lib/partner-referral":{parseAmbassadorReferralCode:()=>null,parsePartnerReferralCode:()=>null},
    "@/lib/referral-tracking":{REFERRAL_CODE_COOKIE:"ref",LEGACY_PARTNER_REFERRAL_COOKIE:"legacy"},
    "@/lib/email-delivery-monitor": {sendPublicRequestMail:async(id)=>{
      assert.equal(events.at(-1),"committed");assert.ok(rows.has(id));events.push("mail");
      const status=provider==="throws"?"UNKNOWN":provider==="accept"?"ACCEPTED":"FAILED";
      await db.publicRequest.update({where:{id},data:{deliveryStatus:status}});return status;
    }},
    "next/server":{NextRequest,NextResponse},
  };
  const fetch=async()=>{assert.equal(events.at(-1),"committed");assert.ok(rows.has(key));events.push("mail");if(provider==="throws")throw Error("synthetic network failure");return new Response("",{status:provider==="accept"?200:502});};
  const loadedModule={exports:{}};
  new Function("require","module","exports","fetch","process",compiled)(id=>id in mocks?mocks[id]:require(id),loadedModule,loadedModule.exports,fetch,{env:{RESEND_API_KEY:"synthetic-not-a-key"}});
  async function run(kind="contact", email="qa@example.invalid", id=key) {
    const form=new FormData();form.set("requestId",id);form.set("kind",kind);form.set("fields",JSON.stringify([{name:"name",label:"Name",value:"QA"},{name:"email",label:"Email",value:email},{name:"message",label:"Message",value:"Test"}]));
    const r=await loadedModule.exports.POST(new NextRequest("http://localhost/api/contact",{method:"POST",body:form}));return {status:r.status, body:await r.json()};
  }
  return {run,rows,events,referrals};
}
for(const [provider,status] of [["reject","FAILED"],["throws","UNKNOWN"],["accept","ACCEPTED"]]){
 test("request saved before mocked provider "+provider,async()=>{
  const h=harness({provider});const result=await h.run("challenge");
  assert.equal(result.status,201);assert.equal(result.body.saved,true);assert.equal(result.body.deliveryStatus,status);assert.equal(h.referrals.length,1);assert.equal(h.rows.get(key).deliveryStatus,status);
  const repeat=await h.run("challenge");assert.equal(repeat.status,200);assert.equal(h.referrals.length,1);assert.equal(h.events.filter(x=>x==="mail").length,1);
 });
}
test("database failure cannot trigger provider nor success",async()=>{const h=harness({saveFails:true});const result=await h.run();assert.equal(result.status,503);assert.equal(result.body.ok,false);assert.equal(h.events.length,0);});
test("post-commit delivery state write failure returns durable receipt with unknown status",async()=>{const h=harness({provider:"accept",updateFails:true});const r=await h.run();assert.equal(r.status,201);assert.equal(r.body.saved,true);assert.equal(r.body.deliveryStatus,"PENDING");assert.equal(h.rows.size,1);});
test("reused request key with changed payload rejected without duplicate notification or email",async()=>{const h=harness();await h.run();const r=await h.run("contact","different@example.invalid");assert.equal(r.status,409);assert.equal(h.rows.size,1);assert.equal(h.events.filter(x=>x==="mail").length,1);});
test("public UI only opens success when durable receipt exists and no second referral POST",()=>{
 const ui=readFileSync(new URL("../src/components/site/mailto-form.tsx",import.meta.url),"utf8");
 assert.match(ui,/result\.saved !== true/); assert.match(ui,/trackReferral && !result\.referralId/);assert.doesNotMatch(ui,/fetch\("\/api\/referrals",/);
});

test("fresh UUID for identical reload request still returns one receipt",async()=>{const h=harness();const a=await h.run();const b=await h.run("contact","qa@example.invalid","594e5370-175b-430e-99c1-2ebcef580cef");assert.equal(b.status,200);assert.equal(a.body.requestId,b.body.requestId);assert.equal(h.rows.size,1);assert.equal(h.events.filter(x=>x==="mail").length,1);});
