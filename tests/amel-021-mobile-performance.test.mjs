import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const read = path => readFileSync(path, "utf8");
test("assistant launcher does not mount or fetch chat code before interaction", () => {
  const shell=read("src/components/site/home-page-client.tsx");
  const launch=read("src/components/site/deferred-ai-assistant.tsx");
  const assistant=read("src/components/site/ai-assistant.tsx");
  assert.match(shell, /<DeferredAiAssistant mobileLauncherHost=/);
  assert.doesNotMatch(shell, /import\("@\/components\/site\/ai-assistant"\)/);
  assert.match(launch, /async function openAssistant\(\)[\s\S]*await import\("@\/components\/site\/ai-assistant"\)/);
  assert.match(launch, /if \(Assistant\) return <Assistant mobileLauncherHost=\{mobileLauncherHost\} initialOpen/);
  assert.match(launch, /if \(pending.current\) return/);
  assert.match(assistant, /useState\(initialOpen\)/);
  assert.match(assistant, /useState<ServiceStatus>\(initialOpen \? "checking" : "idle"\)/);
  assert.match(assistant, /if \(!open\) return;\s*let cancelled = false;\s*void fetch\("\/api\/ai\/chat"/);
});
test("mobile shell avoids hidden desktop progress work and eager animation library", () => {
 const rail=read("src/components/site/section-progress.tsx");
 const wa=read("src/components/site/whatsapp-button.tsx");
 const scroll=read("src/components/site/scroll-utilities.tsx");
 const cards=read("src/components/sections/final-home/numbered-cards.tsx");
 for (const s of [wa,scroll,cards,read("src/components/sections/final-home/hero.tsx")]) assert.doesNotMatch(s,/from "framer-motion"/);
 assert.match(rail, /if \(desktop.matches\) \{[\s\S]*window.addEventListener\("scroll"/);
 assert.match(wa, /if \(desktop.matches\) \{[\s\S]*window.addEventListener\("scroll"/);
 assert.match(scroll, /requestAnimationFrame\(update\)/);
 assert.doesNotMatch(cards, /initial="hidden"/);
});
test("project-specific browser work and unused Arabic font preloads are removed from public load", () => {
 const admin=read("src/components/project-creation-experience.tsx");
 const layout=read("src/app/layout.tsx");
 assert.match(admin,/if \(!pathname.startsWith\("\/admin\/clients\/"\) && pathname !== "\/admin\/partners"\) return/);
 assert.match(layout,/const notoSansArabic = Noto_Sans_Arabic\(\{[\s\S]*?preload: false/);
 assert.match(layout,/const amiri = Amiri\(\{[\s\S]*?preload: false/);
});
