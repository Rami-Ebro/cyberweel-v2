import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { twMerge } from "tailwind-merge";
const src = f => readFileSync(f, "utf8");

test("public assistant uses one state with a header portal on narrow layouts", () => {
  const home=src("src/components/site/home-page-client.tsx");
  const header=src("src/components/layout/site-header-refined.tsx");
  const ai=src("src/components/site/ai-assistant.tsx");
  assert.match(home,/mobileAssistantHostRef=\{setMobileAssistantHost\}/);
  assert.match(header,/ref=\{mobileAssistantHostRef\} className="h-11 w-11 shrink-0 xl:hidden"/);
  assert.match(ai,/mobileLauncherHost && createPortal\(/);
  assert.equal((ai.match(/onClick=\{toggleAssistant\}/g)||[]).length,2);
  assert.match(ai,/id="cw-ai-assistant"/);
  assert.match(ai,/onClick=\{closeAssistant\}[^>]+Close assistant/);
  assert.match(ai,/hidden xl:grid/);
});
test("mobile avoids fixed WhatsApp and back-to-top controls but retains access", () => {
  const wa=src("src/components/site/whatsapp-button.tsx");
  const scroll=src("src/components/site/scroll-utilities.tsx");
  const header=src("src/components/layout/site-header-refined.tsx");
  const home=src("src/components/site/home-page-client.tsx");
  assert.match(wa,/hidden xl:flex/);
  assert.match(scroll,/hidden xl:flex/);
  assert.match(header,/href="\/wa"[^>]*>.*Contact on WhatsApp/);
  assert.match(home,/<SiteFooter \/>[\s\S]*?xl:hidden[\s\S]*?t.scrollUtilities.backToTop/);
  assert.equal(twMerge("fixed grid hidden xl:grid"),"fixed hidden xl:grid");
  assert.equal(twMerge("fixed flex hidden xl:flex"),"fixed hidden xl:flex");
});
test("public progress rail occupies only a thin desktop column and uses accessible names", () => {
  const page=src("src/components/site/section-progress.tsx");
  assert.match(page,/hidden w-8 .*xl:block/);
  assert.match(page,/className="sr-only">\{s.label\}/);
  assert.match(page,/title=\{s.label\}/);
});
test("ambassador language toggle is integrated in each header, not overlaid", () => {
  const provider=src("src/components/dashboard-i18n-provider.tsx");
  for (const path of ["/ambassador/dashboard","/ambassador/action-center"]) assert.ok(provider.includes(`pathname !== "${path}"`));
  for (const file of ["src/app/ambassador/dashboard/page.tsx","src/app/ambassador/action-center/page.tsx"]) assert.match(src(file),/<header[\s\S]*?<DashboardLanguageButton className="h-11 px-3"/);
});
test("narrow partner dialog accommodates dynamic browser chrome and touch close", () => {
  const form=src("src/components/sections/partner-view.tsx");
  assert.match(form,/max-h-\[calc\(100dvh-2rem-env\(safe-area-inset-top\)-env\(safe-area-inset-bottom\)\)\]/);
  assert.match(form,/overflow-y-auto overscroll-contain/);
  assert.match(form,/h-11 w-11 shrink-0/);
});
test("contact identifiers isolate LTR; long assistance choices have a wrapped visible label", () => {
  assert.match(src("src/components/sections/contact-sidebar.tsx"),/dir=\{href \? "ltr" : undefined\} className="\[unicode-bidi:isolate\]"/);
  assert.match(src("src/app/ambassador/dashboard/page.tsx"),/aria-hidden="true" className="break-words text-xs font-normal text-slate-500 xl:hidden">\{tr\(assistantModes.find/);
});
