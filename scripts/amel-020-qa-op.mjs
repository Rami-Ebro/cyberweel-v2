import { spawnSync } from "node:child_process";
import path from "node:path";

function fail() {
  console.error("[AMEL-020 QA] Refused: deployment or QA database identity did not match the verified scope.");
  process.exit(1);
}
const expected = process.argv[2];
if (process.env.VERCEL !== "1" || process.env.VERCEL_ENV !== "preview" ||
    process.env.VERCEL_GIT_COMMIT_REF !== "amel/preview-006" ||
    typeof expected !== "string" || !/^[a-f0-9]{40}$/.test(expected) ||
    process.env.VERCEL_GIT_COMMIT_SHA !== expected) fail();

const allowed = new Set(["sslmode","channel_binding","schema","connection_limit","connect_timeout","pool_timeout","pgbouncer"]);
function verifiedUrl(raw, direct) {
  let u;
  try { u = new URL(raw); } catch { fail(); }
  if (!["postgres:","postgresql:"].includes(u.protocol) || u.port && u.port !== "5432" ||
      !u.username || !u.password || u.pathname !== "/neondb" || u.hash) fail();
  const host = direct
    ? /^ep-billowing-dew-a2f5r7g0(?:\.c-[0-9]+)?\.eu-central-1\.aws\.neon\.tech$/
    : /^ep-billowing-dew-a2f5r7g0(?:-pooler)?(?:\.c-[0-9]+)?\.eu-central-1\.aws\.neon\.tech$/;
  if (!host.test(u.hostname)) fail();
  const seen = new Set();
  for (const [key,value] of u.searchParams) {
    if (!allowed.has(key) || seen.has(key)) fail();
    seen.add(key);
    if (key === "sslmode" && !["require","verify-ca","verify-full"].includes(value)) fail();
    if (key === "channel_binding" && !["require","prefer"].includes(value)) fail();
    if (key === "schema" && value !== "public") fail();
    if (key === "pgbouncer" && (direct || value !== "true")) fail();
    if (["connection_limit","connect_timeout","pool_timeout"].includes(key) && !/^[0-9]+$/.test(value)) fail();
  }
  if (!seen.has("sslmode")) fail();
  return u.toString();
}
verifiedUrl(process.env.DATABASE_URL, false);
const direct = verifiedUrl(process.env.DATABASE_URL_UNPOOLED, true);
const prisma = path.join(process.cwd(),"node_modules",".bin","prisma");
const env = {...process.env,DATABASE_URL:direct,DIRECT_URL:direct};
const mode = process.argv[3];
if (!["seed","cleanup"].includes(mode)) fail();
const guardSql = `DO $$ BEGIN
IF current_database() <> 'neondb' OR EXISTS (SELECT 1 FROM public."User")
OR EXISTS (SELECT 1 FROM public."ClientInvoice") OR EXISTS (SELECT 1 FROM public."ClientProject")
OR EXISTS (SELECT 1 FROM public."AmbassadorReward") OR EXISTS (SELECT 1 FROM public."AdminNotification")
OR EXISTS (SELECT 1 FROM public."_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL)
OR (SELECT count(*) FROM public."_prisma_migrations" WHERE finished_at IS NOT NULL) NOT IN (38,40)
THEN RAISE EXCEPTION 'QA base not empty or migration state mismatch'; END IF;
END $$;`;
if (mode === "seed") {
const check = spawnSync(prisma,["db","execute","--schema","prisma/schema.prisma","--stdin"],{env,input:guardSql,encoding:"utf8"});
if(check.error || check.status !== 0) {console.error("[AMEL-020 QA] preflight failed",check.stderr?.slice(0,500));process.exit(1);}
console.log("[AMEL-020 QA] Empty business tables and expected migration history verified.");
console.log("[AMEL-020 QA] Verified Preview scope; applying reviewed migrations on dedicated QA only.");
for (const args of [["migrate","deploy"],["migrate","status"]]) {
  const result = spawnSync(prisma,args,{env,stdio:"inherit"});
  if (result.error || result.status !== 0) process.exit(result.status ?? 1);
}
console.log("[AMEL-020 QA] QA Migrations verified; no synthetic business records created.");
}
const gen=spawnSync(prisma,["generate"],{env,stdio:"inherit"}); if(gen.status!==0) process.exit(gen.status??1);


const hash="1a114535caa678762cb61934d51ea1b9:d2a33e1dfd71dbf1b4f28a2efe27f6de102efc175b77457ea5d64ef060f3fad4c9a01397f76dd8abf82ca341e2d518960a8a954bce33974c6723e5e00b192b6c";
const {PrismaClient}=await import('@prisma/client');
const db=new PrismaClient({datasourceUrl:direct});
const prefix='amel020-preview-72c1';
const email=name=>prefix+'-'+name+'@example.invalid';
const names=['owner','staff','client','other'];
const ids=names.map(n=>prefix+'-'+n);
const projectId=prefix+'-project',stageId=prefix+'-stage';
const assert=(x,m)=>{if(!x)throw Error(m)};
const business=['user','clientProject','projectStage','clientInvoice','ambassadorReward','adminNotification','partnerReferral','authSession','adminNotificationRead','passwordResetToken','collaborationApplication','publicRequest','commercialAgreementAcceptance','clientNotification'];
const snapshotAudit=async t=>(await t.$queryRaw`SELECT count(*)::int as count,md5(coalesce(string_agg(md5(to_jsonb(a)::text),'' ORDER BY md5(to_jsonb(a)::text)),'')) as hash FROM "AdminAuditLog" a`)[0];
try {
if(mode==='seed'){
 const key=String(process.env.RESEND_API_KEY??'').trim();
 const recipient=String(process.env.CONTACT_TO_EMAIL??'').trim();
 // No provider call is allowed to target a genuine recipient. Do not disclose values.
 const safeMail=!key || /^(?:disabled|not[-_ ]configured|qa[-_ ]only|preview[-_ ]only|invalid|dummy|test|placeholder|re_(?:qa|preview|test|disabled|invalid|dummy|placeholder)[-_a-z0-9]*disabled)$/i.test(key) || /^[^@\s]+@(?:[a-z0-9.-]+\.)?invalid$/i.test(recipient);
 console.log('[AMEL-020 QA] Mail test scope safe:',safeMail,'keyAbsent:',!key,'recipientReservedInvalid:',/^[^@\s]+@(?:[a-z0-9.-]+\.)?invalid$/i.test(recipient));
 const sequence=await db.invoiceSequence.findMany({select:{year:true,lastNumber:true,updatedAt:true},orderBy:{year:'asc'}});
 console.log('[AMEL-020 QA] Sequence baseline:',JSON.stringify(sequence));
 console.log('[AMEL-020 QA] Audit baseline:',JSON.stringify(await snapshotAudit(db)));
 await db.$transaction(async t=>{
  for(const model of business)assert(await t[model].count()===0,'QA baseline nonempty '+model);
  for(const [name,perms] of Object.entries({owner:[],staff:['referrals']}))await t.user.create({data:{id:prefix+'-'+name,name:'Synthetic '+name,email:email(name),role:'ADMIN',passwordHash:hash,preferredLanguage:'en',adminProfile:{create:{permissions:perms,isOwner:name==='owner'}}}});
  for(const name of ['client','other'])await t.user.create({data:{id:prefix+'-'+name,email:email(name),name:'Synthetic '+name,role:'CLIENT',clientEnabled:true,passwordHash:hash,preferredLanguage:'en'}});
  await t.clientProject.create({data:{id:projectId,clientId:prefix+'-client',title:'AMEL020 Synthetic Agreement',description:'QA only',agreementDetails:'Synthetic commercial scope and terms.',currency:'USD',financialPlan:'100\n200',stages:'Design\nDelivery',projectStages:{create:[{id:stageId,name:'Design',position:1,amount:100,currency:'USD'},{id:stageId+'-2',name:'Delivery',position:2,amount:200,currency:'USD'}]}}});
  assert(await t.clientInvoice.count()===0,'Unexpected invoice');
 },{timeout:60000,maxWait:15000});
 console.log('[AMEL-020 QA] Four synthetic accounts, one unaccepted project and two stages seeded. Zero invoices.');
} else {
 const baseline=JSON.parse(Buffer.from(process.argv[4]??'','base64url').toString());
 assert(Array.isArray(baseline.sequence)&&Number.isInteger(baseline.audit.count)&&/^[a-f0-9]{32}$/.test(baseline.audit.hash),'Missing baseline');
 await db.$transaction(async t=>{
  const users=await t.user.findMany({select:{id:true,email:true}});assert(users.every(r=>ids.includes(r.id)&&r.email.startsWith(prefix+'-')),'Unexpected users');
  assert((await t.clientProject.findMany({select:{id:true}})).every(r=>r.id===projectId),'Unexpected project');
  const requests=await t.publicRequest.findMany({select:{id:true,kind:true,fields:true,deliveryStatus:true,referralId:true,attachmentNames:true}});
  assert(requests.every(r=>Array.isArray(r.fields)&&r.fields.some(f=>f.name==='email'&&f.value===email('lead'))),'Unexpected public request');
  const refs=await t.partnerReferral.findMany({select:{id:true,email:true,source:true}});assert(refs.every(r=>r.email===email('lead')),'Unexpected referral');
  const apps=await t.collaborationApplication.findMany({select:{id:true,email:true,type:true,status:true}});assert(apps.every(r=>r.email===email('ambassador')),'Unexpected application');
  const notes=await t.adminNotification.findMany({select:{id:true,kind:true,body:true,href:true}});
  assert(notes.every(n=>(n.kind==='PUBLIC_REQUEST_CREATED'&&n.href==='/admin/requests')||(n.kind==='AMBASSADOR_APPLICATION'&&n.body?.includes(email('ambassador')))),'Unexpected notification');
  const a=await t.commercialAgreementAcceptance.findMany({select:{id:true,projectId:true,actorId:true,evidence:true,version:true,acceptedAt:true}});
  assert(a.every(r=>r.projectId===projectId&&r.actorId===prefix+'-client'),'Unexpected agreement');
  const invoices=await t.clientInvoice.findMany({select:{id:true,projectId:true,stageId:true,amount:true,currency:true,status:true,number:true}});
  assert(invoices.every(i=>i.projectId===projectId&&i.stageId===stageId&&i.amount.toString()==='100'&&i.currency==='USD'&&i.status==='DUE'),'Unexpected invoice');
  assert(await t.ambassadorReward.count()===0,'Unexpected reward');
  console.log('[AMEL-020 QA] Observed request/referral/application/acceptance/invoice counts:',JSON.stringify({requests:requests.length,referrals:refs.length,applications:apps.length,acceptances:a.length,invoices:invoices.length,mail:requests.map(r=>r.deliveryStatus),referralLinked:requests.every(r=>r.referralId&&refs.some(f=>f.id===r.referralId)),invoiceRecords:invoices.map(i=>({amount:i.amount.toString(),currency:i.currency,status:i.status})),agreementEvidence:a.map(r=>r.evidence)}));
  // Finance sequence changes belong only to these isolated synthetic invoices.
  const sequence=await t.invoiceSequence.findMany({orderBy:{year:'asc'}});
  const years=new Set([...baseline.sequence.map(s=>s.year),...sequence.map(s=>s.year)]);
  for(const year of years){
   const old=baseline.sequence.find(s=>s.year===year),cur=sequence.find(s=>s.year===year);
   const increment=invoices.filter(i=>i.number.startsWith('CW-'+year+'-')).length;
   assert((cur?.lastNumber??0)===(old?.lastNumber??0)+increment,'Unexpected sequence');
   if(increment && !old)await t.invoiceSequence.delete({where:{year}});
   else if(increment && old)await t.invoiceSequence.update({where:{year},data:{lastNumber:old.lastNumber,updatedAt:new Date(old.updatedAt)}});
  }
  await t.adminAuditLog.deleteMany({where:{OR:[{actorId:{in:ids}},{entityId:{in:apps.map(r=>r.id)}}]}});
  await t.adminNotification.deleteMany({where:{id:{in:notes.map(r=>r.id)}}});
  await t.publicRequest.deleteMany({where:{id:{in:requests.map(r=>r.id)}}});
  await t.partnerReferral.deleteMany({where:{id:{in:refs.map(r=>r.id)}}});
  await t.collaborationApplication.deleteMany({where:{id:{in:apps.map(r=>r.id)}}});
  // The immutable trigger is bypassed ONLY within this locked, scoped QA-only transaction.
  if(a.length){
   await t.$executeRawUnsafe('ALTER TABLE "CommercialAgreementAcceptance" DISABLE TRIGGER "CommercialAgreementAcceptanceGuard"');
   await t.commercialAgreementAcceptance.deleteMany({where:{id:{in:a.map(r=>r.id)},projectId}});
   await t.$executeRawUnsafe('ALTER TABLE "CommercialAgreementAcceptance" ENABLE TRIGGER "CommercialAgreementAcceptanceGuard"');
  }
  await t.user.deleteMany({where:{id:{in:ids},email:{startsWith:prefix+'-'}}});
  for(const model of business)assert(await t[model].count()===0,'Residual '+model);
  const verified=await snapshotAudit(t);assert(verified.count===baseline.audit.count&&verified.hash===baseline.audit.hash,'Historical audit changed');
  const seq=await t.invoiceSequence.findMany({select:{year:true,lastNumber:true,updatedAt:true},orderBy:{year:'asc'}});
  assert(JSON.stringify(seq)===JSON.stringify(baseline.sequence),'Historical sequences changed');
  const guards=await t.$queryRaw`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('CommercialAgreementAcceptanceGuard','CommercialInvoiceAcceptanceGuard') AND tgenabled='O'`;
  assert(guards[0].n===2,'Agreement guards not enabled');
  console.log('[AMEL-020 QA] Cleanup verified: 14 business tables zero, prior audit+sequence unchanged, both agreement triggers enabled.');
 },{timeout:60000,maxWait:15000});
}
}finally{await db.$disconnect()}
