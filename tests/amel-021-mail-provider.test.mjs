import test from "node:test";
import assert from "node:assert/strict";
import { sendProviderMail, providerEvidence, retryAt } from "../src/lib/email-provider.ts";
const payload = { to: "qa@example.invalid" };
test("requires provider ID, stable idempotency key and no redirects", async () => {
  assert.deepEqual(await sendProviderMail(payload,"fake","public-request/test",async(url,opts)=>{
    assert.equal(url,"https://api.resend.com/emails");
    assert.equal(opts.headers["Idempotency-Key"],"public-request/test");
    assert.equal(opts.redirect,"error");
    return Response.json({id:"synthetic-id"});
  }),{status:"ACCEPTED",providerId:"synthetic-id"});
  assert.equal((await sendProviderMail(payload,"fake","id",async()=>Response.json({}))).status,"UNKNOWN");
});
test("only definitive 429 and missing local config retry, ambiguous failures do not",async()=>{
  assert.equal((await sendProviderMail(payload,undefined,"id",async()=>assert.fail())).status,"RETRY");
  for(const [code,status] of [[429,"RETRY"],[400,"FAILED"],[403,"FAILED"],[408,"UNKNOWN"],[409,"UNKNOWN"],[502,"UNKNOWN"]]){
    assert.equal((await sendProviderMail(payload,"fake","id",async()=>new Response("",{status:code}))).status,status);
  }
  assert.equal((await sendProviderMail(payload,"fake","id",async()=>{throw Error("synthetic")})).status,"UNKNOWN");
  assert.equal(retryAt(4),null);assert.equal(retryAt(1,0).getTime(),60000);
});
test("provider last event is evidence only for the specific lifecycle state",()=>{
  assert.equal(providerEvidence("sent"),"ACCEPTED");assert.equal(providerEvidence("delivered"),"DELIVERED");assert.equal(providerEvidence("delivery_delayed"),"DELAYED");assert.equal(providerEvidence("bounced"),"BOUNCED");assert.equal(providerEvidence("complained"),"COMPLAINED");assert.equal(providerEvidence("unknown"),null);
});
