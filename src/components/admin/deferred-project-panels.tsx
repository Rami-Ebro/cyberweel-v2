"use client";

import { useRef, useState, type ComponentProps, type ComponentType } from "react";
import { ChevronDown, ClipboardList, UserRoundCheck } from "lucide-react";
import { useDashboardI18n } from "@/components/dashboard-i18n-provider";

type PanelProps = { initialOpen?: boolean };
type PlanProps = ComponentProps<typeof import("./project-execution-plan").ProjectExecutionPlan>;
type AssignmentProps = ComponentProps<typeof import("./stage-partner-assignment-manager").StagePartnerAssignmentManager>;
const loadPlan = () => import("./project-execution-plan").then((module) => module.ProjectExecutionPlan);
const loadAssignments = () => import("./stage-partner-assignment-manager").then((module) => module.StagePartnerAssignmentManager);

/** A closed card has only its summary. Download and mount the real editor on
 * first expansion; subsequent collapse/reopen retains the editor and drafts. */
function DeferredPanel<P extends PanelProps>({ panelProps, label, Icon, load, prepare, onOpen }: {
  panelProps: P;
  label: string;
  Icon: typeof ClipboardList;
  load: () => Promise<ComponentType<P>>;
  prepare?: () => Promise<void>;
  onOpen?: () => void;
}) {
  const { lang, tr } = useDashboardI18n();
  const [resolved, setResolved] = useState<{ Component: ComponentType<P>; initialOpen: boolean } | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "failed">("idle");
  const pending = useRef(false);
  const currentlyOpen = useRef(false);

  async function openPanel(nextOpen: boolean) {
    currentlyOpen.current = nextOpen;
    if (!nextOpen || pending.current || resolved) return;
    onOpen?.();
    pending.current = true;
    setStatus("loading");
    try {
      await prepare?.();
      const Component = await load();
      setResolved({ Component, initialOpen: currentlyOpen.current });
    } catch {
      setStatus("failed");
    } finally {
      pending.current = false;
    }
  }

  if (resolved) {
    const Panel = resolved.Component;
    return <Panel {...panelProps} initialOpen={resolved.initialOpen} />;
  }

  return <details onToggle={(event) => void openPanel(event.currentTarget.open)} className="group mt-2 rounded-xl border border-[#D8D2C4] bg-white" data-deferred-project-panel>
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm font-black text-[#9A7D43]">
      <span className="flex items-center gap-2"><Icon className="h-4 w-4" />{tr(label)}</span>
      <ChevronDown className="h-5 w-5 transition group-open:rotate-180" />
    </summary>
    {status !== "idle" && <p role="status" data-no-dashboard-translate className="border-t border-[#E6E0D4] p-4 text-sm font-bold">
      {status === "loading" ? (lang === "en" ? "Loading…" : "جارٍ التحميل…") : (lang === "en" ? "Unable to open the panel. Close and reopen to retry." : "تعذر فتح اللوحة. أغلقها وأعد فتحها للمحاولة.")}
    </p>}
  </details>;
}

export function ProjectExecutionPlan({prepare,onOpen,...props}: PlanProps & {prepare?:()=>Promise<void>;onOpen?:()=>void}) {
  return <DeferredPanel onOpen={onOpen} prepare={prepare} panelProps={props} label="خطة التنفيذ" Icon={ClipboardList} load={loadPlan} />;
}
export function StagePartnerAssignmentManager({onOpen,...props}: AssignmentProps & {onOpen?:()=>void}) {
  return <DeferredPanel onOpen={onOpen} panelProps={props} label="إسناد التنفيذ للشركاء" Icon={UserRoundCheck} load={loadAssignments} />;
}
