"use client";

import { confirmDashboardAction } from "@/lib/dashboard-confirmation";

import { PhoneInput } from "@/components/ui/phone-input";

import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
type AmbassadorOption = { id: string; user: { name: string | null; email: string } };

const referralLabels: Record<ReferralStatus, string> = {
  NEW: "جديدة",
  CONTACTED: "تم التواصل",
  INTERESTED: "مهتم",
  AWAITING_RESPONSE: "بانتظار الرد",
  NOT_INTERESTED: "غير مهتم",
  CONVERTED: "تحولت إلى عميل",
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
  const { tr } = useDashboardI18n();
  const [items, setItems] = useState<Referral[]>([]);
  const [ambassadors, setAmbassadors] = useState<AmbassadorOption[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const savingIds = useRef(new Set<string>());
  const dirtyIds = useRef(new Set<string>());
  const markDirty = useCallback((id: string, dirty: boolean) => {
    if (dirty) dirtyIds.current.add(id);
    else dirtyIds.current.delete(id);
  }, []);
  function canChangeFilters() {
    if (savingIds.current.size) return false;
    return !dirtyIds.current.size || window.confirm(tr("توجد تعديلات غير محفوظة قد تفقد عند تغيير الفلاتر. هل تريد المتابعة؟"));
  }
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const latestRequest = useRef<AbortController | null>(null);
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

  async function load(filters: ReferralFilters, syncUrl = false) {
    latestRequest.current?.abort();
    const controller = new AbortController();
    latestRequest.current = controller;
    const { signal } = controller;
    setLoading(true);
    try {
      const response = await fetch(`/api/admin/referrals?${filterQuery(filters)}`, { cache: "no-store", signal });
      const payload = await response.json();
      signal.throwIfAborted();
      if (!response.ok) throw new Error(dashboardErrorMessage(payload.error, "تعذر تحميل الإحالات"));
      if (syncUrl) syncSource(filters.source);
      setItems(payload.referrals || []);
      setAmbassadors(payload.ambassadors || []);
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

  async function saveReferral(referral: Referral, values: ReferralDraft) {
    if (savingIds.current.has(referral.id)) return false;
    savingIds.current.add(referral.id);
    setBusyIds(new Set(savingIds.current));
    latestRequest.current?.abort();
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/referrals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: referral.id, ...values }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(errorLabels[payload.error] || dashboardErrorMessage(payload.error, "تعذر حفظ الإحالة"));
      setItems((current) => current.map((item) => item.id === referral.id ? payload.referral : item));
      setMessage(`تم حفظ إحالة «${referral.name || "دون اسم"}» بنجاح.`);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "تعذر حفظ الإحالة");
      return false;
    } finally {
      savingIds.current.delete(referral.id);
      setBusyIds(new Set(savingIds.current));
    }
  }

  return (
    <AdminShell active="referrals" title="إدارة الإحالات" description="مسار التواصل وقرار الإدارة والتحويل إلى عميل في شاشة واحدة واضحة.">
      {message && <p role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 font-bold text-emerald-800">{message}</p>}
      {error && <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 font-bold text-rose-800">{error}</p>}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm font-bold text-slate-600">{loading ? "جارٍ تحميل الإحالات..." : loaded ? `${items.length} إحالة ظاهرة` : "تعذر إظهار الإحالات"}</p>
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
            <button type="button" onClick={resetFilters} disabled={loading} className="rounded-xl border border-[#D8D2C4] bg-white px-5 py-3 font-bold text-slate-700 transition hover:bg-[#F7F3EB]">إعادة الضبط</button>
            <button type="submit" disabled={loading} className="rounded-xl bg-[#111827] px-5 py-3 font-bold text-white transition hover:bg-[#1F2937]">تطبيق الفلاتر</button>
          </div>
        </form>
      )}

      <div aria-busy={loading} className="mt-5 grid gap-5">
        {items.map((referral) => (
          <ReferralEditor
            key={referral.id}
            referral={referral}
            busy={busyIds.has(referral.id)}
            onDirtyChange={markDirty}
            collapsed={collapsedIds.has(referral.id)}
            onCollapse={() => setCollapsedIds((current) => new Set(current).add(referral.id))}
            onExpand={() => setCollapsedIds((current) => {
              const next = new Set(current);
              next.delete(referral.id);
              return next;
            })}
            onSave={saveReferral}
          />
        ))}
        {loaded && !loading && !items.length && <p className="rounded-2xl border border-dashed border-[#D8D2C4] bg-white p-10 text-center text-slate-500">لا توجد إحالات مطابقة.</p>}
      </div>
    </AdminShell>
  );
}

type ReferralDraft = {
  status: ReferralStatus;
  adminDecision: ReferralDecision;
  adminNotes: string;
  commissionType: CommissionType | null;
  commissionAmount: string | null;
  commissionRate: string | null;
  commissionCurrency: string;
  commissionStatus: CommissionStatus;
};

function ReferralEditor({ referral, busy, collapsed, onCollapse, onExpand, onSave, onDirtyChange }: { referral: Referral; busy: boolean; collapsed: boolean; onCollapse: () => void; onExpand: () => void; onSave: (referral: Referral, values: ReferralDraft) => Promise<boolean>; onDirtyChange: (id: string, dirty: boolean) => void; }) {
  const [conversionBusy, setConversionBusy] = useState(false);
  const [conversionSucceeded, setConversionSucceeded] = useState(false);
  const [conversionError, setConversionError] = useState("");
  const [sendInvite, setSendInvite] = useState(false);
  const conversionInFlight = useRef(false);
  const saveInFlight = useRef(false);
  const conversionForm = useRef<HTMLFormElement>(null);
  const initialDraft = useMemo<ReferralDraft>(() => ({
    status: referral.status,
    adminDecision: referral.adminDecision || "PENDING_REVIEW",
    adminNotes: referral.adminNotes || "",
    commissionType: referral.commissionType,
    commissionAmount: referral.commissionAmount,
    commissionRate: referral.commissionRate,
    commissionCurrency: referral.commissionCurrency || referral.clientProject?.currency || "USD",
    commissionStatus: referral.commissionStatus,
  }), [referral]);
  const [draftOverride, setDraftOverride] = useState<ReferralDraft | null>(null);
  const draft = draftOverride ?? initialDraft;
  const hasUnsavedChanges = useMemo(() => JSON.stringify(draft) !== JSON.stringify(initialDraft), [draft, initialDraft]);
  const editingLocked = busy || conversionBusy || conversionSucceeded;
  function setDraft(update: (current: ReferralDraft) => ReferralDraft) {
    if (saveInFlight.current || conversionInFlight.current || editingLocked) return;
    setDraftOverride((current) => {
      const next = update(current ?? initialDraft);
      return JSON.stringify(next) === JSON.stringify(initialDraft) ? null : next;
    });
  }
  useEffect(() => {
    onDirtyChange(referral.id, hasUnsavedChanges);
    if (!hasUnsavedChanges) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      onDirtyChange(referral.id, false);
    };
  }, [hasUnsavedChanges, onDirtyChange, referral.id]);

  async function saveChanges() {
    if (!hasUnsavedChanges || editingLocked || saveInFlight.current || conversionInFlight.current) return;
    saveInFlight.current = true;
    try {
      if (await onSave(referral, draft)) setDraftOverride(null);
    } finally {
      saveInFlight.current = false;
    }
  }
  const owner = referral.ambassador?.user || referral.partner?.user;
  const contactLooksLikePhone = useMemo(() => /^[+\d][\d\s().-]{7,}$/.test((referral.contactMethod || "").trim()), [referral.contactMethod]);
  const conversionPhone = referral.phone || (contactLooksLikePhone ? referral.contactMethod || "" : "");
  const canConvert = referral.status === "INTERESTED" && referral.adminDecision === "ACCEPTED" && Boolean(referral.email) && !referral.convertedClient && !hasUnsavedChanges;

  function changeDecision(value: ReferralDecision) {
    setDraft((current) => ({ ...current, adminDecision: value, ...(["REJECTED", "CANCELLED"].includes(value) ? { commissionStatus: "NOT_ELIGIBLE" as const, commissionType: null, commissionAmount: null, commissionRate: null } : {}) }));
  }

  async function convertToClient() {
    const formElement = conversionForm.current;
    if (!canConvert || editingLocked || conversionInFlight.current || saveInFlight.current || !formElement?.reportValidity()) return;
    conversionInFlight.current = true;
    setConversionBusy(true);
    setConversionSucceeded(false);
    setConversionError("");
    const form = new FormData(formElement);
    const payload = Object.fromEntries(form.entries());
    try {
      let response = await fetch("/api/admin/clients", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, referralId: referral.id, sendInvite }) });
      let data = await response.json();
      if (data.error === "PHONE_MATCH_REQUIRES_CONFIRMATION" && confirmDashboardAction("رقم الهاتف مستخدم في حساب آخر. هل تريد المتابعة وربط التحويل بالبريد؟")) {
        response = await fetch("/api/admin/clients", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, referralId: referral.id, sendInvite, confirmPhoneDuplicate: true }) });
        data = await response.json();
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
      setConversionBusy(false);
    }
  }

  if (collapsed) {
    const clientName = referral.convertedClient?.name || referral.name || referral.convertedClient?.email || "دون اسم";
    const decision = referral.adminDecision || "PENDING_REVIEW";
    return <article className="rounded-2xl border border-[#E2DACB] bg-white p-5 shadow-sm"><div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center"><div className="grid flex-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"><SummaryFact label="اسم العميل" value={clientName} /><SummaryFact label="حالة الإحالة" value={<span className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${statusColors[referral.status]}`}>{referralLabels[referral.status]}</span>} /><SummaryFact label="نتيجة القرار" value={decisionLabels[decision]} /><SummaryFact label="آخر تحديث" value={<DateText value={referral.updatedAt} withTime />} /></div>{hasUnsavedChanges && <span role="status" className="rounded-lg bg-amber-50 p-2 text-sm font-bold text-amber-800">تعديلات غير محفوظة</span>}<button type="button" aria-expanded="false" onClick={onExpand} className="flex shrink-0 items-center justify-center gap-2 rounded-xl border border-[#B89A5A] bg-[#FCFAF6] px-5 py-3 font-black text-[#9A7D43] transition hover:bg-[#F7F3EB]">عرض التفاصيل<ChevronDown className="h-4 w-4" /></button></div></article>;
  }

  return (
    <article className="overflow-hidden rounded-2xl border border-[#E2DACB] bg-white shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[#EEE7DA] bg-[#FCFAF6] p-5">
        <div><div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-black">{referral.name || "دون اسم"}</h2><span className={`rounded-full px-3 py-1 text-xs font-bold ${statusColors[draft.status]}`}>{referralLabels[draft.status]}</span></div><p className="mt-2 text-sm text-slate-600">{referral.email || "—"}{referral.phone ? ` · ${referral.phone}` : ""}</p></div>
        <div className="flex items-start gap-3"><div className="grid gap-1 text-xs text-slate-500 sm:text-left"><span>{sourceLabels[referral.source || ""] || "إحالة مباشرة"} · {referral.contactMethod || "وسيلة التواصل غير محددة"}</span><span>{owner ? `عن طريق ${owner.name || owner.email}` : "دون مسوّق مرتبط"} · <DateText value={referral.createdAt} /></span></div><button type="button" aria-expanded="true" onClick={onCollapse} className="flex shrink-0 items-center gap-1 rounded-lg border border-[#D8D2C4] bg-white px-3 py-2 text-xs font-black text-slate-600 hover:bg-[#F7F3EB]">طي التفاصيل<ChevronDown className="h-4 w-4 rotate-180" /></button></div>
      </header>

      {referral.convertedClient ? <section className="m-5 rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><h3 className="font-black text-emerald-900">بيانات العميل</h3><p className="mt-2 text-sm text-emerald-800">تم التحويل وربط الإحالة بالعميل {referral.convertedClient.name || referral.convertedClient.email}.</p></section> : <form ref={conversionForm} onSubmit={(event) => event.preventDefault()} className="m-5 grid gap-3 rounded-2xl border border-[#D8D2C4] bg-[#FCFAF6] p-4 md:grid-cols-2"><div className="md:col-span-2"><h3 className="font-black">بيانات العميل</h3><p className="mt-1 text-sm text-slate-600">البيانات من الإحالة مباشرة. راجعها وعدّلها فقط إذا لزم الأمر.</p></div><label className="grid gap-1 text-sm font-bold">الاسم<input name="name" required defaultValue={referral.name || ""} className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal" /></label><label className="grid gap-1 text-sm font-bold">البريد<input name="email" type="email" required defaultValue={referral.email || ""} className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal" /></label><label className="grid gap-1 text-sm font-bold">الهاتف<PhoneInput name="phone" previousValue="" defaultValue={conversionPhone} className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal" /></label><label className="grid gap-1 text-sm font-bold">الشركة<input name="company" defaultValue={referral.company || ""} className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal" /></label>{!contactLooksLikePhone && referral.contactMethod && <div className="md:col-span-2 rounded-xl border border-[#E5DED0] bg-white p-3 text-sm"><span className="font-bold">وسيلة التواصل الأصلية: </span><span>{referral.contactMethod}</span></div>}<label className="grid gap-1 text-sm font-bold">اللغة<select name="preferredLanguage" defaultValue="ar" className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal"><option value="ar">العربية</option><option value="en">English</option></select></label><label className="grid gap-1 text-sm font-bold">ملاحظات العميل / الاحتياج<textarea name="internalNotes" defaultValue={referral.notes || ""} className="rounded-xl border border-[#D8D2C4] bg-white p-3 font-normal" /></label></form>}

      <div className="grid gap-5 p-5 pt-0 xl:grid-cols-2">
        <section className="rounded-2xl border border-sky-100 bg-sky-50/40 p-4"><SectionTitle icon={MessageSquareText} title="حالة التواصل" subtitle="ما المرحلة الحالية مع العميل؟" /><label className="mt-4 grid gap-2 text-sm font-bold">حالة الإحالة<select disabled={editingLocked || Boolean(referral.convertedClient)} value={draft.status} onChange={(event) => setDraft((current) => ({ ...current, status: event.target.value as ReferralStatus }))} className="rounded-xl border border-sky-200 bg-white p-3 font-normal disabled:opacity-60">{(Object.keys(referralLabels) as ReferralStatus[]).filter((status) => status !== "CONVERTED" || Boolean(referral.convertedClient)).map((status) => <option key={status} value={status}>{referralLabels[status]}</option>)}</select></label>{referral.sourcePath && <p className="mt-4 text-xs leading-6 text-slate-500">مسار المصدر: <span dir="ltr">{referral.sourcePath}</span></p>}</section>
        <section className="rounded-2xl border border-amber-100 bg-amber-50/40 p-4"><SectionTitle icon={BadgeCheck} title="قرار الإدارة" subtitle="قرار مستقل عن مسار التواصل." /><label className="mt-4 grid gap-2 text-sm font-bold">القرار<select disabled={editingLocked} value={draft.adminDecision} onChange={(event) => changeDecision(event.target.value as ReferralDecision)} className="rounded-xl border border-amber-200 bg-white p-3 font-normal">{(Object.keys(decisionLabels) as ReferralDecision[]).filter((decision) => decision !== "CONVERTED_TO_CLIENT" || Boolean(referral.convertedClient)).map((decision) => <option key={decision} value={decision}>{decisionLabels[decision]}</option>)}</select></label><label className="mt-3 grid gap-2 text-sm font-bold">ملاحظات الإدارة<textarea disabled={editingLocked} value={draft.adminNotes} onChange={(event) => setDraft((current) => ({ ...current, adminNotes: event.target.value }))} rows={4} placeholder="تفاصيل التواصل أو سبب القرار عند الحاجة" className="resize-y rounded-xl border border-amber-200 bg-white p-3 font-normal" /></label></section>
      </div>

      {referral.notes && <section className="mx-5 mb-5 rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4"><SectionTitle icon={MessageSquareText} title="تفاصيل الطلب" subtitle="المعلومات التي قدّمها العميل أو ولّدها مسار المصدر." /><p className="mt-4 whitespace-pre-wrap break-words rounded-xl bg-white p-4 text-sm leading-7 text-slate-700">{referral.notes}</p></section>}

      {!referral.convertedClient && <section className="mx-5 mb-5 rounded-2xl border border-[#D8D2C4] bg-[#FCFAF6] p-4"><div className="flex flex-wrap items-center justify-between gap-4"><label className="flex items-center gap-2 rounded-xl border border-[#B89A5A] bg-[#FFF8E8] px-4 py-3 text-sm font-black text-[#7A5E27] shadow-sm"><input type="checkbox" checked={sendInvite} disabled={editingLocked} onChange={(event) => setSendInvite(event.target.checked)} />إرسال دعوة الدخول عند التحويل (اختياري)</label><button type="button" onClick={() => void convertToClient()} disabled={!canConvert || editingLocked} className="rounded-xl bg-[#B89A5A] px-6 py-3 font-black text-[#111827] transition hover:bg-[#C6AA69] disabled:cursor-not-allowed disabled:opacity-50">{conversionBusy ? "جارٍ التحويل..." : conversionSucceeded ? "تم التحويل ✓" : "تحويل إلى عميل"}</button></div>{!canConvert && <p className="mt-3 text-xs font-bold text-amber-800">{hasUnsavedChanges ? "احفظ تغييرات الإحالة أولًا قبل التحويل." : "لإتاحة التحويل احفظ حالة «مهتم» وقرار «مقبولة» وتأكد من وجود البريد الإلكتروني."}</p>}{conversionError && <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-800">{conversionError}</p>}</section>}

      <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-[#EEE7DA] px-5 py-4"><div className="flex items-center gap-2 text-xs text-slate-500"><Clock3 className="h-4 w-4" />{referral.updatedBy ? <span>آخر تعديل: {referral.updatedBy.name || referral.updatedBy.email} · <DateText value={referral.updatedAt} withTime /></span> : <span>لم يُسجّل تعديل إداري بعد</span>}</div><div className="flex flex-wrap items-center gap-3">{hasUnsavedChanges && <p role="status" className="rounded-lg bg-amber-50 p-2 text-sm font-bold text-amber-800">تعديلات غير محفوظة</p>}<button type="button" disabled={!hasUnsavedChanges || editingLocked} onClick={() => void saveChanges()} className="rounded-xl bg-[#111827] px-6 py-3 font-black text-white transition hover:bg-[#1F2937] disabled:cursor-not-allowed disabled:opacity-50">{busy ? "جارٍ الحفظ..." : referral.convertedClient ? "حفظ التعديلات الإدارية" : "حفظ التغييرات"}</button></div></footer>
    </article>
  );
}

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