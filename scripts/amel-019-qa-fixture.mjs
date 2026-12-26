import {PrismaClient} from '@prisma/client';
const mode=process.argv[3];
const expected=process.argv[2];
if(process.env.VERCEL!=='1'||process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!=='amel/preview-006'||process.env.VERCEL_GIT_COMMIT_SHA!==expected||! /^[a-f0-9]{40}$/.test(expected)) throw Error('Invalid QA deployment');
const approved=/^ep-billowing-dew-a2f5r7g0(?:-pooler)?(?:\.c-[0-9]+)?\.eu-central-1\.aws\.neon\.tech$/;
for(const key of ['DATABASE_URL','DATABASE_URL_UNPOOLED']){const u=new URL(process.env[key]);if(!approved.test(u.hostname)||u.pathname!=='/neondb'||!['postgres:','postgresql:'].includes(u.protocol)||[...u.searchParams.keys()].some(k=>!['sslmode','schema','channel_binding','connection_limit','connect_timeout','pool_timeout','pgbouncer'].includes(k)))throw Error('Invalid QA database');}
const db=new PrismaClient();
const prefix='amel019-preview-2b718';const email=name=>prefix+'-'+name+'@example.invalid';
const hash='5d5dd0ea6729880cc4744795eefe3232:0a229fc1edd883ca0b512a42c72c79a79cfa2c8c1e7095b607b3eea96482cae5291c8aaf0834650858c4c3365c2b419f945a2faec5cbb6aa4066511594929d9e';
const names=['owner','refa','refb','overview','clients','ambstaff','amb','client'];
const ids=names.map(n=>prefix+'-'+n);
const assert=(x,m)=>{if(!x)throw Error(m)};
try{
if(mode==='seed'){
 console.log('[AMEL-019 QA] Existing audit rows preserved:',await db.adminAuditLog.count());
 await db.$transaction(async t=>{
  for(const model of ['user','clientProject','clientInvoice','ambassadorReward','adminNotification','partnerReferral','authSession','adminNotificationRead','passwordResetToken'])assert(await t[model].count()===0,'QA baseline not empty '+model);
  for(const [name,perms] of Object.entries({owner:[],refa:['referrals'],refb:['referrals'],overview:['overview'],clients:['clients'],ambstaff:['ambassadors']}))await t.user.create({data:{id:prefix+'-'+name,name:'Synthetic '+name,email:email(name),role:'ADMIN',passwordHash:hash,adminProfile:{create:{permissions:perms,isOwner:name==='owner'}}}});
  const amb=await t.user.create({data:{id:prefix+'-amb',email:email('amb'),name:'Synthetic ambassador',role:'AMBASSADOR',phone:'+12025550101',passwordHash:hash,internalNotes:'synthetic private',ambassador:{create:{id:prefix+'-ambassador',status:'ACTIVE',phone:'+12025550101',country:'QA',contactMethod:'Email',payoutMethod:'OTHER',payoutDetails:'Synthetic destination',profileCompletedAt:new Date(),age:35}}}});
  await t.user.create({data:{id:prefix+'-client',email:email('client'),name:'Synthetic client',role:'CLIENT',clientEnabled:true,passwordHash:hash}});
  await t.clientProject.create({data:{id:prefix+'-project',clientId:prefix+'-client',title:'Synthetic project',currency:'USD',financialPlan:'100',stages:'One',projectStages:{create:{id:prefix+'-stage',name:'One',amount:100,currency:'USD'}}}});
  await t.clientInvoice.create({data:{id:prefix+'-invoice',number:prefix+'-invoice',projectId:prefix+'-project',stageId:prefix+'-stage',amount:100,currency:'USD',status:'DUE'}});
  await t.partnerReferral.create({data:{id:prefix+'-referral',name:'Synthetic referral',email:email('referral'),ambassadorId:prefix+'-ambassador',status:'NEW',source:'AMBASSADOR',adminNotes:'synthetic only'}});
  for(const [name,kind,href] of [['ref','REFERRAL_CREATED','/admin/referrals'],['partner','PARTNER_APPLICATION','/admin/partners?section=partners'],['unknown','QA_UNMAPPED_019','/admin/referrals']])await t.adminNotification.create({data:{id:prefix+'-note-'+name,title:'Synthetic '+name,body:'QA only',kind,href}});
 },{timeout:60000,maxWait:15000});
 console.log('[AMEL-019 QA] Eight synthetic users, one project/stage/invoice, one referral and three notifications seeded.');
}else if(mode==='cleanup'){
 await db.$transaction(async t=>{
  const rows=await t.user.findMany({select:{id:true,email:true}});assert(rows.every(r=>ids.includes(r.id)&&r.email.startsWith(prefix+'-')),'Unexpected users');
  assert((await t.clientProject.findMany({select:{id:true}})).every(r=>r.id===prefix+'-project'),'Unexpected project');
  const notes=await t.adminNotification.findMany({select:{id:true}});assert(notes.every(r=>r.id.startsWith(prefix+'-note-')),'Unexpected notification');
  const refs=await t.partnerReferral.findMany({select:{id:true}});assert(refs.every(r=>r.id===prefix+'-referral'),'Unexpected referral');
  const invoice=await t.clientInvoice.findUnique({where:{id:prefix+'-invoice'}});assert(!invoice||invoice.currency==='USD'&&invoice.amount.toString()==='100'&&invoice.status==='DUE','Fixture invoice changed unexpectedly');
  await t.adminAuditLog.deleteMany({where:{actorId:{in:ids}}});
  await t.adminNotification.deleteMany({where:{id:{startsWith:prefix+'-note-'}}});
  await t.partnerReferral.deleteMany({where:{id:prefix+'-referral'}});
  await t.user.deleteMany({where:{id:{in:ids},email:{startsWith:prefix+'-'}}});
  for(const model of ['user','clientProject','clientInvoice','ambassadorReward','adminNotification','partnerReferral','authSession','adminNotificationRead','passwordResetToken'])assert(await t[model].count()===0,'Residual '+model);
 },{timeout:60000,maxWait:15000});
 console.log('[AMEL-019 QA] Synthetic users, project, invoices, referral, sessions, receipts and scoped audit rows cleaned; business rows zero. Existing audit rows:',await db.adminAuditLog.count());
}else throw Error('Invalid mode');
}finally{await db.$disconnect()}
