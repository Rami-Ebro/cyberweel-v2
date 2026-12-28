import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import { Prisma } from "@prisma/client";
import { runInNewContext } from "node:vm";

const source = p => fs.readFileSync(p,"utf8");
test("agreement states use one materialized query for unique authorized project IDs, zero for empty, preserve payload and absent project null", async()=>{
 const mod={exports:{}};
 runInNewContext(ts.transpileModule(source("src/lib/commercial-agreement.ts"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
  {module:mod,exports:mod.exports,require:name=>{assert.equal(name,"@prisma/client");return {Prisma};},Map,Set});
 let calls=0;
 const state={version:"v",snapshot:{title:"QA"},acceptedAt:null,actorId:null,ready:true};
 const db={$queryRaw:async query=>{calls++;assert.deepEqual(query.values,["a","b"]);assert.match(query.text,/WITH snapshots AS MATERIALIZED/);assert.match(query.text,/a.snapshot=s.snapshot/);return [{projectId:"a",...state}]}};
 assert.equal((await mod.exports.commercialAgreementStates(db,[])).size,0);assert.equal(calls,0);
 const result=await mod.exports.commercialAgreementStates(db,["a","b","a"]);
 assert.equal(calls,1);assert.equal(result.size,2);assert.equal(result.get("a").version,state.version);assert.equal(result.get("b"),null);
});
test("admin dashboard derives all permissions from a single live access lookup; scope and stage summaries stay authorization-gated",()=>{
 const get=source("src/app/api/admin/partners/route.ts").split("export async function PATCH")[0];
 assert.equal((get.match(/await currentAdminAccess\(/g)||[]).length,1);
 assert.doesNotMatch(get,/await canAdmin\(/);
 assert.match(get,/canView\[3\] && wantProjects/);
 assert.match(get,/stageFinancialSummary/);
 assert.match(get,/stage.paymentStatus === "PAID"/);
});
test("client dashboard avoids per-project agreement calls, unused messages, duplicated financial serialization",()=>{
 const get=source("src/app/api/client/dashboard/route.ts");
 assert.match(get,/commercialAgreementStates\(db, client.clientProjects.map/);
 assert.doesNotMatch(get,/commercialAgreementState\(/);
 assert.doesNotMatch(get,/messages: \{ orderBy: \{ createdAt: "desc" \}, take: 10/);
 assert.equal((get.match(/invoiceFinancialPayload\(/g)||[]).length,1);
});
test("admin detail skips restricted relation loads and agreement reads",()=>{
 const get=source("src/app/api/admin/clients/[clientId]/route.ts").split("export async function POST")[0];
 assert.match(get,/files: has\("files"\) \?/);
 assert.match(get,/invoices: \{ where: has\("invoices"\) \?/);
 assert.match(get,/clientMessages: has\("messages"\) \?/);
 assert.match(get,/commercialAgreementStates\(db,/);
});
test("ambassador monthly successful project count is derived from same full authorized reward ledger",()=>{
 const get=source("src/app/api/ambassador/dashboard/route.ts").split("export async function POST")[0];
 assert.equal((get.match(/db.ambassadorReward.findMany\(/g)||[]).length,1);
 assert.match(get,/new Set\(monthlySuccessfulRewards.map\(reward => reward.projectId\)\).size/);
});
