import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import {translateDashboardText as tr} from "../src/lib/dashboard-i18n.ts";
import {publicRequestFieldLabel,publicRequestSubject} from "../src/lib/public-request-display.ts";
const arabic=/\p{Script=Arabic}/u;
function files(p){return fs.readdirSync(p,{withFileTypes:true}).flatMap(x=>x.isDirectory()?files(p+"/"+x.name):[p+"/"+x.name])}
test("all authored static JSX text fragments on protected dashboards are translated, not merely the whole composed phrase",()=>{
 const paths=files("src").filter(p=>p.endsWith(".tsx")&&(/src\/app\/(admin|client|partner\/dashboard|ambassador|account|complete-profile|login)/.test(p)||/src\/components\/(admin|client|ambassador|partner)/.test(p)));
 let checked=0, attributes=0;
 for(const p of paths){
  const root=ts.createSourceFile(p,fs.readFileSync(p,"utf8"),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
  function visit(n){if(ts.isJsxText(n)){const s=n.text.trim().replace(/\s+/g," ");if(arabic.test(s)){assert.doesNotMatch(tr(s,"en"),arabic,p+": "+s);assert.equal(tr(s,"ar"),s);checked++}}if(ts.isJsxAttribute(n)&&["placeholder","aria-label","title","alt"].includes(n.name.getText(root))&&n.initializer&&ts.isStringLiteral(n.initializer)){const value=n.initializer.text;if(arabic.test(value)){assert.doesNotMatch(tr(value,"en"),arabic,p+": "+value);attributes++}}ts.forEachChild(n,visit)}
  visit(root);
 }
 assert.ok(checked>250);assert.ok(attributes>100);
});
test("commercial and financial UI labels and action feedback use English, Arabic unchanged",()=>{
 const cases={
 "ملخص تشغيلي موحد للعملاء والمشاريع والإحالات والشركاء والسفراء.":"Unified operational overview of clients, projects, referrals, partners and ambassadors.",
 "إدارة بيانات الدخول والملف الإداري.":"Manage sign-in details and the administrator profile.",
 "مرحبًا بك":"Welcome",
 "إجمالي قيمة المشروع: 200.00 USD":"Total project value: 200.00 USD",
 "المرتجعات المعتمدة المرتبطة":"Linked approved refunds",
 "لا توجد قيود":"No entries",
 "تعذر تحميل مراحل التنفيذ":"Unable to load execution stages",
 "تم إلغاء رفع الملف":"File upload cancelled",
 };
 for(const [ar,en] of Object.entries(cases)){assert.equal(tr(ar,"en"),en);assert.equal(tr(ar,"ar"),ar)}
});
test("request fields and subjects localize in both directions without translating unknown applicant text",()=>{
 assert.equal(publicRequestFieldLabel("today","أين أنت اليوم؟","en"),"Where are you today?");
 assert.equal(publicRequestFieldLabel("today","Where are you today?","ar"),"أين أنت اليوم؟");
 assert.equal(publicRequestFieldLabel("name","الاسم","en"),"Your name");
 assert.equal(publicRequestFieldLabel("message","الرسالة","en"),"Your message");
 assert.equal(publicRequestFieldLabel("name","بياناتي الحرة","en"),"بياناتي الحرة");
 assert.equal(publicRequestFieldLabel("__proto__","اسمك","en"),"اسمك");
 assert.equal(publicRequestSubject("رسالة عامة — CyberWeel","en"),"General Enquiry — CyberWeel");
 assert.equal(publicRequestSubject("عنوان مخصص","en"),"عنوان مخصص");
 const route=fs.readFileSync("src/app/admin/requests/page.tsx","utf8");
 assert.match(route,/data-no-dashboard-translate>\{row.fields.map/);
 assert.match(route,/publicRequestFieldLabel\(field.name, field.label, lang\)/);
 assert.match(route,/\{field.value\}/);
});
test("agreement and client-entered values are protected from automatic retranslation",()=>{
 const agreement=fs.readFileSync("src/components/commercial-agreement-panel.tsx","utf8");
 assert.match(agreement,/data-no-dashboard-translate>\{snapshot.title\}/);
 assert.match(agreement,/data-no-dashboard-translate className="whitespace-pre-wrap">\{snapshot.agreementDetails/);
 const client=fs.readFileSync("src/components/client-dashboard.tsx","utf8");
 assert.match(client,/data-no-dashboard-translate>\{message.subject\}/);
 assert.match(client,/data-no-dashboard-translate className="mt-3 whitespace-pre-wrap leading-7 text-slate-600">\{message.body\}/);
});

test("native confirmation prompt and WhatsApp prepared message use selected locale",()=>{
 assert.match(fs.readFileSync("src/app/admin/rewards/page.tsx","utf8"),/window.prompt\(tr\("اكتب سبب إلغاء المكافأة:"\)\)/);
 const route=fs.readFileSync("src/app/wa/route.ts","utf8");
 assert.match(route,/request.cookies.get\("cyberweel-lang"\)\?\.value === "en"/);
 assert.match(route,/Referral code:/);
 assert.match(route,/رمز الإحالة:/);
});
