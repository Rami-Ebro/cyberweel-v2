import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolveAdminDashboardSection as choose } from "../src/lib/admin-dashboard-section.ts";
const read = path => readFileSync(new URL("../"+path, import.meta.url),"utf8");

test("role-aware navigation cannot choose an unauthorized dashboard scope",()=>{
 const projects={isOwner:false,permissions:["projects"]};
 assert.equal(choose("overview","overview",projects),"projects");
 assert.equal(choose("projects","overview",projects),"projects");
 assert.equal(choose("partners","projects",projects),"projects");
 assert.equal(choose("account","projects",projects),"account");
 assert.equal(choose("invalid","projects",{isOwner:false,permissions:[]}),"account");
 assert.equal(choose("partners","overview",{isOwner:true,permissions:[]}),"partners");
});

test("project tools import only on explicit opening and preserve a mounted panel",()=>{
 const page=read("src/app/admin/partners/page.tsx");
 const deferred=read("src/components/admin/deferred-project-panels.tsx");
 assert.doesNotMatch(page,/from "@\/components\/admin\/(?:project-execution-plan|stage-partner-assignment-manager)"/);
 assert.match(deferred,/import\("\.\/project-execution-plan"\)/);
 assert.match(deferred,/import\("\.\/stage-partner-assignment-manager"\)/);
 assert.match(deferred,/if \(!nextOpen \|\| pending.current \|\| resolved\) return/);
 assert.match(deferred,/const Component = await load\(\)/);
 assert.match(deferred,/if \(resolved\)/);
 assert.match(deferred,/initialOpen=\{resolved.initialOpen\}/);
 for(const path of ["src/components/admin/project-execution-plan.tsx","src/components/admin/stage-partner-assignment-manager.tsx"]){
   const source=read(path);
   assert.match(source,/if \(loadInFlight.current\) return/);
   assert.match(source,/loadInFlight.current = false/);
   assert.match(source,/initialOpen/);
 }
});
test("only actual public toast users and project-form owners mount those helpers",()=>{
 const root=read("src/app/layout.tsx");
 assert.doesNotMatch(root,/ProjectCreationExperience|Toaster as Sonner|<Sonner/);
 assert.match(read("src/components/site/home-page-client.tsx"),/<Toaster \/>/);
 assert.match(read("src/app/admin/partners/layout.tsx"),/<ProjectCreationExperience \/>/);
 assert.match(read("src/app/admin/clients/[clientId]/page.tsx"),/<ProjectCreationExperience \/>/);
});
test("admin nav avoids speculative protected route prefetch but retains explicit links",()=>{
 const shell=read("src/components/admin/admin-shell.tsx");
 assert.match(shell,/href=\{href\}\s*prefetch=\{false\}/);
 assert.match(shell,/onClick=\{\(\) => setMenuOpen\(false\)\}/);
 const page=read("src/app/admin/partners/page.tsx");
 assert.match(page,/useAdminShellAccess\(/);
 assert.match(page,/shellAccess.name/);
 const auth=read("src/lib/admin-auth.ts");
 assert.match(auth,/name: session.name/);
 assert.match(auth,/readAdminSession\(cookieStore.get\(PARTNER_SESSION_COOKIE\)/);
 assert.match(auth,/session.permissions.filter/);
 assert.doesNotMatch(auth.split("export async function getAdminShellAccess")[1].split("export async function requireAdminShellAccess")[0],/db.user.findUnique|readPartnerSession/);
});

test("fresh scope permissions from each dashboard response override stale shell routing",()=>{
 const page=read("src/app/admin/partners/page.tsx");
 assert.match(page,/response.status === 403 \|\| \(response.ok && dashboard.access\?\.\[next\] !== true\)/);
 assert.match(page,/setPartners\(\[\]\); setClients\(\[\]\); projectRows.current = \[\]; setProjects\(\[\]\); setTouchedProjects\(new Map\(\)\); setApplications\(\[\]\); setReferrals\(\[\]\); setStats\(null\);/);
 assert.match(page,/router.refresh\(\)/);
});
