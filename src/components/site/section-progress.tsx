"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

type Section = {
  id: string;
  label: string;
  dark?: boolean;
};

/**
 * A quiet, fixed right-rail section progress indicator for long pages.
 * Shows the current section and lets users jump by clicking.
 * Desktop-only (hidden below lg). Calm, premium, non-intrusive.
 */
export function SectionProgress({
  sections,
}: {
  sections: Section[];
}) {
  const [active, setActive] = useState(0);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    // The rail is desktop-only: avoid measuring every section on mobile.
    const desktop = window.matchMedia("(min-width: 1280px)");
    let frame = 0;
    const update = () => {
      frame = 0;
      const scrollY = window.scrollY;
      const docH = document.documentElement.scrollHeight - window.innerHeight;
      setProgress(docH > 0 ? Math.min(scrollY / docH, 1) : 0);
      const mid = scrollY + window.innerHeight * 0.4;
      let current = 0;
      sections.forEach((s, i) => {
        const el = document.getElementById(s.id);
        if (el && el.offsetTop <= mid) current = i;
      });
      setActive(current);
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    const sync = () => {
      window.removeEventListener("scroll", onScroll);
      window.cancelAnimationFrame(frame);
      frame = 0;
      if (desktop.matches) {
        onScroll();
        window.addEventListener("scroll", onScroll, { passive: true });
      }
    };
    sync();
    desktop.addEventListener("change", sync);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      desktop.removeEventListener("change", sync);
    };
  }, [sections]);

  const handleClick = (i: number) => {
    const el = document.getElementById(sections[i].id);
    if (el) {
      window.scrollTo({ top: el.offsetTop - 80, behavior: "smooth" });
    }
  };

  return (
    <div
      className="fixed right-3 top-1/2 z-40 hidden w-8 -translate-y-1/2 xl:block"
      aria-label="Section progress"
      role="navigation"
    >
      <div className="flex flex-col items-end gap-3">
        <div className="relative flex flex-col items-end gap-2.5">
          {sections.map((s, i) => (
            <button
              key={s.id}
              type="button"
              onClick={() => handleClick(i)}
              className="group focus-ring flex h-6 w-8 items-center justify-end rounded-md"
              aria-label={`Jump to ${s.label}`}
              title={s.label}
              aria-current={i === active ? "true" : undefined}
            >
              <span className="sr-only">{s.label}</span>
              <span
                className={cn(
                  "block h-1.5 rounded-full transition-all duration-300",
                  i === active
                    ? "w-6 bg-accent"
                    : "w-1.5 bg-border group-hover:bg-muted-foreground"
                )}
              />
            </button>
          ))}
        </div>
        <div className="mt-2 h-px w-8 bg-border" aria-hidden />
        <span className="text-sm font-medium tabular-nums text-muted-foreground">
          {String(Math.round(progress * 100)).padStart(2, "0")}%
        </span>
      </div>
    </div>
  );
}
