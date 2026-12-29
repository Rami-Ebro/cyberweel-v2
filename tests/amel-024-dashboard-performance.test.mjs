import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = p => readFileSync(new URL("../"+p, import.meta.url), "utf8");
test("admin projects use scoped lists and the already loaded card data, no DOM-driven N+1 fanout",()=>{
 const page=src("src/app/admin/partners/page.tsx"), layout=src("src/app/admin/partners/layout.tsx");
 assert.match(page,/new URLSearchParams\(\{ scope: next \}\)/);
 assert.match(page,/fetch\(`\/api\/admin\/partners\?\$\{params\}`/);
 assert.match(page,/params\.set\("view","summary"\); params\.set\("page",/);
 assert.match(page,/if \(next === "account"\) \{/);
 assert.match(page,/<ProjectExecutionPlan onOpen=\{\(\)=>markTouched\(project\)\} prepare=\{loadDetails\} projectId=\{project.id\}/);
 assert.match(page,/<StagePartnerAssignmentManager onOpen=\{\(\)=>markTouched\(project\)\} projectId=\{project.id\}/);
 assert.doesNotMatch(layout,/fetch\(|MutationObserver/);
 assert.match(src("src/components/admin/project-execution-plan.tsx"),/if \(nextOpen && !loaded\) void loadStages/);
 assert.match(src("src/components/admin/stage-partner-assignment-manager.tsx"),/if \(nextOpen && !data\) void load/);
});
test("ambassador proof uses rendered reward identity, no secondary dashboard fetch observer",()=>{
 const layout=src("src/app/ambassador/dashboard/layout.tsx"), page=src("src/app/ambassador/dashboard/page.tsx");
 assert.doesNotMatch(layout,/RewardViewPolish/);
 assert.ok((page.match(/\/api\/rewards\/\$\{encodeURIComponent\(reward.id\)\}\/payment-proof/g)||[]).length>=2);
});
test("workflow text mutations are no-op in both languages, visual adapters schedule one frame",()=>{
 const guard=src("src/components/admin/project-workflow-guard.tsx");
 const experience=src("src/components/project-creation-experience.tsx");
 assert.match(guard,/description.textContent !== text && description.textContent !== translateDashboardText\(text, "en"\)/);
 assert.match(experience,/textNode.textContent\?\.trim\(\) !== text && textNode.textContent\?\.trim\(\) !== translateDashboardText\(text, "en"\)/);
 const helper=src("src/lib/dashboard-dom-observer.ts");
 assert.match(helper,/frame !== null/);assert.match(helper,/requestAnimationFrame/);assert.match(helper,/cancelAnimationFrame/);
});
test("translation ignores its own writes and prunes nested mutation records; synchronous initial translation retained",()=>{
 const provider=src("src/components/dashboard-i18n-provider.tsx");
 assert.match(provider,/previous\?\.lang === lang && current === previous.applied/);
 assert.match(provider,/coveredByAdded/);
 assert.match(provider,/observer.takeRecords\(\)/);
 assert.match(provider,/translateTree\(document.body, lang\);/);
});

test("role page and header share concurrent exact-endpoint reads without caching completed payloads",()=>{
 const helper=src("src/lib/dashboard-request.ts");
 assert.match(helper,/pending.get\(endpoint\)/);
 assert.match(helper,/finally \{ if \(pending.get\(endpoint\) === request\) pending.delete\(endpoint\)/);
 for(const path of ["src/app/ambassador/dashboard/page.tsx","src/app/partner/dashboard/page.tsx","src/components/ambassador/ambassador-header-tools.tsx","src/components/partner/partner-header-tools.tsx"]) assert.match(src(path),/fetchDashboardJson</);
});

test("auth transition aborts old pending snapshot and forces fresh account read",async()=>{
 const {fetchDashboardJson,fetchDashboardAuth}= await import("../src/lib/dashboard-request.ts");
 const original=globalThis.fetch, waiting=[];
 try {
   globalThis.fetch=(endpoint,init)=>{
     if(endpoint==="/api/partner/login") return Promise.resolve(new Response("{}"));
     return new Promise(resolve=>waiting.push({resolve,signal:init.signal}));
   };
   const old=fetchDashboardJson("/api/partner/dashboard");
   const same=fetchDashboardJson("/api/partner/dashboard");
   assert.equal(waiting.length,1);
   const oldRejected=Promise.allSettled([old,same]);
   await fetchDashboardAuth("/api/partner/login",{method:"POST"});
   assert.equal(waiting[0].signal.aborted,true);
   const fresh=fetchDashboardJson("/api/partner/dashboard");
   assert.equal(waiting.length,2);
   waiting[0].resolve(new Response('{"account":"old"}'));
   assert.deepEqual((await oldRejected).map(x=>x.status),["rejected","rejected"]);
   waiting[1].resolve(new Response('{"account":"new"}'));
   assert.equal((await fresh).payload.account,"new");
   const next=fetchDashboardJson("/api/partner/dashboard");
   assert.equal(waiting.length,3);
   waiting[2].resolve(new Response('{"account":"fresh"}'));
   assert.equal((await next).payload.account,"fresh");
 } finally { globalThis.fetch=original; }
});

test("referrals begin as paged compact summaries and opening/collapsing preserves keyed editor drafts",()=>{
 const page=src("src/app/admin/referrals/page.tsx");
 assert.match(page,/mode=summary/);
 assert.match(page,/mode=detail&id=/);
 assert.match(page,/displayedRows.map\(\(referral\)/);
 assert.match(page,/collapsed=\{!visibleIds.has\(referral.id\) \|\| !expandedIds.has\(referral.id\)\}/);
 assert.match(page,/const \[draftOverride, setDraftOverride\].*useState/);
 assert.match(page,/const \[conversionDraft, setConversionDraft\].*useState/);
 assert.match(page,/hasAnyDraft/);
 assert.match(page,/const ReferralSummary = memo/);
 assert.match(page,/if \(!canChangeFilters\(\)\) return/);
});

test("project edit forms mount on first explicit open and keep their values when collapsed",()=>{
 const page=src("src/app/admin/partners/page.tsx");
 assert.match(page,/const \[editOpened, setEditOpened\] = useState\(false\)/);
 assert.match(page,/data-project-edit onToggle=/);
 assert.match(page,/editOpened && details && editor && <form onSubmit=/);
 assert.match(page,/setEditOpened\(true\)/);
 assert.match(src("src/app/admin/partners/layout.tsx"),/<ProjectWorkflowGuard/);
});

test("scoped admin read uses server-authenticated layout and account data only on account view",()=>{
 const page=src("src/app/admin/partners/page.tsx");
 const load=page.split("async function load(")[1].split("useEffect(")[0];
 assert.match(load,/resolveAdminDashboardSection\(requested, section, shellAccess\)/);
 assert.ok(load.indexOf('if (next === "account")')<load.indexOf('await fetch("/api/admin/account"'));
 assert.ok(load.indexOf('await fetch("/api/admin/account"')<load.indexOf('const response = await fetch(`/api/admin/partners'));
 assert.match(load,/response.status === 403/);
 assert.match(load,/router.refresh\(\)/);
 assert.match(load,/loadAbort.current\?\.abort\(\)/);
 assert.ok(load.lastIndexOf("generation !== loadGeneration.current")<load.indexOf("setPartners(previous"));
});
