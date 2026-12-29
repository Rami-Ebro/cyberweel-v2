import { PrismaClient } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
assert.equal(process.env.DATABASE_URL,"postgresql://qa015@127.0.0.1:55416/qa015?schema=public","QA ONLY — exact local database required");
const db=new PrismaClient();
const url='http://127.0.0.1:3415'; const origin='http://localhost:3415';
const now=new Date().toISOString();
const report=[];let failed=0;
const result=(name,ok,evidence)=>{report.push({name,ok,evidence}); console.log((ok?'PASS':'FAIL')+' | '+name+' | '+JSON.stringify(evidence)); if(!ok)failed++;fs.writeFileSync(path.join(os.tmpdir(),'amel015-finance-results.json'),JSON.stringify(report,null,2));};
const check=(name,ok,evidence)=>result(name,Boolean(ok),evidence);
async function req(path,body,session='',status=200,method=body===undefined?'GET':'POST',label=path){
 const headers={origin:origin,'content-type':'application/json'};if(session)headers.cookie=session;
 const r=await fetch(url+path,{method,headers,...(body!==undefined?{body:JSON.stringify(body)}:{})});
 const raw=await r.text();let j;try{j=JSON.parse(raw)}catch{j={nonJson:true,excerpt:raw.slice(0,240)}}
 check(label,r.status===status,{expected:status,actual:r.status,error:j.error??j.code??null});
 if(r.status!==status && status<400){throw Error('Unexpected response '+label+' '+r.status+' '+JSON.stringify(j).slice(0,600))}
 return {body:j,cookie:r.headers.get('set-cookie')?.split(';')[0],status:r.status};
}
const pw='QA-only-AMPLE-015!abcdef';
const login=async(email,label)=> (await req('/api/partner/login',{identifier:email,password:pw},'',200,'POST',label)).cookie;
const clientData=i=>({name:'AMEL015 Synthetic Client '+i,email:'client'+i+'@example.invalid',phone:'20255501'+String(i).padStart(2,'0'),company:'AMEL015 Test Company '+i,needs:'Synthetic testing only',contactMethod:'Email',notes:'QA only'});
const referralRevision=async(id,session)=>(await req('/api/admin/referrals?mode=detail&id='+encodeURIComponent(id),undefined,session)).body.referral.updatedAt;
const approve=async(id,session)=>req('/api/admin/referrals',{id,expectedUpdatedAt:await referralRevision(id,session),status:'INTERESTED',adminDecision:'ACCEPTED',commissionStatus:'VERIFYING'},session,200,'PATCH','Accept and save referral');
const conversion=async(d,referralId,session)=>req('/api/admin/clients',{...d,referralId,expectedUpdatedAt:await referralRevision(referralId,session),password:pw,sendInvite:false,preferredLanguage:'en'},session,201,'POST','Convert approved referral');
const project=async(cid,rid,session,title='AMEL015 Contract',stages='Discovery\nDelivery',financialPlan='400\n600')=>{
 const response=await req('/api/admin/projects',{clientId:cid,referralId:rid,title,currency:'USD',stages,financialPlan,agreementDetails:'Synthetic commercial agreement for QA only'},session,201,'POST','Create staged project');
 const pid=response.body.project.id;
 assert.equal(await db.clientInvoice.count({where:{projectId:pid}}),0,'No invoice before client acceptance');
 const user=await db.user.findUniqueOrThrow({where:{id:cid}});
 const clientSession=await login(user.email,'Client login to review commercial agreement');
 const view=(await req('/api/client/dashboard',undefined,clientSession)).body;
 const agreement=view.projects.find(x=>x.id===pid).agreement;
 assert.ok(agreement.ready&&agreement.version&&!agreement.acceptedAt);
 await req('/api/client/agreements',{projectId:pid,version:agreement.version,accept:true},clientSession,200,'POST','Client explicitly accepts agreement');
 assert.equal(await db.clientInvoice.count({where:{projectId:pid}}),1,'Initial invoice after acceptance');
 return response;
};
const sget=async(pid,a)=> (await req('/api/admin/project-stages?projectId='+pid,undefined,a)).body.projects[0];
const rewardRows=async(pid)=>db.ambassadorReward.findMany({where:{projectId:pid},orderBy:{baseAmount:'asc'}});
const pay=(invoiceId,a,ref='QA-PAY-01',status=200)=>req('/api/admin/invoices',{action:'payment',invoiceId,paymentMethod:'QA mock payment',paymentReference:ref,paidAt:now},a,status,'POST','Register invoice payment '+ref);
const stageUpdate=(stageId,a,status='COMPLETED',approved=true,expected=200)=>req('/api/admin/project-stages',{action:'update',stageId,status,approved},a,expected,'POST','Update stage '+status+' approved='+approved);
try {
 const dbInfo=await db.$queryRaw`SELECT current_database() AS db, inet_server_addr()::text AS host, inet_server_port() AS port`;
 assert.equal(dbInfo[0].db,'qa015');assert.equal(dbInfo[0].host,'127.0.0.1/32');assert.equal(dbInfo[0].port,55416);
 assert.equal(await db.user.count(),0);check('Independent PostgreSQL, empty database',true,dbInfo);
 const setup=await fetch(url+'/api/admin/setup',{method:'POST',headers:{origin:origin,'content-type':'application/json','x-admin-key':'QA015-local-only-key'},body:JSON.stringify({name:'AMEL015 Synthetic Owner',email:'owner@example.invalid',password:pw})});
 if(setup.status!==200)console.error('SETUP RESPONSE',setup.status,await setup.text()); assert.equal(setup.status,200);check('Create synthetic administrator',true,setup.status);
 const a=await login('owner@example.invalid','Owner login');
 const app=(await req('/api/applications',{type:'AMBASSADOR',name:'AMEL015 Synthetic Ambassador',email:'ambassador@example.invalid',phone:'2025550100',age:35,market:'QA market'},'',201,'POST','Ambassador application')).body;
 const userPending=await db.user.findUnique({where:{email:'ambassador@example.invalid'}});check('No account before acceptance',!userPending,{applicationId:app.applicationId});
 const accepted=await req('/api/admin/ambassadors',{entity:'application',id:app.applicationId,status:'ACCEPTED'},a,200,'PATCH','Approve ambassador');
 check('External mail disabled, no real message',accepted.body.invitationSent===false&&accepted.body.inviteError==='EMAIL_NOT_CONFIGURED',{invitationSent:accepted.body.invitationSent,error:accepted.body.inviteError});
 const amb=await db.ambassador.findFirst({include:{user:true}});assert.equal(amb.status,'ACTIVE');assert.equal(amb.user.email,'ambassador@example.invalid');
 const again=await req('/api/admin/ambassadors',{entity:'application',id:app.applicationId,status:'ACCEPTED'},a,200,'PATCH','Repeat ambassador acceptance');
 check('Idempotent acceptance',again.body.idempotent===true&&await db.ambassador.count()===1,{ambassadorCount:await db.ambassador.count()});
 const token=randomBytes(32).toString('hex');await db.passwordResetToken.create({data:{userId:amb.userId,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+600000)}});
 await req('/api/partner/reset-password',{token,password:pw},'',200,'POST','Set password using synthetic invitation token');
 await req('/api/partner/reset-password',{token,password:pw},'',400,'POST','Reject reused invitation token');
 const b=await login('ambassador@example.invalid','Ambassador login');await req('/api/ambassador/dashboard',undefined,b,428,'GET','Profile required before dashboard');
 await req('/api/profile',{capability:'AMBASSADOR',age:35,phone:'2025550100',country:'QA',contactMethod:'Email',payoutMethod:'QA mock method',payoutDetails:'Synthetic test, not payment account'},b,200,'POST','Complete ambassador profile');
 let dash=(await req('/api/ambassador/dashboard',undefined,b)).body;assert.ok(dash.ambassador.code.startsWith('CWA-'));
 const d=clientData(1);const referral=(await req('/api/ambassador/dashboard',d,b,201,'POST','Ambassador creates referral')).body.referral;
 check('Correct ambassador attribution',referral.ambassadorId===amb.id,{ambassadorId:referral.ambassadorId,referralId:referral.id});
 await req('/api/ambassador/dashboard',d,b,409,'POST','Reject duplicate referral');
 await req('/api/admin/clients',{...d,referralId:referral.id,expectedUpdatedAt:await referralRevision(referral.id,a),password:pw,sendInvite:false},a,409,'POST','Reject conversion prior to approval');
 await approve(referral.id,a);
 const client=(await conversion(d,referral.id,a)).body.client;const c=await login(d.email,'Client login');
 await req('/api/admin/clients',{...d,referralId:referral.id,expectedUpdatedAt:await referralRevision(referral.id,a),password:pw},a,409,'POST','Reject duplicate conversion');
 const p=(await project(client.id,referral.id,a)).body.project;
 let ss=await sget(p.id,a);let [s1,s2]=ss.projectStages;let rewards=await rewardRows(p.id);
 check('Project attribution, two stages, one first invoice, expected rewards',p.referralId===referral.id&&Number(s1.amount)===400&&Number(s2.amount)===600&&Number(s1.invoice?.amount)===400&&s2.invoice===null&&rewards.length===2&&rewards.every(r=>r.status==='EXPECTED')&&rewards.map(r=>Number(r.amount)).join(',')==='40,60',{stages:ss.projectStages.map(x=>({name:x.name,amount:x.amount,invoice:x.invoice?.amount})),rewards:rewards.map(x=>({amount:String(x.amount),status:x.status})),rate:p.ambassadorRewardRate});
 await req('/api/admin/projects',{clientId:client.id,referralId:referral.id,title:'QA duplicate',currency:'USD',stages:'QA',financialPlan:'1'},a,409,'POST','Reject reused referral on second project');
 await req('/api/admin/project-execution',{action:'close',projectId:p.id},a,409,'POST','Cannot close unpaid unfinished contract');
 await req('/api/admin/project-stages',{action:'start_stage',stageId:s2.id},a,409,'POST','Cannot start stage two early');
 await stageUpdate(s1.id,a,'COMPLETED',true,409);
 await req('/api/admin/rewards',{action:'reward_status',rewardId:rewards[0].id,status:'PAID'},a,409,'POST','Cannot settle expected reward');
 await req('/api/admin/invoices',{action:'invoice',projectId:p.id,amount:400,currency:'USD'},a,409,'POST','Prevent unlinked standard invoice');
 await req('/api/admin/invoices',{action:'payment',invoiceId:s1.invoice.id,paymentMethod:'QA',paymentReference:'QA bypass',paidAt:now},b,403,'POST','Ambassador cannot record payment');
 await req('/api/admin/project-stages',{action:'start_stage',stageId:s1.id},a,200,'POST','Start first stage, reuse existing invoice');
 await req('/api/admin/project-stages',{action:'start_stage',stageId:s1.id},a,200,'POST','Repeat first stage start');
 check('No duplicate initial invoice',await db.clientInvoice.count({where:{projectId:p.id,type:'STANDARD'}})===1,{invoiceCount:await db.clientInvoice.count({where:{projectId:p.id}})});
 const pay1=await pay(s1.invoice.id,a);
 check('Payment associated with intended stage',pay1.body.stageId===s1.id,{stageId:pay1.body.stageId,expected:s1.id});
 await pay(s1.invoice.id,a,'QA-PAY-01-duplicate',409);
 rewards=await rewardRows(p.id);check('Payment alone not earned',rewards[0].status==='EXPECTED',rewards.map(x=>x.status));
 await stageUpdate(s1.id,a);
 rewards=await rewardRows(p.id);check('First reward earned exactly once after approval',rewards[0].status==='EARNED'&&Number(rewards[0].amount)===40&&rewards.length===2,rewards.map(x=>({amount:String(x.amount),status:x.status})));
 await stageUpdate(s1.id,a);
 check('Repeat approval no duplicate reward',await db.ambassadorReward.count({where:{projectId:p.id}})===2,{count:await db.ambassadorReward.count({where:{projectId:p.id}})});
 const rw=rewards[0];
 const settlement={action:'reward_status',rewardId:rw.id,status:'PAID',paymentMethod:'QA mock method',paymentReference:'QA-PAYOUT-1',paymentDate:now};
 await req('/api/admin/rewards',settlement,a,400,'POST','Reject settlement without proof');
 await req('/api/admin/rewards',{...settlement,paymentAttachmentUrl:'https://qa015.private.blob.vercel-storage.com/ambassador-rewards/other/proof/synthetic.pdf',paymentAttachmentName:'proof.pdf',paymentAttachmentType:'application/pdf'},a,400,'POST','Reject proof not belonging to reward');
 const proof={paymentAttachmentUrl:'https://qa015.private.blob.vercel-storage.com/ambassador-rewards/'+rw.id+'/proof/synthetic.pdf',paymentAttachmentName:'synthetic.pdf',paymentAttachmentType:'application/pdf'};
 await req('/api/admin/rewards',{...settlement,...proof},a,200,'POST','Record synthetic settlement using local Blob fixture');
 const settled=await db.ambassadorReward.findUnique({where:{id:rw.id}});check('First reward marked paid once',settled.status==='PAID'&&Number(settled.amount)===40,{amount:String(settled.amount),status:settled.status});
 await req('/api/admin/rewards',{...settlement,...proof},a,200,'POST','Re-submit payment proof for same reward');
 const paidAudit=await db.adminAuditLog.count({where:{entityId:rw.id,action:'AMBASSADOR_REWARD_PAID'}});
 check('Sequential repeated proof does not record second settlement',paidAudit===1,{settlementAuditCount:paidAudit});
 await req('/api/admin/rewards',{action:'reward_status',rewardId:rw.id,status:'CANCELLED',cancelReason:'QA cancellation'},a,409,'POST','Paid reward cannot be cancelled directly');
 await req('/api/admin/project-stages',{action:'start_stage',stageId:s2.id},a,200,'POST','Start second stage');
 ss=await sget(p.id,a);s2=ss.projectStages[1];check('Second stage invoice matches amount',Number(s2.invoice?.amount)===600,{invoice:s2.invoice});
 // Simultaneous recording of the same second invoice.
 const simultaneous=await Promise.all([fetch(url+'/api/admin/invoices',{method:'POST',headers:{origin:origin,'content-type':'application/json',cookie:a},body:JSON.stringify({action:'payment',invoiceId:s2.invoice.id,paymentMethod:'QA',paymentReference:'QA-PAY-02',paidAt:now})}),fetch(url+'/api/admin/invoices',{method:'POST',headers:{origin:origin,'content-type':'application/json',cookie:a},body:JSON.stringify({action:'payment',invoiceId:s2.invoice.id,paymentMethod:'QA',paymentReference:'QA-PAY-02',paidAt:now})})]);
 const statuses=simultaneous.map(r=>r.status).sort();check('Concurrent invoice payment exactly once',statuses.join(',')==='200,409',statuses);await Promise.all(simultaneous.map(r=>r.text()));
 await stageUpdate(s2.id,a);await req('/api/admin/project-execution',{action:'close',projectId:p.id},a,200,'POST','Close fully paid approved project');
 const admin=(await req('/api/admin/rewards',undefined,a)).body;const clientView=(await req('/api/client/dashboard',undefined,c)).body;dash=(await req('/api/ambassador/dashboard',undefined,b)).body;
 const money=dash.stats.rewardsByCurrency.find(x=>x.currency==='USD');const cp=clientView.projects.find(x=>x.id===p.id);const ar=admin.rewards.filter(x=>x.projectId===p.id);
 check('Reconcile all three dashboards',cp.status==='COMPLETED'&&cp.projectStages.every(x=>x.paymentStatus==='PAID')&&cp.invoices.reduce((x,y)=>x+y.amount,0)===1000&&ar.reduce((x,y)=>x+Number(y.amount),0)===100&&money.total==='100.00'&&money.paid==='40.00'&&money.earned==='60.00'&&money.expected==='0.00',{clientTotal:cp.invoices.reduce((x,y)=>x+y.amount,0),clientStatus:cp.status,adminRewards:ar.map(x=>({amount:x.amount,status:x.status})),ambassadorTotals:money});
 await req('/api/admin/rewards',undefined,b,403,'GET','Ambassador cannot read admin rewards');
 await req('/api/client/dashboard',undefined,b,403,'GET','Ambassador cannot read client dashboard');
 // Additional finance edge cases use separate synthetic contract.
 const d2=clientData(2);const ref2=(await req('/api/ambassador/dashboard',d2,b,201,'POST','Create second test referral')).body.referral;
 await approve(ref2.id,a);const c2=(await conversion(d2,ref2.id,a)).body.client;
 const p2=(await project(c2.id,ref2.id,a,'AMEL015 Boundary Contract','First\nSecond','200\n300')).body.project;
 let stages2=(await sget(p2.id,a)).projectStages;check('Next successful project gets 15% tier',Number(p2.ambassadorRewardRate)===15,{rate:p2.ambassadorRewardRate});
 // Test alternate legacy rewards endpoint with no invoice paid (must NOT produce earned reward).
 await req('/api/admin/team',{name:'AMEL015 Rewards Only Admin',identifier:'rewards-only@example.invalid',password:pw,permissions:['rewards']},a,201,'POST','Create restricted rewards manager');
 const limited=await login('rewards-only@example.invalid','Rewards manager login');
 await req('/api/admin/invoices',undefined,limited,403,'GET','Rewards-only manager cannot view invoices');
 const bypass=await fetch(url+'/api/admin/rewards',{method:'POST',headers:{origin:origin,'content-type':'application/json',cookie:limited},body:JSON.stringify({action:'stage_update',stageId:stages2[0].id,status:'COMPLETED',paymentStatus:'PAID',approved:true})});
 const bjson=await bypass.json();const rr2=await rewardRows(p2.id);const inv2=await db.clientInvoice.findFirst({where:{projectId:p2.id,type:'STANDARD'}});
 check('Rewards path cannot mark unpaid invoice as earned',bypass.status===409&&rr2.find(r=>r.projectStageId===stages2[0].id)?.status==='EXPECTED'&&inv2.status==='DUE',{http:bypass.status,invoice:inv2.status,reward:rr2.find(r=>r.projectStageId===stages2[0].id)?.status,stagePayment:bjson.stage?.paymentStatus});
 // Simultaneous settlement of the remaining normal earned reward.
 const secondReward=(await rewardRows(p.id))[1];
 const settle2={...settlement,rewardId:secondReward.id,paymentReference:'QA-PAYOUT-2',paymentAttachmentUrl:'https://qa015.private.blob.vercel-storage.com/ambassador-rewards/'+secondReward.id+'/proof/synthetic.pdf',paymentAttachmentName:'synthetic.pdf',paymentAttachmentType:'application/pdf'};
 const raw=async(path,body,session=a)=>{const r=await fetch(url+path,{method:'POST',headers:{origin,'content-type':'application/json',cookie:session},body:JSON.stringify(body)});return {status:r.status,body:await r.json()}};
 const settleRace=await Promise.all([raw('/api/admin/rewards',settle2),raw('/api/admin/rewards',settle2)]);
 const auditRace=await db.adminAuditLog.count({where:{entityId:secondReward.id,action:'AMBASSADOR_REWARD_PAID'}});
 check('Concurrent reward settlement exactly once',auditRace===1&&settleRace.some(x=>x.status===200)&&settleRace.every(x=>[200,409].includes(x.status)),{http:settleRace.map(x=>x.status),settlementAuditCount:auditRace,amount:String((await db.ambassadorReward.findUnique({where:{id:secondReward.id}})).amount)});
 // AMEL-017 retires the legacy RETURN path. Its separate integration suite
 // exercises the linked, approved refund, reversal and compensating correction lifecycle.
 await req('/api/admin/invoices',{action:'invoice',projectId:p.id,type:'RETURN',amount:1000,currency:'USD',status:'DUE'},a,409,'POST','Legacy return invoice bypass rejected');
 check('Legacy return cannot affect commercial balances',await db.clientInvoice.count({where:{projectId:p.id,type:'RETURN'}})===0,{returns:0});
 // Independent project: race on issuing stage two.
 const d3=clientData(3);const ref3=(await req('/api/ambassador/dashboard',d3,b,201,'POST','Create third test referral')).body.referral;await approve(ref3.id,a);
 const c3=(await conversion(d3,ref3.id,a)).body.client;
 const p3=(await project(c3.id,ref3.id,a,'AMEL015 Race Contract','First\nSecond','125\n175')).body.project;
 const st3=(await sget(p3.id,a)).projectStages;await pay(st3[0].invoice.id,a,'QA-PAY-03');await stageUpdate(st3[0].id,a);
 const startRace=await Promise.all(Array.from({length:4},()=>raw('/api/admin/project-stages',{action:'start_stage',stageId:st3[1].id})));
 const inv3=await db.clientInvoice.findMany({where:{projectId:p3.id,type:'STANDARD'}});
 check('Concurrent stage start issues exactly one invoice per stage',inv3.length===2&&inv3.every(x=>x.stageId)&&new Set(startRace.map(x=>x.body.invoice?.id)).size===1,{http:startRace.map(x=>x.status),invoiceCount:inv3.length,amounts:inv3.map(x=>String(x.amount)),numbers:inv3.map(x=>x.number)});
 const c3session=await login(d3.email,'Third client login');
 const isolatedClient=(await req('/api/client/dashboard',undefined,c3session)).body;
 check('Separate client dashboards isolate projects',isolatedClient.projects.length===1&&isolatedClient.projects[0].id===p3.id,{projectTitles:isolatedClient.projects.map(x=>x.title)});
 // Mark a not-started second stage cancelled on independent unpaid project; compare rows versus summary.
 const d4=clientData(4);const ref4=(await req('/api/ambassador/dashboard',d4,b,201,'POST','Create cancellation test referral')).body.referral;await approve(ref4.id,a);
 const c4=(await conversion(d4,ref4.id,a)).body.client;const p4=(await project(c4.id,ref4.id,a,'AMEL015 Cancellation Contract','First\nSecond','50\n150')).body.project;
 const st4=(await sget(p4.id,a)).projectStages;
 await stageUpdate(st4[1].id,a,'CANCELLED',false);
 const r4=await rewardRows(p4.id);check('Unpaid cancelled stage reward is cancelled',r4.find(r=>r.projectStageId===st4[1].id)?.status==='CANCELLED',{rewards:r4.map(r=>({status:r.status,amount:String(r.amount)}))});
 const ambEnd=(await req('/api/ambassador/dashboard',undefined,b)).body;
 const allRewards=await db.ambassadorReward.findMany({where:{ambassadorId:amb.id,currency:'USD'}});
 const realExpected=allRewards.filter(r=>r.status==='EXPECTED').reduce((n,r)=>n+Number(r.amount),0);
 const displayed=ambEnd.stats.rewardsByCurrency.find(x=>x.currency==='USD');
 check('Dashboard expected balance excludes cancelled rewards',Math.abs(Number(displayed.expected)-realExpected)<0.001,{displayedExpected:displayed.expected,sumOfExpectedRows:realExpected,cancelled:allRewards.filter(r=>r.status==='CANCELLED').map(r=>String(r.amount))});
 // Public referral duplicate pre-conversion (same synthetic lead with valid code).
 const publicLead={name:'AMEL015 Public Lead',email:'public-lead@example.invalid',phone:'2025550199',notes:'QA only',referralCode:dash.ambassador.code};
 const public1=await raw('/api/referrals',publicLead,'');const public2=await raw('/api/referrals',publicLead,'');
 const publicCount=await db.partnerReferral.count({where:{email:publicLead.email}});
 check('Public referral creation unique before conversion',public1.status===201&&public2.status===409&&publicCount===1,{http:[public1.status,public2.status],count:publicCount});
 const raceLead={name:'AMEL015 Concurrent Lead',email:'concurrent@example.invalid',phone:'2025550188',notes:'QA only',needs:'QA only',referralCode:dash.ambassador.code};
 const cross=await Promise.all([raw('/api/referrals',raceLead,''),raw('/api/ambassador/dashboard',raceLead,b),raw('/api/referrals',{...raceLead,email:'CONCURRENT@example.invalid',phone:'+12025550188'},'')]);
 const crossCount=await db.partnerReferral.count({where:{email:{equals:'concurrent@example.invalid',mode:'insensitive'}}});
 check('Concurrent direct/public referral identity creates exactly one',crossCount===1&&cross.filter(x=>x.status===201).length===1&&cross.filter(x=>x.status===409).length===2,{http:cross.map(x=>x.status),count:crossCount});
 // Historical null link: unambiguous legacy mapping is read-only and valid.
 const legacyInvoice=await db.clientInvoice.findFirst({where:{projectId:p3.id,stageId:st3[1].id}});
 await db.clientInvoice.update({where:{id:legacyInvoice.id},data:{stageId:null}});
 const oldmap=(await sget(p3.id,a)).projectStages.find(x=>x.id===st3[1].id);
 check('Legacy invoice mapping preserves existing row',oldmap.invoice?.id===legacyInvoice.id,{invoice:oldmap.invoice?.id,stageId:legacyInvoice.stageId});
 // Historical extra duplicate: do not silently assign or issue another invoice.
 await db.clientInvoice.create({data:{projectId:p3.id,number:'QA-OLD-DUPLICATE',type:'STANDARD',amount:175,currency:'USD',status:'DUE'}});
 const blocked=await raw('/api/admin/project-stages',{action:'start_stage',stageId:st3[1].id});
 check('Ambiguous historical invoices block new stage operation',blocked.status===409,{http:blocked.status,invoiceCount:await db.clientInvoice.count({where:{projectId:p3.id,type:'STANDARD'}})});
 // Even pre-existing inconsistent financial rows must not authorize a fresh payment.
 const forged=rr2.find(r=>r.projectStageId===stages2[0].id);
 await db.projectStage.update({where:{id:stages2[0].id},data:{status:'COMPLETED',paymentStatus:'PAID',approvedAt:new Date()}});
 await db.ambassadorReward.update({where:{id:forged.id},data:{status:'EARNED',earnedAt:new Date()}});
 const forgedProof={...settlement,rewardId:forged.id,paymentReference:'QA-FORGED-LEGACY',paymentAttachmentUrl:'https://qa015.private.blob.vercel-storage.com/ambassador-rewards/'+forged.id+'/proof/synthetic.pdf',paymentAttachmentName:'synthetic.pdf',paymentAttachmentType:'application/pdf'};
 const blockedSettlement=await raw('/api/admin/rewards',forgedProof);
 check('Existing inconsistent reward cannot be settled against unpaid invoice',blockedSettlement.status===409&&(await db.ambassadorReward.findUnique({where:{id:forged.id}})).status==='EARNED',{http:blockedSettlement.status});
 // Do not repair historical data in the application; reset synthetic fixture solely for subsequent clean checks.
 await db.projectStage.update({where:{id:stages2[0].id},data:{status:'NOT_STARTED',paymentStatus:'PENDING',approvedAt:null}});
 await db.ambassadorReward.update({where:{id:forged.id},data:{status:'EXPECTED',earnedAt:null}});
 const aiLead={name:'AMEL015 AI Lead',email:'ai-qa@example.invalid',phone:'2025550177',need:'QA only',languageName:'English',languageCode:'en',arabicSummary:'اختبار فقط'};
 const ai1=await raw('/api/ai/lead',aiLead,'');
 const ai2=await raw('/api/referrals',{...aiLead,notes:'QA only',referralCode:dash.ambassador.code},'');
 check('AI intake cannot be duplicated by public referral',ai1.status===201&&ai2.status===409&&await db.partnerReferral.count({where:{email:aiLead.email}})===1,{http:[ai1.status,ai2.status]});
 const phoneLead={name:'AMEL015 Phone Lead',phone:'+963998765432',notes:'QA only',needs:'QA only',referralCode:dash.ambassador.code};
 const phoneRace=await Promise.all([raw('/api/referrals',phoneLead,''),raw('/api/ambassador/dashboard',{...phoneLead,phone:'00963998765432'},b)]);
 check('Concurrent equivalent phone-only public/direct referral deduplicates',phoneRace.filter(x=>x.status===201).length===1&&phoneRace.filter(x=>x.status===409).length===1,{http:phoneRace.map(x=>x.status)});

 console.log('DONE',JSON.stringify({checks:report.length,failed}));
 if(failed)process.exitCode=1;
} catch(e){console.error('HARNESS BLOCKED',e);result('Harness completed',false,String(e));process.exitCode=1;}
finally{await db.$disconnect();}
