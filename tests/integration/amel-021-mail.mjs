import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
assert.equal(process.env.DATABASE_URL,"postgresql://qa021@127.0.0.1:55421/qa021?schema=public","isolated QA only");
assert.equal(process.env.AMEL021_MAIL_DISABLED,"1","assert explicitly that server outbound email is disabled");
const db=new PrismaClient();
const url="http://127.0.0.1:3421", origin="http://localhost:3421";
const id=randomUUID(); let noteIds=[];
async function submit(){
 const form=new FormData();form.set("requestId",id);form.set("kind","contact");
 form.set("fields",JSON.stringify([{name:"name",label:"Name",value:"QA Mail Test"},{name:"email",label:"Email",value:`${id}@example.invalid`},{name:"message",label:"Message",value:"Synthetic test no external delivery"}]));
 const r=await fetch(url+"/api/contact",{method:"POST",headers:{origin,"x-forwarded-for":"192.0.2.121"},body:form});assert.ok([200,201].includes(r.status),await r.clone().text());return r.json();
}
try {
 const where=await db.$queryRaw`SELECT current_database() AS db, inet_server_port() AS port, inet_server_addr()::text AS host`;
 assert.equal(where[0].db,"qa021");assert.equal(where[0].port,55421);assert.equal(where[0].host,"127.0.0.1/32");
 const prior=await db.adminNotification.findMany({where:{kind:"PUBLIC_REQUEST_CREATED"},select:{id:true}});
 const [a,b]=await Promise.all([submit(),submit()]);assert.equal(a.requestId,id);assert.equal(b.requestId,id);
 const row=await db.emailDelivery.findUnique({where:{kind_referenceId:{kind:"PUBLIC_REQUEST",referenceId:id}}});
 assert.equal(row.status,"RETRY");assert.equal(row.attempts,1);assert.ok(row.nextAttemptAt);assert.equal(row.providerId,null);assert.equal(row.errorCode,"EMAIL_NOT_CONFIGURED");
 assert.equal(await db.publicRequest.count({where:{id}}),1);
 noteIds=(await db.adminNotification.findMany({where:{kind:"PUBLIC_REQUEST_CREATED",id:{notIn:prior.map(x=>x.id)}},select:{id:true}})).map(x=>x.id);
 assert.equal(noteIds.length,1);console.log("PASS | durable single request, notification and mail lease across concurrent submissions");
 const denied=await fetch(url+"/api/admin/mail-delivery");assert.equal(denied.status,403);
 const deniedRun=await fetch(url+"/api/admin/mail-delivery",{method:"POST",headers:{origin}});assert.equal(deniedRun.status,403);
 const deniedCron=await fetch(url+"/api/cron/mail-delivery");assert.equal(deniedCron.status,403);console.log("PASS | owner and cron protection");
 if(process.env.AMEL021_OWNER_COOKIE){
 const headers={origin,cookie:process.env.AMEL021_OWNER_COOKIE};
 const run=async()=>{const r=await fetch(url+"/api/admin/mail-delivery",{method:"POST",headers});assert.equal(r.status,200,await r.clone().text());return r.json();};
 await run();assert.equal((await db.emailDelivery.findUnique({where:{id:row.id}})).attempts,1);console.log("PASS | no early retry");
 await db.emailDelivery.update({where:{id:row.id},data:{nextAttemptAt:new Date(0)}});
 await Promise.all([run(),run()]);assert.equal((await db.emailDelivery.findUnique({where:{id:row.id}})).attempts,2);console.log("PASS | simultaneous maintenance claims one retry");
 await db.emailDelivery.update({where:{id:row.id},data:{status:"UNKNOWN",nextAttemptAt:new Date(0)}});
 await run();assert.equal((await db.emailDelivery.findUnique({where:{id:row.id}})).attempts,2);console.log("PASS | ambiguous delivery not retried");
 await db.emailDelivery.update({where:{id:row.id},data:{status:"SENDING",lastAttemptAt:new Date(0)}});
 await run();
 assert.equal((await db.emailDelivery.findUnique({where:{id:row.id}})).status,"UNKNOWN");
 assert.equal((await db.publicRequest.findUnique({where:{id}})).deliveryStatus,"UNKNOWN");
 console.log("PASS | interrupted send resolved as unknown atomically without resending");
 }
} finally {
 await db.emailDelivery.deleteMany({where:{kind:"PUBLIC_REQUEST",referenceId:id}});
 await db.publicRequest.deleteMany({where:{id}});
 if(noteIds.length) await db.adminNotification.deleteMany({where:{id:{in:noteIds}}});
 await db.$disconnect();
}
