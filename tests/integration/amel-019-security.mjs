/**
 * AMEL-019 actual HTTP/API and PostgreSQL regression: synthetic accounts ONLY.
 * Refuses any external URL, live mail or blob credential. Use disposable local cluster
 * populated by migration-replay.mjs in the evidence package.
 */
import assert from 'node:assert/strict';
import { randomBytes,createHash,createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
assert.equal(process.env.DATABASE_URL, 'postgresql://qa019@127.0.0.1:55419/qa019?schema=public');
assert.ok(!process.env.RESEND_API_KEY&&!process.env.BLOB_READ_WRITE_TOKEN&&!process.env.VERCEL);
const db=new PrismaClient();
const result=[];
const origin='http://localhost:3419', base='http://127.0.0.1:3419',pw='Amel019-local-only-QA!',pw2='AMEL019-Replacement-Only!';
async function req(path,body,cookie='',method=body===undefined?'GET':'POST',headers={}){
 const r=await fetch(base+path,{method,redirect:'manual',headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 const raw=await r.text();let j;try{j=JSON.parse(raw)}catch{j={nonJson:true}}return {status:r.status,j,cookie:r.headers.get('set-cookie')?.split(';')[0],location:r.headers.get('location')};
}
function ck(label,pass,evidence){result.push({label,pass:Boolean(pass),evidence});console.log((pass?'PASS':'FAIL')+' | '+label+' | '+JSON.stringify(evidence))}
async function login(email,password=pw,remember=false){const r=await req('/api/partner/login',{identifier:email,password,remember});assert.equal(r.status,200,JSON.stringify(r.j));assert.ok(r.cookie&&r.cookie.startsWith('cyberweel_partner_session='));return r.cookie}
async function team(owner,tag,permissions){const email='amel019-'+tag+'@example.invalid';const r=await req('/api/admin/team',{name:'AMEL019 '+tag,identifier:email,password:pw,permissions},owner);assert.equal(r.status,201,JSON.stringify(r.j));return {email,cookie:await login(email),id:r.j.member.id}}
async function tokenFor(userId){const token=randomBytes(32).toString('hex');await db.passwordResetToken.create({data:{userId,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+600000)}});return token}
function redactedStatus(r){return {status:r.status,code:r.j?.code||r.j?.error||null}}
async function dashboard(cookie){return req('/api/ambassador/dashboard',undefined,cookie)}
async function notifications(cookie){return req('/api/admin/notifications',undefined,cookie)}
function hasSecret(obj){return /"passwordHash"|"credentialBinding"|"tokenHash"|"internalNotes"/.test(JSON.stringify(obj))}
try {
 const info=await db.$queryRaw`SELECT current_database() AS db, inet_server_addr()::text AS host, inet_server_port() AS port`;assert.deepEqual(info[0],{db:'qa019',host:'127.0.0.1/32',port:55419});
 assert.equal(await db.user.count(),3,'fresh baseline only');
 const owner=await login('owner019@example.invalid');
 const teamCheck=await req('/api/admin/team',undefined,owner);ck('Owner authenticated after additive migrations',teamCheck.status===200,{currentStatus:teamCheck.status});
 const rawOwnerToken=owner.split('=')[1];const storedOwner=await db.authSession.findUnique({where:{tokenHash:createHash('sha256').update(rawOwnerToken).digest('hex')}});ck('Only hashed opaque token persisted in DB',/^[0-9a-f]{64}$/.test(rawOwnerToken)&&!!storedOwner&&!JSON.stringify(storedOwner).includes(rawOwnerToken),{stored:!!storedOwner,rawNotStored:!!storedOwner&&!JSON.stringify(storedOwner).includes(rawOwnerToken)});
 const oldTokenPayload=Buffer.from(JSON.stringify({userId:'owner019',expiresAt:Math.floor(Date.now()/1000)+1800,nonce:'synthetic-legacy-fixture'})).toString('base64url');const oldJwt=oldTokenPayload+'.'+createHmac('sha256',process.env.AUTH_SECRET).update(oldTokenPayload).digest('base64url');
 const legacy=await req('/api/admin/team',undefined,'cyberweel_partner_session='+oldJwt);ck('Legacy unverifiable sessions fail closed',legacy.status===403,{status:legacy.status});
 const clients=await team(owner,'clients-staff',['clients']);
 const projects=await team(owner,'project-staff',['clients','projects']);
 const ambStaff=await team(owner,'amb-staff',['ambassadors']);
 const no=await team(owner,'no-perms',[]);
 const overview=await team(owner,'overview',['overview']);
 const referrals=await team(owner,'referrals',['referrals']);
 const referrals2=await team(owner,'referrals2',['referrals']);
 const user=await db.user.findUniqueOrThrow({where:{id:'historical-client'}});
 const projectId='historical-proj',path='/api/admin/clients/'+user.id;
 const initial=await db.clientProject.findUniqueOrThrow({where:{id:projectId},include:{projectStages:true,invoices:true,ambassadorRewards:true}});
 const canonical=await req('/api/admin/projects',{clientId:user.id,title:'Blocked test',currency:'USD',stages:'A',financialPlan:'1'},clients.cookie);
 const legacyCreate=await req(path,{action:'project',title:'Blocked test legacy',currency:'USD',stages:'A',financialPlan:'1'},clients.cookie);
 ck('Neither canonical nor old create lets client-only admin create projects',canonical.status===403&&legacyCreate.status===403,{statuses:[canonical.status,legacyCreate.status]});
 const bad={action:'project',projectId,expectedUpdatedAt:initial.updatedAt.toISOString(),currency:'EUR',financialPlan:'9999',stages:'Changed',status:'COMPLETED',progress:100,agreementDetails:'changed'};
 const unauthorized=await req(path,bad,clients.cookie,'PATCH');ck('Client-only old edit denied',unauthorized.status===403,{status:unauthorized.status});
 const ownerEdit=await req(path,bad,owner,'PATCH');
 const legacyPartnerEdit=await req('/api/admin/partners',{entity:'project_update',id:projectId,projectId,expectedUpdatedAt:initial.updatedAt.toISOString(),title:initial.title,currency:'EUR',financialPlan:'9999',stages:'Changed',projectStatus:'COMPLETED',progress:100,agreementDetails:'changed'},owner,'PATCH');
 ck('Even owner cannot corrupt staged project through old edit paths',ownerEdit.status===409&&legacyPartnerEdit.status===409,{statuses:[ownerEdit.status,legacyPartnerEdit.status],codes:[ownerEdit.j.code,legacyPartnerEdit.j.code]});
 const after=await db.clientProject.findUniqueOrThrow({where:{id:projectId},include:{projectStages:true,invoices:true,ambassadorRewards:true}});
 ck('Denied edits preserved complete project, invoice, stage and reward rows',JSON.stringify(initial)===JSON.stringify(after),{unchanged:JSON.stringify(initial)===JSON.stringify(after)});
 const meta=await req(path,{action:'project',projectId,expectedUpdatedAt:initial.updatedAt.toISOString(),title:'QA renamed project metadata',currency:initial.currency,financialPlan:initial.financialPlan,stages:initial.stages,status:initial.status,progress:initial.progress},projects.cookie,'PATCH');
 ck('Authorized safe legacy metadata edit still available',meta.status===200,{status:meta.status,code:meta.j.code});
 const partnerMetadata=await req('/api/admin/partners',{entity:'project_update',id:projectId,expectedUpdatedAt:meta.j.project.updatedAt,title:'QA safe metadata second route'},projects.cookie,'PATCH');ck('Authorized metadata edit through alternate legacy route',partnerMetadata.status===200,{status:partnerMetadata.status});
 const alias=await req(path,{action:'project',clientId:'untrusted-wrong-id',title:'AMEL019 QA legacy alias',currency:'USD',stages:'One\nTwo',financialPlan:'100\n200',agreementDetails:'Synthetic commercial agreement for QA only'},projects.cookie);const aliased=alias.status===201?await db.clientProject.findUnique({where:{id:alias.j.project.id},include:{projectStages:true,invoices:true}}):null;ck('Canonical creation through old path binds correct client and no invoice before acceptance',alias.status===201&&aliased?.clientId===user.id&&aliased.projectStages.length===2&&aliased.invoices.length===0,{status:alias.status,clientBound:aliased?.clientId===user.id,stageCount:aliased?.projectStages.length,invoiceCount:aliased?.invoices.length});
 const legacyClientSession=await login(user.email);
 const aliasView=await req('/api/client/dashboard',undefined,legacyClientSession);
 const aliasAgreement=aliasView.j.projects.find(x=>x.id===aliased.id).agreement;
 const aliasAcceptance=await req('/api/client/agreements',{projectId:aliased.id,version:aliasAgreement.version,accept:true},legacyClientSession);
 const aliasInvoices=await db.clientInvoice.findMany({where:{projectId:aliased.id}});
 ck('Bound client accepts the agreement and one linked invoice is issued',aliasAcceptance.status===200&&aliasInvoices.length===1&&!!aliasInvoices[0].stageId,{status:aliasAcceptance.status,invoiceCount:aliasInvoices.length});
 const noOrigin=await req(path,{action:'project',projectId,title:'Cross origin test'},owner,'PATCH',{origin:'https://example.invalid'});ck('Legacy project mutation cross-origin denied',noOrigin.status===403,{status:noOrigin.status});
 const detail=await req(path,undefined,clients.cookie);
 const lowProject=detail.j.client?.clientProjects||[]; ck('Client-only details do not disclose invoices without invoice authority',detail.status===200&&!lowProject.some(x=>x.invoices?.length),{status:detail.status,invoices:lowProject.reduce((n,x)=>n+(x.invoices?.length||0),0)});
 const file=await req(path,{action:'file',projectId,name:'synthetic.txt',url:'https://example.invalid/synthetic.txt'},clients.cookie);
 const invoice=await req(path,{action:'invoice',projectId,amount:1},clients.cookie);
 const message=await req(path,{action:'message',projectId,body:'Synthetic blocked message only'},clients.cookie);
 const sub=await req(path,{action:'submission',submissionId:'synthetic-invalid-id',status:'APPROVED'},clients.cookie,'PATCH');
 ck('Legacy file, invoice, message and submission ACLs enforced',[file,invoice,message,sub].every(x=>x.status===403),{statuses:[file.status,invoice.status,message.status,sub.status]});
 // New ambassador through genuine application and approval. No live mail connector configured.
 const app=await req('/api/applications',{type:'AMBASSADOR',name:'AMEL019 security synthetic ambassador',email:'amel019-amb@example.invalid',phone:'2025550191',age:35,market:'QA only'});
 assert.equal(app.status,201,JSON.stringify(app.j));
 const acceptance=await req('/api/admin/ambassadors',{entity:'application',id:app.j.applicationId,status:'ACCEPTED'},owner,'PATCH');
 ck('Ambassador approval no external email',acceptance.status===200&&acceptance.j.invitationSent===false,{status:acceptance.status,code:acceptance.j.inviteError});
 const amb=await db.ambassador.findFirstOrThrow({where:{user:{email:'amel019-amb@example.invalid'}},include:{user:true}});
 const sensitiveResponse=await req('/api/admin/ambassadors',{id:amb.id,status:'ACTIVE'},ambStaff.cookie,'PATCH');ck('Admin status API returns no credential/internal notes',sensitiveResponse.status===200&&!hasSecret(sensitiveResponse.j),{status:sensitiveResponse.status,secretPresent:hasSecret(sensitiveResponse.j)});
 const firstToken=await tokenFor(amb.userId);const reset=await req('/api/partner/reset-password',{token:firstToken,password:pw});
 const repeat=await req('/api/partner/reset-password',{token:firstToken,password:pw});
 ck('Initial token accepted once; sequential replay refused',reset.status===200&&repeat.status===400,{statuses:[reset.status,repeat.status]});
 const b=await login(amb.user.email,pw,true);
 const profile={capability:'AMBASSADOR',age:35,phone:'2025550191',country:'QA',contactMethod:'Email',payoutMethod:'QA synthetic',payoutDetails:'synthetic only'};
 const setup=await req('/api/profile',profile,b);const bd=await dashboard(b);ck('Initial onboarding works and portal opens',setup.status===200&&bd.status===200,{statuses:[setup.status,bd.status]});
 const before=await db.ambassador.findUniqueOrThrow({where:{id:amb.id},include:{user:true}});
 const change={...profile,phone:'2025550192',payoutDetails:'QA changed destination'};
 const noPass=await req('/api/profile',change,b);
 const wrong=await req('/api/profile',{...change,currentPassword:'incorrect'},b);
 const unchanged=await db.ambassador.findUniqueOrThrow({where:{id:amb.id},include:{user:true}});
 ck('Sensitive profile change requires valid current password',noPass.status>=400&&wrong.status>=400&&unchanged.payoutDetails===before.payoutDetails&&unchanged.user.phone===before.user.phone,{statuses:[noPass.status,wrong.status],unchanged:unchanged.payoutDetails===before.payoutDetails&&unchanged.user.phone===before.user.phone});
 const authorized=await req('/api/profile',{...change,currentPassword:pw},b);const changed=await db.ambassador.findUniqueOrThrow({where:{id:amb.id},include:{user:true}});
 ck('Correct current password permits intended sensitive change',authorized.status===200&&changed.payoutDetails==='QA changed destination'&&changed.user.phone==='2025550192',{status:authorized.status,updated:changed.payoutDetails==='QA changed destination'&&changed.user.phone==='2025550192'});
 const ref=await req('/api/ambassador/dashboard',{name:'AMEL019 synthetic referred customer',email:'amel019-referred@example.invalid',phone:'2025550193',company:'QA only',needs:'QA synthetic needs',contactMethod:'Email',notes:'QA tracking'},b);
 ck('Ambassador creates an attributed referral',ref.status===201&&ref.j.referral?.ambassadorId===amb.id,{status:ref.status});
 const data=await req('/api/admin/partners?scope=all',undefined,overview.cookie);
 ck('Overview-only has no referral private data',data.status===200&&!data.j.referrals?.some(x=>x.email||x.phone||x.ambassador?.payoutDetails),{status:data.status,referralCount:data.j.referrals?.length,unexpectedFields:!!data.j.referrals?.some(x=>x.email||x.phone||x.ambassador?.payoutDetails)});
 // Notification per-user visibility: baseline history and new synthetic case.
 const notif=await db.adminNotification.create({data:{title:'QA referral test only',body:'synthetic@example.invalid',href:'/admin/referrals',kind:'REFERRAL_CREATED'}});
 const invisible=await db.adminNotification.create({data:{title:'QA owner-only unknown',body:'no actual details',href:'/admin/private',kind:'QA_UNMAPPED_019'}});
 const unrestricted=await notifications(owner), scoped=await notifications(referrals.cookie), scoped2=await notifications(referrals2.cookie), none=await notifications(no.cookie);
 const hiddenByOverview=await notifications(overview.cookie);
 const ids=x=>(x.j.notifications||[]).map(n=>n.id);
 ck('Owner sees all; scoped referral staff sees referral but not unknown event',unrestricted.status===200&&ids(unrestricted).includes(invisible.id)&&scoped.status===200&&ids(scoped).includes(notif.id)&&!ids(scoped).includes(invisible.id),{owner:unrestricted.status,scoped:scoped.status,visibleToOwner:ids(unrestricted).includes(invisible.id),visibleToReferral:ids(scoped).includes(notif.id),unknownScoped:ids(scoped).includes(invisible.id)});
 ck('No permission or overview-only gets no confidential notification',(!ids(none).length&&none.status<500)&&(!ids(hiddenByOverview).length&&hiddenByOverview.status<500),{noPermissionsStatus:none.status,overviewStatus:hiddenByOverview.status});
 const noMark=await req('/api/admin/notifications',{all:true},no.cookie,'PATCH');ck('No-permission admin cannot mark notifications',noMark.status>=400,{status:noMark.status});
 const unauthorizedMark=await req('/api/admin/notifications',{id:invisible.id},referrals.cookie,'PATCH');ck('Cannot mark inaccessible event by its ID',unauthorizedMark.status>=400,{status:unauthorizedMark.status});
 const mark=await req('/api/admin/notifications',{id:notif.id},referrals.cookie,'PATCH');const marked=await notifications(referrals.cookie), stillUnread=await notifications(referrals2.cookie);
 const byId=(x,id)=>(x.j.notifications||[]).find(n=>n.id===id);
 ck('Reading notification changes only current admin state',mark.status===200&&!!byId(marked,notif.id)?.readAt&&!byId(stillUnread,notif.id)?.readAt,{status:mark.status,ownRead:!!byId(marked,notif.id)?.readAt,otherUnread:!byId(stillUnread,notif.id)?.readAt});
 const markAll=await req('/api/admin/notifications',{all:true},referrals.cookie,'PATCH');const afterAll=await notifications(referrals.cookie), otherAll=await notifications(referrals2.cookie);
 ck('Mark all isolated to permitted events/current admin',markAll.status===200&&afterAll.j.unread===0&&otherAll.j.unread>0&&!(await db.adminNotification.findUniqueOrThrow({where:{id:notif.id}})).readAt,{current:afterAll.j.unread,other:otherAll.j.unread,globalUnchanged:!(await db.adminNotification.findUniqueOrThrow({where:{id:notif.id}})).readAt});
 const baselineRead=byId(scoped2,'qa019-legacy-read');
 ck('Historic read state preserved',!!baselineRead?.readAt,{read:!!baselineRead?.readAt});
 // Session verification, current logout only, password rotation and race.
 const b2=await login(amb.user.email,pw,true);const b3=await login(amb.user.email,pw);
 const hostile=await req('/api/partner/logout',{},b2,'POST',{origin:'https://example.invalid'});const stillAfterHostile=await dashboard(b2);ck('Invalid origin logout cannot revoke session',hostile.status===403&&stillAfterHostile.status===200,{statuses:[hostile.status,stillAfterHostile.status]});
 const logout=await req('/api/partner/logout',{},b2);
 const [loggedOut,stillOn]=await Promise.all([dashboard(b2),dashboard(b3)]);
 ck('Logout revokes current token, not parallel valid session',logout.status===200&&loggedOut.status>=400&&stillOn.status===200,{logout:logout.status,revoked:loggedOut.status,second:stillOn.status});
 const race=await tokenFor(amb.userId);
 const rs=await Promise.all([req('/api/partner/reset-password',{token:race,password:pw2}),req('/api/partner/reset-password',{token:race,password:pw2})]);
 ck('Concurrent single reset token only one success',rs.map(r=>r.status).sort().join(',')==='200,400',{statuses:rs.map(r=>r.status)});
 const [rev1,rev2]=await Promise.all([dashboard(b),dashboard(b3)]);
 ck('Password reset invalidates remembered and current sessions',rev1.status>=400&&rev2.status>=400,{statuses:[rev1.status,rev2.status]});
 const b4=await login(amb.user.email,pw2,true);
 const valid=await dashboard(b4);ck('New password authenticates normally',valid.status===200,{status:valid.status});
 const expiredCookie=await login(amb.user.email,pw2);const expiredHash=createHash('sha256').update(expiredCookie.split('=')[1]).digest('hex');await db.authSession.update({where:{tokenHash:expiredHash},data:{expiresAt:new Date(Date.now()-1000)}});const expired=await dashboard(expiredCookie);ck('Expired token denied server-side',expired.status>=400,{status:expired.status});
 await db.user.update({where:{id:amb.userId},data:{isActive:false}});const inactive=await req('/api/profile?capability=AMBASSADOR',undefined,b4);
 ck('Inactive account cannot access its profile',inactive.status>=400&&!inactive.j.profile,{status:inactive.status,profile:!!inactive.j.profile});
 console.log('AMEL019_TOTAL',JSON.stringify({total:result.length,pass:result.filter(x=>x.pass).length,fail:result.filter(x=>!x.pass).length}));
 if(result.some(x=>!x.pass))process.exitCode=1;
} finally { await db.$disconnect() }
