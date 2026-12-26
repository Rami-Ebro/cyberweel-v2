import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";

assert.equal(process.env.DATABASE_URL, "postgresql://qa020@127.0.0.1:55420/qa020?schema=public", "refusing a non-isolated database");
const connection = new URL(process.env.DATABASE_URL);
const base = new URL("http://127.0.0.1:3420");
const db = new PrismaClient();
const prefix = "qa020dupe-" + randomBytes(5).toString("hex");
const phone = "1202" + String(randomBytes(4).readUInt32BE(0)).padStart(10,"0");
const common = { name: prefix, email: prefix+"@example.invalid", phone: "+"+phone, age:31, market:"QA", educationLevel:"بكالوريوس", countryRegion:"QA", partnerType:"فرد مستقل", workAreas:["البرمجة والتطوير"],supportServices:["مواقع ومتاجر إلكترونية"],experienceLevel:"QA",experienceYears:1,availabilityType:"FULL_TIME",paymentMethods:["شام كاش"] };
let sequence=0;
const send=async (body,lang="ar")=>{
 const ip="192.0.2."+ (++sequence);
 const r=await fetch(new URL("/api/applications",base), {method:"POST",headers:{"Content-Type":"application/json","Cookie":"cyberweel-lang="+lang,"Origin": "http://localhost:"+base.port,"x-vercel-forwarded-for":ip,"x-forwarded-for":ip},body:JSON.stringify(body)});
 return {status:r.status,data:await r.json()};
};
const pick=role=>({...common,type:role});
const notifications=()=>db.adminNotification.count({where:{body:{startsWith:prefix+" — "}}});
const assertRace=(responses, code)=>{
 assert.deepEqual(responses.map(r=>r.status).sort(),[201,409],JSON.stringify(responses));
 assert.equal(responses.find(r=>r.status===409).data.error,code);
};
try {
 const check=await db.$queryRaw`SELECT current_database() AS db, inet_server_port() AS port`;
 assert.equal(check[0].db,"qa020"); assert.equal(check[0].port,Number(connection.port));
 assertRace(await Promise.all([send(pick("AMBASSADOR")),send({...pick("AMBASSADOR"),email:common.email.toUpperCase()})]),"AMBASSADOR_APPLICATION_EXISTS");
 assertRace(await Promise.all([send(pick("PARTNER")),send({...pick("PARTNER"), email:prefix+"-different@example.invalid",phone:"00"+phone})]),"PARTNER_APPLICATION_EXISTS");
 assert.equal(await db.collaborationApplication.count({where:{name:prefix,status:"PENDING"}}),2);
 assert.equal(await notifications(),2);
 console.log("PASS | concurrent same-email ambassador and equivalent-phone partner requests each create only one row and notification; cross-role sharing permitted");
 const ar=await send(pick("AMBASSADOR"),"ar"), en=await send(pick("AMBASSADOR"),"en");
 assert.equal(ar.status,409);assert.equal(en.status,409);
 assert.match(ar.data.message,/\p{Script=Arabic}/u);assert.doesNotMatch(en.data.message,/\p{Script=Arabic}/u);
 assert.equal(await notifications(),2);
 console.log("PASS | Arabic/English duplicate messages localized without duplicate notifications");
 const p=await db.collaborationApplication.findFirst({where:{name:prefix,type:"AMBASSADOR"}});
 await db.collaborationApplication.update({where:{id:p.id},data:{status:"REJECTED"}});
 assert.equal((await send(pick("AMBASSADOR"))).status,201);
 assert.equal(await db.collaborationApplication.count({where:{name:prefix,type:"AMBASSADOR"}}),2);
 console.log("PASS | rejected history preserved, reapplication permitted");
 const legacyEmail=prefix+"-legacy@example.invalid";
 const legacy=await db.collaborationApplication.create({data:{name:prefix,type:"AMBASSADOR",email:legacyEmail.toUpperCase(),phone:null,age:31,market:"QA"}});
 assert.equal((await send({...pick("AMBASSADOR"),email:legacyEmail,phone:null})).status,409);
 assert.ok(await db.collaborationApplication.findUnique({where:{id:legacy.id}}));
 console.log("PASS | historical mixed-case email and blank phone duplicate prevented without rewriting history");
 const nullEmail=prefix+"-blank@example.invalid";
 const before=await notifications();
 assertRace(await Promise.all([send({...pick("AMBASSADOR"),email:nullEmail,phone:null}),send({...pick("AMBASSADOR"),email:nullEmail,phone:""})]),"AMBASSADOR_APPLICATION_EXISTS");
 assert.equal(await notifications(),before+1);
 console.log("PASS | concurrent blank optional phone duplicate prevented");
} finally {
 const rows=await db.collaborationApplication.findMany({where:{name:prefix},select:{id:true}});
 await db.adminAuditLog.deleteMany({where:{entityId:{in:rows.map(r=>r.id)},action:"PARTNER_APPLICATION_SUBMITTED"}});
 await db.adminNotification.deleteMany({where:{body:{startsWith:prefix+" — "}}});
 await db.collaborationApplication.deleteMany({where:{name:prefix}});
 await db.$disconnect();
}
