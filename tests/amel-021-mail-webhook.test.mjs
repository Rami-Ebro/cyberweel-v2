import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { NextRequest, NextResponse } from "next/server.js";
import * as verifier from "../src/lib/resend-webhook.ts";

const key = randomBytes(32), secret="whsec_"+key.toString("base64");
const encode=(type="email.delivered",time=new Date(),provider="fake-mail")=>Buffer.from(JSON.stringify({type,created_at:time.toISOString(),data:{email_id:provider,to:["synthetic@example.invalid"],subject:"unneeded private body"}}));
function sign(body,id="msg_test",stamp=String(Math.floor(Date.now()/1000))){
 const signature=createHmac("sha256",key).update(id+"."+stamp+".").update(body).digest("base64");
 return new Headers({"svix-id":id,"svix-timestamp":stamp,"svix-signature":"v1,"+signature,"content-type":"application/json"});
}
test("signature validates original raw bytes only, rotated multiple signatures, rejects missing and stale or future timestamps",()=>{
 const body=encode(), headers=sign(body);
 assert.ok(verifier.verifyResendSignature(body,headers,secret));
 headers.set("svix-signature","v1,"+Buffer.alloc(32).toString("base64")+" "+headers.get("svix-signature"));
 assert.ok(verifier.verifyResendSignature(body,headers,secret));
 assert.equal(verifier.verifyResendSignature(Buffer.concat([body,Buffer.from(" ")]),headers,secret),false);
 assert.equal(verifier.verifyResendSignature(body,headers,"whsec_"+randomBytes(32).toString("base64")),false);
 assert.equal(verifier.verifyResendSignature(body,new Headers(),secret),false);
 for(const offset of [-301,301]) assert.equal(verifier.verifyResendSignature(body,sign(body,"msg_stale",String(Math.floor(Date.now()/1000)+offset)),secret),false);
});
test("minimal event metadata, irrelevant event ignored and malformed email identifier rejected",()=>{
 const result=verifier.parseResendEvidence(encode(),"msg_1");
 assert.deepEqual(Object.keys(result).sort(),["eventId","providerId","event","status","occurredAt"].sort());
 assert.equal(result.status,"DELIVERED");
 assert.equal(verifier.parseResendEvidence(encode("email.opened"),"msg_x"),null);
 assert.throws(()=>verifier.parseResendEvidence(encode("email.delivered",new Date(),"../bogus"),"msg_x"));
});
test("out-of-order, exact replay and delayed-after-delivered cannot downgrade evidence",()=>{
 const now=new Date(), delivered=verifier.parseResendEvidence(encode("email.delivered",now),"msg_delivered");
 const row={status:"DELIVERED",providerEventAt:now,providerEventId:"msg_delivered"};
 assert.equal(verifier.shouldApplyEvidence(row,delivered),false);
 assert.equal(verifier.shouldApplyEvidence(row,verifier.parseResendEvidence(encode("email.delivery_delayed",new Date(now.getTime()+1000)),"msg_late")),false);
 assert.equal(verifier.shouldApplyEvidence(row,verifier.parseResendEvidence(encode("email.bounced",new Date(now.getTime()-1000)),"msg_older")),false);
 assert.equal(verifier.shouldApplyEvidence(row,verifier.parseResendEvidence(encode("email.complained",new Date(now.getTime()+1000)),"msg_new")),true);
});
test("signed route records known provider evidence and public request atomically, invalid/replayed/unknown do not mutate",async()=>{
 let row={id:"delivery",kind:"PUBLIC_REQUEST",referenceId:"request",status:"ACCEPTED",providerEventAt:null,providerEventId:null,deliveredAt:null};
 let writes=0, receipt="ACCEPTED";
 const db={
  emailDelivery:{findUnique:async({where})=>where.providerId==="fake-mail"?{...row}:null,updateMany:async({data})=>{writes++;row={...row,...data};return {count:1};}},
  publicRequest:{updateMany:async({data})=>{receipt=data.deliveryStatus;}},
 };
 db.$transaction=async cb=>cb(db);
 const src=readFileSync(new URL("../src/app/api/webhooks/resend/route.ts",import.meta.url),"utf8");
 const code=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const loadedModule={exports:{}};
 const mocks={"next/server":{NextRequest,NextResponse},"@/lib/db":{db},"@/lib/resend-webhook":verifier};
 new Function("require","module","exports","process",code)(name=>{assert.ok(mocks[name]);return mocks[name];},loadedModule,loadedModule.exports,{env:{RESEND_WEBHOOK_SECRET:secret}});
 const route=loadedModule.exports;
 const body=encode(), headers=sign(body);
 const call=(payload,signature)=>route.POST(new NextRequest("http://localhost/api/webhooks/resend",{method:"POST",body:payload,headers:signature}));
 assert.equal((await call(body,new Headers())).status,403);assert.equal(writes,0);
 assert.equal((await call(body,headers)).status,200);assert.equal(writes,1);assert.equal(row.status,"DELIVERED");assert.equal(receipt,"DELIVERED");
 assert.equal((await call(body,headers)).status,200);assert.equal(writes,1);
 const earlier=encode("email.delivery_delayed",new Date(Date.now()-10000));assert.equal((await call(earlier,sign(earlier,"msg_prior"))).status,200);assert.equal(writes,1);
 const unknown=encode("email.delivered",new Date(),"unrelated");assert.equal((await call(unknown,sign(unknown,"msg_unknown"))).status,503);assert.equal(writes,1);
 assert.equal(Object.hasOwn(row,"to"),false);assert.equal(Object.hasOwn(row,"subject"),false);
});
