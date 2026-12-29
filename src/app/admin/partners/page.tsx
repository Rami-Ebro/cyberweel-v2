"use client";

import { confirmDashboardAction } from "@/lib/dashboard-confirmation";

import { PhoneInput } from "@/components/ui/phone-input";

import Link from "next/link";
import { FormEvent, type ReactNode, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  ShieldCheck,
} from "lucide-react";
import { ProjectExecutionPlan, StagePartnerAssignmentManager } from "@/components/admin/deferred-project-panels";
import { useDashboardI18n } from "@/components/dashboard-i18n-provider";
import { AdminShell } from "@/components/admin/admin-shell";
import { useAdminShellAccess } from "@/components/admin/admin-shell-access";
import { resolveAdminDashboardSection, type AdminDashboardSection } from "@/lib/admin-dashboard-section";
import { reconcileRows } from "@/lib/project-card-batch";
import { PROJECT_PAGE_SIZE, parseProjectPage, pageWithTouched } from "@/lib/project-pagination";
import { parseProjectRevision, projectEditFields, projectEditChanges, rebaseProjectDraft, projectEditFieldLabels, type ProjectEditFields, type ProjectEditSnapshot } from "@/lib/project-edit-revision";
import { DateText } from "@/components/ui/date-text";
import { DateInput } from "@/components/ui/date-input";
import { dashboardErrorMessage, dashboardLabel } from "@/lib/dashboard-labels";

type PartnerStatus = "PENDING" | "ACTIVE" | "SUSPENDED";
type ReferralStatus = "NEW" | "CONTACTED" | "INTERESTED" | "AWAITING_RESPONSE" | "NOT_INTERESTED" | "CONVERTED";
type ApplicationStatus = "PENDING" | "ACCEPTED" | "REJECTED";
type PaymentStatus = "PENDING" | "APPROVED" | "PAID" | "CANCELLED";

type PartnerProject = {
  id: string;
  title: string;
  description: string | null;
  tasks: string[];
  deliverables: string[];
  files: string[];
  updates: string[];
  status: string;
  progress: number;
  feeAmount: string | null;
  feeCurrency: string;
  paymentStatus: PaymentStatus;
  dueAt: string | null;
  createdAt: string;
};

type ProjectPartner = {
  assignmentId: string;
  id: string;
  name: string;
  email: string;
  feeAmount: string | null;
  feeCurrency: string;
  paymentStatus: PaymentStatus;
};

type ProjectListItem = Omit<PartnerProject, "files" | "updates"> & {
  agreementDetails: string | null;
  financialPlan: string | null;
  stages: string | null;
  links: string[];
  notes: string | null;
  clientStatus: "PLANNING" | "IN_PROGRESS" | "REVIEW" | "COMPLETED" | "ON_HOLD" | "CANCELLED";
  projectCurrency: string;
  clientId: string;
  clientName: string;
  clientEmail: string;
  ambassador: { id: string; name: string; email: string } | null;
  partnerIds: string[];
  partners: ProjectPartner[];
  stageFinancialSummary?: { totalAmount: number; paidAmount: number };
  stagePartnerNames?: string[];
  updatedAt?: string;
};

type Partner = {
  id: string;
  applicationId: string | null;
  status: PartnerStatus;
  profileCompletedAt: string | null;
  specialty: string | null;
  partnerType: string | null;
  createdAt: string;
  user: { name: string | null; email: string; phone: string | null; isActive: boolean };
  assignments: PartnerProject[];
};

type ReferralOwner = { user: { name: string | null } };
type Client = { id: string; name: string | null; email: string; company: string | null };
type Referral = {
  id: string;
  name: string | null;
  status: ReferralStatus;
  source: string | null;
  createdAt: string;
  partner: ReferralOwner | null;
  ambassador: ReferralOwner | null;
};

type Application = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  age: number | null;
  educationLevel: string | null;
  educationSpecialty: string | null;
  specialty: string | null;
  market: string | null;
  details: string | null;
  status: ApplicationStatus;
  reviewState: string;
  decisionNotes: string | null;
  decidedAt: string | null;
  decidedBy: { name: string | null; email: string } | null;
  createdAt: string;
  countryRegion: string | null;
  partnerType: string | null;
  workAreas: string[];
  supportServices: string[];
  experienceLevel: string | null;
  experienceYears: number | null;
  availabilityType: string | null;
  weeklyHours: number | null;
  cooperationTypes: string[];
  paymentMethods: string[];
  otherPaymentMethod: string | null;
};

type Stats = {
  clients: number;
  projects: number;
  invoices: number;
  referrals: number;
  partners: number;
  ambassadors: number;
};

type Admin = {
  id: string;
  name: string | null;
  email: string;
  phone: string | null;
  createdAt: string;
  isOwner: boolean;
  permissions: string[];
};

type Section = AdminDashboardSection;
type DecisionResult = { ok: boolean; message: string };
type ProjectSaveResult = { ok: boolean; conflict?: boolean; project?: ProjectEditSnapshot };

function partnerOperationalStatus(partner: Partner) {
  if (partner.status === "SUSPENDED" || !partner.user.isActive) return { label: "موقوف", className: "bg-rose-100 text-rose-800" };
  if (partner.status === "PENDING") return { label: "قيد المراجعة", className: "bg-amber-100 text-amber-800" };
  if (!partner.profileCompletedAt) return { label: "غير مكتمل البيانات", className: "bg-sky-100 text-sky-800" };
  return { label: "فعال", className: "bg-emerald-100 text-emerald-800" };
}

const referralLabel: Record<ReferralStatus, string> = {
  NEW: "جديد",
  CONTACTED: "تم التواصل",
  INTERESTED: "مهتم",
  AWAITING_RESPONSE: "بانتظار الرد",
  NOT_INTERESTED: "غير مهتم",
  CONVERTED: "تحول إلى عميل",
};

const paymentLabel: Record<PaymentStatus, string> = {
  PENDING: "قيد المراجعة",
  APPROVED: "معتمد",
  PAID: "مدفوع",
  CANCELLED: "ملغى",
};

function referralOwner(item: Referral) {
  const user = item.partner?.user || item.ambassador?.user;
  return user?.name || (item.source === "AMBASSADOR" ? "سفير" : item.source === "PARTNER" ? "شريك" : "إحالة مباشرة");
}

function toList(value: FormDataEntryValue | null) {
  return String(value || "")
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export default function AdminPartnersPage() {
  const router = useRouter();
  const { lang } = useDashboardI18n();
  const shellAccess = useAdminShellAccess();
  const permissionKey = JSON.stringify([shellAccess.isOwner, ...shellAccess.permissions]);
  const query = useSearchParams();
  const requestedSection = query.get("section");
  const requestedProjectPage = query.get("page");
  const requestedProjectSearch = query.get("search");
  const loadGeneration = useRef(0);
  const loadAbort = useRef<AbortController | null>(null);
  const [section, setSection] = useState<Section>("overview");
  const [partners, setPartners] = useState<Partner[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [referrals, setReferrals] = useState<Referral[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [projectPagination, setProjectPagination] = useState({page:1,pageCount:1,total:0,pageSize:PROJECT_PAGE_SIZE});
  const [projectPaging, setProjectPaging] = useState(false);
  const [projectLoadError, setProjectLoadError] = useState("");
  const [touchedProjects, setTouchedProjects] = useState<Map<string,ProjectListItem>>(() => new Map());
  const projectRows = useRef<ProjectListItem[]>([]);
  const focusAfterPaging = useRef(false);
  useEffect(() => { if (!projectPaging && focusAfterPaging.current) { focusAfterPaging.current=false; document.getElementById("project-card-heading")?.focus(); } }, [projectPaging]);
  const markProjectTouched = useCallback((row:ProjectListItem) => setTouchedProjects(old => old.has(row.id) ? old : new Map(old).set(row.id,row)), []);
  function navigateProjects(page:number, search:string) {
    focusAfterPaging.current = true;
    const url=new URL(window.location.href);
    url.searchParams.set("section","projects");
    url.searchParams.set("page",String(page));
    if(search.trim())url.searchParams.set("search",search.trim().slice(0,200));else url.searchParams.delete("search");
    // Pass external navigation state, not Next internal __NA/_N flags. The router
    // copies its own state and updates useSearchParams for the new page/search.
    window.history.pushState(null,"",url.pathname+url.search+url.hash);
  }
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  function selectSection(nextSection: Section) {
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.searchParams.get("section") === nextSection) return;
      url.searchParams.set("section", nextSection);
      // Notify Next's URL observer, not just the native browser history.
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }

  async function load(background = false) {
    const generation = ++loadGeneration.current;
    loadAbort.current?.abort();
    const controller = new AbortController();
    loadAbort.current = controller;
    const { signal } = controller;
    const requested = new URLSearchParams(window.location.search).get("section");
    // The server-authenticated parent layout already selected these navigation
    // permissions. The API still independently re-authorizes every data request.
    const next = resolveAdminDashboardSection(requested, section, shellAccess);
    setSection(next);
    if (next !== "projects") setTouchedProjects(new Map());
    if (!background) setLoading(true);
    if (next === "projects") { setProjectPaging(true); setProjectLoadError(""); }
    const projectError = () => {
      if (next !== "projects") return;
      // Never present a previous page as the current requested page after a failure.
      // Touched editors remain mounted and hidden, including unsaved drafts.
      projectRows.current = [];
      setProjects([]);
      setProjectLoadError(lang === "ar" ? "تعذر تحميل صفحة المشاريع. أعد المحاولة." : "Unable to load the project page. Try again.");
    };
    try {
      if (next === "account") {
        const accountResponse = await fetch("/api/admin/account", { cache: "no-store", signal });
        if (generation !== loadGeneration.current) return;
        if (accountResponse.status === 401) { router.replace("/login"); return; }
        const account = await accountResponse.json();
        if (generation !== loadGeneration.current) return;
        if (!accountResponse.ok) { setMessage(account.error || "تعذر تحميل صلاحيات حساب الإدارة"); return; }
        setAdmin(account.admin);
        return;
      }
      const params = new URLSearchParams({ scope: next });
      if (next === "projects") {
        const search = new URLSearchParams(window.location.search);
        params.set("view","summary"); params.set("page",String(parseProjectPage(search.get("page")) ?? 1)); params.set("search",(search.get("search") || "").slice(0,200));
      }
      const response = await fetch(`/api/admin/partners?${params}`, { cache: "no-store", signal });
      if (generation !== loadGeneration.current) return;
      const dashboard = await response.json();
      if (generation !== loadGeneration.current) return;
      if (response.status === 401) { projectRows.current=[]; setProjects([]); setTouchedProjects(new Map()); router.replace("/login"); return; }
      if (response.status === 403 || (response.ok && dashboard.access?.[next] !== true)) {
        // A permission change can make the previously rendered layout stale.
        // Clear scoped data, then obtain a fresh authenticated layout.
        setPartners([]); setClients([]); projectRows.current = []; setProjects([]); setTouchedProjects(new Map()); setApplications([]); setReferrals([]); setStats(null);
        setMessage(dashboard.error || "تعذر تحميل لوحة الإدارة");
        router.refresh();
        return;
      }
      if (!response.ok) { setMessage(dashboard.error || "تعذر تحميل لوحة الإدارة"); projectError(); return; }
      if (next === "projects") {
        const meta = dashboard.pagination;
        if (!meta || !Number.isSafeInteger(meta.page) || !Number.isSafeInteger(meta.pageCount) || !Number.isSafeInteger(meta.total) ||
            meta.page < 1 || meta.page > meta.pageCount || meta.total < 0 || meta.pageSize !== PROJECT_PAGE_SIZE ||
            !Array.isArray(dashboard.projects) || dashboard.projects.length > PROJECT_PAGE_SIZE) {
          projectError();
          return;
        }
      }
      setPartners(previous => reconcileRows(previous, dashboard.partners || []));
      setClients(dashboard.clients || []);
      const previousProjects = projectRows.current;
      const nextProjects = reconcileRows(previousProjects, dashboard.projects || []);
      projectRows.current = nextProjects;
      if (next === "projects") {
        setProjectPagination(dashboard.pagination);
        setTouchedProjects(old => { let result=old; for(const row of nextProjects)if(old.has(row.id)&&old.get(row.id)!==row){if(result===old)result=new Map(old);result.set(row.id,row);}return result; });
      } else setTouchedProjects(new Map());
      setProjects(nextProjects);
      setApplications(dashboard.applications || []);
      setReferrals(dashboard.referrals || []);
      setStats(dashboard.stats || null);
    } catch {
      if (generation === loadGeneration.current) { setMessage("تعذر الاتصال بخدمات لوحة الإدارة. أعد المحاولة."); projectError(); }
    } finally {
      if (generation === loadGeneration.current) { setLoading(false); setProjectPaging(false); }
    }
  }
  useEffect(() => {
    void Promise.resolve().then(() => load(section === "projects" && requestedSection === "projects"));
    return () => { ++loadGeneration.current; loadAbort.current?.abort(); };
    // The URL controls the section. Mutations may explicitly refresh this same section.
  }, [requestedSection, permissionKey, requestedProjectPage, requestedProjectSearch]);

  useEffect(() => {
    if (section !== "projects") return;
    const refresh = () => void load(true);
    window.addEventListener("admin-projects-refresh", refresh);
    return () => window.removeEventListener("admin-projects-refresh", refresh);
  }, [section]);

  async function decideApplication(
    id: string,
    status: "ACCEPTED" | "REJECTED",
    notes: string,
    password: string,
  ): Promise<DecisionResult> {
    setUpdatingId(id);
    setMessage("");
    try {
      const response = await fetch("/api/admin/partners", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entity: "application",
          id,
          status,
          notes,
          password,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const known: Record<string, string> = {
          ALREADY_DECIDED: "سبق اتخاذ قرار بشأن هذا الطلب. حدّث الصفحة.",
          EMAIL_EXISTS: "يوجد حساب مسجل بهذا البريد الإلكتروني، لذلك لم يُنشأ حساب مكرر.",
          PHONE_EXISTS: "يوجد حساب مسجل برقم الهاتف، لذلك لم يُنشأ حساب مكرر.",
        };
        const errorMessage = known[data.error] || dashboardErrorMessage(data.error, "تعذر حفظ القرار. حاول مرة أخرى.");
        setMessage(errorMessage);
        return { ok: false, message: errorMessage };
      }

      const successMessage = status === "ACCEPTED"
        ? data.invitationSent === false
          ? "تم إنشاء حساب الشريك، لكن تعذر إرسال دعوة الدخول. يمكنك إرسالها لاحقًا."
          : "تم قبول الطلب وإنشاء حساب الشريك بنجاح."
        : "تم رفض الطلب وتسجيل القرار.";
      setMessage(successMessage);
      await load();
      window.dispatchEvent(new Event("admin-notifications-refresh"));
      return { ok: true, message: successMessage };
    } catch {
      const errorMessage = "تعذر الاتصال بالخادم. لم يُحفظ القرار، حاول مرة أخرى.";
      setMessage(errorMessage);
      return { ok: false, message: errorMessage };
    } finally {
      setUpdatingId(null);
    }
  }

  async function updateApplicationReview(id: string, reviewState: "NEW" | "IN_REVIEW" | "NEEDS_INFO") {
    setUpdatingId(id);
    setMessage("");
    try {
      const response = await fetch("/api/admin/partners", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entity: "application_review", id, reviewState }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setMessage(dashboardErrorMessage(data?.error, "تعذر تحديث حالة مراجعة الطلب"));
        return false;
      }
      setApplications((items) => items.map((item) => item.id === id ? { ...item, reviewState } : item));
      setMessage(reviewState === "IN_REVIEW" ? "تم نقل الطلب إلى قيد المراجعة" : reviewState === "NEEDS_INFO" ? "تم تعليم الطلب بأنه يحتاج معلومات إضافية" : "تمت إعادة الطلب إلى حالة جديد");
      return true;
    } catch {
      setMessage("تعذر الاتصال بالخادم. لم تتغير حالة الطلب.");
      return false;
    } finally {
      setUpdatingId(null);
    }
  }

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const partnerIds = form.getAll("partnerIds").map(String).filter(Boolean);
    const clientId = String(form.get("clientId") || "");
    if (!clientId) {
      setMessage("اختر العميل صاحب المشروع.");
      return;
    }

    setUpdatingId("new-project");
    setMessage("");
    const response = await fetch("/api/admin/partners", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entity: "project",
        clientId,
        partnerIds,
        title: form.get("title"),
        description: form.get("description"),
        agreementDetails: form.get("agreementDetails"),
        financialPlan: form.get("financialPlan"),
        stages: form.get("stages"),
        links: toList(form.get("links")),
        notes: form.get("notes"),
        tasks: toList(form.get("tasks")),
        deliverables: toList(form.get("deliverables")),
        files: toList(form.get("files")),
        updates: toList(form.get("updates")),
        projectStatus: form.get("projectStatus"),
        progress: Number(form.get("progress") || 0),
        feeAmount: form.get("feeAmount"),
        feeCurrency: form.get("feeCurrency"),
        dueAt: form.get("dueAt") || null,
      }),
    });
    const data = await response.json();
    if (!response.ok) {
      setMessage(dashboardErrorMessage(data.error, "تعذر إنشاء المشروع وإسناده"));
    } else {
      formElement.reset();
      setMessage(
        data.assignments?.length
          ? `تم إنشاء مشروع العميل وإسناده إلى ${data.assignments.length} شريك بنجاح.`
          : "تم إنشاء مشروع العميل بنجاح دون إسناده إلى شريك.",
      );
      const current = new URLSearchParams(window.location.search);
      if ((parseProjectPage(current.get("page")) ?? 1) !== 1 || current.get("search")) navigateProjects(1,"");
      else await load(true);
      selectSection("projects");
    }
    setUpdatingId(null);
  }

  const savingProjects = useRef(new Set<string>());
  async function updateProject(projectId: string, expectedUpdatedAt: string, changes: Record<string, unknown>): Promise<ProjectSaveResult> {
    if (savingProjects.current.has(projectId)) return { ok: false };
    savingProjects.current.add(projectId);
    setUpdatingId(projectId);
    setMessage("");
    try {
      const response = await fetch("/api/admin/partners", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entity: "project_update", id: projectId, projectId, expectedUpdatedAt, ...changes }),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 409 && data?.error === "EDIT_CONFLICT") {
        // Do not refresh the page or retry with the new revision automatically.
        return { ok: false, conflict: true };
      }
      if (!response.ok || !parseProjectRevision(data?.project?.updatedAt)) {
        setMessage(data?.error === "INVALID_REVISION" ? (lang==="ar"?"يلزم تحميل نسخة المشروع الحالية قبل التعديل.":"Load the current project version before editing.") : dashboardErrorMessage(data?.error, "تعذر تحديث المشروع"));
        return { ok: false };
      }
      setMessage("تم تحديث المشروع وإشعار العميل بنجاح.");
      void load(true);
      return { ok: true, project: data.project };
    } catch {
      setMessage("تعذر الاتصال بالخادم. لم يُحفظ التعديل.");
      return { ok: false };
    } finally {
      savingProjects.current.delete(projectId);
      setUpdatingId(current => current === projectId ? null : current);
    }
  }

  const updateProjectRef = useRef(updateProject);
  useLayoutEffect(() => { updateProjectRef.current = updateProject; });
  const onUpdateProject = useCallback((id: string, expectedUpdatedAt: string, changes: Record<string, unknown>) => updateProjectRef.current(id, expectedUpdatedAt, changes), []);

  async function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const response = await fetch("/api/admin/account", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.get("name"),
        email: form.get("email"),
        phone: form.get("phone"),
        currentPassword: form.get("currentPassword"),
        newPassword: form.get("newPassword"),
      }),
    });
    const data = await response.json();
    if (!response.ok) {
      setMessage(dashboardErrorMessage(data.error, "تعذر حفظ الحساب"));
      return;
    }
    if (data.reauthenticate) { router.replace("/login"); router.refresh(); return; }
    setAdmin(data.admin);
    setMessage("تم حفظ بيانات حساب الإدارة بنجاح");
    const current = formElement.elements.namedItem("currentPassword") as HTMLInputElement | null;
    const next = formElement.elements.namedItem("newPassword") as HTMLInputElement | null;
    if (current) current.value = "";
    if (next) next.value = "";
    setShowCurrentPassword(false);
    setShowNewPassword(false);
  }

  const latestReferrals = useMemo(() => referrals.slice(0, 8), [referrals]);
  const pendingApplications = useMemo(
    () => applications.filter((application) => application.status === "PENDING"),
    [applications],
  );
  const decidedApplications = useMemo(() => applications.filter((application) => application.status !== "PENDING"), [applications]);

  const canSeeReferrals = shellAccess.isOwner || shellAccess.permissions.includes("referrals");

  const shellTitle = section === "overview"
    ? `مرحبًا ${admin?.name || shellAccess.name || "بك"}`
    : section === "projects"
      ? "إدارة المشاريع"
      : section === "partners"
        ? "إدارة الشركاء"
        : "حساب الإدارة";
  const shellDescription = section === "overview"
    ? "ملخص تشغيلي موحد للعملاء والمشاريع والإحالات والشركاء والسفراء."
    : section === "projects"
      ? "إدارة مشاريع العملاء والإسناد التشغيلي للشركاء."
      : section === "partners"
        ? "إدارة طلبات الشركاء وحساباتهم وقدراتهم التشغيلية."
        : "إدارة بيانات الدخول والملف الإداري.";

  return (
    <AdminShell active={section} eyebrow="مركز التحكم" title={shellTitle} description={shellDescription}>
      {message && (
            <p className="mt-5 rounded-xl border border-[#D8D2C4] bg-white p-4 font-bold shadow-sm">
              {message}
            </p>
          )}
          {loading && (
            <div className="mt-10 rounded-2xl bg-white p-10 text-center shadow-sm">
              جارٍ تحميل لوحة الإدارة...
            </div>
          )}

          {!loading && section === "overview" && stats && (
            <>
              <div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {[
                  {
                    label: "العملاء",
                    value: stats.clients,
                    actionLabel: "فتح إدارة العملاء",
                    action: () => router.push("/admin/clients"),
                  },
                  {
                    label: "المشاريع",
                    value: stats.projects,
                    actionLabel: "فتح إدارة المشاريع",
                    action: () => selectSection("projects"),
                  },
                  {
                    label: "الفواتير",
                    value: stats.invoices,
                    actionLabel: "فتح إدارة الفواتير",
                    action: () => router.push("/admin/invoices"),
                  },
                  {
                    label: "الإحالات",
                    value: stats.referrals,
                    actionLabel: "فتح إدارة الإحالات",
                    action: () => router.push("/admin/referrals"),
                  },
                  {
                    label: "الشركاء",
                    value: stats.partners,
                    actionLabel: "فتح إدارة الشركاء",
                    action: () => selectSection("partners"),
                  },
                  {
                    label: "السفراء",
                    value: stats.ambassadors,
                    actionLabel: "فتح إدارة السفراء",
                    action: () => router.push("/admin/ambassadors"),
                  },
                ].map(({ label, value, actionLabel, action }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={action}
                    className="group w-full cursor-pointer rounded-2xl border border-[#D8D2C4] bg-white p-5 text-right shadow-sm transition duration-200 hover:-translate-y-1 hover:border-[#B89A5A] hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B89A5A] focus-visible:ring-offset-2"
                    aria-label={actionLabel}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-sm font-bold text-slate-500 transition group-hover:text-[#9A7D43]">
                          {label}
                        </p>
                        <p className="mt-3 text-4xl font-black">{value}</p>
                      </div>
                      <span className="rounded-full bg-[#F7F3EB] px-3 py-1.5 text-xs font-black text-[#9A7D43] transition group-hover:bg-[#B89A5A] group-hover:text-[#111827]">
                        فتح
                      </span>
                    </div>
                    <p className="mt-4 text-xs font-bold text-slate-400 transition group-hover:text-[#9A7D43]">
                      {actionLabel}
                    </p>
                  </button>
                ))}
              </div>
              <section className="mt-6 rounded-2xl border border-[#D8D2C4] bg-white p-6 shadow-sm">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="text-xl font-black">أحدث الإحالات</h2>
                  {canSeeReferrals && (
                    <Link prefetch={false} href="/admin/referrals" className="font-black text-[#9A7D43]">
                      فتح إدارة الإحالات
                    </Link>
                  )}
                </div>
                <div className="mt-5 grid gap-3">
                  {!canSeeReferrals ? (
                    <p className="text-slate-500">عرض تفاصيل الإحالات يتطلب صلاحية إدارة الإحالات.</p>
                  ) : latestReferrals.length ? (
                    latestReferrals.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col justify-between gap-3 rounded-xl bg-[#F7F3EB] p-4 sm:flex-row sm:items-center"
                      >
                        <div>
                          <p className="font-black">{item.name || "دون اسم"}</p>
                          <p className="text-sm text-slate-500">عن طريق: {referralOwner(item)}</p>
                        </div>
                        <span className="w-fit rounded-full bg-white px-3 py-1 text-xs font-black text-[#9A7D43]">
                          {referralLabel[item.status]}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="text-slate-500">لا توجد إحالات.</p>
                  )}
                </div>
              </section>
            </>
          )}

          {!loading && section === "partners" && (
            <div className="mt-7 grid gap-6">
              <section className="rounded-2xl border border-[#D8D2C4] bg-white p-6 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-2xl font-black">طلبات شريك التنفيذ</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      لا يُنشأ الحساب إلا بعد قبول الطلب وتحديد كلمة مرور مؤقتة.
                    </p>
                  </div>
                  <span className="rounded-xl bg-[#F7F3EB] px-4 py-2 font-bold">
                    {pendingApplications.length} طلب معلق
                  </span>
                </div>
                <div className="mt-6 grid gap-4">
                  {pendingApplications.length ? (
                    pendingApplications.map((application) => (
                      <ApplicationCard
                        key={application.id}
                        application={application}
                        busy={updatingId === application.id}
                        decide={decideApplication}
                        updateReview={updateApplicationReview}
                      />
                    ))
                  ) : (
                    <p className="rounded-xl bg-[#F7F3EB] p-5 text-slate-500">
                      لا توجد طلبات شراكة معلقة.
                    </p>
                  )}
                </div>
              </section>

              {!!decidedApplications.length && (
                <details className="rounded-2xl border border-[#D8D2C4] bg-white shadow-sm">
                  <summary className="cursor-pointer list-none p-6 text-xl font-black">
                    سجل قرارات طلبات الشركاء ({decidedApplications.length})
                    <span className="mr-2 text-sm font-normal text-slate-500">مقبولة ومرفوضة — سجل تاريخي</span>
                  </summary>
                  <div className="grid gap-3 border-t border-[#E6E0D4] p-6">
                    {decidedApplications.map((application) => (
                      <div key={application.id} className="flex flex-wrap items-start justify-between gap-4 rounded-xl bg-[#F7F3EB] p-4">
                        <div>
                          <div className="flex items-center gap-2">
                            <strong>{application.name}</strong>
                            <span className={`rounded-full px-3 py-1 text-xs font-bold ${application.status === "ACCEPTED" ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"}`}>
                              {application.status === "ACCEPTED" ? "مقبول — تم إنشاء الحساب" : "مرفوض — لم يُنشأ حساب"}
                            </span>
                          </div>
                          <p className="mt-1 text-sm text-slate-500">{application.email}</p>
                          {application.decisionNotes && <p className="mt-2 text-sm">ملاحظات الإدارة: {application.decisionNotes}</p>}
                        </div>
                        <div className="grid justify-items-end gap-2">
                          <p className="text-xs text-slate-500">
                            {application.decidedBy ? `${application.decidedBy.name || application.decidedBy.email} · ` : ""}
                            <DateText value={application.decidedAt} fallback="" />
                          </p>
                          {partners.find((partner) => partner.applicationId === application.id) && (
                            <Link prefetch={false} href={`/admin/partners/${partners.find((partner) => partner.applicationId === application.id)!.id}`} className="inline-flex items-center gap-2 rounded-lg border border-[#111827] bg-white px-3 py-2 text-xs font-black">
                              فتح ملف الشريك <ArrowLeft className="h-4 w-4" />
                            </Link>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              )}

              <section className="overflow-hidden rounded-2xl border border-[#D8D2C4] bg-white shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 p-6">
                  <div>
                    <h2 className="text-2xl font-black">قائمة الشركاء</h2>
                    <p className="mt-1 text-sm text-slate-500">افتح ملف الشريك لإدارة بياناته وحالته والمشاريع المسندة إليه.</p>
                  </div>
                  <span className="rounded-xl bg-[#F7F3EB] px-4 py-2 font-bold">{partners.length} شريك</span>
                </div>
                {partners.length ? (
                  <div className="overflow-x-auto border-t border-[#E6E0D4]">
                    <table className="w-full min-w-[980px] text-right">
                      <thead className="bg-[#F7F3EB] text-sm text-slate-500">
                        <tr>
                          <th className="px-5 py-4">اسم الشريك</th>
                          <th className="px-5 py-4">البريد الإلكتروني</th>
                          <th className="px-5 py-4">رقم التواصل</th>
                          <th className="px-5 py-4">نوع الشريك</th>
                          <th className="px-5 py-4">تاريخ التسجيل</th>
                          <th className="px-5 py-4">الحالة</th>
                          <th className="px-5 py-4">المشاريع</th>
                        </tr>
                      </thead>
                      <tbody>
                        {partners.map((partner) => {
                          const operationalStatus = partnerOperationalStatus(partner);
                          return (
                            <tr key={partner.id} className="border-t border-[#E6E0D4] transition hover:bg-[#FCFAF6]">
                              <td className="px-5 py-4">
                                <Link prefetch={false} href={`/admin/partners/${partner.id}`} className="inline-flex items-center gap-2 font-black text-[#8A6E38] hover:underline">
                                  {partner.user.name || "دون اسم"}<ArrowLeft className="h-4 w-4" />
                                </Link>
                              </td>
                              <td className="px-5 py-4 text-sm" dir="ltr">{partner.user.email}</td>
                              <td className="px-5 py-4 text-sm" dir="ltr">{partner.user.phone || "غير محدد"}</td>
                              <td className="px-5 py-4 text-sm">{partner.partnerType || "شريك تنفيذ"}</td>
                              <td className="px-5 py-4 text-sm"><DateText value={partner.createdAt} /></td>
                              <td className="px-5 py-4"><span className={`rounded-full px-3 py-1 text-xs font-black ${operationalStatus.className}`}>{operationalStatus.label}</span></td>
                              <td className="px-5 py-4 text-sm font-bold">{partner.assignments.length}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="border-t border-[#E6E0D4] p-8 text-center text-slate-500">لا توجد حسابات شركاء حالية.</p>}
              </section>
            </div>
          )}

          {!loading && section === "projects" && (
            <div className="mt-7 grid gap-6">
              <details className="group rounded-2xl border border-[#D8D2C4] bg-white shadow-sm">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-6">
                  <div>
                    <h2 className="text-2xl font-black">إنشاء مشروع عميل</h2>
                    <p className="mt-2 text-sm text-slate-500">
                      اختر العميل أولًا، ثم اختر شريكًا واحدًا أو عدة شركاء، أو اترك المشروع دون إسناد مؤقتًا.
                    </p>
                  </div>
                  <span className="flex shrink-0 items-center gap-2 rounded-xl bg-[#F7F3EB] px-4 py-2 text-sm font-black text-[#9A7D43]">
                    فتح النموذج
                    <ChevronDown className="h-5 w-5 transition group-open:rotate-180" />
                  </span>
                </summary>
                <form onSubmit={createProject} className="grid gap-4 border-t border-[#E6E0D4] p-6 md:grid-cols-2">
                  <Field label="العميل">
                    <select name="clientId" required className="field">
                      <option value="">اختر العميل</option>
                      {clients.map((client) => (
                        <option key={client.id} value={client.id}>
                          {client.name || client.email}{client.company ? ` — ${client.company}` : ""}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <PartnerMultiSelect partners={partners} />
                  <Field label="اسم المشروع">
                    <input name="title" required className="field" />
                  </Field>
                  <Field label="حالة المشروع">
                    <select name="projectStatus" defaultValue="PLANNING" className="field">
                      <option value="PLANNING">تخطيط</option>
                      <option value="ASSIGNED">مسند</option>
                      <option value="IN_PROGRESS">قيد التنفيذ</option>
                      <option value="REVIEW">قيد المراجعة</option>
                      <option value="COMPLETED">مكتمل</option>
                      <option value="ON_HOLD">متوقف مؤقتًا</option>
                      <option value="CANCELLED">ملغى</option>
                    </select>
                  </Field>
                  <Field label="نسبة التقدم">
                    <input name="progress" type="number" min="0" max="100" defaultValue="0" className="field" />
                  </Field>
                  <Field label="موعد التسليم">
                    <DateInput name="dueAt" className="field" />
                  </Field>
                  <Field label="حالة المستحق">
                    <p className="field text-sm">بانتظار الاستحقاق. يُسجل الدفع من إسناد المرحلة بعد الاعتماد وإرفاق إثبات الدفع.</p>
                  </Field>
                  <Field label="قيمة المستحق">
                    <input name="feeAmount" type="number" min="0" step="0.01" className="field" />
                  </Field>
                  <Field label="العملة">
                    <select name="feeCurrency" defaultValue="USD" className="field">
                      {["USD", "EUR", "SYP", "TRY"].map((currency) => (
                        <option key={currency}>{currency}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="الوصف" wide>
                    <textarea name="description" rows={3} className="field" />
                  </Field>
                  <div className="rounded-xl bg-[#F7F3EB] p-4 md:col-span-2">
                    <p className="font-black">المعلومات الظاهرة للعميل</p>
                    <p className="mt-1 text-sm text-slate-500">تظهر هذه التفاصيل مباشرة داخل قسم المشاريع في حساب العميل.</p>
                  </div>
                  <Field label="تفاصيل الاتفاق ونطاق العمل" wide>
                    <textarea name="agreementDetails" rows={5} className="field" />
                  </Field>
                  <Field label="الخطة المالية" wide>
                    <textarea name="financialPlan" rows={4} className="field" />
                  </Field>
                  <Field label="مراحل المشروع" wide>
                    <textarea name="stages" rows={5} placeholder="اكتب كل مرحلة في سطر مستقل" className="field" />
                  </Field>
                  <Field label="روابط المشروع للعميل — رابط في كل سطر" wide>
                    <textarea name="links" rows={4} className="field" />
                  </Field>
                  <Field label="ملاحظات داخلية — لا تظهر للعميل" wide>
                    <textarea name="notes" rows={3} className="field" />
                  </Field>
                  <div data-project-legacy-partner-section className="rounded-xl bg-[#F7F3EB] p-4 md:col-span-2">
                    <p className="font-black">بيانات شركاء التنفيذ</p>
                    <p className="mt-1 text-sm text-slate-500">عند اختيار عدة شركاء تُنشأ لكل شريك نسخة مستقلة من المهام والتسليمات والمستحق الأولي.</p>
                  </div>
                  <Field label="المهام — مهمة في كل سطر">
                    <textarea name="tasks" rows={4} className="field" />
                  </Field>
                  <Field label="التسليمات — عنصر في كل سطر">
                    <textarea name="deliverables" rows={4} className="field" />
                  </Field>
                  <Field label="روابط الملفات — رابط في كل سطر">
                    <textarea name="files" rows={4} className="field" />
                  </Field>
                  <Field label="التحديثات الأولية — تحديث في كل سطر">
                    <textarea name="updates" rows={4} className="field" />
                  </Field>
                  <button
                    disabled={updatingId === "new-project"}
                    className="rounded-xl bg-[#111827] px-5 py-3.5 font-black text-white disabled:opacity-50 md:col-span-2"
                  >
                    {updatingId === "new-project" ? "جارٍ الإنشاء..." : "إنشاء مشروع العميل"}
                  </button>
                </form>
              </details>

              <section className="rounded-2xl border border-[#D8D2C4] bg-white p-6 shadow-sm">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 id="project-card-heading" tabIndex={-1} className="text-2xl font-black">جميع مشاريع العملاء</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      تشمل المشاريع المسندة لشريك والمشاريع التي لم تُسند بعد.
                    </p>
                  </div>
                  <span className="rounded-xl bg-[#F7F3EB] px-4 py-2 font-bold">
                    {!projectLoadError && !projectPaging ? `${projectPagination.total} مشروع` : "—"}
                  </span>
                </div>
                <form data-no-dashboard-translate className="mt-4 flex flex-wrap items-end gap-2" onSubmit={event=>{event.preventDefault();navigateProjects(1,String(new FormData(event.currentTarget).get("search")||""));}}>
                  <label className="grid gap-1 grow text-sm font-bold">{lang==="ar"?"بحث في جميع المشاريع":"Search all projects"}<input key={requestedProjectSearch||""} name="search" maxLength={200} defaultValue={requestedProjectSearch||""} className="field" /></label>
                  <button type="submit" disabled={projectPaging} className="rounded-xl border border-[#D8D2C4] px-4 py-3 font-black">{lang==="ar"?"بحث":"Search"}</button>
                  <button type="button" disabled={projectPaging} onClick={()=>navigateProjects(1,"")} className="rounded-xl border border-[#D8D2C4] px-4 py-3 font-black">{lang==="ar"?"مسح":"Clear"}</button>
                </form>
                <div id="project-card-list" aria-busy={projectPaging} className="mt-6 grid gap-4">
                  {pageWithTouched(projects,touchedProjects).map(({row:project,visible}) => (
                    <MemoProjectCard key={project.id} project={project} visible={visible && !projectPaging && !projectLoadError} markTouched={markProjectTouched} partners={partners} lang={lang} busy={updatingId === project.id} updateProject={onUpdateProject} />
                  ))}
                  {projectPaging && <p role="status" data-no-dashboard-translate>{lang==="ar"?"جارٍ تحميل المشاريع…":"Loading projects…"}</p>}
                  {projectLoadError && <div role="alert" data-no-dashboard-translate className="rounded-xl bg-rose-50 p-4 text-rose-800"><p>{projectLoadError}</p><button type="button" onClick={()=>void load(true)} className="mt-2 font-bold underline">{lang==="ar"?"أعد المحاولة":"Retry"}</button></div>}
                  {!projectPaging && !projectLoadError && !projects.length && <p className="rounded-xl bg-[#F7F3EB] p-5 text-slate-500">{lang==="ar"?"لا توجد مشاريع مطابقة.":"No matching projects."}</p>}
                </div>
                {!projectLoadError && <nav aria-label={lang==="ar"?"صفحات المشاريع":"Project pages"} className="mt-6 flex flex-wrap justify-center gap-2" data-no-dashboard-translate>
                  <button type="button" disabled={projectPaging||projectPagination.page<=1} onClick={()=>navigateProjects(projectPagination.page-1,requestedProjectSearch||"")} className="rounded-xl border border-[#D8D2C4] px-4 py-2 disabled:opacity-40">{lang==="ar"?"السابق":"Previous"}</button>
                  <form key={projectPagination.page} onSubmit={event=>{event.preventDefault();const page=Number(new FormData(event.currentTarget).get("page"));if(Number.isSafeInteger(page)&&page>=1&&page<=projectPagination.pageCount)navigateProjects(page,requestedProjectSearch||"");}} className="flex items-center gap-2">
                    <label>{lang==="ar"?"صفحة":"Page"} <input name="page" type="number" min={1} max={projectPagination.pageCount} required defaultValue={projectPagination.page} className="w-20 rounded-xl border border-[#D8D2C4] p-2" /></label>
                    <button type="submit" disabled={projectPaging} className="rounded-xl border border-[#D8D2C4] px-4 py-2">{lang==="ar"?"انتقل":"Go"}</button>
                  </form>
                  <button type="button" disabled={projectPaging||projectPagination.page>=projectPagination.pageCount} onClick={()=>navigateProjects(projectPagination.page+1,requestedProjectSearch||"")} className="rounded-xl border border-[#D8D2C4] px-4 py-2 disabled:opacity-40">{lang==="ar"?"التالي":"Next"}</button>
                  <p role="status" className="w-full text-center text-sm text-slate-500">{projectPagination.page} / {projectPagination.pageCount} · {projectPagination.total} {lang==="ar"?"مشروع":"projects"}{projectPaging ? (lang==="ar"?" · جارٍ التحميل":" · Loading"):""}</p>
                </nav>}
              </section>
            </div>
          )}

          {!loading && section === "account" && (
            <details className="group mt-7 max-w-2xl rounded-2xl border border-[#D8D2C4] bg-white shadow-sm">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-6">
              <div className="flex items-center gap-3">
                <span className="grid h-12 w-12 place-items-center rounded-xl bg-[#111827] text-white">
                  <ShieldCheck className="h-6 w-6" />
                </span>
                <div>
                  <h2 className="text-2xl font-black">حساب الإدارة</h2>
                  <p className="text-sm text-slate-500">تعديل الاسم والبريد وكلمة المرور</p>
                </div>
              </div>
              <ChevronDown className="h-5 w-5 transition group-open:rotate-180" />
              </summary>
              <form onSubmit={saveAccount} className="grid gap-4 border-t border-[#D8D2C4] p-6">
                <Field label="الاسم">
                  <input name="name" defaultValue={admin?.name || ""} className="field" />
                </Field>
                <Field label="البريد الإلكتروني">
                  <input name="email" type="email" defaultValue={admin?.email || ""} required className="field" />
                </Field>
                <Field label="رقم الهاتف">
                  <PhoneInput name="phone" defaultValue={admin?.phone || ""} className="field" />
                </Field>
                <div className="mt-3 flex items-center gap-2 font-black">
                  <KeyRound className="h-5 w-5" />
                  تغيير كلمة المرور
                </div>
                <PasswordField
                  name="currentPassword"
                  label="كلمة المرور الحالية"
                  visible={showCurrentPassword}
                  toggle={() => setShowCurrentPassword((value) => !value)}
                />
                <PasswordField
                  name="newPassword"
                  label="كلمة المرور الجديدة"
                  visible={showNewPassword}
                  toggle={() => setShowNewPassword((value) => !value)}
                  minLength={8}
                />
                <button className="mt-2 rounded-xl bg-[#111827] px-5 py-3.5 font-black text-white">
                  حفظ التعديلات
                </button>
              </form>
            </details>
          )}
      <style jsx global>{`
        .field {
          width: 100%;
          border-radius: 0.75rem;
          border: 1px solid #d8d2c4;
          padding: 0.75rem 1rem;
          background: white;
        }
      `}</style>
    </AdminShell>
  );
}

function ApplicationCard({
  application,
  busy,
  decide,
  updateReview,
}: {
  application: Application;
  busy: boolean;
  decide: (
    id: string,
    status: "ACCEPTED" | "REJECTED",
    notes: string,
    password: string,
  ) => Promise<DecisionResult>;
  updateReview: (id: string, reviewState: "NEW" | "IN_REVIEW" | "NEEDS_INFO") => Promise<boolean>;
}) {
  const [notes, setNotes] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pendingAction, setPendingAction] = useState<"ACCEPTED" | "REJECTED" | null>(null);
  const [decisionMessage, setDecisionMessage] = useState<DecisionResult | null>(null);
  const [open, setOpen] = useState(false);

  async function startReview(reviewState: "IN_REVIEW" | "NEEDS_INFO") {
    if (busy || pendingAction) return;
    const ok = await updateReview(application.id, reviewState);
    if (ok) setOpen(true);
  }

  async function acceptApplication() {
    if (busy || pendingAction) return;
    setDecisionMessage(null);
    setPendingAction("ACCEPTED");
    try {
      const result = await decide(application.id, "ACCEPTED", notes, password);
      setDecisionMessage(result);
    } finally {
      setPendingAction(null);
    }
  }

  async function rejectApplication() {
    if (busy || pendingAction) return;
    if (!notes.trim()) {
      setDecisionMessage({ ok: false, message: "اكتب سبب الرفض في ملاحظات الإدارة أولًا." });
      return;
    }
    if (!confirmDashboardAction("هل أنت متأكد من رفض طلب الشريك؟ لن يتم إنشاء حساب لهذا الطلب.")) return;
    setDecisionMessage(null);
    setPendingAction("REJECTED");
    try {
      const result = await decide(application.id, "REJECTED", notes, "");
      setDecisionMessage(result);
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <article className="rounded-2xl border border-[#D8D2C4] p-5">
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div>
          <div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-black">{application.name}</h3><span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">{application.reviewState === "NEEDS_INFO" ? "يحتاج استكمال بيانات" : application.reviewState === "IN_REVIEW" ? "قيد المراجعة" : "جديد"}</span></div>
          <p className="mt-1 text-sm text-slate-500">
            {application.email} {application.phone ? `· ${application.phone}` : ""}
          </p>
          <p className="mt-2 text-sm">{application.partnerType || "نوع الشريك غير محدد"} · {application.countryRegion || application.market || "المنطقة غير محددة"}</p>
          <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2"><p><strong>العمر:</strong> {application.age != null ? `${application.age} سنة` : "غير محدد"}</p><p><strong>التعليم:</strong> {[application.educationLevel, application.educationSpecialty].filter(Boolean).join(" · ") || "غير محدد"}</p><p><strong>المجالات:</strong> {application.workAreas.join("، ") || application.specialty || "غير محددة"}</p><p><strong>الخدمات:</strong> {application.supportServices.join("، ") || "غير محددة"}</p><p><strong>الخبرة:</strong> {[application.experienceLevel, application.experienceYears != null ? `${application.experienceYears} سنوات` : ""].filter(Boolean).join(" · ") || "غير محددة"}</p><p><strong>التفرغ:</strong> {application.availabilityType === "FULL_TIME" ? "كامل" : application.availabilityType === "PART_TIME" ? `جزئي${application.weeklyHours ? ` · ${application.weeklyHours} ساعة` : ""}` : "غير محدد"}</p><p><strong>التعاون:</strong> {application.cooperationTypes.join("، ") || "غير محدد"}</p><p><strong>الدفع:</strong> {[...application.paymentMethods, application.otherPaymentMethod].filter(Boolean).join("، ") || "غير محدد"}</p></div>
          {application.details && <p className="mt-3 rounded-xl bg-[#F7F3EB] p-4">{application.details}</p>}
          <p className="mt-2 text-xs text-slate-400">تاريخ الطلب: <DateText value={application.createdAt} /></p>
        </div>
        <div className="grid content-start gap-3">
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => void startReview("IN_REVIEW")} className="rounded-xl bg-[#111827] px-3 py-2 text-sm font-black text-white disabled:opacity-40">مراجعة الطلب</button>
            <button type="button" disabled={busy} onClick={() => void startReview("NEEDS_INFO")} className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-black text-amber-800 disabled:opacity-40">يحتاج معلومات</button>
          </div>
          <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="group rounded-xl border border-[#D8D2C4] bg-[#F7F3EB]">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 font-black text-[#9A7D43]">فتح الطلب واتخاذ القرار<ChevronDown className="h-5 w-5 transition group-open:rotate-180" /></summary>
        <div className="grid gap-3 border-t border-[#D8D2C4] p-4">
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={2}
            placeholder="ملاحظات الإدارة (اختيارية عند القبول، مطلوبة عند الرفض)"
            className="field"
          />
          <div className="relative">
            <input
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              type={showPassword ? "text" : "password"}
              minLength={10}
              autoComplete="new-password"
              placeholder="كلمة مرور مؤقتة (10 أحرف على الأقل)"
              className="field pl-12"
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
              className="absolute left-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-500 hover:bg-slate-100"
            >
              {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </div>
          {password.length > 0 && password.length < 10 && (
            <p className="text-xs font-bold text-amber-700">أدخل 10 أحرف على الأقل لتفعيل القبول.</p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy || pendingAction !== null || password.length < 10}
              onClick={() => void acceptApplication()}
              className="rounded-xl bg-emerald-600 px-4 py-3 font-black text-white disabled:opacity-40"
            >
              {pendingAction === "ACCEPTED" ? "جارٍ إنشاء الحساب…" : "قبول وإنشاء الحساب"}
            </button>
            <button
              type="button"
              disabled={busy || pendingAction !== null}
              onClick={() => void rejectApplication()}
              className="rounded-xl bg-red-600 px-4 py-3 font-black text-white disabled:opacity-40"
            >
              {pendingAction === "REJECTED" ? "جارٍ رفض الطلب…" : "رفض الطلب"}
            </button>
          </div>
          {!notes.trim() && (
            <p className="text-xs font-bold text-rose-700">اكتب سبب الرفض في «ملاحظات الإدارة» لتفعيل زر الرفض.</p>
          )}
          {decisionMessage && (
            <p
              role="status"
              className={`rounded-xl px-4 py-3 text-sm font-bold ${
                decisionMessage.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"
              }`}
            >
              {decisionMessage.message}
            </p>
          )}
        </div>
          </details>
        </div>
      </div>
    </article>
  );
}

type ProjectDetails = ProjectEditSnapshot & Pick<ProjectListItem, "financialPlan" | "stages" | "partnerIds">;
type ProjectEditor = { expectedUpdatedAt: string; original: ProjectEditFields; draft: ProjectEditFields };
const MemoProjectCard = memo(function ProjectCard({project, visible, markTouched, partners, lang, busy, updateProject}: {
  project: ProjectListItem; visible:boolean; markTouched:(row:ProjectListItem)=>void; partners: Partner[]; lang: "ar" | "en"; busy: boolean; updateProject: (id: string, expectedUpdatedAt: string, changes: Record<string, unknown>) => Promise<ProjectSaveResult>;
}) {
  const [editOpened, setEditOpened] = useState(false);
  const [details, setDetails] = useState<ProjectDetails | null>(null);
  const [editor, setEditor] = useState<ProjectEditor | null>(null);
  const [editConflict, setEditConflict] = useState(false);
  const conflictRef = useRef(false);
  const [reviewReady, setReviewReady] = useState(false);
  const [partnerAdds, setPartnerAdds] = useState<string[]>([]);
  const pendingPartnerAdds = useRef<string[]>([]);
  const [oldConflicts, setOldConflicts] = useState<Partial<ProjectEditFields>>({});
  const [localBusy, setLocalBusy] = useState(false);
  const submitting = useRef(false);
  const detailRef = useRef<ProjectDetails | null>(null);
  const pending = useRef<Promise<void> | null>(null);
  const controller = useRef<AbortController | null>(null);
  const [detailError, setDetailError] = useState(false);
  useEffect(() => () => { controller.current?.abort(); }, []);
  const revision = useRef(0);
  const cachedRevision = useRef(-1);
  const loadDetails = useCallback((force = false): Promise<void> => {
    if (pending.current) return pending.current;
    if (detailRef.current && !force && cachedRevision.current === revision.current) return Promise.resolve();
    const request = new AbortController();
    controller.current = request;
    setDetailError(false);
    const result = (async () => {
      // An updated summary can arrive while the detail request is in flight.
      // Never commit that outdated payload; revalidate within the shared promise.
      for (;;) {
        const requestedRevision = revision.current;
        const response = await fetch(`/api/admin/partners?scope=projects&view=detail&projectId=${encodeURIComponent(project.id)}`, {cache:"no-store",signal:request.signal});
        if (request.signal.aborted) throw new Error("detail");
        if (response.status === 401 || response.status === 403) { detailRef.current = null; setDetails(null); setEditor(null); setOldConflicts({}); window.dispatchEvent(new Event("admin-projects-refresh")); }
        if (!response.ok) throw new Error("detail");
        const payload = await response.json();
        if (request.signal.aborted || payload.project?.id !== project.id || !parseProjectRevision(payload.project.updatedAt)) throw new Error("detail");
        if (requestedRevision !== revision.current) continue;
        detailRef.current = payload.project;
        cachedRevision.current = requestedRevision;
        setDetails(payload.project);
        setEditor(current => {
          // Refresh display details, but never promote a changed draft to a newer revision.
          if (current && (conflictRef.current || pendingPartnerAdds.current.length || Object.keys(projectEditChanges(current.original, current.draft)).length)) return current;
          const original = projectEditFields(payload.project);
          return { expectedUpdatedAt: payload.project.updatedAt, original, draft: original };
        });
        return;
      }
    })().catch(error => { if (!request.signal.aborted) setDetailError(true); throw error; })
      .finally(() => { if (pending.current===result) pending.current=null; });
    pending.current = result;
    return result;
  }, [project.id]);
  const lastRevision = useRef(project.updatedAt);
  useLayoutEffect(() => {
    if (lastRevision.current === project.updatedAt) return;
    lastRevision.current = project.updatedAt;
    revision.current += 1;
    const active = pending.current;
    if (active) {
      // Covers a revision committed after the async loop's final check but
      // before its promise settles, without duplicating in-flight requests.
      void active.then(() => {
        if (cachedRevision.current !== revision.current && !controller.current?.signal.aborted) return loadDetails(true);
      }).catch(() => null);
    } else if (detailRef.current) {
      void loadDetails(true).catch(() => null);
    }
  }, [project.updatedAt, loadDetails]);
  function changeField<K extends keyof ProjectEditFields>(key: K, value: ProjectEditFields[K]) {
    setEditor(current => current ? { ...current, draft: { ...current.draft, [key]: value } } : current);
  }
  const detailChanged = Boolean(editor && details?.updatedAt !== editor.expectedUpdatedAt);
  const summaryAhead = Boolean(editor && project.updatedAt && Date.parse(project.updatedAt) > Date.parse(editor.expectedUpdatedAt));
  const stale = detailChanged || summaryAhead;
  const reviewable = Boolean(editor && details && (detailChanged || reviewReady) && (!summaryAhead || Date.parse(details.updatedAt) >= Date.parse(project.updatedAt!)));
  function changePartnerAdd(id:string,checked:boolean) {
    const next=checked ? [...new Set([...pendingPartnerAdds.current,id])] : pendingPartnerAdds.current.filter(value=>value!==id);
    pendingPartnerAdds.current=next;
    setPartnerAdds(next);
  }
  async function fetchLatestForReview() {
    try { await loadDetails(true); setReviewReady(true); } catch { setReviewReady(false); }
  }
  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || stale || editConflict || submitting.current) return;
    const changes: Record<string, unknown> = projectEditChanges(editor.original, editor.draft);
    const additions = partnerAdds.filter(id=>id && !details?.partnerIds.includes(id));
    if (additions.length) changes.partnerIds = additions;
    if (!Object.keys(changes).length) return;
    submitting.current = true;
    setLocalBusy(true);
    try {
      const result = await updateProject(project.id, editor.expectedUpdatedAt, changes);
      if (result.conflict) {
        conflictRef.current=true;
        setEditConflict(true);
        setReviewReady(false);
        revision.current += 1;
        void fetchLatestForReview();
      }
      if (result.ok && result.project) {
        const saved = result.project;
        const original = projectEditFields(saved);
        setEditor({ expectedUpdatedAt: saved.updatedAt, original, draft: original });
        setEditConflict(false);
        conflictRef.current=false;
        setReviewReady(false);
        pendingPartnerAdds.current=[];
        setPartnerAdds([]);
        // Hold the exact saved revision until the fresh detail response arrives.
        setDetails(current => current ? { ...current, ...saved } : current);
      }
    } finally {
      submitting.current = false;
      setLocalBusy(false);
    }
  }
  function reviewLatest() {
    if (!editor || !details || !reviewable || submitting.current) return;
    const original = projectEditFields(details);
    const { merged, conflicts } = rebaseProjectDraft(editor.original, editor.draft, original);
    // Conflicting text stays available below; only non-overlapping edits carry forward.
    setOldConflicts(current => ({ ...current, ...conflicts }));
    setEditor({ expectedUpdatedAt: details.updatedAt, original, draft: merged });
    const additions = pendingPartnerAdds.current.filter(id=>!details.partnerIds.includes(id));
    pendingPartnerAdds.current=additions;
    setPartnerAdds(additions);
    conflictRef.current=false;
    setReviewReady(false);
    setEditConflict(false);
  }
  return (
<article hidden={!visible} id={`project-card-${project.id}`} tabIndex={-1} data-project-card-id={project.id} className="rounded-2xl border border-[#D8D2C4] p-5">
                        <div className="flex flex-col justify-between gap-4 lg:flex-row">
                          <div>
                            <h3 data-no-dashboard-translate className="text-lg font-black">{project.title}</h3>
                            <p className="mt-1 text-sm text-slate-500">
                              العميل: {project.clientName} · {project.clientEmail}
                            </p>
                            <p className="mt-1 text-sm text-slate-500">
                              السفير: {project.ambassador ? <>{project.ambassador.name} · {project.ambassador.email}</> : "غير مرتبط بسفير"}
                            </p>
                            <p data-project-partner-summary className="mt-1 text-sm text-slate-500">
                              {(project.stagePartnerNames?.length || project.partners.length)
                                ? <>الشركاء: {(project.stagePartnerNames?.length ? project.stagePartnerNames : project.partners.map((partner) => partner.name)).join("، ")}</>
                                : "الشركاء: غير مسند"}
                            </p>
                            {project.description && <p className="mt-3">{project.description}</p>}
                            <details data-project-edit onToggle={(event) => {
                              if (event.currentTarget.open) { markTouched(project); setEditOpened(true); void loadDetails().catch(() => null); }
                            }} className="mt-4 rounded-xl border border-[#D8D2C4] bg-[#F7F3EB] open:p-4">
                              <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-2 text-sm font-black text-[#9A7D43]">
                                <Pencil className="h-4 w-4" />
                                تعديل المشروع هنا
                              </summary>
                              {editOpened && !details && <div className="mt-4" role="status" data-no-dashboard-translate>
                                {detailError ? <button type="button" onClick={() => void loadDetails().catch(() => null)}>{lang === "ar" ? "تعذر تحميل التفاصيل. أعد المحاولة" : "Unable to load details. Retry"}</button> : lang === "ar" ? "جارٍ تحميل التفاصيل…" : "Loading details…"}
                              </div>}
                              {editOpened && details && editor && <form onSubmit={submitEdit} inert={localBusy || busy} aria-busy={localBusy || busy} className="mt-4 grid gap-4 md:grid-cols-2">
                                {(stale || editConflict) && <div role="alert" data-project-edit-conflict data-no-dashboard-translate className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 md:col-span-2">
                                  <p>{lang==="ar"?"عُدِّل المشروع من جهة أخرى. لم تُحفظ مسودتك، ولا تزال حقولها محفوظة. راجع أحدث البيانات قبل المتابعة.":"This project was changed elsewhere. Your draft was not saved and remains intact. Review the latest data before continuing."}</p>
                                  <button type="button" disabled={localBusy} className="mt-2 font-bold underline" onClick={()=>void fetchLatestForReview()}>{lang==="ar"?"جلب أحدث البيانات":"Fetch latest data"}</button>
                                  {reviewable && <button type="button" data-project-rebase disabled={localBusy} onClick={reviewLatest} className="ms-4 mt-2 font-bold underline">{lang==="ar"?"مراجعة النسخة الجديدة والإبقاء على التغييرات غير المتعارضة":"Review latest version and keep non-conflicting edits"}</button>}
                                  {detailChanged && <details className="mt-2"><summary>{lang==="ar"?"التغييرات الحالية على الخادم":"Current changes on the server"}</summary>
                                    <dl>{Object.entries(projectEditChanges(editor.original, projectEditFields(details))).map(([key,value])=><div key={key}><dt className="font-bold">{projectEditFieldLabels[key as keyof ProjectEditFields][lang]}</dt><dd className="whitespace-pre-wrap">{Array.isArray(value)?value.join("\n"):value??"—"}</dd></div>)}</dl>
                                  </details>}
                                  {detailError && <p>{lang==="ar"?"تعذر جلب البيانات الحالية. أعد المحاولة.":"Unable to fetch current data. Retry."}</p>}
                                </div>}
                                {!!Object.keys(oldConflicts).length && <details open data-project-conflict-copy data-no-dashboard-translate className="rounded-xl border border-amber-300 bg-amber-50 p-4 md:col-span-2">
                                  <summary className="font-bold">{lang==="ar"?"نسخة من تعديلاتك المتعارضة (لم تُطبّق)":"Your conflicting edits (not applied)"}</summary>
                                  <p>{lang==="ar"?"الحقول تعرض القيم الحالية. راجع هذه النسخة قبل كتابة تعديل جديد.":"The form shows current values. Review this copy before making a new edit."}</p>
                                  <dl className="mt-2">{Object.entries(oldConflicts).map(([key,value])=><div key={key}><dt className="font-bold">{projectEditFieldLabels[key as keyof ProjectEditFields][lang]}</dt><dd className="whitespace-pre-wrap break-words">{Array.isArray(value)?value.join("\n"):value}</dd></div>)}</dl>
                                </details>}
                                <Field label="العميل">
                                  <input value={`${project.clientName} — ${project.clientEmail}`} disabled className="field bg-slate-100" />
                                </Field>
                                <PartnerMultiSelect partners={partners} selectedIds={details.partnerIds} lockSelected addedIds={partnerAdds} onChecked={changePartnerAdd} />
                                <Field label="اسم المشروع">
                                  <input name="title" required value={editor.draft.title} onChange={event=>changeField("title",event.target.value)} className="field" />
                                </Field>
                                <Field label="الحالة">
                                  <select name="projectStatus" defaultValue={project.clientStatus} disabled className="field">
                                    <option value="PLANNING">التخطيط</option>
                                    <option value="IN_PROGRESS">قيد التنفيذ</option>
                                    <option value="REVIEW">قيد المراجعة</option>
                                    <option value="COMPLETED">مكتمل</option>
                                    <option value="ON_HOLD">متوقف مؤقتًا</option>
                                    <option value="CANCELLED">ملغى</option>
                                  </select>
                                </Field>
                                <Field label="نسبة التقدم">
                                  <input name="progress" type="number" min="0" max="100" readOnly defaultValue={project.progress} className="field" />
                                </Field>
                                <Field label="موعد التسليم">
                                  <DateInput name="dueAt" value={editor.draft.dueAt} onChange={event=>changeField("dueAt",event.target.value)} className="field" />
                                </Field>
                                <Field label="العملة">
                                  <select name="currency" defaultValue={project.projectCurrency || "USD"} disabled className="field">
                                    {["USD", "EUR", "SYP", "TRY"].map((currency) => <option key={currency}>{currency}</option>)}
                                  </select>
                                </Field>
                                <Field label="الوصف" wide>
                                  <textarea name="description" rows={3} value={editor.draft.description} onChange={event=>changeField("description",event.target.value)} className="field" />
                                </Field>
                                <Field label="تفاصيل الاتفاق ونطاق العمل" wide>
                                  <textarea name="agreementDetails" rows={4} value={editor.draft.agreementDetails} onChange={event=>changeField("agreementDetails",event.target.value)} className="field" />
                                </Field>
                                <Field label="الخطة المالية" wide>
                                  <textarea name="financialPlan" readOnly rows={3} value={details.financialPlan || ""} className="field" />
                                </Field>
                                <Field label="مراحل المشروع" wide>
                                  <textarea name="stages" readOnly rows={4} value={details.stages || ""} className="field" />
                                </Field>
                                <Field label="روابط المشروع — رابط في كل سطر" wide>
                                  <textarea name="links" rows={3} dir="ltr" value={editor.draft.links.join("\n")} onChange={event=>changeField("links",event.target.value.split(/\r?\n/))} className="field text-left" />
                                </Field>
                                <Field label="ملاحظات داخلية — لا تظهر للعميل" wide>
                                  <textarea name="notes" rows={3} value={editor.draft.notes} onChange={event=>changeField("notes",event.target.value)} className="field" />
                                </Field>
                                <p className="text-sm text-slate-500 md:col-span-2">تُدار الحالة ونسبة الإنجاز والمراحل والمبالغ من خطة التنفيذ. عملة المشروع مقفلة بعد الإنشاء.</p>
                                <button disabled={busy || localBusy || stale || editConflict} className="rounded-xl bg-[#111827] px-5 py-3 font-black text-white disabled:opacity-50 md:col-span-2">
                                  {busy || localBusy ? "جارٍ الحفظ..." : "حفظ تعديلات المشروع"}
                                </button>
                              </form>}
                            </details>
                          </div>
                          <div className="grid min-w-64 grid-cols-2 gap-2 text-sm">
                            <ProjectFact label="الحالة" value={dashboardLabel(project.clientStatus, "حالة غير معروفة")} />
                            <ProjectFact label="التقدم" value={`${project.progress}%`} />
                            <ProjectFact
                              label="مالي المشروع"
                              value={project.stageFinancialSummary ? `${project.stageFinancialSummary.paidAmount.toLocaleString(lang === "en" ? "en-US" : "ar")} ${lang === "en" ? "of" : "من"} ${project.stageFinancialSummary.totalAmount.toLocaleString(lang === "en" ? "en-US" : "ar")} ${project.projectCurrency}` : lang === "en" ? "See execution plan" : "راجع خطة التنفيذ"}
                            />
                            <ProjectFact label="دفع العميل" value={project.stageFinancialSummary ? project.stageFinancialSummary.totalAmount <= 0 ? "لم تبدأ الفوترة" : project.stageFinancialSummary.paidAmount >= project.stageFinancialSummary.totalAmount ? "مدفوع بالكامل" : project.stageFinancialSummary.paidAmount > 0 ? "مدفوع جزئيًا" : "بانتظار الدفع" : lang === "en" ? "See execution plan" : "راجع خطة التنفيذ"} />
                            <ProjectFact
                              label="التسليم"
                              value={<DateText value={project.dueAt} fallback="غير محدد" />}
                            />
                            <ProjectFact
                              label="السفير"
                              value={project.ambassador ? project.ambassador.name : "غير مرتبط"}
                            />
                            <ProjectFact
                              label="الشركاء"
                              value={(project.stagePartnerNames?.length || project.partners.length) ? `${project.stagePartnerNames?.length || project.partners.length} شريك` : "غير مسند"}
                            />
                          </div>
                        </div>
                        <ProjectExecutionPlan onOpen={()=>markTouched(project)} prepare={loadDetails} projectId={project.id} title={project.title} clientName={project.clientName} clientEmail={project.clientEmail} partners={project.stagePartnerNames?.length ? project.stagePartnerNames : project.partners.map((partner) => partner.name)} status={project.clientStatus} progress={project.progress} currency={project.projectCurrency} dueAt={project.dueAt} description={project.description} agreementDetails={details?.agreementDetails ?? null} financialPlan={details?.financialPlan ?? null} legacyStages={details?.stages ?? null} links={details?.links ?? []} notes={details?.notes ?? null} />
                        <StagePartnerAssignmentManager onOpen={()=>markTouched(project)} projectId={project.id} />
                      </article>
  );
});

function Field({
  label,
  wide,
  children,
}: {
  label: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className={`grid gap-2 font-bold ${wide ? "md:col-span-2" : ""}`}>
      {label}
      {children}
    </label>
  );
}

function PartnerMultiSelect({
  partners,
  selectedIds = [],
  lockSelected = false,
  addedIds,
  onChecked,
}: {
  partners: Partner[];
  selectedIds?: string[];
  lockSelected?: boolean;
  addedIds?: string[];
  onChecked?: (id:string, checked:boolean)=>void;
}) {
  const selected = new Set(selectedIds);
  const activePartners = partners.filter((partner) => partner.status === "ACTIVE");
  return (
    <fieldset className="grid gap-2 md:col-span-2">
      <legend className="font-bold">شركاء التنفيذ — اختياري ويمكن اختيار أكثر من شريك</legend>
      <div className="grid gap-2 rounded-xl border border-[#D8D2C4] bg-white p-3 sm:grid-cols-2">
        {activePartners.map((partner) => {
          const alreadyAssigned = selected.has(partner.id);
          return (
            <label key={partner.id} className={`flex items-center gap-3 rounded-lg border p-3 ${alreadyAssigned ? "border-emerald-200 bg-emerald-50" : "border-[#E6E0D4] bg-[#FCFAF6]"}`}>
              <input
                type="checkbox"
                name="partnerIds"
                value={partner.id}
                defaultChecked={addedIds === undefined ? alreadyAssigned : undefined}
                checked={addedIds !== undefined ? alreadyAssigned || addedIds.includes(partner.id) : undefined}
                onChange={onChecked ? event=>onChecked(partner.id,event.target.checked) : undefined}
                disabled={lockSelected && alreadyAssigned}
                className="h-4 w-4"
              />
              <span className="min-w-0">
                <strong className="block truncate text-sm">{partner.user.name || partner.user.email}</strong>
                <span className="block truncate text-xs text-slate-500">{partner.user.email}</span>
              </span>
            </label>
          );
        })}
        {!activePartners.length && <p className="p-2 text-sm text-slate-500">لا يوجد شركاء نشطون متاحون للإسناد.</p>}
      </div>
      {lockSelected && selectedIds.length > 0 && (
        <p className="text-xs text-slate-500">الشركاء المسندون حاليًا مقفلون هنا لحماية مهامهم ومستحقاتهم؛ يمكنك إضافة شركاء آخرين دون حذف الإسنادات السابقة.</p>
      )}
    </fieldset>
  );
}

function ProjectFact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl bg-[#F7F3EB] p-3">
      <p data-project-fact-label={label} className="text-xs font-bold text-slate-500">{label}</p>
      <p className="mt-1 font-black">{value}</p>
    </div>
  );
}

function PasswordField({
  name,
  label,
  visible,
  toggle,
  minLength,
}: {
  name: string;
  label: string;
  visible: boolean;
  toggle: () => void;
  minLength?: number;
}) {
  return (
    <Field label={label}>
      <div className="relative">
        <input
          name={name}
          type={visible ? "text" : "password"}
          minLength={minLength}
          className="field pl-12"
        />
        <button
          type="button"
          onClick={toggle}
          className="absolute left-3 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-500 hover:bg-[#F7F3EB]"
          aria-label={visible ? `إخفاء ${label}` : `إظهار ${label}`}
        >
          {visible ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
        </button>
      </div>
    </Field>
  );
}
