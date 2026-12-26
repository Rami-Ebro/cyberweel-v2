import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { LEGACY_LANGUAGE_BOOTSTRAP, LEGACY_LANGUAGE_GUARD } from "../src/lib/legacy-language-bootstrap.ts";

function boot({ serverLang = "ar", preference = null, cookie = "", blocked = false, storageDenied = false, protocol = "https:" } = {}) {
  const writes = [];
  let reloads = 0;
  const root = { lang: serverLang, dataset: {} };
  const document = { documentElement: root, title: "server title" };
  Object.defineProperty(document, "cookie", {
    get: () => cookie,
    set: (value) => {
      writes.push(value);
      if (!blocked) cookie = value.split(";")[0];
    },
  });
  vm.runInNewContext(LEGACY_LANGUAGE_BOOTSTRAP, {
    document,
    localStorage: { getItem: () => { if (storageDenied) throw Error("blocked"); return preference; } },
    location: { protocol, reload: () => { reloads += 1; } },
  });
  return { root, title: document.title, cookie, writes, reloads };
}

test("legacy-only English preference migrates to a Secure locale cookie and reloads once", () => {
  const first = boot({ preference: "en" });
  assert.equal(first.root.dataset.legacyEnglishPending, "true");
  assert.equal(first.title, "CyberWeel");
  assert.equal(first.reloads, 1);
  assert.match(first.writes[0], /^cyberweel-lang=en; Path=\/; Max-Age=31536000; SameSite=Lax; Secure$/);
  const next = boot({ serverLang: "en", preference: "en", cookie: first.cookie });
  assert.equal(next.reloads, 0);
  assert.equal(next.writes.length, 0);
  assert.deepEqual(next.root.dataset, {});
});
test("Arabic default, explicit Arabic, and inaccessible storage keep the normal server render", () => {
  for (const args of [{}, { preference: "ar" }, { preference: "en", storageDenied: true }]) {
    const result = boot(args);
    assert.equal(result.reloads, 0);
    assert.equal(result.writes.length, 0);
    assert.equal(result.title, "server title");
    assert.deepEqual(result.root.dataset, {});
  }
});
test("blocked cookies and a preexisting English cookie cannot cause a reload loop", () => {
  const blocked = boot({ preference: "en", blocked: true });
  assert.equal(blocked.reloads, 0);
  assert.equal(blocked.root.dataset.legacyEnglishPending, "true");
  const staleServer = boot({ preference: "en", cookie: "foo=bar; cyberweel-lang=en" });
  assert.equal(staleServer.reloads, 0);
  assert.equal(staleServer.writes.length, 0);
  assert.equal(staleServer.root.dataset.legacyEnglishPending, "true");
});
test("locale guard is parser-early; English is revealed after the dashboard or public content commits", () => {
  const layout = readFileSync("src/app/layout.tsx", "utf8");
  assert.match(layout, /<head>[\s\S]*<style>\{LEGACY_LANGUAGE_GUARD\}<\/style>[\s\S]*LEGACY_LANGUAGE_BOOTSTRAP[\s\S]*<\/head>\s*<body/);
  assert.match(layout, /data-legacy-english-loading data-no-dashboard-translate role="status"/);
  assert.match(LEGACY_LANGUAGE_GUARD, /body \{ visibility: hidden; \}/);
  assert.match(LEGACY_LANGUAGE_GUARD, /opacity: 0 !important/);
  assert.match(readFileSync("src/components/dashboard-i18n-provider.tsx", "utf8"), /translateTree\(document.body, lang\);[\s\S]*root.dataset.dashboardLang = lang;\s*finishLegacyEnglishBootstrap\(lang\)/);
  assert.match(readFileSync("src/components/site/i18n.tsx", "utf8"), /useLayoutEffect\(\(\) => \{ finishLegacyEnglishBootstrap\(lang\); \}, \[lang\]\)/);
});
test("client identities are data, not translation keys; a missing name is still a translatable system label", () => {
  const source = readFileSync("src/app/admin/clients/page.tsx", "utf8");
  assert.match(source,/client.name \? <span data-no-dashboard-translate>\{client.name\}<\/span> : "دون اسم"/);
  assert.match(source,/client.company && <p data-no-dashboard-translate[^>]+>\{client.company\}/);
});
