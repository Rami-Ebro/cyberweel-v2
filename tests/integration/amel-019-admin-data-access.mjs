import assert from "node:assert/strict";
import { randomUUID, randomBytes, scryptSync } from "node:crypto";
import { PrismaClient } from "@prisma/client";

assert.equal(process.env.DATABASE_URL, "postgresql://qa019@127.0.0.1:55419/qa019?schema=public", "QA ONLY: explicit local synthetic DB required");
const db = new PrismaClient();
const url = "http://127.0.0.1:3419";
const origin = "http://localhost:3419";
const prefix = `qa019-admin-${randomUUID()}`;
const password = "Amel019-local-only-QA-AdminTests!";
const ids = { users: [], notifications: [], referral: null, ambassador: null };
let passed = 0;
function pass(label) { passed++; console.log(`PASS | ${label}`); }
function hash(value) { const salt = randomBytes(16).toString("hex"); return `${salt}:${scryptSync(value,salt,64).toString("hex")}`; }
async function request(path, {cookie, method="GET", body, status=200}={}) {
  const headers={origin, "content-type":"application/json", "x-forwarded-for":"192.0.2.19"};
  if(cookie) headers.cookie=cookie;
  const response=await fetch(url+path,{method,headers,redirect:"manual",...(body===undefined?{}:{body:JSON.stringify(body)})});
  const text=await response.text();
  assert.equal(response.status,status,`${method} ${path}: ${text.slice(0,180)}`);
  return {data:JSON.parse(text), cookie:response.headers.get("set-cookie")?.split(";")[0]};
}
async function login(email, pw=password) {
  const response=await fetch(url+"/api/partner/login",{method:"POST",headers:{origin,"content-type":"application/json","x-forwarded-for":"192.0.2.19"},body:JSON.stringify({identifier:email,password:pw}),redirect:"manual"});
  const text=await response.text(); assert.equal(response.status,200,text.slice(0,180));
  const cookie=response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("cyberweel_partner_session=")); return cookie;
}
async function newUser(name, permissions, role="ADMIN") {
  const row=await db.user.create({data:{email:`${prefix}-${name.toLowerCase()}@example.invalid`,name:`${prefix}-${name}`,role,isActive:true,passwordHash:hash(password),internalNotes:"synthetic-private-notes",
    ...(role==="ADMIN"?{adminProfile:{create:{permissions,isActive:true,isOwner:false}}}:{})}});
  ids.users.push(row.id); return row;
}
const get=async(cookie)=> (await request("/api/admin/notifications",{cookie})).data;
const patch=(cookie,body,status=200)=>request("/api/admin/notifications",{cookie,method:"PATCH",body,status});
try {
  const where=await db.$queryRaw`SELECT current_database() AS db, inet_server_port() AS port, inet_server_addr()::text AS host`;
  assert.equal(where[0].db,"qa019");assert.equal(where[0].port,55419);assert.equal(where[0].host,"127.0.0.1/32");
  const ownerUser=await db.user.findUnique({where:{email:"owner019@example.invalid"},select:{role:true,adminProfile:{select:{isOwner:true}}}});
  assert.equal(ownerUser?.role,"ADMIN");assert.equal(ownerUser?.adminProfile?.isOwner,true);
  const owner=await login("owner019@example.invalid","Amel019-local-only-QA!");
  const fixture={};
  for(const [name,permissions] of Object.entries({refA:["referrals"],refB:["referrals"],overview:["overview"],none:[],partners:["partners"],ambassadors:["ambassadors"],projects:["projects"],clients:["clients","files"],clientOnly:["clients"],filesOnly:["files"]})) {
    const user=await newUser(name,permissions);fixture[name]={id:user.id,cookie:await login(user.email)};
  }
  const ambUser=await newUser("payout-ambassador",[],"AMBASSADOR");
  const amb=await db.ambassador.create({data:{userId:ambUser.id,status:"ACTIVE",payoutDetails:"synthetic-payout-private",payoutMethod:"synthetic-private-method"}});
  ids.ambassador=amb.id;
  const ref=await db.partnerReferral.create({data:{name:"Synthetic referral",email:`${prefix}@example.invalid`,ambassadorId:amb.id,status:"NEW",source:"AMBASSADOR",adminNotes:"synthetic-referral-private",commissionAmount:123.45}});
  ids.referral=ref.id;
  const seed=[
    ["ref","REFERRAL_CREATED","/admin/referrals"],
    ["ai","AI_CHAT_LEAD","/admin/referrals?source=AI_CHAT"],
    ["direct","AMBASSADOR_DIRECT_REFERRAL","/admin/referrals"],
    ["old","REFERRAL_CREATED","/admin/referrals",new Date("2026-01-02")],
    ["partner","PARTNER_APPLICATION","/admin/partners?section=partners"],
    ["amb","AMBASSADOR_ACCEPTED","/admin/ambassadors"],
    ["project","PARTNER_STAGE_REVIEW","/admin/partners?section=projects"],
    ["client","CLIENT_SUBMISSION", "/admin/clients/synthetic-id?manage=files"],
    ["unknown","FUTURE_KIND","/admin/referrals"],
    ["wrong","REFERRAL_CREATED","/admin/partners?section=partners"],
  ];
  const notes={};
  for(const [name,kind,href,readAt] of seed) {
    const note=await db.adminNotification.create({data:{title:`${prefix}:${name}`,body:"synthetic notice",kind,href,readAt}});
    notes[name]=note.id; ids.notifications.push(note.id);
  }
  const visible=(payload)=>payload.notifications.filter(n=>n.title.startsWith(prefix)).map(n=>n.id).sort();
  for(const [role,keys] of Object.entries({refA:["ref","ai","direct","old"],refB:["ref","ai","direct","old"],partners:["partner"],ambassadors:["amb"],projects:["project"],clients:["client"]})) {
    const payload=await get(fixture[role].cookie);
    assert.deepEqual(visible(payload),keys.map(k=>notes[k]).sort());
    assert.ok(payload.unread>=keys.filter(k=>k!=="old").length);
    pass(`notification module filter: ${role}`);
  }
  for(const role of ["none","overview","clientOnly","filesOnly"]) {
    await request("/api/admin/notifications",{cookie:fixture[role].cookie,status:403});
    await patch(fixture[role].cookie,{all:true},403);
    pass(`no eligible notifications denied: ${role}`);
  }
  await request("/api/admin/notifications",{status:403});pass("unauthenticated rejected");
  assert.deepEqual(visible(await get(owner)),Object.values(notes).sort());pass("owner sees unclassified alerts");
  const a=fixture.refA.cookie,b=fixture.refB.cookie;
  const beforeA=await get(a),beforeB=await get(b);
  await patch(a,{id:notes.partner},404);await patch(a,{id:notes.wrong},404);pass("cross-module/wrong-destination acknowledgement denied");
  await patch(a,{id:notes.old});
  assert.equal(await db.adminNotificationRead.count({where:{notificationId:notes.old,userId:fixture.refA.id}}),0);pass("legacy global read preserved");
  await Promise.all([patch(a,{id:notes.ref}),patch(a,{id:notes.ref})]);
  assert.equal(await db.adminNotificationRead.count({where:{notificationId:notes.ref,userId:fixture.refA.id}}),1);
  assert.equal((await get(a)).unread,beforeA.unread-1);
  assert.equal((await get(b)).unread,beforeB.unread);pass("concurrent same-admin read idempotent and other badge unchanged");
  await patch(a,{all:true});
  assert.equal((await get(a)).unread,0);
  assert.equal((await get(b)).unread,beforeB.unread);
  const reads=await db.adminNotificationRead.findMany({where:{notificationId:{in:ids.notifications}}});
  assert.deepEqual(reads.map(r=>r.notificationId).sort(),[notes.ref,notes.ai,notes.direct].sort());
  assert.ok(reads.every(r=>r.userId===fixture.refA.id));
  assert.equal((await db.adminNotification.findUnique({where:{id:notes.ref}})).readAt,null);pass("mark-all is personal and never alters legacy column or other modules");
  const overview=(await request("/api/admin/partners?scope=all",{cookie:fixture.overview.cookie})).data;
  assert.deepEqual(overview.referrals,[]);assert.ok(overview.stats.referrals>=1);pass("overview aggregate without referral records");
  const project=(await request("/api/admin/partners?scope=all",{cookie:fixture.projects.cookie})).data;
  assert.deepEqual(project.referrals,[]);pass("project permission does not expose referral list");
  const summary=(await request("/api/admin/partners?scope=overview",{cookie:a})).data.referrals.find(r=>r.id===ref.id);
  assert.ok(summary);assert.deepEqual(Object.keys(summary).sort(),["id","name","status","createdAt","source","partner","ambassador"].sort());
  assert.deepEqual(Object.keys(summary.ambassador.user),["name"]);pass("overview summary never includes payment, notes or contact details");
  const detail=(await request("/api/admin/referrals",{cookie:a})).data.referrals.find(r=>r.id===ref.id);
  assert.ok(detail);assert.deepEqual(Object.keys(detail.ambassador),["user"]);assert.deepEqual(Object.keys(detail.ambassador.user).sort(),["email","name"]);pass("detail referral role gets relevant identity, not payout fields");
  const changed=(await request("/api/admin/ambassadors",{cookie:fixture.ambassadors.cookie,method:"PATCH",body:{id:amb.id,status:"SUSPENDED"}})).data.ambassador;
  assert.deepEqual(changed,{id:amb.id,status:"SUSPENDED",user:{isActive:false}});
  const persisted=await db.ambassador.findUnique({where:{id:amb.id},select:{status:true,user:{select:{isActive:true,internalNotes:true}}}});
  assert.deepEqual(persisted,{status:"SUSPENDED",user:{isActive:false,internalNotes:"synthetic-private-notes"}});
  pass("ambassador status and account flags atomic; response excludes passwords, notes and payouts");
  console.log(`AMEL-019 ADMIN DATA ACCESS: ${passed}/${passed} checks passed`);
} finally {
  // Only synthetic records from this run; no other rows/content touched.
  if(ids.notifications.length) await db.adminNotification.deleteMany({where:{id:{in:ids.notifications}}});
  if(ids.referral) await db.partnerReferral.deleteMany({where:{id:ids.referral}});
  if(ids.ambassador) await db.ambassador.deleteMany({where:{id:ids.ambassador}});
  if(ids.users.length) await db.user.deleteMany({where:{id:{in:ids.users}}});
  await db.$disconnect();
}
