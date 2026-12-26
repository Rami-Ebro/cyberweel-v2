"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { publicPageTitle } from "@/lib/public-page-title";
import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import { NavContext } from "@/components/site/nav-context";
import { I18nProvider, useI18n } from "@/components/site/i18n";
import { useViewRouter } from "@/components/site/use-view-router";
import { useKeyboardNav } from "@/components/site/use-keyboard-nav";
import { ScrollUtilities } from "@/components/site/scroll-utilities";
import { ShortcutsHelp } from "@/components/site/shortcuts-help";
import { SkipToContent } from "@/components/site/skip-to-content";
import { WhatsAppButton } from "@/components/site/whatsapp-button";
import { BRAND } from "@/lib/site-data";
import { FinalHomeView } from "@/components/sections/final-home-view";
import { ShareChallengeView } from "@/components/sections/share-challenge-view";
import type { ViewId } from "@/lib/site-data";

function ViewLoading() {
  return (
    <div className="cw-container py-24" role="status" aria-live="polite">
      <div className="h-7 w-40 animate-pulse rounded bg-muted" />
      <div className="mt-6 h-12 max-w-2xl animate-pulse rounded bg-muted" />
      <div className="mt-5 h-6 max-w-xl animate-pulse rounded bg-muted" />
    </div>
  );
}

const HowWeHelpView = dynamic(
  () => import("@/components/sections/how-we-help-streamlined-view").then((module) => module.HowWeHelpStreamlinedView),
  { loading: ViewLoading },
);
const PartnerView = dynamic(
  () => import("@/components/sections/partner-view").then((module) => module.PartnerView),
  { loading: ViewLoading },
);
const AboutView = dynamic(
  () => import("@/components/sections/about-view").then((module) => module.AboutView),
  { loading: ViewLoading },
);
const ContactView = dynamic(
  () => import("@/components/sections/contact-view").then((module) => module.ContactView),
  { loading: ViewLoading },
);
const CyberWeelAiAssistant = dynamic(
  () => import("@/components/site/ai-assistant").then((module) => module.CyberWeelAiAssistant),
  { ssr: false },
);

const VIEWS: Record<ViewId, React.ComponentType> = {
  home: FinalHomeView,
  "how-we-help": HowWeHelpView,
  "share-challenge": ShareChallengeView,
  partner: PartnerView,
  about: AboutView,
  contact: ContactView,
};

type HomePageClientProps = {
  initialView?: ViewId;
};

export function HomePageClient({ initialView = "home" }: HomePageClientProps) {
  return (
    <I18nProvider>
      <HomeInner initialView={initialView} />
    </I18nProvider>
  );
}

function HomeInner({ initialView }: { initialView: ViewId }) {
  const { view, navigate } = useViewRouter(initialView);
  const { t, lang } = useI18n();
  useEffect(() => {
    const desired = publicPageTitle(view, lang);
    const syncTitle = () => { if (document.title !== desired) document.title = desired; };
    syncTitle();
    // Next may stream its server metadata after this client has hydrated.
    const observer = new MutationObserver(syncTitle);
    observer.observe(document.head, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [view, lang]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [mobileAssistantHost, setMobileAssistantHost] = useState<HTMLDivElement | null>(null);
  const Current = VIEWS[view] ?? FinalHomeView;

  useKeyboardNav(navigate);

  return (
    <NavContext.Provider value={{ view, navigate, openShortcuts: () => setShortcutsOpen(true) }}>
      <div className="flex min-h-screen flex-col bg-background">
        <style jsx global>{`
          .eyebrow,
          .eyebrow-camel {
            font-size: 1rem;
            line-height: 1.6;
            font-weight: 700;
          }

          @media (min-width: 640px) {
            .eyebrow,
            .eyebrow-camel {
              font-size: 1.125rem;
            }
          }
        `}</style>
        <SkipToContent label={t.common.skipToContent} />
        <ScrollUtilities />
        <SiteHeader mobileAssistantHostRef={setMobileAssistantHost} />
        <main id="main" tabIndex={-1} className="flex-1">
          <Current />
        </main>
        <SiteFooter />
        <div className="border-t border-border bg-background px-4 py-3 text-center xl:hidden">
          <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} className="focus-ring min-h-11 rounded-md border border-border px-4 py-2 text-sm font-bold text-ink">{t.scrollUtilities.backToTop}</button>
        </div>
        <WhatsAppButton number={BRAND.whatsapp} />
        <CyberWeelAiAssistant mobileLauncherHost={mobileAssistantHost} />
        <ShortcutsHelp open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      </div>
    </NavContext.Provider>
  );
}
