import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { translateDashboardText as tr, translateProfileLocation, applicationErrorMessage } from "../src/lib/dashboard-i18n.ts";
import { fieldValidationMessage } from "../src/lib/form-validation-i18n.ts";
const read = path => readFileSync(path, "utf8");
const arabic = /\p{Script=Arabic}/u;
const app = read("src/components/sections/collaboration-application-form.tsx");

test("registration labels, options and placeholders have explicit English display translations", () => {
  const source = ts.createSourceFile("form.tsx", app, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const labels = new Set();
  function visit(n) {
    if (ts.isCallExpression(n) && n.expression.getText(source) === "tr" && ts.isStringLiteral(n.arguments[0])) labels.add(n.arguments[0].text);
    if (ts.isVariableDeclaration(n) && ["workAreas","services","payments","educationLevels","titles"].includes(n.name.getText(source)) && n.initializer && ts.isArrayLiteralExpression(n.initializer))
      for (const x of n.initializer.elements) if (ts.isStringLiteral(x)) labels.add(x.text);
    ts.forEachChild(n, visit);
  }
  visit(source);
  assert.ok(labels.size >= 50);
  for (const value of labels) { assert.doesNotMatch(tr(value,"en"),arabic,value); assert.equal(tr(value,"ar"),value); }
});

test("form option labels are not machine values and Other keeps canonical meaning", () => {
  assert.match(app, /<option key=\{value\} value=\{value\}>\{tr\(value\)\}/);
  assert.match(app, /<option value="فرد مستقل">\{tr\("فرد مستقل"\)\}/);
  assert.match(app, /<option key=\{v\} value=\{v\}>\{tr\(v\)\}/);
  assert.match(app, /educationLevel === "أخرى"/);
  assert.match(app, /methods\.includes\("أخرى"\)/);
  assert.match(app, /name=\{name\} value=\{option\}/);
  assert.match(read("src/app/complete-profile/page.tsx"), /<option key=\{level\} value=\{level\}>/);
});

test("profile geography: all 109 location labels map to English without changing underlying values", () => {
  const source = read("src/app/complete-profile/page.tsx");
  const geo = source.split("const ambassadorLocations:")[1].split("const contactMethods")[0];
  const labels = new Set([...geo.matchAll(/"([^"]+)"/g)].map(m=>m[1]));
  assert.ok(labels.size >= 100);
  for(const text of labels) { assert.doesNotMatch(translateProfileLocation(text,"en"),arabic,text); assert.equal(translateProfileLocation(text,"ar"),text); }
  assert.match(source, /value=\{item\}>\{translateProfileLocation\(item, lang\)\}/);
});
test("application error codes and raw Arabic errors render English, unknown details fall back safely", () => {
  for (const error of ["INVALID_APPLICATION","INVALID_PHONE","IDENTITY_CONFLICT","PARTNER_EXISTS","ADMIN_ACCOUNT","PARTNER_APPLICATION_EXISTS","AMBASSADOR_APPLICATION_EXISTS","NAME_TAKEN"]) {
    const message=applicationErrorMessage({error},false);assert.doesNotMatch(message,arabic);assert.notEqual(message,applicationErrorMessage(null,false));
  }
  assert.equal(applicationErrorMessage({error:"NAME_TAKEN",message:"هذا الاسم مستخدم بالفعل، يرجى اختيار اسم آخر."},false),"This name is already in use. Choose another name.");
  assert.equal(applicationErrorMessage({message:"رسالة غير معروفة"},false),"The application could not be submitted. Please try again.");
  assert.equal(applicationErrorMessage(null,false,429,"120"),"Too many attempts. Retry in 2 min.");
  assert.match(applicationErrorMessage(null,true,429,"120"),arabic);
});
test("native required, email, length, range and pattern validation follows app locale", () => {
 const validity={valueMissing:false,typeMismatch:false,badInput:false,rangeUnderflow:false,rangeOverflow:false,tooShort:false,tooLong:false,stepMismatch:false,patternMismatch:false};
 for (const key of Object.keys(validity)) {
  const state={...validity,[key]:true}; const constraints={type:"email",min:"1",max:"120",minLength:8,maxLength:120};
  assert.ok(fieldValidationMessage(state,constraints,false));assert.doesNotMatch(fieldValidationMessage(state,constraints,false),arabic);assert.match(fieldValidationMessage(state,constraints,true),arabic);
 }
 assert.equal(fieldValidationMessage({...validity,rangeOverflow:true},{max:"120"},false),"Enter a value no greater than 120.");
 assert.equal(fieldValidationMessage(validity,{},false),"");
});
test("dynamic upload, payment, stage and contact confirmation labels preserve actual parameters", () => {
 const samples = {
   "سيتم التواصل معك عبر تيليغرام على: @qa":"We will contact you on Telegram at: @qa",
   "جارٍ رفع الملف 2 من 5 — 75٪":"Uploading file 2 of 5 — 75%",
   "تم إنشاء المرحلة 4 تلقائيًا.":"Stage 4 created automatically.",
   "تم حفظ تقدم «Alpha» عند 39٪.":"Progress for “Alpha” saved at 39%.",
   "⚠ القيمة يجب ألا تتجاوز 120.":"⚠ Enter a value no greater than 120.",
   "١٬٢٣٤٫٥٠ USD":"1,234.50 USD",
 };
 for(const [value,expected] of Object.entries(samples)) assert.equal(tr(value,"en"),expected,value);
 assert.equal(tr("شركة اختبار بالاسم العربي","en"),"شركة اختبار بالاسم العربي");
});
test("language persistence is a locale cookie only and public metadata uses it", () => {
 assert.match(read("src/lib/browser-storage.ts"), /document\.cookie = `cyberweel-lang=\$\{lang\}; Path=\/; Max-Age=31536000; SameSite=Lax/);
 assert.match(read("src/app/layout.tsx"), /<html lang=\{initialLang\} dir=\{initialLang === "ar" \? "rtl" : "ltr"\}/);
 for (const path of ["page","partner/page","about/page","contact-us/page","how-we-help/page","share-challenge/page"]) assert.match(read("src/app/"+path+".tsx"), /generateMetadata[\s\S]*localizedPublicMetadata/);
 assert.match(read("src/components/site/language-switcher.tsx"), /lang === "ar" \? "EN" : "AR"/);
});
test("translation no longer controls project card identification and confirmation wording", () => {
 const layout=read("src/app/admin/partners/layout.tsx");
 const view=read("src/app/admin/partners/page.tsx");
 assert.match(view,/data-project-card-id=\{project.id\}/);
 assert.match(view,/<ProjectExecutionPlan onOpen=.*? prepare=\{loadDetails\} projectId=\{project.id\}/);
 assert.match(view,/<StagePartnerAssignmentManager onOpen=.*? projectId=\{project.id\}/);
 assert.doesNotMatch(layout,/MutationObserver|fetch\(/);
 assert.doesNotMatch(layout,/textContent\?\.includes\("تعديل المشروع هنا"\)/);
 assert.match(read("src/lib/dashboard-confirmation.ts"),/window.confirm\(translateDashboardText\(message, lang\)\)/);
});

test("all authored literal messages in audited account, applications, referrals and dashboard API routes have English translations", () => {
  const paths = readdirSync("src",{recursive:true}).filter(x=>x.endsWith(".ts")&&(/app\/api\/(admin|ambassador|client|partner|account|profile|applications|referrals|contact)|lib\/(dashboard-labels|.*notification|.*identity)/.test(x)));
  let checked=0;
  for (const path of paths) {
    const source=ts.createSourceFile(path,read("src/"+path),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
    function visit(node) {
      if(ts.isStringLiteral(node)&&arabic.test(node.text)){
        const parent=node.parent;
        const isMessage=ts.isPropertyAssignment(parent)&&/^(message|error|title|body|label)$/.test(parent.name.getText(source))||
          ts.isVariableDeclaration(parent)&&/(MESSAGE|ERROR|[Mm]essage|[Ee]rror)/.test(parent.name.getText(source));
        if(isMessage){ checked++; assert.doesNotMatch(tr(node.text,"en"),arabic,`${path}: ${node.text}`); }
      }
      ts.forEachChild(node,visit);
    }
    visit(source);
  }
  assert.ok(checked>=125,`checked only ${checked} API messages`);
});

test("English dashboards show an English loading state until their own labels are translated", () => {
  const provider=read("src/components/dashboard-i18n-provider.tsx");
  assert.match(provider,/useLayoutEffect\(\(\) => \{[\s\S]*translateTree\(document.body, lang\);[\s\S]*root.dataset.dashboardLang = lang/);
  assert.match(provider,/html\[lang="en"\]:not\(\[data-dashboard-lang="en"\]\) body \{ visibility: hidden/);
  assert.match(provider,/Loading your workspace…/);
});

test("account and password forms surface localized network failures and clear busy state", () => {
  for(const path of ["src/app/account/settings/page.tsx","src/app/partner/forgot-password/page.tsx","src/app/partner/reset-password/page.tsx"]){
    const source=read(path);
    assert.match(source,/catch \{[\s\S]*setMessage\("تعذر الاتصال بالخادم\. حاول مرة أخرى\."\);[\s\S]*finally \{[\s\S]*set(?:Loading|Saving)\(false\)/);
  }
  assert.equal(tr("تعذر الاتصال بالخادم. حاول مرة أخرى.","en"),"Unable to connect to the server. Please try again.");
  assert.match(read("src/app/complete-profile/page.tsx"),/if \(!role\)[\s\S]*role="alert">\{tr\(message\)\}/);
});

test("password reset Suspense content renders directly in the selected language", () => {
 const reset=read("src/app/partner/reset-password/page.tsx");
 assert.match(reset,/data-no-dashboard-translate dir=\{lang === "ar" \? "rtl" : "ltr"\}/);
 assert.match(reset,/tr\("جارٍ تحميل صفحة الاستعادة\.\.\."\)/);
 assert.match(reset,/tr\(message\)/);
 assert.match(reset,/placeholder=\{tr\("كلمة المرور الجديدة — 8 أحرف على الأقل"\)\}/);
});
