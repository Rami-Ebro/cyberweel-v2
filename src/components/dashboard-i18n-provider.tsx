"use client";

import { Languages } from "lucide-react";
import { usePathname } from "next/navigation";
import { createPortal } from "react-dom";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { type DashboardLang, translateDashboardText } from "@/lib/dashboard-i18n";
import { readLocalStorage, writeLanguagePreference } from "@/lib/browser-storage";
import { fieldValidationMessage } from "@/lib/form-validation-i18n";
import { finishLegacyEnglishBootstrap } from "@/lib/legacy-language-bootstrap";
import { DASHBOARD_TRANSLATION_SKIP, visitDashboardTranslationTree } from "@/lib/dashboard-translation-dom";

type DashboardI18nContextValue = {
  lang: DashboardLang;
  dir: "rtl" | "ltr";
  setLang: (lang: DashboardLang) => void;
  toggleLang: () => void;
  tr: (value: string) => string;
};

const DashboardI18nContext = createContext<DashboardI18nContextValue | null>(null);
const STORAGE_KEY = "cyberweel-lang";
const LANGUAGE_EVENT = "cyberweel:language-change";
const translatedText = new WeakMap<Node, { original: string; applied: string; lang: DashboardLang }>();
const translatedAttributes = new WeakMap<Element, Map<string, { original: string; applied: string; lang: DashboardLang }>>();
const attributes = ["placeholder", "aria-label", "title"];

function isDashboardPath(pathname: string) {
  if (pathname === "/partner") return false;
  return ["/admin", "/client", "/partner", "/ambassador", "/account", "/login", "/complete-profile", "/dashboard"].some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function shouldSkip(node: Node) {
  const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
  return Boolean(element?.closest(DASHBOARD_TRANSLATION_SKIP));
}

function translateTextNode(node: Node, lang: DashboardLang, scopeChecked = false) {
  if (node.nodeType !== Node.TEXT_NODE || (!scopeChecked && (shouldSkip(node) || node.parentElement?.closest("textarea")))) return;
  const current = node.nodeValue || "";
  const previous = translatedText.get(node);
  if (previous?.lang === lang && current === previous.applied) return;
  const original = !previous || current !== previous.applied ? current : previous.original;
  const desired = translateDashboardText(original, lang);
  if (desired !== original) translatedText.set(node, { original, applied: desired, lang });
  else if (previous) translatedText.delete(node);
  if (current !== desired) node.nodeValue = desired;
}

function translateElement(element: Element, lang: DashboardLang, scopeChecked = false, selected: Iterable<string> = attributes) {
  if (!scopeChecked && shouldSkip(element)) return;
  let state = translatedAttributes.get(element);
  for (const attribute of selected) {
    const current = element.getAttribute(attribute);
    if (current === null) continue;
    const previous = state?.get(attribute);
    if (previous?.lang === lang && current === previous.applied) continue;
    const original = !previous || current !== previous.applied ? current : previous.original;
    const desired = translateDashboardText(original, lang);
    if (desired !== original) {
      state ??= new Map();
      state.set(attribute, { original, applied: desired, lang });
    } else if (previous) state?.delete(attribute);
    if (current !== desired) element.setAttribute(attribute, desired);
  }
  if (state?.size) translatedAttributes.set(element, state);
  else if (state) translatedAttributes.delete(element);
}

function translateTree(root: Node, lang: DashboardLang) {
  visitDashboardTranslationTree(root,
    (element) => translateElement(element, lang, true),
    (node) => translateTextNode(node, lang, true),
  );
}

export function useDashboardI18n() {
  const context = useContext(DashboardI18nContext);
  if (!context) throw new Error("useDashboardI18n must be used within DashboardI18nProvider");
  return context;
}

export function DashboardLanguageButton({ className = "" }: { className?: string }) {
  const { lang, toggleLang } = useDashboardI18n();

  return (
    <button
      type="button"
      onClick={toggleLang}
      data-no-dashboard-translate
      aria-label={lang === "ar" ? "Switch dashboards to English" : "Switch dashboards to Arabic"}
      className={`inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-[#D8D2C4] bg-white px-4 text-sm font-black text-[#111827] shadow-sm transition hover:border-[#B89A5A] hover:bg-[#FFFDF8] ${className}`}
    >
      <Languages className="h-4 w-4 text-[#9A7D43]" />
      <span>{lang === "ar" ? "EN" : "AR"}</span>
    </button>
  );
}

function PartnerHeaderLanguageButton() {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const findHost = () => {
      const themeButton = document.querySelector<HTMLButtonElement>('button[data-dashboard-theme-toggle]');
      if (themeButton?.parentElement) setHost(themeButton.parentElement);
    };
    findHost();
    if (host) return;
    const observer = new MutationObserver(findHost);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [host]);

  return host ? createPortal(<DashboardLanguageButton className="h-11 px-3" />, host) : null;
}

export function DashboardI18nProvider({ children, initialLang = "ar" }: { children: ReactNode; initialLang?: DashboardLang }) {
  const pathname = usePathname();
  const active = isDashboardPath(pathname);
  const [lang, setLangState] = useState<DashboardLang>(initialLang);

  useEffect(() => {
    const stored = readLocalStorage(STORAGE_KEY);
    if (stored === "ar" || stored === "en") {
      void Promise.resolve().then(() => { setLangState(stored); writeLanguagePreference(stored); });
    }
  }, [active]);

  useEffect(() => {
    const syncLanguage = (event: Event) => {
      const next = (event as CustomEvent<{ lang?: DashboardLang }>).detail?.lang;
      if (next === "ar" || next === "en") setLangState(next);
    };
    window.addEventListener(LANGUAGE_EVENT, syncLanguage);
    return () => window.removeEventListener(LANGUAGE_EVENT, syncLanguage);
  }, [active]);

  const setLang = useCallback((next: DashboardLang) => {
    setLangState(next);
    writeLanguagePreference(next);
    window.dispatchEvent(new CustomEvent(LANGUAGE_EVENT, { detail: { lang: next } }));
  }, []);

  const toggleLang = useCallback(() => setLang(lang === "ar" ? "en" : "ar"), [lang, setLang]);
  const tr = useCallback((value: string) => translateDashboardText(value, lang), [lang]);
  const dir: "rtl" | "ltr" = lang === "ar" ? "rtl" : "ltr";
  const context = useMemo(() => ({ lang, dir, setLang, toggleLang, tr }), [dir, lang, setLang, toggleLang, tr]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    root.dir = dir;
    if (!active) {
      delete root.dataset.dashboardLang;
      return;
    }
    translateTree(document.body, lang);
    // Reveal the English dashboard only after its own labels have been translated.
    root.dataset.dashboardLang = lang;
    finishLegacyEnglishBootstrap(lang);

    const observer = new MutationObserver((mutations) => {
      const added = new Set<Node>();
      const changedText = new Set<Node>();
      const changedAttributes = new Map<Element, Set<string>>();
      for (const mutation of mutations) {
        if (mutation.type === "characterData") changedText.add(mutation.target);
        if (mutation.type === "attributes" && mutation.attributeName) {
          const target = mutation.target as Element;
          if (mutation.attributeName === "data-no-dashboard-translate") {
            // A reused/lazy panel can leave an opt-out subtree without
            // changing its text. Its newly eligible labels still need a scan.
            if (target.isConnected && !target.hasAttribute(mutation.attributeName)) added.add(target);
          } else {
            let selection = changedAttributes.get(target);
            if (!selection) changedAttributes.set(target, selection = new Set());
            selection.add(mutation.attributeName);
          }
        }
        mutation.addedNodes.forEach((node) => { if (node.isConnected) added.add(node); });
      }
      // MutationObserver already batches before paint. Share ancestry results
      // within the batch instead of deferring visible English labels to RAF.
      const covered = new WeakMap<Node, boolean>();
      const coveredByAdded = (node: Node) => {
        if (!added.size) return false;
        const visited: Node[] = [];
        let result = false;
        for (let parent = node.parentNode; parent; parent = parent.parentNode) {
          if (added.has(parent)) { result = true; break; }
          const cached = covered.get(parent);
          if (cached !== undefined) { result = cached; break; }
          visited.push(parent);
        }
        for (const parent of visited) covered.set(parent, result);
        return result;
      };
      for (const node of added) if (!coveredByAdded(node)) translateTree(node, lang);
      for (const node of changedText) if (node.isConnected && !added.has(node) && !coveredByAdded(node)) translateTextNode(node, lang);
      for (const [element, selection] of changedAttributes) if (element.isConnected && !added.has(element) && !coveredByAdded(element)) translateElement(element, lang, false, selection);
      // Our own text and attribute writes are already translated; do not reprocess them.
      observer.takeRecords();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [...attributes, "data-no-dashboard-translate"] });
    return () => observer.disconnect();
    // Keep one observer across dashboard-to-dashboard navigation. React node
    // changes are handled in its pre-paint mutation batch, not a full body scan.
  }, [active, dir, lang]);

  useLayoutEffect(() => {
    if (!active) {
      // Public pages release the migration guard when their own I18nProvider commits.
      if (!["/", "/about", "/contact-us", "/how-we-help", "/legal", "/partner", "/share-challenge"].includes(pathname)) finishLegacyEnglishBootstrap(lang);
    } else if (pathname === "/admin/smart-links") {
      document.title = lang === "en" ? "Smart Link Management · CyberWeel" : "إدارة الروابط الذكية · CyberWeel";
    }
  }, [active, lang, pathname]);

  // Native browser validation is localized by the current app language, even if
  // the browser's UI uses another locale. Preserve custom business validation.
  useEffect(() => {
    type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const owned = new WeakMap<Field, string>();
    const isField = (value: EventTarget | null): value is Field =>
      value instanceof HTMLInputElement || value instanceof HTMLSelectElement || value instanceof HTMLTextAreaElement;
    const clearOwned = (field: Field) => {
      if (owned.get(field) === field.validationMessage) field.setCustomValidity("");
      owned.delete(field);
    };
    const handleInvalid = (event: Event) => {
      if (!isField(event.target)) return;
      const field = event.target;
      clearOwned(field);
      if (field.validity.customError) return; // Phone and other custom validators own their messages.
      const message = fieldValidationMessage(field.validity, field, document.documentElement.lang !== "en");
      if (message) {
        field.setCustomValidity(message);
        owned.set(field, message);
      }
    };
    const handleInput = (event: Event) => { if (isField(event.target)) clearOwned(event.target); };
    document.addEventListener("invalid", handleInvalid, true);
    document.addEventListener("input", handleInput, true);
    document.addEventListener("change", handleInput, true);
    return () => {
      document.removeEventListener("invalid", handleInvalid, true);
      document.removeEventListener("input", handleInput, true);
      document.removeEventListener("change", handleInput, true);
    };
  }, []);

  return (
    <DashboardI18nContext.Provider value={context}>
      {active && lang === "en" ? <>
        <style>{`
          html[lang="en"]:not([data-dashboard-lang="en"]) body { visibility: hidden; }
          [data-dashboard-locale-loading] { display: none; }
          html[lang="en"]:not([data-dashboard-lang="en"]) [data-dashboard-locale-loading] {
            visibility: visible; display: grid; place-items: center; position: fixed;
            inset: 0; z-index: 150; background: #f5f1e8; color: #111827;
          }
        `}</style>
        <div data-dashboard-locale-loading data-no-dashboard-translate role="status" aria-live="polite">
          Loading your workspace…
        </div>
      </> : null}
      {children}
      {active && pathname.startsWith("/partner/dashboard") ? <PartnerHeaderLanguageButton /> : null}
      {active && pathname !== "/login" && pathname !== "/partner" && pathname !== "/ambassador/dashboard" && pathname !== "/ambassador/action-center" && !pathname.startsWith("/admin") && !pathname.startsWith("/client") && !pathname.startsWith("/partner/dashboard") ? (
        <DashboardLanguageButton className="fixed bottom-5 left-5 z-20 h-11 shadow-lg" />
      ) : null}
      {active ? <style jsx global>{`
        html[data-dashboard-lang="en"] [dir="rtl"] { direction: ltr !important; }
        html[data-dashboard-lang="en"] .text-right { text-align: left !important; }
        html[data-dashboard-lang="en"] input[dir="ltr"],
        html[data-dashboard-lang="en"] a[dir="ltr"],
        html[data-dashboard-lang="en"] span[dir="ltr"],
        html[data-dashboard-lang="en"] time[dir="ltr"] { direction: ltr !important; }
      `}</style> : null}
    </DashboardI18nContext.Provider>
  );
}
