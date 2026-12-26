"use client";

import { useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { Loader2, MessageCircle } from "lucide-react";
import { useI18n } from "@/components/site/i18n";

type AssistantProps = { mobileLauncherHost?: HTMLElement | null; initialOpen?: boolean };

/** Keep the launcher immediately usable without downloading or initializing chat
 * and voice code until a visitor explicitly opens the assistant. */
export function DeferredAiAssistant({ mobileLauncherHost }: AssistantProps) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const [Assistant, setAssistant] = useState<ComponentType<AssistantProps> | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);

  async function openAssistant() {
    if (pending.current) return;
    pending.current = true;
    setFailed(false);
    setLoading(true);
    try {
      const assistantModule = await import("@/components/site/ai-assistant");
      setAssistant(() => assistantModule.CyberWeelAiAssistant);
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }
  if (Assistant) return <Assistant mobileLauncherHost={mobileLauncherHost} initialOpen />;

  const label = ar ? "فتح مساعد سايبرويل الذكي" : "Open CyberWeel AI Assistant";
  const error = ar ? "تعذر تحميل المساعد. اضغط مجددًا للمحاولة." : "The assistant could not load. Select it again to retry.";
  const icon = loading ? <Loader2 className="h-5 w-5 motion-safe:animate-spin" aria-hidden /> : <MessageCircle className="h-5 w-5" aria-hidden />;
  return <>
    {mobileLauncherHost && createPortal(<button type="button" onClick={() => void openAssistant()} disabled={loading} aria-label={label} aria-busy={loading} aria-expanded={false} title={failed ? error : label} className="focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-camel/40 bg-ink text-camel xl:hidden">{icon}</button>, mobileLauncherHost)}
    <button type="button" onClick={() => void openAssistant()} disabled={loading} aria-label={label} aria-busy={loading} aria-expanded={false} title={failed ? error : label} className="fixed bottom-[calc(1.5rem+env(safe-area-inset-bottom))] right-4 z-40 grid h-14 w-14 place-items-center rounded-full border border-[#D7BD82] bg-[#111827] text-[#D7BD82] shadow-[0_18px_45px_rgba(17,24,39,0.28)] transition hover:-translate-y-0.5 hover:bg-[#1F2937] sm:right-6 hidden xl:grid">{icon}</button>
    {failed && <span role="status" className="sr-only">{error}</span>}
  </>;
}
