"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/components/site/i18n";

/** A single passive, animation-frame-coalesced scroll listener updates the
 * progress bar without React rerenders on every mobile scroll tick. */
export function ScrollUtilities() {
  const bar = useRef<HTMLDivElement>(null);
  const [showTop, setShowTop] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const { t } = useI18n();

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1280px)");
    let frame = 0;
    const update = () => {
      frame = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const progress = max > 0 ? Math.max(0, Math.min(window.scrollY / max, 1)) : 0;
      if (bar.current) bar.current.style.transform = `scaleX(${progress})`;
      setShowTop(desktop.matches && window.scrollY > 600);
    };
    const enqueue = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    enqueue();
    window.addEventListener("scroll", enqueue, { passive: true });
    window.addEventListener("resize", enqueue, { passive: true });
    desktop.addEventListener("change", enqueue);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", enqueue);
      window.removeEventListener("resize", enqueue);
      desktop.removeEventListener("change", enqueue);
    };
  }, []);

  useEffect(() => {
    const onAssistantState = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      setAssistantOpen(detail?.open === true);
    };
    window.addEventListener("cyberweel:ai-assistant-state", onAssistantState);
    return () => window.removeEventListener("cyberweel:ai-assistant-state", onAssistantState);
  }, []);

  return <>
    <div ref={bar} style={{ transform: "scaleX(0)" }} className="fixed inset-x-0 top-0 z-[60] h-[2px] origin-left bg-camel" aria-hidden />
    {showTop && !assistantOpen && <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })} aria-label={t.scrollUtilities.backToTop}
      className={cn("focus-ring fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] left-4 z-40 flex h-12 w-12 items-center justify-center rounded-full border border-camel/40 bg-ink text-camel shadow-lg transition-colors hover:bg-ink/90 sm:left-6 hidden xl:flex")}>
      <ArrowUp className="h-5 w-5" />
    </button>}
  </>;
}
