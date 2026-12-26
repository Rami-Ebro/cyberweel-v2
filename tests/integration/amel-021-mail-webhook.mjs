import assert from "node:assert/strict";
import { createHmac,randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
assert.equal(process.env.DATABASE_URL,"postgresql://qa021@127.0.0.1:55421/qa021?schema=public","isolated QA only");
const secret=process.env.AMEL021_SYNTHETIC_WEBHOOK_SECRET;
assert.ok(secret?.startsWith("whsec_"),"provide only the LOCAL synthetic signing secret also configured on the test server");
const db=new PrismaClient(),requestId=randomUUID(),providerId=randomUUID();
const url="http://127.0.0.1:3421/api/webhooks/resend";
const key=Buffer.from(secret.slice(6),"base64");
function event(type,occurredAt,eventId="msg_"+randomUUID(),provider=providerId){
 const body=JSON.stringify({type,created_at:occurredAt.toISOString(),data:{email_id:provider,to:["qa@example.invalid"],subject:"never saved"}});
 const stamp=String(Math.floor(Date.now()/1000));
 const signature=createHmac("sha256",key).update(eventId+"."+stamp+"."+body).digest("base64");
 return {body,headers:{"svix-id":eventId,"svix-timestamp":stamp,"svix-signature":"v1,"+signature,"content-type":"application/json"}};
}
async function send(event,status=200){const r=await fetch(url,{method:"POST",...event});assert.equal(r.status,status,await r.clone().text());}
let deliveryId;
try{
 const where=await db.$queryRaw`SELECT current_database() AS db,inet_server_port() AS port,inet_server_addr()::text AS host`;
 assert.equal(where[0].db,"qa021");assert.equal(where[0].port,55421);assert.equal(where[0].host,"127.0.0.1/32");
 await db.publicRequest.create({data:{id:requestId,payloadHash:"synthetic-webhook-"+requestId,kind:"CONTACT",subject:"synthetic",fields:[],attachments:[],deliveryStatus:"ACCEPTED"}});
 const row=await db.emailDelivery.create({data:{kind:"PUBLIC_REQUEST",referenceId:requestId,status:"ACCEPTED",providerId,attempts:1}});
 deliveryId=row.id;
 const now=Date.now(), delivered=event("email.delivered",new Date(now-1000));
 await send({...delivered,body:delivered.body+" "},403);
 assert.equal((await db.emailDelivery.findUnique({where:{id:deliveryId}})).status,"ACCEPTED");
 await send(delivered);await send(delivered);
 const read=()=>db.emailDelivery.findUnique({where:{id:deliveryId}});
 let saved=await read();assert.equal(saved.status,"DELIVERED");assert.equal(saved.providerEventId,delivered.headers["svix-id"]);assert.ok(saved.deliveredAt);
 assert.equal((await db.publicRequest.findUnique({where:{id:requestId}})).deliveryStatus,"DELIVERED");
 await send(event("email.delivery_delayed",new Date(now-2000)));assert.equal((await read()).status,"DELIVERED");
 await send(event("email.complained",new Date(now)));saved=await read();assert.equal(saved.status,"COMPLAINED");assert.ok(saved.deliveredAt);
 await send(event("email.delivered",new Date(now+1000)));assert.equal((await read()).status,"COMPLAINED");
 await send(event("email.delivered",new Date(now),"msg_unknown_"+randomUUID(),randomUUID()),503);
 console.log("PASS | actual local DB signed event, tamper rejection, replay, out-of-order, terminal evidence, public receipt and unknown provider handling");
}finally{
 if(deliveryId)await db.emailDelivery.deleteMany({where:{id:deliveryId}});
 await db.publicRequest.deleteMany({where:{id:requestId}});await db.$disconnect();
}
