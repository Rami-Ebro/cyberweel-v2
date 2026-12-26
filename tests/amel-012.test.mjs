import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { translateDashboardText } from "../src/lib/dashboard-i18n.ts";
import { publicPageTitle } from "../src/lib/public-page-title.ts";

test("ambassador contact stages, rewards, and referral creation labels are translated without changing Arabic", () => {
  const inputs = ["قيد التفاوض","تم الاتفاق — بانتظار أول دفعة","إحالة ناجحة","المكافآت المتبقية","عرض إحالاتي","البريد الإلكتروني — اختياري عند إدخال الهاتف","رقم الهاتف — مطلوب عند عدم إدخال البريد","وسيلة تواصل إضافية — اختياري","إرسال الإحالة للإدارة","قاعدة الدفع","سلم المكافآت","مستواك الحالي","منطلق","نخبة","حدّث بيانات التواصل وطريقة استلام المكافآت من مكان واحد."];
  for (const original of inputs) {
    assert.doesNotMatch(translateDashboardText(original,"en"), /[\u0600-\u06ff]/);
    assert.equal(translateDashboardText(original,"ar"),original);
  }
});
test("dynamic counts remain accurate in English", () => {
  assert.equal(translateDashboardText("آخر تحديث منذ 0 يوم","en"),"Last updated 0 days ago");
  assert.equal(translateDashboardText("آخر تحديث منذ 1 يوم","en"),"Last updated 1 day ago");
  assert.equal(translateDashboardText("من 5 إحالة ناجحة","en"),"From 5 successful referrals");
  assert.equal(translateDashboardText("يبدأ عند الوصول إلى 5 إحالات ناجحة ماليًا خلال الشهر.","en"),"Starts at 5 financially successful referrals during the month.");
  assert.equal(translateDashboardText("2 إحالة ظاهرة","en"),"2 visible referrals");
  assert.equal(translateDashboardText("بقيت 1 إحالات ناجحة ماليًا للوصول إلى نسبة 10% هذا الشهر.","en"),"1 financially successful referral remaining to reach 10% this month.");
});
test("referral filters and validation messages are translated", () => {
  for (const original of ["الفلاتر","مصدر الإحالة","إعادة الضبط","جارٍ تحميل الإحالات...","تعذر إظهار الإحالات","تاريخ البداية يجب ألا يكون بعد تاريخ النهاية.","نطاق التاريخ غير صالح؛ تحقق من تاريخ البداية والنهاية.","توجد تعديلات غير محفوظة قد تفقد عند تغيير الفلاتر. هل تريد المتابعة؟"]) assert.doesNotMatch(translateDashboardText(original,"en"), /[\u0600-\u06ff]/);
});
test("arbitrary Arabic and email data are unchanged by exact UI translation", () => {
  assert.equal(translateDashboardText("شركة اختبار غير معروفة","en"),"شركة اختبار غير معروفة");
  assert.equal(translateDashboardText("qa@example.test","en"),"qa@example.test");
});
test("six public routes get language-specific titles in both languages", () => {
  for(const view of ["home","partner","about","contact","share-challenge","how-we-help"]){
    assert.match(publicPageTitle(view,"ar"),/[\u0600-\u06ff]/);assert.doesNotMatch(publicPageTitle(view,"en"),/[\u0600-\u06ff]/);assert.match(publicPageTitle(view,"en"),/CyberWeel$/);
  }
});
test("browser titles update on language and route changes; payment validation still precedes POST", () => {
  const home=readFileSync("src/components/site/home-page-client.tsx","utf8");
  const form=readFileSync("src/components/sections/collaboration-application-form.tsx","utf8");
  assert.match(home,/const desired = publicPageTitle\(view, lang\)/);
  assert.match(home,/observer.observe\(document.head/);
  assert.match(home,/return \(\) => observer.disconnect\(\)/);
  assert.ok(form.indexOf("setErrorMessage(paymentValidationMessage)") < form.indexOf('fetch("/api/applications"'));
  assert.match(form,/errorMessage === paymentValidationMessage \? \(arabic \?/);
});
