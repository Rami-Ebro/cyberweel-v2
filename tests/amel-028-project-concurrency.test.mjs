import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {parseProjectRevision,nextProjectRevision,projectEditFields,projectEditChanges,rebaseProjectDraft} from "../src/lib/project-edit-revision.ts";

const source=file=>readFileSync(new URL("../"+file,import.meta.url),"utf8");

test("AMEL-028 project revision requires a real canonical millisecond ISO and advances in same millisecond",()=>{
  const value="2026-12-28T10:55:00.000Z";
  const revision=parseProjectRevision(value);
  assert.equal(revision.toISOString(),value);
  for(const bad of [undefined,null,"2026-12-28","2026-02-31T00:00:00.000Z","2026-12-28T10:55:00Z","not a date",0])assert.equal(parseProjectRevision(bad),null);
  assert.equal(nextProjectRevision(revision,revision.getTime()).getTime(),revision.getTime()+1);
  assert.equal(nextProjectRevision(revision,revision.getTime()-1).getTime(),revision.getTime()+1);
  assert.equal(nextProjectRevision(revision,revision.getTime()+100).getTime(),revision.getTime()+100);
});

test("AMEL-028 notes-only draft never submits old agreement/title/link/due date",()=>{
  const base=projectEditFields({updatedAt:"2026-12-28T10:55:00.000Z",title:"Old title",description:"Old description",agreementDetails:"Previously accepted terms",links:["https://example.invalid"],notes:"Prior notes",dueAt:"2026-12-31T13:00:00.000Z"});
  assert.deepEqual(projectEditChanges(base,{...base,notes:"A's note"}),{notes:"A's note"});
  assert.deepEqual(projectEditChanges(base,{...base,dueAt:""}),{dueAt:null});
  assert.deepEqual(projectEditChanges(base,{...base}),{});
});

test("AMEL-028 explicit review keeps only safe non-overlapping changes and the conflict copy",()=>{
  const base={title:"Old title",description:"",agreementDetails:"Old accepted terms",links:[],notes:"Before",dueAt:""};
  const draft={...base,notes:"A's note",agreementDetails:"A's terms"};
  const latest={...base,title:"B's title",agreementDetails:"B's new terms"};
  const {merged,conflicts}=rebaseProjectDraft(base,draft,latest);
  assert.deepEqual(merged,{...latest,notes:"A's note"});
  assert.deepEqual(conflicts,{agreementDetails:"A's terms"});
  assert.deepEqual(projectEditChanges(latest,merged),{notes:"A's note"});
  assert.equal(draft.agreementDetails,"A's terms");
});

test("AMEL-028 both project metadata routes lock before compare and CAS before notifications",()=>{
 for(const file of ["src/app/api/admin/partners/route.ts","src/app/api/admin/clients/[clientId]/route.ts"]){
  const api=source(file);
  const patch=api.split('const expectedUpdatedAt = parseProjectRevision(body.expectedUpdatedAt);')[1];
  assert.ok(patch);
  assert.match(patch,/await lockProject\(tx, projectId\)/);
  assert.ok(patch.indexOf("await lockProject(tx, projectId)")<patch.indexOf('"EDIT_CONFLICT"'));
  assert.match(patch,/updatedAt: expectedUpdatedAt/);
  assert.match(patch,/updatedAt: nextProjectRevision/);
  assert.ok(patch.indexOf('"EDIT_CONFLICT"')<patch.indexOf("clientNotification.create"));
 }
});

test("AMEL-028 overview uses Next-observed navigation, failed project page hides old rows, drafts survive conflict",()=>{
 const page=source("src/app/admin/partners/page.tsx"), legacy=source("src/components/admin-client-editor.tsx");
 assert.match(page,/window\.history\.replaceState\(null,/);
 assert.doesNotMatch(page,/window\.history\.replaceState\(window\.history\.state/);
 assert.match(page,/visible=\{visible && !projectPaging && !projectLoadError\}/);
 assert.match(page,/setProjects\(\[\]\);\s*setProjectLoadError/);
 for(const ui of [page,legacy]){
  assert.match(ui,/projectEditChanges\(/);
  assert.match(ui,/rebaseProjectDraft\(/);
  assert.match(ui,/EDIT_CONFLICT/);
  assert.match(ui,/data-project-edit-conflict/);
  assert.match(ui,/data-project-conflict-copy/);
  assert.match(ui,/Review latest version and keep non-conflicting edits/);
 }
});
