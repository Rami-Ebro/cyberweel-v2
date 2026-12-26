import { spawnSync } from "node:child_process";
import path from "node:path";

function fail() {
  console.error("[AMEL-021 QA] Refused: deployment or QA database identity did not match the verified scope.");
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
const key=String(process.env.RESEND_API_KEY??"").trim();
const recipient=String(process.env.CONTACT_TO_EMAIL??"").trim();
// First Preview phase stays deliberately mail-disabled.
if(key || !/^[^@\s]+@(?:[a-z0-9.-]+\.)?invalid$/i.test(recipient))fail();
const guardSql = `DO $$ BEGIN
IF current_database() <> 'neondb'
OR EXISTS (SELECT 1 FROM public."User")
OR EXISTS (SELECT 1 FROM public."ClientInvoice")
OR EXISTS (SELECT 1 FROM public."ClientProject")
OR EXISTS (SELECT 1 FROM public."AmbassadorReward")
OR EXISTS (SELECT 1 FROM public."AdminNotification")
OR EXISTS (SELECT 1 FROM public."PublicRequest")
OR EXISTS (SELECT 1 FROM public."_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL)
OR (SELECT count(*) FROM public."_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) NOT IN (40,42)
THEN RAISE EXCEPTION 'QA baseline not empty or migration state mismatch'; END IF;
END $$;`;
if(mode==="seed"){
 const check=spawnSync(prisma,["db","execute","--schema","prisma/schema.prisma","--stdin"],{env,input:guardSql,encoding:"utf8"});
 if(check.error||check.status!==0){console.error("[AMEL-021 QA] Preflight failed");process.exit(1)}
 console.log("[AMEL-021 QA] Guarded QA host, empty business tables, mail disabled, migration history verified.");
 for(const args of [["migrate","deploy"],["migrate","status"]]){
  const r=spawnSync(prisma,args,{env,stdio:"inherit"});if(r.error||r.status!==0)process.exit(r.status??1);
 }
}
const gen=spawnSync(prisma,["generate"],{env,stdio:"inherit"});if(gen.status!==0)process.exit(gen.status??1);
const {PrismaClient}=await import("@prisma/client");
const db=new PrismaClient({datasourceUrl:direct});
const prefix="amel021-preview-e734";
const email=name=>prefix+"-"+name+"@example.invalid";
const names=["owner","staff","client","other"];
const ids=names.map(n=>prefix+"-"+n);
const projectId=prefix+"-project";
const assertion=(x,label)=>{if(!x)throw new Error(label)};
const business=["user","adminProfile","clientProject","projectStage","clientInvoice","ambassadorReward","adminNotification","partnerReferral","authSession","adminNotificationRead","passwordResetToken","collaborationApplication","publicRequest","commercialAgreementAcceptance","clientNotification","clientMessage","emailDelivery","clientSubmission","clientFile","partner","ambassador","projectStagePartnerAssignment","projectStagePartnerSubmission","invoiceRefund","commissionReversal","commissionRecovery","refundCorrection"];
const audit=async t=>(await t.$queryRaw`SELECT count(*)::int as count,md5(coalesce(string_agg(md5(to_jsonb(a)::text),'' ORDER BY md5(to_jsonb(a)::text)),'')) as hash FROM "AdminAuditLog" a`)[0];
const sequence=async t=>t.invoiceSequence.findMany({select:{year:true,lastNumber:true,updatedAt:true},orderBy:{year:"asc"}});
const hash = "99747b6f3caef8ea138d36d905806c1c:af2a68aae69fbb00a9ef802f8b93c0d3c05bd8d8a65f63bee6d42f5d6dfaff36c77f2ba0469b0919c1423b419a00098b359636f93c8e0eb3f84bfa516c334d7e";
try{
 if(mode==="seed"){
  console.log("[AMEL-021 QA] Audit baseline:",JSON.stringify(await audit(db)));
  console.log("[AMEL-021 QA] Sequence baseline:",JSON.stringify(await sequence(db)));
  await db.$transaction(async t=>{
   for(const m of business)assertion(await t[m].count()===0,"QA baseline not empty: "+m);
   for(const [name,permissions] of Object.entries({owner:[],staff:["referrals"]}))await t.user.create({data:{id:prefix+"-"+name,name:"Synthetic "+name,email:email(name),role:"ADMIN",passwordHash:hash,preferredLanguage:"en",adminProfile:{create:{permissions,isOwner:name==="owner"}}}});
   for(const name of ["client","other"])await t.user.create({data:{id:prefix+"-"+name,name:"Synthetic "+name,email:email(name),role:"CLIENT",clientEnabled:true,passwordHash:hash,preferredLanguage:"en"}});
   await t.clientProject.create({data:{id:projectId,clientId:prefix+"-client",title:"AMEL021 synthetic project",description:"QA only",agreementDetails:"Synthetic terms",financialPlan:"100",stages:"Delivery",currency:"USD"}});
   assertion(await t.clientInvoice.count()===0,"Unexpected invoice");
  },{timeout:60000,maxWait:15000});
  console.log("[AMEL-021 QA] Seed complete: four synthetic accounts, one project, zero invoices.");
 }else{
  const baseline=JSON.parse(Buffer.from(process.argv[4]??"","base64url").toString());
  assertion(Array.isArray(baseline.sequence)&&Number.isInteger(baseline.audit.count)&&/^[a-f0-9]{32}$/.test(baseline.audit.hash),"No valid baseline");
  await db.$transaction(async t=>{
   const users=await t.user.findMany({select:{id:true,email:true}});
   assertion(users.length===4&&users.every(u=>ids.includes(u.id)&&u.email.startsWith(prefix+"-")&&u.email.endsWith("@example.invalid")),"Unexpected user");
   assertion(await t.clientProject.count()===1&&!!(await t.clientProject.findUnique({where:{id:projectId}})),"Unexpected project");
   const requests=await t.publicRequest.findMany({select:{id:true,fields:true,deliveryStatus:true}});
   assertion(requests.every(r=>Array.isArray(r.fields)&&r.fields.some(f=>f.name==="email"&&f.value===email("lead"))),"Unexpected public request");
   const tokens=await t.passwordResetToken.findMany({select:{id:true,userId:true}});
   assertion(tokens.every(x=>ids.includes(x.userId)),"Unexpected reset");
   const deliveries=await t.emailDelivery.findMany({select:{id:true,kind:true,referenceId:true,status:true,attempts:true,providerId:true,errorCode:true}});
   assertion(deliveries.every(x=>(x.kind==="PUBLIC_REQUEST"&&requests.some(r=>r.id===x.referenceId))||(x.kind==="PASSWORD_RESET"&&tokens.some(r=>r.id===x.referenceId))),"Unexpected mail delivery");
   assertion(deliveries.every(x=>x.providerId===null),"Unexpected real send");
   const messages=await t.clientMessage.findMany({select:{id:true,clientId:true,body:true}});
   assertion(messages.every(x=>x.clientId===prefix+"-client"&&x.body.includes("AMEL021")),"Unexpected message");
   const notes=await t.adminNotification.findMany({select:{id:true,kind:true,href:true}});
   assertion(notes.every(n=>(n.kind==="PUBLIC_REQUEST_CREATED"&&n.href==="/admin/requests")||(n.kind==="CLIENT_MESSAGE"&&n.href===`/admin/clients/${prefix}-client?manage=messages`)),"Unexpected admin notification");
   const clientNotes=await t.clientNotification.findMany({select:{id:true,clientId:true}});
   assertion(clientNotes.every(x=>x.clientId===prefix+"-client"),"Unexpected client notification");
   for(const m of ["clientInvoice","ambassadorReward","partnerReferral","collaborationApplication","commercialAgreementAcceptance","invoiceRefund","commissionReversal","commissionRecovery","refundCorrection","clientSubmission","clientFile","partner","ambassador","projectStagePartnerAssignment","projectStagePartnerSubmission"])assertion(await t[m].count()===0,"Unexpected "+m);
   console.log("[AMEL-021 QA] Observed synthetic state:",JSON.stringify({publicRequests:requests.length,mail:deliveries.map(x=>({kind:x.kind,status:x.status,attempts:x.attempts,errorCode:x.errorCode})),adminNotifications:notes.length,clientMessages:messages.length,clientNotifications:clientNotes.length,resetTokens:tokens.length}));
   await t.emailDelivery.deleteMany({where:{id:{in:deliveries.map(x=>x.id)}}});
   await t.publicRequest.deleteMany({where:{id:{in:requests.map(x=>x.id)}}});
   await t.adminNotification.deleteMany({where:{id:{in:notes.map(x=>x.id)}}});
   await t.adminAuditLog.deleteMany({where:{actorId:{in:ids}}});
   await t.user.deleteMany({where:{id:{in:ids},email:{startsWith:prefix+"-"}}});
   for(const m of business)assertion(await t[m].count()===0,"Residual "+m);
   const a=await audit(t);assertion(a.count===baseline.audit.count&&a.hash===baseline.audit.hash,"Historical audit changed");
   assertion(JSON.stringify(await sequence(t))===JSON.stringify(baseline.sequence),"Historical invoice sequence changed");
   const guards=await t.$queryRaw`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname IN ('CommercialAgreementAcceptanceGuard','CommercialInvoiceAcceptanceGuard') AND tgenabled='O'`;
   assertion(guards[0].n===2,"Agreement guards not enabled");
   console.log("[AMEL-021 QA] Cleanup verified: "+business.length+" business tables empty; prior audit and sequence unchanged; protection triggers enabled.");
  },{timeout:60000,maxWait:15000});
 }
}finally{await db.$disconnect()}
