import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import ts from "typescript";
const require=createRequire(import.meta.url);
const load=(path,db)=>{
 const mod={exports:{}};
 const code=ts.transpileModule(readFileSync(new URL("../"+path,import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function("require","module","exports",code)(name=>name==="@/lib/db"?{db}:require(name),mod,mod.exports);
 return mod.exports;
};
function fixture(fail=false){
 let rows=[],alerts=[],stages=[],assignment={id:"assignment",partnerId:"partner",paymentStatus:"PENDING",status:"ASSIGNED",progress:0,projectStage:{status:"IN_PROGRESS",name:"Stage",project:{status:"IN_PROGRESS",title:"Project"}}};
 const db={$transaction:async cb=>{const old={rows:[...rows],alerts:[...alerts],stages:[...stages],assignment:{...assignment}};
  const tx={$queryRaw:async()=>[],clientMessage:{findUnique:async({where})=>rows.find(r=>r.id===where.id)||null,create:async({data})=>{rows.push(data);return data;}},
   clientNotification:{create:async({data})=>{if(fail)throw Error("mock notification failure");alerts.push(data);}},
   adminNotification:{create:async({data})=>{if(fail)throw Error("mock notification failure");alerts.push(data);}},
   projectStagePartnerAssignment:{findUnique:async()=>({...assignment,submissions:stages.slice(-1)}),update:async({data})=>{assignment={...assignment,...data};return assignment;}},
   projectStagePartnerSubmission:{create:async({data})=>{const row={id:"stage",...data};stages.push(row);return row;}}
  };
  try{return await cb(tx)}catch(e){rows=old.rows;alerts=old.alerts;stages=old.stages;assignment=old.assignment;throw e;}
 }};
 return {db,state:()=>({rows,alerts,stages,assignment})};
}
for(const fromAdmin of [false,true]){
 test("message and notification transaction + stable receipt; direction "+fromAdmin,async()=>{
  const h=fixture(), route=load("src/lib/client-message-delivery.ts",h.db);
  const message={id:randomUUID(),clientId:"client",projectId:null,subject:null,body:"Synthetic test",fromAdmin};
  assert.equal((await route.writeClientMessage(message)).idempotent,false);
  assert.equal((await route.writeClientMessage(message)).idempotent,true);
  assert.equal(await route.writeClientMessage({...message,clientId:"different"}),null);
  assert.equal(h.state().rows.length,1);assert.equal(h.state().alerts.length,1);
  const failing=fixture(true), broken=load("src/lib/client-message-delivery.ts",failing.db);
  await assert.rejects(()=>broken.writeClientMessage(message));
  assert.deepEqual(failing.state().rows,[]);assert.deepEqual(failing.state().alerts,[]);
 });
}
test("partner submission notification is part of actual helper transaction, no duplicate pending version",async()=>{
 const h=fixture(),svc=load("src/lib/stage-partner-submissions.ts",h.db);
 const input={assignmentId:"assignment",partnerId:"partner",note:"QA",links:[],fileUrls:[],fileNames:[],fileTypes:[]};
 await svc.createStagePartnerSubmission(input);assert.equal(h.state().stages.length,1);assert.equal(h.state().alerts.length,1);assert.equal(h.state().assignment.status,"REVIEW");
 await assert.rejects(()=>svc.createStagePartnerSubmission(input));assert.equal(h.state().alerts.length,1);
 const failing=fixture(true),broken=load("src/lib/stage-partner-submissions.ts",failing.db);
 await assert.rejects(()=>broken.createStagePartnerSubmission(input));assert.deepEqual(failing.state().stages,[]);assert.equal(failing.state().assignment.status,"ASSIGNED");assert.deepEqual(failing.state().alerts,[]);
});
