/**
 * AMEL-013 and earlier saved the selected language in localStorage only.
 * The server cannot read it on the first visit after upgrading. Run before any
 * page content is painted: migrate the old English preference to the locale
 * cookie and request the correct localized HTML once.
 *
 * If storage/cookies fail, the normal hydration code still resolves the saved
 * language; the loading guard is removed only after English has rendered.
 */
export const LEGACY_LANGUAGE_BOOTSTRAP = String.raw`
(function () {
  try {
    var root = document.documentElement;
    if (root.lang === "en" || localStorage.getItem("cyberweel-lang") !== "en") return;
    root.dataset.legacyEnglishPending = "true";
    // A neutral title while the browser requests its English metadata.
    document.title = "CyberWeel";
    var hasEnglishCookie = function () {
      return document.cookie.split(";").some(function (part) {
        return part.trim() === "cyberweel-lang=en";
      });
    };
    if (hasEnglishCookie()) return;
    document.cookie = "cyberweel-lang=en; Path=/; Max-Age=31536000; SameSite=Lax" +
      (location.protocol === "https:" ? "; Secure" : "");
    if (hasEnglishCookie()) {
      // Reload this same document once; preserve the original route, query and hash.
      location.reload();
    }
  } catch (_) {
    // Keep the app's normal local preference fallback; never loop on reload.
  }
})();
`;

export const LEGACY_LANGUAGE_GUARD = `
  [data-legacy-english-loading] { display: none; }
  html[data-legacy-english-pending="true"] body { visibility: hidden; }
  html[data-legacy-english-pending="true"] body > :not([data-legacy-english-loading]) { opacity: 0 !important; pointer-events: none !important; }
  html[data-legacy-english-pending="true"] [data-legacy-english-loading] {
    visibility: visible;
    display: grid;
    place-items: center;
    position: fixed;
    inset: 0;
    z-index: 200;
    background: #f5f1e8;
    color: #111827;
  }
`;

export function finishLegacyEnglishBootstrap(lang: "ar" | "en") {
  if (lang === "en" && typeof document !== "undefined") {
    delete document.documentElement.dataset.legacyEnglishPending;
  }
}
