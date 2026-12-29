"use client";

import { confirmDashboardAction } from "@/lib/dashboard-confirmation";

import { PhoneInput } from "@/components/ui/phone-input";

import { type FormEvent, type ReactNode, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, ChevronDown, Clock3, MessageSquareText, SlidersHorizontal, UserRound } from "lucide-react";
import { AdminShell } from "@/components/admin/admin-shell";
import { DateText } from "@/components/ui/date-text";
import { DateInput } from "@/components/ui/date-input";
import { useDashboardI18n } from "@/components/dashboard-i18n-provider";
import { dashboardErrorMessage } from "@/lib/dashboard-labels";

type ReferralStatus = "NEW" | "CONTACTED" | "INTERESTED" | "AWAITING_RESPONSE" | "NOT_INTERESTED" | "CONVERTED";
type ReferralDecision = "PENDING_REVIEW" | "ACCEPTED" | "REJECTED" | "CONVERTED_TO_CLIENT" | "CANCELLED";
type CommissionStatus = "VERIFYING" | "ON_HOLD" | "NOT_ELIGIBLE" | "DUE" | "PAID";
type CommissionType = "FIXED" | "PERCENTAGE";
type Owner = { user: { name: string | null; email: string } };
type Referral = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  status: ReferralStatus;
  createdAt: string;
  updatedAt: string;
  source: string | null;
  sourcePath: string | null;
  contactMethod: string | null;
  notes: string | null;
  adminDecision: ReferralDecision | null;
  adminNotes: string | null;
  commissionType: CommissionType | null;
  commissionAmount: string | null;
  commissionRate: string | null;
  commissionBaseAmount: string | null;
  commissionCurrency: string;
  commissionStatus: CommissionStatus;
  ambassador: Owner | null;
  partner: Owner | null;
  updatedBy: { name: string | null; email: string } | null;
  convertedClient: { id: string; name: string | null; email: string } | null;
  clientProject: { id: string; title: string; currency: string; paidAmount: number; hasPaidInvoice: boolean } | null;
};
type SummaryRow = Pick<Referral, "id" | "name" | "status" | "adminDecision" | "updatedAt" | "createdAt" | "convertedClient">;
type AmbassadorOption = { id: string; user: { name: string | null; email: string } };

const referralLabels: Record<ReferralStatus, string> = {
  NEW: "جديدة",
  CONTACTED: "تم التواصل",
  INTERESTED: "مهتم",
  AWAITING_RESPONSE: "بانتظار الرد",
  NOT_INTERESTED: "غير مهتم",
  CONVERTED: "تحولت إلى عميل",
};
const commissionStateLabels: Record<CommissionStatus, { ar: string; en: string }> = {
  VERIFYING: { ar: "قيد التحقق", en: "Verifying" },
  ON_HOLD: { ar: "معلّقة", en: "On hold" },
  NOT_ELIGIBLE: { ar: "غير مستحقة", en: "Not eligible" },
  DUE: { ar: "مستحقة", en: "Due" },
  PAID: { ar: "مدفوعة", en: "Paid" },
};
const decisionLabels: Record<ReferralDecision, string> = {
  PENDING_REVIEW: "قيد المراجعة",
  ACCEPTED: "مقبولة",
  REJECTED: "مرفوضة",
  CONVERTED_TO_CLIENT: "تحولت إلى عميل",
  CANCELLED: "ملغاة",
};
const sourceLabels: Record<string, string> = {
  DIRECT: "إحالة مباشرة",
  AMBASSADOR: "رابط السفير",
  PARTNER: "شريك تنفيذ",
  MANUAL: "إدخال يدوي من الإدارة",
  AI_CHAT: "المساعد الذكي",
};
function sourceFromSearch(search: string) {
  const candidates = new URLSearchParams(search).getAll("source");
  return candidates.length === 1 && Object.prototype.hasOwnProperty.call(sourceLabels, candidates[0])
    ? candidates[0] : "";
}

const filterKeys = ["search", "status", "ambassadorId", "source", "contactMethod", "from", "to"] as const;
type ReferralFilters = Record<typeof filterKeys[number], string>;
const emptyFilters: ReferralFilters = { search: "", status: "", ambassadorId: "", source: "", contactMethod: "", from: "", to: "" };

function readFilters(form: HTMLFormElement): ReferralFilters {
  const data = new FormData(form);
  return Object.fromEntries(filterKeys.map((key) => [key, String(data.get(key) ?? "").trim()])) as ReferralFilters;
}

function filterQuery(filters: ReferralFilters) {
  return new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
}

const statusColors: Record<ReferralStatus, string> = {
  NEW: "bg-sky-50 text-sky-800",
  CONTACTED: "bg-violet-50 text-violet-800",
  INTERESTED: "bg-emerald-50 text-emerald-800",
  AWAITING_RESPONSE: "bg-amber-50 text-amber-800",
  NOT_INTERESTED: "bg-slate-100 text-slate-700",
  CONVERTED: "bg-teal-100 text-teal-900",
};

export default function ReferralAdmin() {
  const { tr, lang } = useDashboardI18n();
  const router = useRouter();
  const [items, setItems] = useState<SummaryRow[]>([]);
  const [ambassadors, setAmbassadors] = useState<AmbassadorOption[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const savingIds = useRef(new Set<string>());
  const accessLost = useRef(false);
  const dirtyIds = useRef(new Set<string>());
  const [dirtySnapshot, setDirtySnapshot] = useState<Set<string>>(() => new Set());
  const dirtyCount = dirtySnapshot.size;
  const markDirty = useCallback((id: string, dirty: boolean) => {
    if (accessLost.current) return;
    if (dirty) dirtyIds.current.add(id);
    else dirtyIds.current.delete(id);
    setDirtySnapshot(new Set(dirtyIds.current));
  }, []);
  function canChangeFilters() {
    if (accessLost.current || savingIds.current.size || convertingIds.current.size) return false;
    return true; // dirty editors are retained across page and filter changes
  }
  // Mount only the visible batch; keep opened editors keyed for unsaved drafts.
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [details, setDetails] = useState<Record<string, Referral>>({});
  const pendingDetails = useRef(new Map<string, AbortController>());
  const [detailLoading, setDetailLoading] = useState<Set<string>>(() => new Set());
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [jumpPage, setJumpPage] = useState("1");
  const pageStatus = useRef<HTMLParagraphElement>(null);
  const convertingIds = useRef(new Set<string>());
  const [convertingCount, setConvertingCount] = useState(0);
  const markConverting = useCallback((id: string, converting: boolean) => {
    if (converting) convertingIds.current.add(id);
    else convertingIds.current.delete(id);
    setConvertingCount(convertingIds.current.size);
  }, []);
  const expand = useCallback((id: string) => {
    setExpandedIds((current) => new Set(current).add(id));
  }, []);
  const latestRequest = useRef<AbortController | null>(null);
  const loseAccess = useCallback(() => {
    accessLost.current = true;
    latestRequest.current?.abort();
    pendingDetails.current.forEach((controller) => controller.abort());
    pendingDetails.current.clear();
    setItems([]);
    setDetails({});
    setAmbassadors([]);
    setExpandedIds(new Set());
    setDetailLoading(new Set());
    setTotal(0);
    setPage(1);
    setPageCount(1);
    setJumpPage("1");
    dirtyIds.current.clear();
    setDirtySnapshot(new Set());
    router.replace("/dashboard");
    router.refresh();
  }, [router]);
  const fetchCurrentReferral = useCallback(async (id: string): Promise<Referral | null> => {
    if (accessLost.current || pendingDetails.current.has(id)) return null;
    const controller = new AbortController();
    pendingDetails.current.set(id, controller);
    setDetailLoading((current) => new Set(current).add(id));
    setError("");
    try {
      const response = await fetch(`/api/admin/referrals?mode=detail&id=${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal });
      if (response.status === 401 || response.status === 403) { loseAccess(); return null; }
      const payload = await response.json();
      controller.signal.throwIfAborted();
      if (!response.ok || payload.referral?.id !== id) throw new Error(dashboardErrorMessage(payload.error, "تعذر تحميل الإحالات"));
      return payload.referral;
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "تعذر تحميل الإحالات");
      return null;
    } finally {
      if (pendingDetails.current.get(id) === controller) {
        pendingDetails.current.delete(id);
        setDetailLoading((current) => { const next = new Set(current); next.delete(id); return next; });
      }
    }
  }, [loseAccess]);
  const adoptLatest = useCallback((referral: Referral) => {
    if (accessLost.current) return;
    setDetails((current) => ({ ...current, [referral.id]: referral }));
    setItems((current) => current.map((row) => row.id === referral.id ? referral : row));
  }, []);
  const openDetail = useCallback(async (id: string) => {
    const referral = await fetchCurrentReferral(id);
    if (!referral || accessLost.current) return;
    adoptLatest(referral);
    expand(id);
  }, [fetchCurrentReferral, adoptLatest, expand]);
  const collapse = useCallback((id: string) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, []);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [appliedFilters, setAppliedFilters] = useState<ReferralFilters>(emptyFilters);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const activeFilterCount = Object.values(appliedFilters).filter(Boolean).length;

  function syncSource(source: string) {
    const url = new URL(window.location.href);
    if (source) url.searchParams.set("source", source);
    else url.searchParams.delete("source");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }

  async function load(filters: ReferralFilters, syncUrl = false, requestedPage = 1, includeOptions = true) {
    latestRequest.current?.abort();
    pendingDetails.current.forEach((controller) => controller.abort());
    pendingDetails.current.clear();
    setDetailLoading(new Set());
    const controller = new AbortController();
    latestRequest.current = controller;
    const { signal } = controller;
    setLoading(true);
    try {
      const response = await fetch(`/api/admin/referrals?mode=summary&page=${requestedPage}&options=${includeOptions ? "1" : "0"}&${filterQuery(filters)}`, { cache: "no-store", signal });
      if (response.status === 401 || response.status === 403) { loseAccess(); return; }
      const payload = await response.json();
      signal.throwIfAborted();
      if (!response.ok) throw new Error(dashboardErrorMessage(payload.error, "تعذر تحميل الإحالات"));
      if (syncUrl) syncSource(filters.source);
      setItems(payload.referrals || []);
      setTotal(payload.total || 0);
      setPage(payload.page || 1);
      setPageCount(payload.pageCount || 1);
      setJumpPage(String(payload.page || 1));
      // Keep only genuinely dirty drafts, not clean details from previously visited pages.
      setDetails((current) => Object.fromEntries(Object.entries(current).filter(([id]) => dirtyIds.current.has(id))));
      setExpandedIds((current) => new Set([...current].filter((id) => dirtyIds.current.has(id))));
      if (includeOptions) setAmbassadors(payload.ambassadors || []);
      setAppliedFilters(filters);
      setLoaded(true);
    } finally {
      if (latestRequest.current === controller) setLoading(false);
    }
  }

  useEffect(() => {
    const source = sourceFromSearch(window.location.search);
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      await load({ ...emptyFilters, source });
    }).catch((cause) => {
      if (active && !(cause instanceof DOMException && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "تعذر تحميل الإحالات");
    });
    return () => {
      active = false;
      const request = latestRequest.current;
      latestRequest.current = null;
      request?.abort();
        pendingDetails.current.forEach((controller) => controller.abort());
    };
  }, []);

  function applyFilters(filters: ReferralFilters) {
    if (!canChangeFilters()) return;
    if (filters.from && filters.to && filters.from > filters.to) {
      setError("تاريخ البداية يجب ألا يكون بعد تاريخ النهاية.");
      return;
    }
    setError("");
    setMessage("");
    void load(filters, true)
      .then(() => setFiltersOpen(false))
      .catch((cause) => {
        if (!(cause instanceof DOMException && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "تعذر تطبيق الفلاتر");
      });
  }

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    applyFilters(readFilters(event.currentTarget));
  }

  function resetFilters() {
    applyFilters(emptyFilters);
  }

  const saveReferral = useCallback(async (referral: Referral, values: Partial<ReferralDraft>): Promise<ReferralSaveResult> => {
    if (accessLost.current || savingIds.current.has(referral.id)) return "failed";
    savingIds.current.add(referral.id);
    setBusyIds(new Set(savingIds.current));
    latestRequest.current?.abort();
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/referrals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: referral.id, expectedUpdatedAt: referral.updatedAt, ...values }),
      });
      if (response.status === 401 || response.status === 403) { loseAccess(); return "failed"; }
      const payload = await response.json();
      if (accessLost.current) return "failed";
      if (response.status === 409 && payload.error === "EDIT_CONFLICT") return "conflict";
      if (!response.ok) {
        if (payload.error === "PAID_COMMISSION_LOCKED" || payload.error === "INVALID_REVISION") {
          setError(payload.error);
          return "failed";
        }
        throw new Error(errorLabels[payload.error] || dashboardErrorMessage(payload.error, "تعذر حفظ الإحالة"));
      }
      setItems((current) => current.map((item) => item.id === referral.id ? payload.referral : item));
      setDetails((current) => ({ ...current, [referral.id]: payload.referral }));
      setMessage(`تم حفظ إحالة «${referral.name || "دون اسم"}» بنجاح.`);
      return "saved";
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حفظ الإحالة");
      return "failed";
    } finally {
      savingIds.current.delete(referral.id);
      setBusyIds(new Set(savingIds.current));
    }
  }, [loseAccess]);

  async function navigatePage(target: number) {
    if (loading || !canChangeFilters() || !Number.isInteger(target) || target < 1 || target > pageCount || target === page) return;
    setError("");
    try {
      await load(appliedFilters, false, target, false);
      pageStatus.current?.focus();
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "تعذر تحميل الإحالات");
    }
  }
  const navigationLocked = loading || busyIds.size > 0 || convertingCount > 0;
  const visibleIds = new Set(items.map((row) => row.id));
  const retainedDrafts = Object.values(details).filter((row) => dirtySnapshot.has(row.id) && !visibleIds.has(row.id));
  const displayedRows = [...items, ...retainedDrafts];

  return (
    <AdminShell active="referrals" title="إدارة الإحالات" description="مسار التواصل وقرار الإدارة والتحويل إلى عميل في شاشة واحدة واضحة.">
      {message && <p role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 font-bold text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 font-bold text-rose-800">{error === "PAID_COMMISSION_LOCKED"
        ? <span data-no-dashboard-translate>{lang === "en" ? "A paid commission and its financial status are locked. Use an approved financial correction." : "العمولة المدفوعة وحالتها المالية محميتان. يلزم تصحيح مالي معتمد."}</span>
        : error === "INVALID_REVISION"
          ? <span data-no-dashboard-translate>{lang === "en" ? "Invalid record revision. Review the latest referral before saving." : "نسخة السجل غير صالحة. راجع أحدث نسخة من الإحالة قبل الحفظ."}</span>
          : error}</p>}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p ref={pageStatus} tabIndex={-1} role="status" data-no-dashboard-translate className="text-sm font-bold text-slate-600">{loading ? tr("جارٍ تحميل الإحالات...") : loaded ? lang === "en" ? `Page ${page} of ${pageCount} · ${total} referrals` : `الصفحة ${page} من ${pageCount} · ${total} إحالة` : tr("تعذر إظهار الإحالات")}</p>
        <button
          type="button"
          aria-expanded={filtersOpen}
          disabled={loading}
          aria-controls="referral-filters"
          onClick={() => setFiltersOpen((open) => !open)}
          className="inline-flex items-center gap-2 rounded-xl border border-[#B89A5A] bg-white px-4 py-3 font-black text-[#7A5E27] shadow-sm transition hover:bg-[#FCFAF6]"
        >
          <SlidersHorizontal className="h-4 w-4" />
          الفلاتر
          {activeFilterCount > 0 && <span className="grid min-w-6 place-items-center rounded-full bg-[#111827] px-1.5 py-0.5 text-xs text-white">{activeFilterCount}</span>}
          <ChevronDown className={`h-4 w-4 transition ${filtersOpen ? "rotate-180" : ""}`} />
        </button>
      </div>

      {filtersOpen && (
        <form id="referral-filters" onSubmit={filter} className="mt-3 grid gap-3 rounded-2xl border border-[#E5DED0] bg-white p-4 shadow-sm md:grid-cols-4">
          <input name="search" defaultValue={appliedFilters.search} aria-label="بحث بالعميل" placeholder="بحث بالعميل" className="rounded-xl border border-[#D8D2C4] p-3" />
          <select name="status" defaultValue={appliedFilters.status} aria-label="حالة التواصل" className="rounded-xl border border-[#D8D2C4] p-3">
            <option value="">كل حالات التواصل</option>
            {(Object.keys(referralLabels) as ReferralStatus[]).map((status) => <option key={status} value={status}>{referralLabels[status]}</option>)}
          </select>
          <select name="ambassadorId" defaultValue={appliedFilters.ambassadorId} aria-label="السفير" className="rounded-xl border border-[#D8D2C4] p-3">
            <option value="">كل السفراء</option>
            {ambassadors.map((ambassador) => <option key={ambassador.id} value={ambassador.id}>{ambassador.user.name || ambassador.user.email}</option>)}
          </select>
          <select name="source" defaultValue={appliedFilters.source} aria-label="مصدر الإحالة" className="rounded-xl border border-[#D8D2C4] p-3">
            <option value="">كل مصادر الإحالة</option>
            {Object.entries(sourceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <input name="contactMethod" defaultValue={appliedFilters.contactMethod} aria-label="طريقة التواصل" placeholder="طريقة التواصل" className="rounded-xl border border-[#D8D2C4] p-3" />
          <label className="grid gap-1 text-xs font-bold text-slate-500">من تاريخ<DateInput name="from" defaultValue={appliedFilters.from} className="rounded-xl border border-[#D8D2C4] p-3 text-base text-slate-900" /></label>
          <label className="grid gap-1 text-xs font-bold text-slate-500">إلى تاريخ<DateInput name="to" defaultValue={appliedFilters.to} className="rounded-xl border border-[#D8D2C4] p-3 text-base text-slate-900" /></label>
          <div className="flex flex-col gap-2 self-end sm:flex-row md:col-span-4 md:justify-end">
            <button type="button" onClick={resetFilters} disabled={navigationLocked} className="rounded-xl border border-[#D8D2C4] bg-white px-5 py-3 font-bold text-slate-700 transition hover:bg-[#F7F3EB]">إعادة الضبط</button>
            <button type="submit" disabled={navigationLocked} className="rounded-xl bg-[#111827] px-5 py-3 font-bold text-white transition hover:bg-[#1F2937]">تطبيق الفلاتر</button>
          </div>
        </form>
      )}

      <div aria-busy={loading} inert={loading} className="mt-5 grid gap-5">
        {displayedRows.map((referral) => <div key={referral.id} hidden={!visibleIds.has(referral.id)}>
          {details[referral.id] ? (
          <ReferralEditor
            referral={details[referral.id]}
            summaryUpdatedAt={referral.updatedAt}
            onFetchLatest={fetchCurrentReferral}
            onAdoptLatest={adoptLatest}
            busy={busyIds.has(referral.id)}
            onDirtyChange={markDirty}
            onConvertingChange={markConverting}
            collapsed={!visibleIds.has(referral.id) || !expandedIds.has(referral.id)}
            onCollapse={collapse}
            onExpand={expand}
            onSave={saveReferral}
          />
        ) : <ReferralSummary referral={referral} onExpand={openDetail} dirty={false} loading={loading || detailLoading.has(referral.id)} />}
        </div>)}
        {loaded && (total > 0 || dirtyCount > 0) && <nav data-no-dashboard-translate aria-label={lang === "en" ? "Referral pages" : "صفحات الإحالات"} className="flex flex-wrap items-center justify-center gap-3">
          <button type="button" disabled={navigationLocked || page <= 1} onClick={() => void navigatePage(page - 1)} className="rounded-xl border border-[#B89A5A] bg-white px-5 py-3 font-bold disabled:opacity-50">{lang === "en" ? "Previous" : "السابق"}</button>
          <form onSubmit={(event) => { event.preventDefault(); void navigatePage(Number(jumpPage)); }} className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2">{lang === "en" ? "Page" : "الصفحة"}<input type="number" min={1} max={pageCount} step={1} required value={jumpPage} onChange={(event) => setJumpPage(event.target.value)} className="w-24 rounded-xl border border-[#D8D2C4] p-3" /></label>
            <span>{lang === "en" ? `of ${pageCount}` : `من ${pageCount}`}</span>
            <button type="submit" disabled={navigationLocked} className="rounded-xl bg-[#111827] px-5 py-3 font-bold text-white disabled:opacity-50">{lang === "en" ? "Go" : "انتقال"}</button>
          </form>
          <button type="button" disabled={navigationLocked || page >= pageCount} onClick={() => void navigatePage(page + 1)} className="rounded-xl border border-[#B89A5A] bg-white px-5 py-3 font-bold disabled:opacity-50">{lang === "en" ? "Next" : "التالي"}</button>
          {dirtyCount > 0 && <p role="status" className="w-full text-center text-sm font-bold text-amber-800">{lang === "en" ? `${dirtyCount} unsaved referral drafts retained` : `${dirtyCount} مسودات إحالات غير محفوظة محفوظة مؤقتًا`}</p>}
        </nav>}
        {loaded && !loading && !items.length && <p className="rounded-2xl border border-dashed border-[#D8D2C4] bg-white p-10 text-center text-slate-500">لا توجد إحالات مطابقة.</p>}
      </div>
    </AdminShell>
  );
}

type ReferralDraft = {
  status: ReferralStatus;
  adminDecision: ReferralDecision;
  adminNotes: string;
};
type ReferralSaveResult = "saved" | "conflict" | "failed";

function referralDraft(referral: Referral): ReferralDraft {
  // Commission fields are deliberately excluded: rendered controls edit
  // management status, decision and notes, not an entire financial snapshot.
  return {
    status: referral.status,
    adminDecision: referral.adminDecision || "PENDING_REVIEW",
    adminNotes: referral.adminNotes || "",
  };
}

function editedReferralFields(initial: ReferralDraft, draft: ReferralDraft): Partial<ReferralDraft> {
  return {
    ...(draft.status !== initial.status ? { status: draft.status } : {}),
    ...(draft.adminDecision !== initial.adminDecision ? { adminDecision: draft.adminDecision } : {}),
    ...(draft.adminNotes !== initial.adminNotes ? { adminNotes: draft.adminNotes } : {}),
  };
}

const ReferralEditor = memo(function ReferralEditor({ referral, summaryUpdatedAt, onFetchLatest, onAdoptLatest, busy, collapsed, onCollapse, onExpand, onSave, onDirtyChange, onConvertingChange }: {
  referral: Referral;
  summaryUpdatedAt: string;
  onFetchLatest: (id: string) => Promise<Referral | null>;
  onAdoptLatest: (referral: Referral) => void;
  busy: boolean;
  collapsed: boolean;
  onCollapse: (id: string) => void;
  onExpand: (id: string) => void;
  onSave: (referral: Referral, values: Partial<ReferralDraft>) => Promise<ReferralSaveResult>;
  onDirtyChange: (id: string, dirty: boolean) => void;
  onConvertingChange: (id: string, converting: boolean) => void;
}) {
  const { lang, tr } = useDashboardI18n();
  const [reportedConflict, setReportedConflict] = useState(false);
  const [reviewCandidate, setReviewCandidate] = useState<Referral | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const revisionConflict = reportedConflict || summaryUpdatedAt !== referral.updatedAt;
  const [conversionBusy, setConversionBusy] = useState(false);
  const [conversionSucceeded, setConversionSucceeded] = useState(false);
  const [conversionError, setConversionError] = useState("");
  const [sendInvite, setSendInvite] = useState(false);
  const conversionInFlight = useRef(false);
  const saveInFlight = useRef(false);
  const conversionForm = useRef<HTMLFormElement>(null);
  const [conversionDraft, setConversionDraft] = useState<Record<string, string> | null>(null);
  const initialDraft = useMemo(() => referralDraft(referral), [referral]);
  const [draftOverride, setDraftOverride] = useState<ReferralDraft | null>(null);
  const draft = draftOverride ?? initialDraft;
  const edits = useMemo(() => editedReferralFields(initialDraft, draft), [initialDraft, draft]);
  const hasUnsavedChanges = Object.keys(edits).length > 0;
  const editingLocked = busy || conversionBusy || conversionSucceeded || reviewing;
  function setDraft(update: (current: ReferralDraft) => ReferralDraft) {
    if (saveInFlight.current || conversionInFlight.current || editingLocked) return;
    setDraftOverride((current) => {
      const next = update(current ?? initialDraft);
      return JSON.stringify(next) === JSON.stringify(initialDraft) ? null : next;
    });
  }
  const hasAnyDraft = hasUnsavedChanges || Boolean(conversionDraft) || sendInvite;
  useEffect(() => {
    onDirtyChange(referral.id, hasAnyDraft);
    if (!hasAnyDraft) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      onDirtyChange(referral.id, false);
    };
  }, [hasAnyDraft, onDirtyChange, referral.id]);

  async function saveChanges() {
    if (!hasUnsavedChanges || editingLocked || revisionConflict || saveInFlight.current || conversionInFlight.current) return;
    saveInFlight.current = true;
    try {
      const result = await onSave(referral, edits);
      if (result === "saved") setDraftOverride(null);
      else if (result === "conflict") {
        setReportedConflict(true);
        setReviewCandidate(null);
      }
    } finally {
      saveInFlight.current = false;
    }
  }

  async function reviewLatest() {
    if (!revisionConflict || editingLocked || saveInFlight.current || conversionInFlight.current) return;
    setReviewing(true);
    try {
      // Fetch separately; do not change the revision or draft until the
      // administrator has compared the current values and made a choice.
      setReviewCandidate(await onFetchLatest(referral.id));
    } finally {
      setReviewing(false);
    }
  }
  function adoptReviewedReferral(keepEdits: boolean) {
    if (!reviewCandidate || editingLocked) return;
    const latest = referralDraft(reviewCandidate);
    const next = keepEdits ? { ...latest, ...edits } : latest;
    setDraftOverride(Object.keys(editedReferralFields(latest, next)).length ? next : null);
    onAdoptLatest(reviewCandidate);
    setReportedConflict(false);
    setReviewCandidate(null);
    // No request here. The user must explicitly press Save again and the
    // server still compares the reviewed revision with the live record.
  }
  const owner = referral.ambassador?.user || referral.partner?.user;
  const contactLooksLikePhone = useMemo(() => /^[+\d][\d\s().-]{7,}$/.test((referral.contactMethod || "").trim()), [referral.contactMethod]);
  const conversionPhone = referral.phone || (contactLooksLikePhone ? referral.contactMethod || "" : "");
  const canConvert = referral.status === "INTERESTED" && referral.adminDecision === "ACCEPTED" && Boolean(referral.email) && !referral.convertedClient && !hasUnsavedChanges && !revisionConflict;

  function changeDecision(value: ReferralDecision) {
    setDraft((current) => ({ ...current, adminDecision: value }));
  }

  async function convertToClient() {
    const formElement = conversionForm.current;
    if (!canConvert || editingLocked || conversionInFlight.current || saveInFlight.current || !formElement?.reportValidity()) return;
    conversionInFlight.current = true;
    onConvertingChange(referral.id, true);
    setConversionBusy(true);
    setConversionSucceeded(false);
    setConversionError("");
    const form = new FormData(formElement);
    const payload = Object.fromEntries(form.entries());
    try {
      let response = await fetch("/api/admin/clients", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, referralId: referral.id, expectedUpdatedAt: referral.updatedAt, sendInvite }) });
      let data = await response.json();
      if (data.error === "PHONE_MATCH_REQUIRES_CONFIRMATION" && confirmDashboardAction("رقم الهاتف مستخدم في حساب آخر. هل تريد المتابعة وربط التحويل بالبريد؟")) {
        response = await fetch("/api/admin/clients", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, referralId: referral.id, expectedUpdatedAt: referral.updatedAt, sendInvite, confirmPhoneDuplicate: true }) });
        data = await response.json();
      }
      if (response.status === 409 && data.error === "EDIT_CONFLICT") {
        setReportedConflict(true);
        setReviewCandidate(null);
        return;
      }
      if (!response.ok) throw new Error(dashboardErrorMessage(data.error, "تعذر تحويل الإحالة"));
      setConversionSucceeded(true);
      if (data.inviteRequested && !data.inviteSent) {
        setConversionError("تم إنشاء حساب العميل، لكن تعذر إرسال دعوة الدخول تلقائيًا. يمكنك إعادة إرسالها من بطاقة العميل.");
        window.setTimeout(() => window.location.reload(), 2500);
        return;
      }
      window.setTimeout(() => window.location.reload(), 900);
    } catch (cause) {
      setConversionError(cause instanceof Error ? cause.message : "تعذر تحويل الإحالة");
    } finally {
      conversionInFlight.current = false;
      onConvertingChange(referral.id, false);
      setConversionBusy(false);
    }
  }

  if (collapsed) return <ReferralSummary referral={referral} onExpand={onExpand} dirty={hasAnyDraft} />;

  return (
    <article className="overflow-hidden rounded-2xl border border-[#E2DACB] bg-white shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#EEE7DA] bg-[#FCFAF6] p-5">
        <div><div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-black">{referral.name || "دون اسم"}</h2><span className={`rounded-full px-3 py-1 text-xs font-bold ${statusColors[draft.status]}`}>{referralLabels[draft.status]}</span></div><p className="mt-2 text-sm text-slate-600">{referral.email || "—"}{referral.phone ? ` · ${referral.phone}` : ""}</p></div>
        <div className="flex items-start gap-3"><div className="grid gap-1 text-xs text-slate-500 sm:text-left"><span>{sourceLabels[referral.source || ""] || "إحالة مباشرة"} · {referral.contactMethod || "وسيلة التواصل غير محددة"}</span><span>{owner ? `عن طريق ${owner.name || owner.email}` : "دون مسوّق مرتبط"} · <DateText value={referral.createdAt} /></span></div><button type="button" aria-expanded="true" onClick={() => onCollapse(referral.id)} className="flex shrink-0 items-center gap-1 rounded-lg border border-[#D8D2C4] bg-white px-3 py-2 text-xs font-black text-slate-600 hover:bg-[#F7F3EB]">طي التفاصيل<ChevronDown className="h-4 w-4 rotate-180" /></button></div>
      </header>

      {revisionConflict && <section data-testid="referral-edit-conflict" data-no-dashboard-translate role="alert" className="m-5 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm">
        <p className="font-bold text-amber-900">{lang === "en" ? "This referral changed after you opened it. Your draft is retained." : "تغيرت هذه الإحالة بعد فتحها. تم الاحتفاظ بمسودتك."}</p>
        <p className="mt-1 text-amber-900">{lang === "en" ? "Review the latest record before saving or converting. No changes are sent automatically." : "راجع أحدث نسخة قبل الحفظ أو التحويل. لن تُرسل التعديلات تلقائيًا."}</p>
        <button data-testid="referral-conflict-review" type="button" disabled={editingLocked} onClick={() => void reviewLatest()} className="mt-3 rounded-lg border border-amber-300 bg-white px-3 py-2 font-bold text-amber-900 disabled:opacity-50">{lang === "en" ? "Review latest referral" : "مراجعة أحدث نسخة من الإحالة"}</button>
        {reviewCandidate && <div className="mt-3 grid gap-3 rounded-xl border border-amber-200 bg-white p-3 text-slate-800">
          <p className="font-bold">{lang === "en" ? "Compare the latest saved fields with your draft" : "قارن أحدث الحقول المحفوظة بمسودتك"}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><p className="font-bold">{lang === "en" ? "Referral status" : "حالة الإحالة"}{edits.status !== undefined && (lang === "en" ? " (edited)" : " (معدّل)")}</p><p>{lang === "en" ? "Latest:" : "الأحدث:"} {tr(referralLabels[reviewCandidate.status])}</p><p>{lang === "en" ? "Your draft:" : "مسودتك:"} {tr(referralLabels[draft.status])}</p></div>
            <div><p className="font-bold">{lang === "en" ? "Decision" : "قرار الإدارة"}{edits.adminDecision !== undefined && (lang === "en" ? " (edited)" : " (معدّل)")}</p><p>{lang === "en" ? "Latest:" : "الأحدث:"} {tr(decisionLabels[reviewCandidate.adminDecision || "PENDING_REVIEW"])}</p><p>{lang === "en" ? "Your draft:" : "مسودتك:"} {tr(decisionLabels[draft.adminDecision])}</p></div>
            <div><p className="font-bold">{lang === "en" ? "Admin notes" : "ملاحظات الإدارة"}{edits.adminNotes !== undefined && (lang === "en" ? " (edited)" : " (معدّل)")}</p><p className="whitespace-pre-wrap break-words">{lang === "en" ? "Latest:" : "الأحدث:"} {reviewCandidate.adminNotes || "—"}</p><p className="whitespace-pre-wrap break-words">{lang === "en" ? "Your draft:" : "مسودتك:"} {draft.adminNotes || "—"}</p></div>
          </div>
          <p>{lang === "en" ? "Latest saved commission (read-only):" : "أحدث عمولة محفوظة (للقراءة فقط):"} {commissionStateLabels[reviewCandidate.commissionStatus][lang]} {reviewCandidate.commissionAmount ? ` · ${reviewCandidate.commissionAmount} ${reviewCandidate.commissionCurrency}` : ""}</p>
          <p>{lang === "en" ? "Keeping your edits applies only the fields you changed to the reviewed version. Save again when ready." : "الاحتفاظ بتعديلك يطبّق الحقول التي غيّرتها فقط على النسخة التي راجعتها. احفظ مجددًا عندما تصبح جاهزًا."}</p>
          <div className="flex flex-wrap gap-2">
            <button data-testid="referral-conflict-keep" type="button" disabled={editingLocked} onClick={() => adoptReviewedReferral(true)} className="rounded-lg bg-[#111827] px-3 py-2 font-bold text-white disabled:opacity-50">{lang === "en" ? "Keep my edited fields" : "الاحتفاظ بحقول تعديلي"}</button>
            <button data-testid="referral-conflict-discard" type="button" disabled={editingLocked} onClick={() => adoptReviewedReferral(false)} className="rounded-lg border border-slate-300 px-3 py-2 font-bold disabled:opacity-50">{lang === "en" ? "Discard admin edits" : "تجاهل تعديلاتي الإدارية"}</button>
          </div>
        </div>}
      </section>}

      {referral.convertedClient ? <section className="m-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><h3 className="font-black text-emerald-900">بيانات العميل</h3><p className="mt-2 text-sm text-emerald-800">تم التحويل وربط الإحالة بالعميل {referral.convertedClient.name || referral.convertedClient.email}.</p></section> : <form key={referral.updatedAt} ref={conversionForm} onChange={(event) => setConversionDraft(Object.fromEntries(Array.from(new FormData(event.currentTarget), ([key, value]) => [key, String(value)])))} onSubmit={(event) => event.preventDefault()} className="m-5 grid gap-3 rounded-2xl border border-[#D8D2C4] bg-[#FCFAF6] p-4 md:grid-cols-2"><div className="md:col-span-2"><h3 className="font-black">بيانات العميل</h3><p className="mt-1 text-sm text-slate-600">البيانات من الإحالة مباشرة. راجعها وعدّلها فقط إذا لزم الأمر.</p></div><label className="grid gap-1 text-sm font-bold">الاسم<input name="name" required defaultValue={conversionDraft?.name ?? (referral.name || "")} className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal" /></label><label className="grid gap-1 text-sm font-bold">البريد<input name="email" type="email" required defaultValue={conversionDraft?.email ?? (referral.email || "")} className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal" /></label><label className="grid gap-1 text-sm font-bold">الهاتف<PhoneInput name="phone" previousValue="" defaultValue={conversionDraft?.phone ?? conversionPhone} className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal" /></label><label className="grid gap-1 text-sm font-bold">الشركة<input name="company" defaultValue={conversionDraft?.company ?? (referral.company || "")} className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal" /></label>{!contactLooksLikePhone && referral.contactMethod && <div className="md:col-span-2 rounded-xl border border-[#E5DED0] bg-white p-3 text-sm"><span className="font-bold">وسيلة التواصل الأصلية: </span><span>{referral.contactMethod}</span></div>}<label className="grid gap-1 text-sm font-bold">اللغة<select name="preferredLanguage" defaultValue={conversionDraft?.preferredLanguage ?? "ar"} className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal"><option value="ar">العربية</option><option value="en">English</option></select></label><label className="grid gap-1 text-sm font-bold">ملاحظات العميل / الاحتياج<textarea name="internalNotes" defaultValue={conversionDraft?.internalNotes ?? (referral.notes || "")} className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal" /></label></form>}

      <div className="grid gap-5 p-5 pt-0 xl:grid-cols-2">
        <section className="rounded-2xl border border-sky-100 bg-sky-50/40 p-4"><SectionTitle icon={MessageSquareText} title="حالة التواصل" subtitle="ما المرحلة الحالية مع العميل؟" /><label className="mt-4 grid gap-2 text-sm font-bold">حالة الإحالة<select disabled={editingLocked || Boolean(referral.convertedClient)} value={draft.status} onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value as ReferralStatus }))} className="rounded-xl border border-sky-200 bg-white p-3 font-normal disabled:opacity-60">{(Object.keys(referralLabels) as ReferralStatus[]).filter((status) => status !== "CONVERTED" || Boolean(referral.convertedClient)).map((status) => <option key={status} value={status}>{referralLabels[status]}</option>)}</select></label>{referral.sourcePath && <p className="mt-4 text-xs leading-6 text-slate-500">مسار المصدر: <span dir="ltr">{referral.sourcePath}</span></p>}</section>
        <section className="rounded-2xl border border-amber-100 bg-amber-50/40 p-4"><SectionTitle icon={BadgeCheck} title="قرار الإدارة" subtitle="قرار مستقل عن مسار التواصل." /><label className="mt-4 grid gap-2 text-sm font-bold">القرار<select disabled={editingLocked} value={draft.adminDecision} onChange={(event) => changeDecision(event.target.value as ReferralDecision)} className="rounded-xl border border-amber-200 bg-white p-3 font-normal">{(Object.keys(decisionLabels) as ReferralDecision[]).filter((decision) => decision !== "CONVERTED_TO_CLIENT" || Boolean(referral.convertedClient)).map((decision) => <option key={decision} value={decision}>{decisionLabels[decision]}</option>)}</select></label><label className="mt-3 grid gap-2 text-sm font-bold">ملاحظات الإدارة<textarea disabled={editingLocked} value={draft.adminNotes} onChange={(event) => setDraft((current) => ({ ...current, adminNotes: event.target.value }))} rows={4} placeholder="تفاصيل التواصل أو سبب القرار عند الحاجة" className="resize-y rounded-xl border border-amber-200 bg-white p-3 font-normal" /></label></section>
      </div>

      {referral.notes && <section className="mx-5 mb-5 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4"><SectionTitle icon={MessageSquareText} title="تفاصيل الطلب" subtitle="المعلومات التي قدّمها العميل أو ولّدها مسار المصدر." /><p className="mt-4 whitespace-pre-wrap break-words rounded-xl bg-white p-4 text-sm leading-7 text-slate-700">{referral.notes}</p></section>}

      {!referral.convertedClient && <section className="mx-5 mb-5 rounded-2xl border border-[#D8D2C4] bg-[#FCFAF6] p-4"><div className="flex flex-wrap items-center justify-between gap-4"><label className="flex items-center gap-2 rounded-xl border border-[#B89A5A] bg-[#FFF8E8] px-4 py-3 text-sm font-black text-[#7A5E27] shadow-sm"><input type="checkbox" checked={sendInvite} disabled={editingLocked} onChange={(event) => setSendInvite(event.target.checked)} />إرسال دعوة الدخول عند التحويل (اختياري)</label><button type="button" onClick={() => void convertToClient()} disabled={!canConvert || editingLocked} className="rounded-xl bg-[#B89A5A] px-6 py-3 font-black text-[#111827] transition hover:bg-[#C6AA69] disabled:cursor-not-allowed disabled:opacity-50">{conversionBusy ? "جارٍ التحويل..." : conversionSucceeded ? "تم التحويل ✓" : "تحويل إلى عميل"}</button></div>{!canConvert && <p className="mt-3 text-xs font-bold text-amber-800">{hasUnsavedChanges ? "احفظ تغييرات الإحالة أولًا قبل التحويل." : "لإتاحة التحويل احفظ حالة «مهتم» وقرار «مقبولة» وتأكد من وجود البريد الإلكتروني."}</p>}{conversionError && <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-800">{conversionError}</p>}</section>}

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-[#EEE7DA] px-5 py-4"><div className="flex items-center gap-2 text-xs text-slate-500"><Clock3 className="h-4 w-4" />{referral.updatedBy ? <span>آخر تعديل: {referral.updatedBy.name || referral.updatedBy.email} · <DateText value={referral.updatedAt} withTime /></span> : <span>لم يُسجّل تعديل إداري بعد</span>}</div><div className="flex flex-wrap items-center gap-3">{hasAnyDraft && <p role="status" className="rounded-lg bg-amber-50 p-2 text-sm font-bold text-amber-800">تعديلات غير محفوظة</p>}<button type="button" disabled={!hasUnsavedChanges || editingLocked || revisionConflict} onClick={() => void saveChanges()} className="rounded-xl bg-[#111827] px-6 py-3 font-black text-white transition hover:bg-[#1F2937] disabled:cursor-not-allowed disabled:opacity-50">{busy ? "جارٍ الحفظ..." : referral.convertedClient ? "حفظ التعديلات الإدارية" : "حفظ التغييرات"}</button></div></footer>
    </article>
  );
});

const ReferralSummary = memo(function ReferralSummary({ referral, onExpand, dirty, loading = false }: { referral: SummaryRow; onExpand: (id: string) => void; dirty: boolean; loading?: boolean }) {
    const clientName = referral.convertedClient?.name || referral.name || referral.convertedClient?.email || "دون اسم";
    const decision = referral.adminDecision || "PENDING_REVIEW";
    return <article className="rounded-2xl border border-[#E2DACB] bg-white p-5 shadow-sm"><div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center"><div className="grid flex-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"><SummaryFact label="اسم العميل" value={clientName} /><SummaryFact label="حالة الإحالة" value={<span className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${statusColors[referral.status]}`}>{referralLabels[referral.status]}</span>} /><SummaryFact label="نتيجة القرار" value={decisionLabels[decision]} /><SummaryFact label="آخر تحديث" value={<DateText value={referral.updatedAt} withTime />} /></div>{dirty && <span role="status" className="rounded-lg bg-amber-50 p-2 text-sm font-bold text-amber-800">تعديلات غير محفوظة</span>}<button type="button" aria-expanded="false" disabled={loading} aria-busy={loading} onClick={() => onExpand(referral.id)} className="flex shrink-0 items-center justify-center gap-2 rounded-xl border border-[#B89A5A] bg-[#FCFAF6] px-5 py-3 font-black text-[#9A7D43] transition hover:bg-[#F7F3EB]">عرض التفاصيل<ChevronDown className="h-4 w-4" /></button></div></article>;
});

function SectionTitle({ icon: Icon, title, subtitle }: { icon: typeof UserRound; title: string; subtitle: string }) { return <div className="flex items-start gap-3"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white shadow-sm"><Icon className="h-5 w-5" /></span><div><h3 className="font-black">{title}</h3><p className="mt-1 text-xs text-slate-500">{subtitle}</p></div></div>; }
function SummaryFact({ label, value }: { label: string; value: ReactNode }) { return <div className="min-w-0"><p className="text-xs font-bold text-slate-500">{label}</p><div className="mt-2 truncate font-black text-[#111827]">{value}</div></div>; }

const errorLabels: Record<string, string> = {
  INVALID: "حالة الإحالة غير صالحة.",
  INVALID_DECISION: "قرار الإدارة غير صالح.",
  INVALID_COMMISSION: "قيمة العمولة أو نسبتها غير صالحة.",
  INVALID_CURRENCY: "عملة العمولة غير صالحة.",
  INVALID_COMMISSION_STATUS: "حالة العمولة غير صالحة.",
  REFERRAL_NOT_APPROVED: "يجب قبول الإحالة أو تحويلها إلى عميل قبل إدخال العمولة.",
  CONFLICTING_STATUSES: "لا يمكن أن تكون الإحالة مرفوضة أو ملغاة والعمولة مستحقة.",
  FINANCIAL_CONDITION_NOT_MET: "لا يمكن استحقاق العمولة قبل تسجيل دفعة عميل مرتبطة بالمشروع.",
  COMMISSION_AMOUNT_REQUIRED: "أدخل مبلغ العمولة قبل اعتماد هذه الحالة.",
  COMMISSION_RATE_REQUIRED: "أدخل نسبة العمولة الصحيحة.",
  COMMISSION_NOT_DUE: "حوّل العمولة إلى مستحقة واحفظها قبل تسجيلها كمدفوعة.",
  NOT_FOUND: "الإحالة غير موجودة.",
};