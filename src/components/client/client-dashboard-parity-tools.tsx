"use client";

import { fetchDashboardAuth } from "@/lib/dashboard-request";

import { observeDashboardDom } from "@/lib/dashboard-dom-observer";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LogOut, Menu, Moon, Sun, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useDashboardMobileDrawer } from "@/components/dashboard-mobile-drawer";
import { readLocalStorage, writeLocalStorage } from "@/lib/browser-storage";

const CLIENT_THEME_KEY = "cyberweel-client-theme";

function textOf(element: Element | null) {
  return (element?.textContent || "").replace(/\s+/g, " ").trim();
}

function markClientDashboard() {
  const root = document.querySelector<HTMLElement>('main[dir="rtl"]');
  if (!root) return null;

  const grid = root.firstElementChild as HTMLElement | null;
  const aside = root.querySelector<HTMLElement>("aside");
  const content = grid?.querySelector<HTMLElement>(":scope > section") || null;
  const header = content?.querySelector<HTMLElement>("header") || null;
  if (!grid || !aside || !content || !header) return null;

  root.dataset.cwClientRoot = "true";
  grid.dataset.cwClientGrid = "true";
  aside.dataset.cwClientAside = "true";
  content.dataset.cwClientContent = "true";
  header.dataset.cwClientHeader = "true";

  const controls = Array.from(header.querySelectorAll<HTMLElement>("div"))
    .find((element) => element.classList.contains("flex-wrap") && element.classList.contains("gap-3")) || null;
  if (controls) controls.dataset.cwClientHeaderControls = "true";

  const notificationButton = Array.from(header.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => textOf(button).startsWith("الإشعارات"));
  if (notificationButton) {
    notificationButton.dataset.cwClientNotificationButton = "true";
    notificationButton.setAttribute("aria-label", "تنبيهات العميل");
    const container = notificationButton.parentElement;
    if (container) container.dataset.cwClientNotifications = "true";
  }

  const refreshButton = Array.from(header.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => textOf(button).includes("تحديث البيانات"));
  if (refreshButton) {
    refreshButton.dataset.cwClientRefreshButton = "true";
    refreshButton.setAttribute("aria-label", "تحديث لوحة العميل");
    for (const node of Array.from(refreshButton.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.includes("تحديث البيانات")) node.nodeValue = "تحديث";
    }
  }

  const languageButton = Array.from(header.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => /^(EN|AR)(\s|$)/.test(textOf(button)));
  if (languageButton) languageButton.dataset.cwClientLanguageButton = "true";

  const sidebarLogout = Array.from(aside.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => textOf(button) === "تسجيل الخروج");
  if (sidebarLogout) sidebarLogout.dataset.cwClientSidebarLogout = "true";

  const brandButton = aside.querySelector<HTMLElement>("button");
  if (brandButton) brandButton.dataset.cwClientBrand = "true";

  const nav = aside.querySelector<HTMLElement>("nav");
  if (nav) nav.dataset.cwClientNav = "true";

  return { root, aside, header, controls };
}

export function ClientDashboardParityTools() {
  const router = useRouter();
  const [controls, setControls] = useState<HTMLElement | null>(null);
  const rootRef = useRef<HTMLElement | null>(null);
  const [aside, setAside] = useState<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const { desktopSidebar } = useDashboardMobileDrawer(menuOpen, setMenuOpen);
  const [loggingOut, setLoggingOut] = useState(false);
  const [darkMode, setDarkMode] = useState(false);

  useEffect(() => {
    queueMicrotask(() => setDarkMode(readLocalStorage(CLIENT_THEME_KEY) === "dark"));
  }, []);

  useEffect(() => {
    const sync = () => {
      const marked = markClientDashboard();
      if (!marked) return;
      setControls(marked.controls);
      rootRef.current = marked.root;
      setAside(marked.aside);
    };

    sync();
    const observer = observeDashboardDom(sync, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.dataset.cwClientMenuOpen = menuOpen ? "true" : "false";
  }, [menuOpen, controls]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.classList.toggle("dark", darkMode);
    root.dataset.cwClientTheme = darkMode ? "dark" : "light";
  }, [darkMode, controls]);

  useEffect(() => {
    if (!aside) return;
    const closeAfterNavigation = (event: Event) => {
      if ((event.target as Element | null)?.closest("button,a")) setMenuOpen(false);
    };
    aside.addEventListener("click", closeAfterNavigation);
    return () => aside.removeEventListener("click", closeAfterNavigation);
  }, [aside]);

  useEffect(() => {
    if (!aside) return;
    const drawer = document.querySelector<HTMLElement>('[data-cw-client-aside="true"]');
    if (!drawer) return;
    drawer.id = "client-dashboard-menu";
    const hidden = !desktopSidebar && !menuOpen;
    drawer.inert = hidden;
    drawer.setAttribute("aria-hidden", hidden ? "true" : "false");
    return () => {
      drawer.inert = false;
      drawer.removeAttribute("aria-hidden");
      if (drawer.id === "client-dashboard-menu") drawer.removeAttribute("id");
    };
  }, [aside, desktopSidebar, menuOpen]);

  function toggleDarkMode() {
    setDarkMode((current) => {
      const next = !current;
      writeLocalStorage(CLIENT_THEME_KEY, next ? "dark" : "light");
      return next;
    });
  }

  async function logout() {
    setLoggingOut(true);
    try {
      await fetchDashboardAuth("/api/partner/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  return (
    <>
      {controls && createPortal(
        <>
          <button
            type="button"
            aria-label="فتح القائمة"
            aria-controls="client-dashboard-menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
            data-cw-client-menu-button="true"
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[#D8D2C4] bg-white shadow-sm transition hover:border-[#B89A5A] hover:bg-[#FFFDF8] lg:hidden"
          >
            <Menu size={20} />
          </button>
          <button
            type="button"
            aria-label="تبديل المظهر"
            title={darkMode ? "الوضع النهاري" : "الوضع الليلي"}
            onClick={toggleDarkMode}
            data-cw-client-theme-button="true"
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[#D8D2C4] bg-white shadow-sm transition hover:border-[#B89A5A] hover:bg-[#FFFDF8]"
          >
            {darkMode ? <Sun size={20} /> : <Moon size={20} />}
          </button>
          <button
            type="button"
            onClick={logout}
            disabled={loggingOut}
            data-cw-client-header-logout="true"
            aria-label="تسجيل الخروج"
            className="inline-flex h-11 w-11 items-center justify-center gap-2 rounded-xl bg-rose-600 font-black text-white transition hover:bg-rose-700 disabled:opacity-60 sm:w-auto sm:px-4"
          >
            <LogOut size={18} />
            <span className="hidden sm:inline">{loggingOut ? "جارٍ الخروج" : "تسجيل الخروج"}</span>
          </button>
        </>,
        controls,
      )}

      {menuOpen && typeof document !== "undefined" && createPortal(
        <button
          type="button"
          aria-label="إغلاق القائمة"
          onClick={() => setMenuOpen(false)}
          data-cw-client-menu-overlay="true"
          className="fixed inset-0 z-[60] bg-slate-950/55 lg:hidden"
        >
          <span className="sr-only">إغلاق القائمة</span>
        </button>,
        document.body,
      )}

      {aside && menuOpen && createPortal(
        <button
          type="button"
          aria-label="إغلاق القائمة"
          onClick={() => setMenuOpen(false)}
          data-cw-client-menu-close="true"
          className="fixed left-3 top-3 z-[80] rounded-xl p-2 text-white/75 hover:bg-white/10 lg:hidden"
        >
          <X size={22} />
        </button>,
        aside,
      )}

      <style jsx global>{`
        [data-cw-client-root="true"] {
          background: #f5f1e8 !important;
        }

        [data-cw-client-header="true"] {
          position: sticky !important;
          top: 0;
          z-index: 30;
          margin: -1rem -1rem 0;
          padding: 1rem;
          border-bottom: 1px solid rgba(216, 210, 196, 0.82);
          background: rgba(245, 241, 232, 0.92);
          backdrop-filter: blur(16px);
        }

        [data-cw-client-header-controls="true"] {
          align-items: center;
          gap: 0.5rem !important;
          justify-content: flex-end;
        }

        [data-cw-client-notifications="true"] {
          order: 1;
        }

        [data-cw-client-notification-button="true"] {
          width: 44px !important;
          height: 44px !important;
          padding: 0 !important;
          gap: 0 !important;
          font-size: 0 !important;
          border-color: #d8d2c4 !important;
        }

        [data-cw-client-notification-button="true"] > span {
          font-size: 10px !important;
          min-width: 20px !important;
          min-height: 20px !important;
          padding: 0 4px !important;
          position: absolute;
          inset-inline-end: -6px;
          top: -6px;
        }

        [data-cw-client-refresh-button="true"] {
          order: 2;
          height: 44px !important;
          padding: 0 12px !important;
          border-color: #d8d2c4 !important;
        }

        [data-cw-client-language-button="true"] {
          order: 3;
          min-height: 44px;
        }

        [data-cw-client-theme-button="true"] {
          order: 4;
        }

        [data-cw-client-header-logout="true"] {
          order: 5;
        }

        [data-cw-client-menu-button="true"] {
          order: 0;
        }

        [data-cw-client-sidebar-logout="true"] {
          display: none !important;
        }

        [data-cw-client-brand="true"] {
          min-height: 76px;
          border-bottom-color: rgba(255, 255, 255, 0.1) !important;
        }

        [data-cw-client-nav="true"] button {
          border-radius: 16px !important;
          padding-block: 14px !important;
          font-weight: 900 !important;
        }

        [data-cw-client-notifications="true"] > div {
          z-index: 90 !important;
          border-radius: 14px !important;
          box-shadow: 0 24px 60px rgba(17, 24, 39, 0.18) !important;
        }

        [data-cw-client-root="true"].dark {
          background: #020617 !important;
          color: #f8fafc !important;
        }

        [data-cw-client-root="true"].dark [data-cw-client-content="true"] {
          background: #020617 !important;
          color: #f8fafc !important;
        }

        [data-cw-client-root="true"].dark [data-cw-client-header="true"] {
          border-bottom-color: #1e293b !important;
          background: rgba(2, 6, 23, 0.92) !important;
        }

        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="bg-white"] {
          background-color: #0f172a !important;
        }

        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="bg-slate-50"],
        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="bg-slate-100"],
        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="bg-[#F7F3EB]"],
        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="bg-[#FFFDF8]"] {
          background-color: #111827 !important;
        }

        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="border-slate-100"],
        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="border-slate-200"],
        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="border-[#D8D2C4]"],
        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="border-[#EEE7DA]"] {
          border-color: #334155 !important;
        }

        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="text-[#111827]"] {
          color: #f8fafc !important;
        }

        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="text-slate-500"] {
          color: #94a3b8 !important;
        }

        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="text-slate-600"],
        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="text-slate-700"],
        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="text-slate-800"],
        [data-cw-client-root="true"].dark [data-cw-client-content="true"] [class~="text-slate-900"] {
          color: #cbd5e1 !important;
        }

        [data-cw-client-root="true"].dark [data-cw-client-content="true"] input,
        [data-cw-client-root="true"].dark [data-cw-client-content="true"] select,
        [data-cw-client-root="true"].dark [data-cw-client-content="true"] textarea {
          border-color: #334155 !important;
          background: #0f172a !important;
          color: #f8fafc !important;
          color-scheme: dark;
        }

        [data-cw-client-root="true"].dark [data-cw-client-notification-button="true"],
        [data-cw-client-root="true"].dark [data-cw-client-refresh-button="true"],
        [data-cw-client-root="true"].dark [data-cw-client-language-button="true"],
        [data-cw-client-root="true"].dark [data-cw-client-theme-button="true"] {
          border-color: #334155 !important;
          background: #0f172a !important;
          color: #f8fafc !important;
        }

        @media (min-width: 640px) {
          [data-cw-client-header="true"] {
            margin: -1.75rem -1.75rem 0;
            padding: 1rem 1.75rem;
          }
        }

        @media (min-width: 1024px) {
          [data-cw-client-grid="true"] {
            grid-template-columns: 310px minmax(0, 1fr) !important;
          }

          [data-cw-client-aside="true"] {
            width: 310px;
            padding: 24px !important;
            background: #101827 !important;
          }

          [data-cw-client-header="true"] {
            margin: -2.5rem -2.5rem 0;
            padding: 1rem 2.5rem;
          }
        }

        @media (max-width: 1023px) {
          [data-cw-client-grid="true"] {
            display: block !important;
          }

          [data-cw-client-aside="true"] {
            position: fixed !important;
            inset: 0 0 0 auto !important;
            z-index: 70 !important;
            display: flex !important;
            width: min(310px, 88vw) !important;
            height: 100dvh !important;
            flex-direction: column !important;
            overflow-y: auto !important;
            padding: 24px !important;
            background: #101827 !important;
            box-shadow: -20px 0 55px rgba(15, 23, 42, 0.28) !important;
            transform: translateX(105%);
            transition: transform 220ms ease;
          }

          [data-cw-client-root="true"][data-cw-client-menu-open="true"] [data-cw-client-aside="true"] {
            transform: translateX(0);
          }

          [data-cw-client-content="true"] {
            min-width: 0;
          }
        }

        @media (max-width: 639px) {
          [data-cw-client-header="true"] {
            flex-direction: column !important;
            align-items: stretch !important;
          }

          [data-cw-client-header="true"] h1 {
            font-size: 1.35rem !important;
          }

          [data-cw-client-header-controls="true"] {
            width: 100%;
            justify-content: flex-start;
          }

          [data-cw-client-refresh-button="true"] {
            width: 44px !important;
            padding: 0 !important;
            font-size: 0 !important;
          }

          [data-cw-client-refresh-button="true"] svg {
            width: 18px;
            height: 18px;
          }
        }
      `}</style>
    </>
  );
}
