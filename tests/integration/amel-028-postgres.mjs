/**
 * AMEL-028 real PostgreSQL concurrency harness.
 *
 * This invokes the shipped NextRequest handlers with separate authenticated
 * synthetic users and actual Prisma transactions. It never loads .env files,
 * remote database URLs, provider credentials, or sends network requests.
 * The --baseline flag is a negative control for exact AMEL-027 source only.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Module, { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { qaDatabase, verifyQaDatabase } from "./amel-028-pg-safety.mjs";

const target = qaDatabase();
const baseline = process.argv.includes("--baseline");
assert.equal(target.dbname,baseline ? "qa028baseline" : "qa028");
assert.equal(process.env.VERCEL_ENV,undefined,"No deployment environment allowed");
assert.equal(process.env.VERCEL,undefined,"No deployment environment allowed");
for (const key of ["RESEND_API_KEY","BLOB_READ_WRITE_TOKEN","BLOB_STORE_ID","BLOB_WEBHOOK_PUBLIC_KEY","OPENAI_API_KEY","GEMINI_API_KEY","SMTP_URL","CRON_SECRET","DIRECT_URL","NEXTAUTH_SECRET"]) delete process.env[key];
process.env.DATABASE_URL=target.raw;
process.env.AUTH_SECRET=randomBytes(32).toString("hex");
process.env.NODE_ENV="test";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const localRequire=createRequire(path.join(root,"package.json"));
const ts=localRequire("typescript");
const resolve=Module._resolveFilename;
Module._resolveFilename=function(specifier,...args){
  if (typeof specifier==="string" && specifier.startsWith("@/")) return resolve.call(Module,path.resolve(root,"src",specifier.slice(2)),...args);
  return resolve.call(Module,specifier,...args);
};
Module._extensions[".ts"]=(module,filename)=>{
  const source=fs.readFileSync(filename,"utf8");
  module._compile(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,filename);
};

const {db}=localRequire(path.join(root,"src/lib/db.ts"));
const {NextRequest}=localRequire("next/server");
const {createPartnerSession,PARTNER_SESSION_COOKIE}=localRequire(path.join(root,"src/lib/partner-auth.ts"));
const {commercialAgreementState}=localRequire(path.join(root,"src/lib/commercial-agreement.ts"));
const R=localRequire(path.join(root,"src/app/api/admin/referrals/route.ts"));
const P=localRequire(path.join(root,"src/app/api/admin/partners/route.ts"));
const legacy=localRequire(path.join(root,"src/app/api/admin/clients/[clientId]/route.ts"));
const convert=localRequire(path.join(root,"src/app/api/admin/clients/route.ts")).POST;
const accept=localRequire(path.join(root,"src/app/api/client/agreements/route.ts")).POST;
const invoice=localRequire(path.join(root,"src/app/api/admin/invoices/route.ts")).POST;
const clientDash=localRequire(path.join(root,"src/app/api/client/dashboard/route.ts")).GET;
const ambassadorDash=localRequire(path.join(root,"src/app/api/ambassador/dashboard/route.ts")).GET;
const ids={adminA:"qa028-admin-a",adminB:"qa028-admin-b",limited:"qa028-admin-limited",amb:"qa028-ambassador",ambId:"qa028-ambassador-profile",modernClient:"qa028-modern-client",legacyClient:"qa028-legacy-client",contractClient:"qa028-contract-client",legacyRef:"qa028-legacy-referral",modernRef:"qa028-modern-referral",raceRef:"qa028-race-referral",legacyProject:"qa028-legacy-project",contractProject:"qa028-contract-project",modernProject:"qa028-modern-project",stage:"qa028-modern-stage"};
const tokens={};
const checks=[];
const record=(name,evidence={})=>{checks.push({name,ok:true,evidence});console.log("PASS",name,JSON.stringify(evidence));};
const iso=row=>row.updatedAt.toISOString();
const req=(method,endpoint,user,body,origin="http://localhost:3448")=>new NextRequest("http://localhost:3448"+endpoint,{method,headers:{origin,"content-type":"application/json",...(user?{cookie:PARTNER_SESSION_COOKIE+"="+tokens[user]}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
const call=async(handler,request,...args)=>{const r=await handler(request,...args);return {status:r.status,body:await r.json()};};
const expect=(response,status,code)=>{assert.equal(response.status,status,JSON.stringify({actual:response.status,code:response.body.code||response.body.error}));if(code)assert.ok(response.body.code===code||response.body.error===code,JSON.stringify({expected:code,actual:response.body.code||response.body.error}));return response.body;};
const referral=(user,body,origin)=>call(R.PATCH,req("PATCH","/api/admin/referrals",user,body,origin));
const project=(user,body,origin)=>call(P.PATCH,req("PATCH","/api/admin/partners",user,body,origin));
const clientProject=(user,body)=>call(legacy.PATCH,req("PATCH","/api/admin/clients/"+ids.contractClient,user,body),{params:Promise.resolve({clientId:ids.contractClient})});
const getReferral=id=>db.partnerReferral.findUniqueOrThrow({where:{id}});
const getProject=id=>db.clientProject.findUniqueOrThrow({where:{id}});
const finance=row=>({amount:row.commissionAmount?.toString()??null,rate:row.commissionRate?.toString()??null,base:row.commissionBaseAmount?.toString()??null,type:row.commissionType,status:row.commissionStatus,currency:row.commissionCurrency});
const fullReferral=(row,changes={})=>({id:row.id,status:row.status,adminDecision:row.adminDecision,adminNotes:row.adminNotes,commissionType:row.commissionType,commissionAmount:row.commissionAmount?.toString()??null,commissionRate:row.commissionRate?.toString()??null,commissionCurrency:row.commissionCurrency,commissionStatus:row.commissionStatus,...changes});
const projectBody=(row,changes={})=>({entity:"project_update",id:row.id,projectId:row.id,title:row.title,description:row.description,agreementDetails:row.agreementDetails,notes:row.notes,...changes});
const revision=(row,body)=>baseline?body:{...body,expectedUpdatedAt:iso(row)};
const agreement=async(id,user)=>{
  const state=await commercialAgreementState(db,id);assert.ok(state?.ready);
  return expect(await call(accept,req("POST","/api/client/agreements",user,{projectId:id,version:state.version,accept:true})),200);
};
const invoiceCreate=(projectId,amount,user="adminA")=>call(invoice,req("POST","/api/admin/invoices",user,{action:"invoice",projectId,amount,currency:"USD"}));
const pay=(invoiceId,user)=>call(invoice,req("POST","/api/admin/invoices",user,{action:"payment",invoiceId,paymentMethod:"QA simulated payment",paymentReference:"QA028-synthetic-"+invoiceId,paidAt:new Date().toISOString()}));
async function seed(){
  assert.equal(await db.user.count(),0,"Empty replayed QA DB required");
  assert.equal(await db.clientProject.count(),0);
  assert.equal(await db.partnerReferral.count(),0);
  assert.equal(await db.ambassadorRewardLevel.count(),3);
  for(const user of ["adminA","adminB","limited"]){
    await db.user.create({data:{id:ids[user],email:ids[user]+"@example.invalid",name:ids[user],role:"ADMIN",adminProfile:{create:{isOwner:user==="adminA",permissions:user==="adminB"?["referrals","projects","clients","invoices"]:["overview"]}}}});
  }
  await db.user.create({data:{id:ids.amb,email:ids.amb+"@example.invalid",name:ids.amb,role:"AMBASSADOR",ambassador:{create:{id:ids.ambId,status:"ACTIVE",profileCompletedAt:new Date(),age:30}}}});
  for(const user of ["modernClient","legacyClient","contractClient"]) await db.user.create({data:{id:ids[user],email:ids[user]+"@example.invalid",name:ids[user],role:"CLIENT"}});
  for(const user of ["adminA","adminB","limited","amb","modernClient","legacyClient","contractClient"]){tokens[user]=await createPartnerSession(ids[user],false,null);assert.ok(tokens[user]);}
  assert.equal(await db.authSession.count(),7);
  await db.partnerReferral.create({data:{id:ids.legacyRef,ambassadorId:ids.ambId,source:"AMBASSADOR",name:"Legacy QA lead",status:"CONVERTED",adminDecision:"CONVERTED_TO_CLIENT",convertedClientId:ids.legacyClient,commissionType:"FIXED",commissionAmount:100,commissionStatus:"DUE",commissionCurrency:"USD",adminNotes:"A initial notes"}});
  await db.partnerReferral.create({data:{id:ids.modernRef,ambassadorId:ids.ambId,source:"AMBASSADOR",name:"Modern QA lead",status:"CONVERTED",adminDecision:"CONVERTED_TO_CLIENT",convertedClientId:ids.modernClient,commissionStatus:"VERIFYING"}});
  await db.partnerReferral.create({data:{id:ids.raceRef,name:"QA simultaneous editable referral",status:"NEW",adminDecision:"PENDING_REVIEW",commissionStatus:"VERIFYING"}});
  await db.clientProject.create({data:{id:ids.legacyProject,clientId:ids.legacyClient,referralId:ids.legacyRef,title:"Legacy QA project",agreementDetails:"Synthetic legacy terms",currency:"USD"}});
  await db.clientProject.create({data:{id:ids.contractProject,clientId:ids.contractClient,title:"Older accepted title",description:"Original scope",agreementDetails:"Older accepted terms",currency:"USD",notes:"Original note"}});
  await db.clientProject.create({data:{id:ids.modernProject,clientId:ids.modernClient,referralId:ids.modernRef,title:"Modern QA project",agreementDetails:"Synthetic modern terms",currency:"USD",stages:"Delivery",financialPlan:"200",ambassadorRewardRate:25,projectStages:{create:{id:ids.stage,name:"Delivery",position:1,amount:200,currency:"USD"}}}});
  const legacyAcceptance=await agreement(ids.legacyProject,"legacyClient");assert.ok(legacyAcceptance.acceptedAt);
  const legacyInvoice=expect(await invoiceCreate(ids.legacyProject,1000),201).invoice;
  expect(await pay(legacyInvoice.id,"adminA"),200);
  const contractAcceptance=await agreement(ids.contractProject,"contractClient");assert.ok(contractAcceptance.acceptedAt);
  const modernBefore=await commercialAgreementState(db,ids.modernProject);
  assert.equal(await db.clientInvoice.count({where:{projectId:ids.modernProject}}),0);
  const seedAccept=()=>call(accept,req("POST","/api/client/agreements","modernClient",{projectId:ids.modernProject,version:modernBefore.version,accept:true}));
  const acceptRace=await Promise.all([seedAccept(),seedAccept()]);
  assert.deepEqual(acceptRace.map(x=>x.status),[200,200]);
  assert.equal(await db.commercialAgreementAcceptance.count({where:{projectId:ids.modernProject}}),1);
  const invoiceRow=await db.clientInvoice.findFirstOrThrow({where:{projectId:ids.modernProject}});
  const payment=await Promise.all([pay(invoiceRow.id,"adminA"),pay(invoiceRow.id,"adminB")]);
  assert.deepEqual(payment.map(x=>x.status).sort(),[200,409]);
  const count=await db.adminAuditLog.count({where:{entityId:invoiceRow.id,action:"CLIENT_INVOICE_PAID"}});
  assert.equal(count,1);
  const modernReward=await db.ambassadorReward.findFirstOrThrow({where:{projectId:ids.modernProject}});
  assert.equal(modernReward.status,"EXPECTED");assert.equal(modernReward.amount.toString(),"50");
  assert.equal(await db.clientInvoice.count({where:{projectId:ids.modernProject}}),1);
  record("Synthetic modern invoice acceptance and simultaneous payment preserve one invoice, one acceptance, one payment audit", {invoiceAmount:invoiceRow.amount.toString(),rewardExpected:modernReward.amount.toString(),acceptanceResponses:acceptRace.map(x=>x.status),paymentResponses:payment.map(x=>x.status),paymentAudits:count});
}
async function scenario(){
  const actual=await verifyQaDatabase(db,target);
  record("Actual isolated PostgreSQL identity",actual);
  await seed();
  const aView=await getReferral(ids.legacyRef);
  const bChanged=await referral("adminB",revision(aView,fullReferral(aView,{commissionAmount:"200",commissionStatus:"PAID"})));
  expect(bChanged,200);
  const paidRow=await getReferral(ids.legacyRef);
  assert.equal(finance(paidRow).amount,"200");assert.equal(finance(paidRow).status,"PAID");
  const aStale=await referral("adminA",revision(aView,fullReferral(aView,{adminNotes:"A changed only notes"})));
  if(baseline){
    expect(aStale,200);
    const after=await getReferral(ids.legacyRef);
    assert.equal(finance(after).status,"DUE");assert.equal(finance(after).amount,"100");
    record("NEGATIVE CONTROL reproduced exact old handler restoring stale 200 PAID → 100 DUE",{response:aStale.status,before:finance(paidRow),after:finance(after)});
  }else{
    expect(aStale,409,"EDIT_CONFLICT");
    assert.deepEqual(finance(await getReferral(ids.legacyRef)),finance(paidRow));
    const choices=[
      {commissionStatus:"DUE"},{commissionAmount:"100"},{commissionCurrency:"EUR"},{commissionType:"PERCENTAGE",commissionRate:"10"},{adminDecision:"REJECTED"}
    ];
    for(const change of choices){
      const prior=await getReferral(ids.legacyRef);
      expect(await referral("adminA",revision(prior,{id:prior.id,...change})),409,"PAID_COMMISSION_LOCKED");
      const after=await getReferral(ids.legacyRef);assert.deepEqual(finance(after),finance(paidRow));assert.equal(iso(after),iso(prior));assert.equal(after.adminDecision,prior.adminDecision);
    }
    expect(await referral("adminA",{id:paidRow.id,adminNotes:"no revision"}),400,"INVALID_REVISION");
    expect(await referral("adminA",{id:paidRow.id,expectedUpdatedAt:"not-a-version",adminNotes:"bad revision"}),400,"INVALID_REVISION");
    const paidBeforeNote=await getReferral(ids.legacyRef);
    expect(await referral("adminA",revision(paidBeforeNote,{id:paidRow.id,adminNotes:"Fresh note only"})),200);
    const afterNote=await getReferral(ids.legacyRef);assert.equal(afterNote.adminNotes,"Fresh note only");assert.deepEqual(finance(afterNote),finance(paidRow));assert.ok(afterNote.updatedAt>paidBeforeNote.updatedAt);
    record("Stale PAID commission 409, fresh finance corrections locked, note-only save preserves settled fields",{staleStatus:aStale.status,blockedChanges:choices.length,finance:finance(afterNote),noteSaved:true});
    const fixedTimestamp=new Date(Date.now()+10000);
    await db.partnerReferral.update({where:{id:ids.raceRef},data:{updatedAt:fixedTimestamp}});
    const raceRef=await getReferral(ids.raceRef);assert.equal(iso(raceRef),fixedTimestamp.toISOString());
    const refRace=await Promise.all(["adminA","adminB"].map(user=>referral(user,revision(raceRef,{id:raceRef.id,adminNotes:"Concurrent "+user}))));
    assert.deepEqual(refRace.map(x=>x.status).sort(),[200,409]);expect(refRace.find(x=>x.status===409),409,"EDIT_CONFLICT");
    const winner=await getReferral(ids.raceRef);assert.ok(winner.updatedAt>fixedTimestamp);
    const winnerActor=refRace[0].status===200?"adminA":"adminB";assert.equal(winner.adminNotes,"Concurrent "+winnerActor);assert.equal(winner.updatedById,ids[winnerActor]);
    record("Two true administrator referral saves with the identical timestamp have one winner and monotonic version",{responses:refRace.map(x=>x.status),winner:winnerActor,versionAdvanced:true});
  }
  const oldContract=await getProject(ids.contractProject);
  const existingAcceptance=await db.commercialAgreementAcceptance.findFirstOrThrow({where:{projectId:ids.contractProject}});
  expect(await project("adminB",revision(oldContract,projectBody(oldContract,{title:"New title approved by administrator",agreementDetails:"New terms not yet accepted"}))),200);
  const changedContract=await getProject(ids.contractProject);
  const changedAgreement=await commercialAgreementState(db,ids.contractProject);assert.equal(changedAgreement.acceptedAt,null);
  expect(await invoiceCreate(ids.contractProject,25),409,"COMMERCIAL_AGREEMENT_NOT_ACCEPTED");
  const staleContract=await project("adminA",revision(oldContract,projectBody(oldContract,{notes:"A intended note only"})));
  if(baseline){
    expect(staleContract,200);
    const after=await getProject(ids.contractProject);assert.equal(after.title,oldContract.title);assert.equal(after.agreementDetails,oldContract.agreementDetails);
    const state=await commercialAgreementState(db,ids.contractProject);assert.equal(state.version,existingAcceptance.version);assert.ok(state.acceptedAt);
    const unauthorizedInvoice=await invoiceCreate(ids.contractProject,25);expect(unauthorizedInvoice,201);
    record("NEGATIVE CONTROL reproduced old agreement revival and new invoice via old acceptance",{staleStatus:staleContract.status,acceptanceRevived:true,invoiceStatus:unauthorizedInvoice.status,amount:25});
  }else{
    expect(staleContract,409,"EDIT_CONFLICT");
    const afterStale=await getProject(ids.contractProject);assert.equal(afterStale.title,changedContract.title);assert.equal(afterStale.agreementDetails,changedContract.agreementDetails);assert.equal(iso(afterStale),iso(changedContract));
    expect(await project("adminA",{entity:"project_update",id:oldContract.id,notes:"Missing revision"}),400,"INVALID_REVISION");
    expect(await project("adminA",revision(afterStale,{entity:"project_update",id:oldContract.id,notes:"Fresh note only"})),200);
    const afterNote=await getProject(ids.contractProject);assert.equal(afterNote.notes,"Fresh note only");assert.equal(afterNote.title,changedContract.title);assert.equal(afterNote.agreementDetails,changedContract.agreementDetails);
    const staleLegacy=await clientProject("adminA",{action:"project",projectId:oldContract.id,expectedUpdatedAt:iso(oldContract),title:oldContract.title,agreementDetails:oldContract.agreementDetails,notes:"Legacy stale notes"});
    expect(staleLegacy,409,"EDIT_CONFLICT");
    const beforeRace=await db.clientProject.update({where:{id:ids.contractProject},data:{updatedAt:new Date(Date.now()+10000)}});
    const simultaneous=await Promise.all([
      project("adminA",revision(beforeRace,{entity:"project_update",id:beforeRace.id,notes:"Concurrent project notes A"})),
      clientProject("adminB",{action:"project",projectId:beforeRace.id,expectedUpdatedAt:iso(beforeRace),notes:"Concurrent project notes B"})
    ]);
    assert.deepEqual(simultaneous.map(x=>x.status).sort(),[200,409]);expect(simultaneous.find(x=>x.status===409),409,"EDIT_CONFLICT");
    const winner=await getProject(ids.contractProject);assert.ok(winner.updatedAt>beforeRace.updatedAt);assert.equal(winner.notes,simultaneous[0].status===200?"Concurrent project notes A":"Concurrent project notes B");assert.equal(winner.title,changedContract.title);assert.equal(winner.agreementDetails,changedContract.agreementDetails);
    const oldHistory=await db.commercialAgreementAcceptance.findFirstOrThrow({where:{projectId:ids.contractProject}});
    assert.deepEqual(oldHistory,existingAcceptance);
    const current=await commercialAgreementState(db,ids.contractProject);assert.equal(current.acceptedAt,null);assert.notEqual(current.version,existingAcceptance.version);
    expect(await invoiceCreate(ids.contractProject,25),409,"COMMERCIAL_AGREEMENT_NOT_ACCEPTED");assert.equal(await db.clientInvoice.count({where:{projectId:ids.contractProject}}),0);
    await assert.rejects(()=>db.clientInvoice.create({data:{projectId:ids.contractProject,number:"QA028-blocked-direct",amount:25,type:"STANDARD",status:"DUE"}}));
    record("Stale project and legacy route conflicts, concurrent metadata race, acceptance history and invoice guard preserved",{staleStatus:staleContract.status,legacyStatus:staleLegacy.status,simultaneousResponses:simultaneous.map(x=>x.status),oldAcceptanceUnchanged:true,currentAgreementAccepted:false,newInvoices:0});
    // No permission escalation through revision/detail/legacy metadata endpoints.
    const refRow=await getReferral(ids.legacyRef);const pRow=await getProject(ids.contractProject);
    const denied=await Promise.all([
      referral("limited",revision(refRow,{id:refRow.id,adminNotes:"Forbidden"})),
      referral("amb",revision(refRow,{id:refRow.id,adminNotes:"Forbidden"})),
      project("limited",revision(pRow,{entity:"project_update",id:pRow.id,notes:"Forbidden"})),
      clientProject("limited",{action:"project",projectId:pRow.id,expectedUpdatedAt:iso(pRow),notes:"Forbidden"}),
      referral("adminA",revision(refRow,{id:refRow.id,adminNotes:"Cross-origin"}),"https://example.invalid"),
      project("adminA",revision(pRow,{entity:"project_update",id:pRow.id,notes:"Cross-origin"}),"https://example.invalid"),
      call(R.GET,req("GET","/api/admin/referrals?mode=detail&id="+refRow.id,"limited")),
      call(P.GET,req("GET","/api/admin/partners?scope=projects&view=detail&projectId="+pRow.id,"limited"))
    ]);
    for(const r of denied) expect(r,403);
    assert.equal(iso(await getProject(pRow.id)),iso(pRow));assert.equal(iso(await getReferral(refRow.id)),iso(refRow));
    record("Unauthorized role, restricted scope, cross-origin and detail access all blocked without revision changes",{responses:denied.map(x=>x.status)});
    // The legacy status entry point shares the same revision/paid guards,
    // and client conversion is a conditional write, not a bypass.
    const paidAlias=await getReferral(ids.legacyRef);
    expect(await project("adminA",{entity:"referral",id:paidAlias.id,status:"CONTACTED",expectedUpdatedAt:iso(paidAlias)}),409);
    assert.equal(iso(await getReferral(paidAlias.id)),iso(paidAlias));
    const conversion=await db.partnerReferral.create({data:{id:"qa028-conversion-guard",name:"QA conversion guard",status:"INTERESTED",adminDecision:"ACCEPTED",commissionStatus:"VERIFYING"}});
    const conversionBody=(row,label)=>({referralId:row.id,expectedUpdatedAt:iso(row),name:"QA converted "+label,email:"qa028-conversion-"+label.toLowerCase()+"@example.invalid",phone:"+120255501"+(label==="A"?"01":"02"),sendInvite:false,preferredLanguage:"en"});
    const conversionCall=(user,body,origin)=>call(convert,req("POST","/api/admin/clients",user,body,origin));
    expect(await referral("adminB",revision(conversion,{id:conversion.id,adminNotes:"B changed referral before conversion"})),200);
    const afterConversionEdit=await getReferral(conversion.id);
    expect(await conversionCall("adminA",conversionBody(conversion,"A")),409,"EDIT_CONFLICT");
    expect(await conversionCall("adminA",{...conversionBody(afterConversionEdit,"A"),expectedUpdatedAt:null}),400,"INVALID_REVISION");
    await db.adminProfile.update({where:{userId:ids.limited},data:{permissions:["clients"]}});
    expect(await conversionCall("limited",conversionBody(afterConversionEdit,"A")),403);
    expect(await conversionCall("adminA",conversionBody(afterConversionEdit,"A"),"https://example.invalid"),403);
    assert.equal(await db.user.count({where:{email:{startsWith:"qa028-conversion-"}}}),0);
    const conversions=await Promise.all([conversionCall("adminA",conversionBody(afterConversionEdit,"A")),conversionCall("adminB",conversionBody(afterConversionEdit,"B"))]);
    assert.deepEqual(conversions.map(x=>x.status).sort(),[201,409]);expect(conversions.find(x=>x.status===409),409,"EDIT_CONFLICT");
    assert.equal(await db.user.count({where:{email:{startsWith:"qa028-conversion-"}}}),1);
    const converted=await getReferral(conversion.id);assert.equal(converted.status,"CONVERTED");assert.equal(converted.adminDecision,"CONVERTED_TO_CLIENT");
    assert.equal(converted.convertedClientId,conversions.find(x=>x.status===201).body.client.id);
    assert.equal(conversions.find(x=>x.status===201).body.inviteSent,false);
    record("Legacy referral alias and conversion CAS cannot bypass financial/revision guards or leave an extra client",{staleConversion:409,missingRevision:400,clientsOnly:403,crossOrigin:403,raceResponses:conversions.map(x=>x.status),createdClients:1,emailInvited:false});
    // Read actual role-scoped dashboards and verify $200/$50 modern ledger
    // stays separate from legacy paid commission $200.
    const cv=expect(await call(clientDash,req("GET","/api/client/dashboard","modernClient")),200);
    const av=expect(await call(ambassadorDash,req("GET","/api/ambassador/dashboard","amb")),200);
    assert.equal(cv.projects.length,1);assert.equal(cv.projects[0].id,ids.modernProject);
    assert.equal(cv.payments.length,1);assert.equal(cv.payments[0].amount,200);
    const summary=av.stats.rewardsByCurrency.find(x=>x.currency==="USD");
    const commission=av.stats.commissionsByCurrency.find(x=>x.currency==="USD");
    assert.equal(summary.expected,"50.00");assert.equal(summary.paid,"0.00");
    assert.equal(Number(commission.paid),200);assert.equal(Number(commission.approved),0);
    assert.equal(await db.clientInvoice.count(),2);assert.equal(await db.ambassadorReward.count(),1);
    assert.equal(await db.invoiceRefund.count(),0);assert.equal(await db.commissionRecovery.count(),0);
    record("Modern client, ambassador and legacy commission remain separately reconciled",{clientPaid:200,modernRewardExpected:summary.expected,legacyCommissionPaid:commission.paid,legacyCommissionDue:commission.approved,invoiceCount:await db.clientInvoice.count(),rewardCount:await db.ambassadorReward.count()});
  }
}
try{
  await scenario();
  console.log("AMEL028_RESULT",JSON.stringify({mode:baseline?"exact-baseline-negative-control":"candidate-protection",checks,ok:true}));
}catch(err){
  console.error("AMEL028_FAILURE",err?.message||"unknown error",err?.stack?.split("\n").slice(0,6).join("\n"));
  process.exitCode=1;
}finally{
  await db.$disconnect();
  Module._resolveFilename=resolve;
}
