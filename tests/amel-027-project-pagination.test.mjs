import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {parseProjectPage,projectPageMetadata,pageWithTouched,PROJECT_PAGE_SIZE} from "../src/lib/project-pagination.ts";
const src=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("bounded pages clamp direct jumps, invalid input rejected",()=>{
 assert.equal(PROJECT_PAGE_SIZE,15);assert.equal(parseProjectPage("7"),7);
 for(const v of ["0","-1","1.5","Infinity","1e4","9007199254740992",""])assert.equal(parseProjectPage(v),null);
 assert.deepEqual(projectPageMetadata(150,10),{page:10,pageCount:10,total:150,pageSize:15,skip:135});
 assert.equal(projectPageMetadata(151,99).page,11);assert.equal(projectPageMetadata(0,99).page,1);
});
test("only touched cards stay hidden when page changes",()=>{
 const page=Array.from({length:15},(_,i)=>({id:String(i+15)}));
 const touched=new Map([["1",{id:"1"}],["15",{id:"15"}]]);
 const rows=pageWithTouched(page,touched);
 assert.equal(rows.filter(x=>x.visible).length,15);assert.equal(rows.filter(x=>!x.visible).length,1);
 assert.equal(rows.at(-1).row.id,"1");assert.equal(rows.filter(x=>x.row.id==="15").length,1);
});
test("global server search opt-in before paging; old default preserved; independently authorized",()=>{
 const api=src("src/app/api/admin/partners/route.ts"),page=src("src/app/admin/partners/page.tsx");
 assert.match(api,/paging && !canView\[3\]/);assert.match(api,/tx.clientProject.count\(\{ where: projectWhere \}\)/);
 assert.match(api,/where: projectWhere, skip: pagination.skip, take: pagination.pageSize/);
 assert.match(api,/isolationLevel: "RepeatableRead"/);assert.match(api,/title: term/);assert.match(api,/client: person/);
 assert.match(page,/pageWithTouched\(projects,touchedProjects\)/);assert.match(page,/hidden=\{!visible\}/);
 assert.match(page,/markTouched\(project\)/);assert.match(page,/setTouchedProjects\(new Map\(\)\)/);
 assert.match(page,/window\.history\.pushState\(null,"",url\.pathname\+url\.search\+url\.hash\)/);assert.doesNotMatch(page,/window\.history\.pushState\(window\.history\.state/);assert.match(page,/requestedProjectPage, requestedProjectSearch/);
});
