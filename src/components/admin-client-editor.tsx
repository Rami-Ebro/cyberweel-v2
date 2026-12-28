"use client";

import { confirmDashboardAction } from "@/lib/dashboard-confirmation";
import { useDashboardI18n } from "@/components/dashboard-i18n-provider";

import { PhoneInput } from "@/components/ui/phone-input";

import Link from "next/link";
import { FormEvent, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { upload } from "@vercel/blob/client";
import { BarChart3, Bell, BriefcaseBusiness, ChevronDown, Eye, EyeOff, FileText, Mail, Paperclip, PauseCircle, PlayCircle, Plus, ReceiptText, RefreshCw, Trash2, UserCog, X } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { DateText } from "@/components/ui/date-text";
import { DateInput } from "@/components/ui/date-input";
import { parseProjectRevision, projectEditFields, projectEditChanges, rebaseProjectDraft, projectEditFieldLabels, type ProjectEditFields, type ProjectEditSnapshot } from "@/lib/project-edit-revision";
import { dashboardErrorMessage, dashboardLabel } from "@/lib/dashboard-labels";

type Section = "overview" | "projects" | "files" | "invoices" | "messages" | "account";
type Project = {
  id: string; title: string; description: string | null; status: string; progress: number;
  agreementDetails: string | null; agreement?: { acceptedAt: string | null; version: string | null; actorId: string | null }; financialPlan: string | null; currency: string; stages: string | null;
  links: string[]; notes: string | null;
  dueAt: string | null; updatedAt: string;
  files: Array<{ id: string; name: string; url: string; kind: string | null; size: number | null; storageProvider: string | null; source: string; submissionId: string | null; createdAt: string }>;
  submissions: Submission[];
  invoices: Array<{ id: string; number: string; type: "STANDARD" | "RETURN"; amount: number; currency: string; status: string; dueAt: string | null; paidAt: string | null; createdAt: string }>;
};
type LegacyMetadataSave = { expectedUpdatedAt: string; changes: Record<string, unknown> };
type LegacyMetadataResult = { ok: boolean; conflict?: boolean; project?: ProjectEditSnapshot };
type Submission = { id: string; projectId: string; note: string | null; links: string[]; status: string; createdAt: string; files: Project["files"] };
type Message = { id: string; subject: string | null; body: string; fromAdmin: boolean; createdAt: string; projectId: string | null };
type Notification = { id: string; title: string; body: string | null; section: string; readAt: string | null; createdAt: string };
type Client = {
  id: string; name: string | null; email: string; phone: string | null; isActive: boolean; createdAt: string;
  company: string | null; preferredLanguage: string; clientSource: string | null; internalNotes: string | null;
  clientProjects: Project[]; clientMessages: Message[]; clientNotifications: Notification[];
  convertedReferrals: Array<{ id: string; name: string | null; email: string | null; source: string | null; convertedAt: string | null }>;
};

const projectStatuses = [
  ["PLANNING", "التخطيط"], ["IN_PROGRESS", "قيد التنفيذ"], ["REVIEW", "المراجعة"],
  ["COMPLETED", "مكتمل"], ["ON_HOLD", "متوقف مؤقتًا"], ["CANCELLED", "ملغى"],
] as const;
const invoiceStatuses = [["DRAFT", "مسودة"], ["DUE", "مستحقة"], ["OVERDUE", "متأخرة"]] as const;
const submissionStatuses = [["RECEIVED", "تم الاستلام"], ["REVIEWED", "تمت المراجعة"], ["APPROVED", "معتمد"], ["NEEDS_MORE_INFO", "يحتاج استكمالًا"], ["ARCHIVED", "مؤرشف"]] as const;

export function AdminClientEditor({ initialSection = "overview", onPreview }: { initialSection?: Section; onPreview: (notice?: string) => void }) {
  const { lang } = useDashboardI18n();
  const params = useParams<{ clientId: string }>();
  const router = useRouter();
  const [client, setClient] = useState<Client | null>(null);
  const [section, setSection] = useState<Section>(initialSection);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const messageKey = useRef("");
  const messageLock = useRef(false);
  const [notice, setNotice] = useState("");
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [projectFormOpen, setProjectFormOpen] = useState(false);
  const [fileFormOpen, setFileFormOpen] = useState(false);
  const [invoiceFormOpen, setInvoiceFormOpen] = useState(false);
  const [messageFormOpen, setMessageFormOpen] = useState(false);
  const [accountFormOpen, setAccountFormOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [nextInvoiceNumber, setNextInvoiceNumber] = useState("");
  const [newProjectFormVersion, setNewProjectFormVersion] = useState(0);
  const [newFileFormVersion, setNewFileFormVersion] = useState(0);
  const [showAccountPassword, setShowAccountPassword] = useState(false);

  async function load(clearNotice = true) {
    setLoading(true);
    if (clearNotice) setNotice("");
    const response = await fetch(`/api/admin/clients/${params.clientId}`, { cache: "no-store" });
    const data = await response.json().catch(() => null);
    if (response.status === 401 || response.status === 403) {
      setNotice(dashboardErrorMessage(data?.error, "لا تملك صلاحية إدارة العملاء"));
    } else if (!response.ok) {
      setNotice(dashboardErrorMessage(data?.error, "تعذر تحميل لوحة العميل"));
    } else {
      setClient(data.client);
      setNextInvoiceNumber(data.nextInvoiceNumber || "");
      const loadedProjects = data.client?.clientProjects || [];
      setSelectedProjectId((current) => loadedProjects.some((project: Project) => project.id === current) ? current : loadedProjects[0]?.id || "");
    }
    setLoading(false);
  }

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [params.clientId]);

  async function submit(event: FormEvent<HTMLFormElement>, method: "POST" | "PATCH", success: string) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const formData = new FormData(formElement);
    const values: Record<string, unknown> = Object.fromEntries(formData);
    const sendingMessage = values.action === "message";
    if (sendingMessage) {
      if (messageLock.current) return;
      messageLock.current = true;
      if (!messageKey.current) messageKey.current = crypto.randomUUID();
      values.requestId = messageKey.current;
    }
    if (formData.has("links")) values.links = formData.getAll("links").map(String);
    setSaving(true);
    setNotice("");
    try {
      const response = await fetch(`/api/admin/clients/${params.clientId}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) { if (sendingMessage && data?.code === "REQUEST_CONFLICT") messageKey.current = ""; return setNotice(dashboardErrorMessage(data?.error, "تعذر حفظ العملية")); }
      if (sendingMessage) messageKey.current = "";
      if (method === "POST") formElement.reset();
      await load(false);
      if (values.action === "project") setProjectFormOpen(false);
      if (values.action === "file") setFileFormOpen(false);
      if (values.action === "invoice") setInvoiceFormOpen(false);
      if (values.action === "message") setMessageFormOpen(false);
      setNotice(success);
      onPreview(success);
    } catch {
      setNotice(sendingMessage ? "تعذر إرسال الرسالة" : "تعذر حفظ العملية");
    } finally {
      if (sendingMessage) messageLock.current = false;
      setSaving(false);
    }
  }

  async function saveProject(event: FormEvent<HTMLFormElement>, method: "POST" | "PATCH", metadata?: LegacyMetadataSave): Promise<LegacyMetadataResult> {
    event.preventDefault();
    const formElement = event.currentTarget;
    const formData = new FormData(formElement);
    const attachments = formData.getAll("attachments").filter((item): item is File => item instanceof File && item.size > 0);
    const oversized = attachments.find((file) => file.size > 25 * 1024 * 1024);
    if (oversized) { setNotice(`الملف ${oversized.name} أكبر من 25 ميغابايت`); return { ok:false }; }
    if (method === "PATCH" && (!metadata || !parseProjectRevision(metadata.expectedUpdatedAt))) {
      setNotice(lang==="ar"?"يلزم تحميل نسخة المشروع الحالية قبل التعديل.":"Load the current project version before editing.");
      return { ok:false };
    }
    const values: Record<string, unknown> = method === "PATCH" && metadata
      ? { action:"project", projectId:formData.get("projectId"), expectedUpdatedAt:metadata.expectedUpdatedAt, ...metadata.changes }
      : { ...Object.fromEntries([...formData.entries()].filter(([key]) => key !== "attachments" && key !== "links")), links:formData.getAll("links").map(String).filter(Boolean) };

    setSaving(true);
    setNotice("");
    try {
      const response = await fetch(`/api/admin/clients/${params.clientId}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 409 && data?.error === "EDIT_CONFLICT") return { ok:false, conflict:true };
      if (!response.ok) { setNotice(dashboardErrorMessage(data?.error, "تعذر حفظ المشروع")); return { ok:false }; }

      const projectId = data?.project?.id;
      if (attachments.length && projectId) {
        try {
          for (const file of attachments) {
            const cleanName = file.name.replace(/[^\p{L}\p{N}._-]+/gu, "-");
            const blob = await upload(
              `clients/${params.clientId}/projects/${projectId}/${crypto.randomUUID()}-${cleanName}`,
              file,
              {
                access: "private",
                handleUploadUrl: `/api/admin/clients/${params.clientId}/project-files/upload`,
                clientPayload: JSON.stringify({
                  clientId: params.clientId,
                  projectId,
                  originalName: file.name,
                  size: file.size,
                }),
                multipart: file.size > 5 * 1024 * 1024,
              },
            );
            const completeResponse = await fetch(
              `/api/admin/clients/${params.clientId}/project-files/complete`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  projectId,
                  originalName: file.name,
                  size: file.size,
                  url: blob.url,
                }),
              },
            );
            if (!completeResponse.ok) {
              const completeResult = await completeResponse.json().catch(() => null);
              throw new Error(dashboardErrorMessage(completeResult?.error, `تعذر تسجيل الملف ${file.name}`));
            }
          }
        } catch (error) {
          console.error("[project-attachments] Upload failed", error);
          await load(false);
          setNotice(`تم حفظ المشروع، لكن ${dashboardErrorMessage(error instanceof Error ? error.message : null, "تعذر رفع بعض المرفقات. تحقق من إعداد خدمة رفع الملفات ثم أعد المحاولة.")}`);
          return { ok:true, project:data.project };
        }
      }

      if (method === "POST") {
        formElement.reset();
        setNewProjectFormVersion((value) => value + 1);
        setProjectFormOpen(false);
      }
      await load(false);
      const success = method === "POST" ? "تم حفظ المشروع وإشعار العميل" : "تم تحديث المشروع وإشعار العميل";
      setNotice(success);
      onPreview(success);
      return { ok:true, project:data.project };
    } catch {
      setNotice(lang==="ar"?"تعذر حفظ المشروع. أعد المحاولة.":"Unable to save the project. Retry.");
      return { ok:false };
    } finally {
      setSaving(false);
    }
  }

  async function saveFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const formData = new FormData(formElement);
    const projectId = String(formData.get("projectId") || "");
    const name = String(formData.get("name") || "").trim();
    const url = String(formData.get("url") || "").trim();
    const kind = String(formData.get("kind") || "OTHER");
    const attachments = formData.getAll("attachments").filter((item): item is File => item instanceof File && item.size > 0);
    const oversized = attachments.find((file) => file.size > 25 * 1024 * 1024);

    if (!projectId) return setNotice("اختر المشروع أولًا");
    if (!attachments.length && !url) return setNotice("اختر ملفًا من الجهاز أو أضف رابطًا");
    if (url && !name) return setNotice("اكتب اسم الملف أو التسليم عند إضافة رابط");
    if (oversized) return setNotice(`الملف ${oversized.name} أكبر من 25 ميغابايت`);

    setSaving(true);
    setNotice("");
    try {
      for (const file of attachments) {
        const cleanName = file.name.replace(/[^\p{L}\p{N}._-]+/gu, "-");
        const blob = await upload(
          `clients/${params.clientId}/projects/${projectId}/${crypto.randomUUID()}-${cleanName}`,
          file,
          {
            access: "private",
            handleUploadUrl: `/api/admin/clients/${params.clientId}/project-files/upload`,
            clientPayload: JSON.stringify({
              clientId: params.clientId,
              projectId,
              originalName: file.name,
              displayName: attachments.length === 1 && name ? name : file.name,
              kind,
              size: file.size,
            }),
            multipart: file.size > 5 * 1024 * 1024,
          },
        );
        const completeResponse = await fetch(
          `/api/admin/clients/${params.clientId}/project-files/complete`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId,
              originalName: file.name,
              displayName: attachments.length === 1 && name ? name : file.name,
              kind,
              size: file.size,
              url: blob.url,
            }),
          },
        );
        if (!completeResponse.ok) {
          const completeResult = await completeResponse.json().catch(() => null);
          throw new Error(dashboardErrorMessage(completeResult?.error, `تعذر تسجيل الملف ${file.name}`));
        }
      }

      if (url) {
        const response = await fetch(`/api/admin/clients/${params.clientId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "file", projectId, name, url, kind }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(dashboardErrorMessage(data?.error, "تعذر إضافة رابط الملف"));
      }

      formElement.reset();
      setNewFileFormVersion((value) => value + 1);
      setFileFormOpen(false);
      await load(false);
      const success = attachments.length > 1
        ? `تم إرسال ${attachments.length} ملفات إلى العميل`
        : "تمت إضافة الملف وإشعار العميل";
      setNotice(success);
      onPreview(success);
    } catch (error) {
      console.error("[client-deliveries] Upload failed", error);
      setNotice(dashboardErrorMessage(error instanceof Error ? error.message : null, "تعذر إرسال الملفات إلى العميل"));
    } finally {
      setSaving(false);
    }
  }

  async function updateSubmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setNotice("");
    try {
      const response = await fetch(`/api/admin/clients/${params.clientId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "submission", submissionId: form.get("submissionId"), status: form.get("status") }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) return setNotice(dashboardErrorMessage(result?.error, "تعذر تحديث حالة المواد"));
      await load(false);
      setNotice("تم تحديث حالة المواد المرسلة");
    } finally {
      setSaving(false);
    }
  }

  async function saveClientAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitClientAccount(event.currentTarget);
  }

  async function submitClientAccount(form: HTMLFormElement, confirmPhoneDuplicate = false) {
    if (!client) return;
    const data = new FormData(form);
    const password = String(data.get("password") || "");
    if (password && password.length < 8) return setNotice("كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل");

    setSaving(true);
    setNotice("");
    try {
      const response = await fetch("/api/admin/clients", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: client.id, profile: true, name: data.get("name"), email: data.get("email"), phone: data.get("phone"), company: data.get("company"), preferredLanguage: data.get("preferredLanguage"), clientSource: data.get("clientSource"), internalNotes: data.get("internalNotes"), password, confirmPhoneDuplicate }),
      });
      const result = await response.json().catch(() => null);
      if (result?.error === "PHONE_MATCH_REQUIRES_CONFIRMATION" && !confirmPhoneDuplicate) {
        if (confirmDashboardAction("رقم الهاتف مستخدم في حساب آخر. هل تريد حفظه رغم ذلك؟")) await submitClientAccount(form, true);
        return;
      }
      if (!response.ok) return setNotice(dashboardErrorMessage(result?.error, "تعذر حفظ بيانات العميل"));
      const passwordInput = form.elements.namedItem("password") as HTMLInputElement | null;
      if (passwordInput) passwordInput.value = "";
      setAccountFormOpen(false);
      await load(false);
      setNotice("تم حفظ بيانات العميل");
    } finally {
      setSaving(false);
    }
  }

  async function toggleClientStatus() {
    if (!client) return;
    setSaving(true);
    setNotice("");
    try {
      const response = await fetch("/api/admin/clients", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: client.id, isActive: !client.isActive }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) return setNotice(dashboardErrorMessage(data?.error, "تعذر تحديث حالة حساب العميل"));
      onPreview(client.isActive ? "تم تعليق حساب العميل" : "تم تفعيل حساب العميل");
    } finally {
      setSaving(false);
    }
  }

  const projects = client?.clientProjects || [];
  const files = projects
    .flatMap((project) => project.files.filter((file) => file.source !== "CLIENT").map((file) => ({ ...file, projectId: project.id, projectTitle: project.title })))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const submissions = projects
    .flatMap((project) => (project.submissions || []).map((submission) => ({ ...submission, projectTitle: project.title })))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const invoices = projects.flatMap((project) => project.invoices.map((invoice) => ({ ...invoice, projectId: project.id, projectTitle: project.title })));
  const sortedInvoices = [...invoices].sort((a, b) => {
    return b.createdAt.localeCompare(a.createdAt);
  });
  const selectedProject = projects.find((project) => project.id === selectedProjectId) || null;
  const selectedInvoices = sortedInvoices.filter((invoice) => invoice.projectId === selectedProjectId);
  const clientUnreadCount = client?.clientNotifications.filter((item) => !item.readAt).length || 0;
  const nav = [
    ["overview", "نظرة عامة", BarChart3], ["projects", "المشاريع", BriefcaseBusiness],
    ["files", "الملفات والتسليمات", FileText], ["invoices", "الفواتير", ReceiptText],
    ["messages", "الرسائل والتحديثات", Mail],
    ["account", "الحساب", UserCog],
  ] as const;

  return (
    <main dir="rtl" className="min-h-screen bg-[#F7F3EB] text-[#111827]">
      <div className="grid min-h-screen lg:grid-cols-[280px_1fr]">
        <aside className="bg-[#111827] p-5 text-white lg:sticky lg:top-0 lg:h-screen">
          <button onClick={() => router.push("/admin/clients")} className="flex w-full items-center gap-3 border-b border-white/10 pb-5 text-right">
            <span className="grid h-12 w-12 place-items-center rounded-xl bg-white"><Logo size={36} /></span>
            <span><strong className="block">CyberWeel</strong><span className="text-xs text-white/50">إدارة لوحة العميل</span></span>
          </button>
          <nav className="mt-6 grid gap-2">
            {nav.map(([key, label, Icon]) => <button key={key} onClick={() => setSection(key)} className={`flex items-center gap-3 rounded-xl px-4 py-3 text-right font-bold ${section === key ? "bg-[#B89A5A] text-[#111827]" : "text-white/70 hover:bg-white/10 hover:text-white"}`}><Icon className="h-5 w-5" />{label}</button>)}
          </nav>
          <Link href="/admin/clients" className="mt-8 block rounded-xl border border-white/10 px-4 py-3 text-center font-bold text-white/70 hover:bg-white/10">العودة إلى حسابات العملاء</Link>
        </aside>

        <section className="p-4 sm:p-7 lg:p-10">
          <header className="relative flex flex-wrap items-center justify-between gap-4">
            <div><p className="text-sm font-bold text-[#9A7D43]">عرض الإدارة — التعديلات تظهر للعميل مباشرة</p><h1 className="mt-1 text-3xl font-black">{client?.name || "لوحة العميل"}</h1></div>
            <div className="flex flex-wrap gap-3">
              <button onClick={() => onPreview()} className="flex items-center gap-2 rounded-xl bg-[#111827] px-4 py-3 font-bold text-white shadow-sm"><UserCog className="h-5 w-5" />معاينة لوحة العميل</button>
              <button onClick={() => setNotificationsOpen((value) => !value)} title="يعرض العداد الإشعارات التي لم يفتحها العميل بعد" className="relative flex items-center gap-2 rounded-xl border border-[#D8D2C4] bg-white px-4 py-3 font-bold shadow-sm">
                <Bell className="h-5 w-5" />إشعارات العميل
                {!!clientUnreadCount && <span className="grid min-w-6 place-items-center rounded-full bg-red-600 px-1.5 py-0.5 text-xs text-white">{clientUnreadCount}</span>}
              </button>
              <button onClick={() => void load()} disabled={loading} className="flex items-center gap-2 rounded-xl border border-[#D8D2C4] bg-white px-4 py-3 font-bold shadow-sm"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />تحديث</button>
            </div>
            {notificationsOpen && client && <div className="absolute left-0 top-full z-20 mt-3 w-full max-w-md rounded-2xl border border-[#D8D2C4] bg-white p-3 shadow-xl"><div className="flex items-center justify-between px-2 py-2"><div><strong>إشعارات العميل</strong><p className="mt-1 text-xs text-slate-500">{clientUnreadCount} لم يفتحها العميل بعد</p><p className="mt-1 text-xs text-[#9A7D43]">للعرض فقط؛ تتغير الحالة عندما يفتح العميل الإشعار.</p></div><button onClick={() => setNotificationsOpen(false)} className="text-xs text-slate-500">إغلاق</button></div><div className="max-h-96 space-y-2 overflow-y-auto">{client.clientNotifications.slice(0, 10).map((item) => <div key={item.id} className={`rounded-xl p-3 ${item.readAt ? "bg-slate-50 text-slate-600" : "bg-amber-50 text-[#111827]"}`}><div className="flex items-start justify-between gap-3"><strong className="text-sm">{item.title}</strong><DateText value={item.createdAt} className="shrink-0 text-xs text-slate-500" /></div>{item.body && <p className="mt-1 text-xs leading-5 text-slate-500">{item.body}</p>}</div>)}{!client.clientNotifications.length && <p className="p-5 text-center text-sm text-slate-500">لا توجد إشعارات بعد.</p>}</div></div>}
          </header>
          {notice && <p role="status" className="mt-5 rounded-xl border border-[#D8D2C4] bg-white p-4 font-bold shadow-sm">{notice}</p>}
          {loading && <div className="mt-8 rounded-2xl bg-white p-10 text-center">جارٍ تحميل لوحة العميل...</div>}

          {!loading && client && section === "overview" && <div className="mt-7">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[
                ["المشاريع", projects.length, "projects"],
                ["الفواتير", invoices.length, "invoices"],
                ["الملفات", files.length, "files"],
                ["الإشعارات", clientUnreadCount, "notifications"],
              ].map(([label, value, target]) => <button key={String(label)} onClick={() => target === "notifications" ? setNotificationsOpen(true) : setSection(target as Section)} className="rounded-2xl border border-[#D8D2C4] bg-white p-5 text-right shadow-sm transition hover:-translate-y-1 hover:border-[#B89A5A] hover:shadow-md"><p className="text-sm font-bold text-slate-500">{label}</p><p className="mt-3 text-4xl font-black">{value}</p><p className="mt-3 text-xs font-bold text-[#9A7D43]">فتح القسم</p></button>)}
            </div>
            <section className="mt-6 rounded-2xl border border-[#D8D2C4] bg-white p-6 shadow-sm"><div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><Bell className="h-5 w-5" /><h2 className="text-xl font-black">آخر الإشعارات</h2></div><button onClick={() => setNotificationsOpen(true)} className="text-sm font-bold text-[#9A7D43]">عرض من الجرس</button></div><div className="mt-4 grid gap-2">{client.clientNotifications.slice(0, 5).map((item) => <div key={item.id} className={`rounded-xl p-4 ${item.readAt ? "bg-slate-50 text-slate-600" : "bg-amber-50 text-[#111827]"}`}><div className="flex items-start justify-between gap-3"><strong>{item.title}</strong><DateText value={item.createdAt} className="shrink-0 text-xs text-slate-500" /></div>{item.body && <p className="mt-1 text-sm text-slate-500">{item.body}</p>}</div>)}{!client.clientNotifications.length && <p className="text-slate-500">لا توجد إشعارات بعد.</p>}</div></section>
          </div>}

          {!loading && client && section === "projects" && <div className="mt-7 grid gap-5">
            {projects.map((project) => (
              <details key={project.id} className="rounded-2xl border border-[#D8D2C4] bg-white shadow-sm">
                <summary className="cursor-pointer list-none p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-black">{project.title}</h2>
                      <p className="mt-1 text-sm text-slate-500">{project.description || "لا يوجد وصف مختصر."}</p>
                    </div>
                    <span className="rounded-full bg-[#F7F3EB] px-3 py-1 text-sm font-bold text-[#9A7D43]">{project.progress}%</span>
                  </div>
                </summary>
                <LegacyProjectEdit project={project} lang={lang} saving={saving} save={(event,metadata)=>saveProject(event,"PATCH",metadata)} />
              </details>
            ))}
            {!projects.length && <ListEmpty empty text="لا توجد مشاريع بعد.">{null}</ListEmpty>}
            <CreationPanel title="إضافة مشروع جديد" description="افتح البطاقة عند الحاجة فقط." open={projectFormOpen} onToggle={() => setProjectFormOpen((value) => !value)}>
              <form key={newProjectFormVersion} onSubmit={(event) => void saveProject(event, "POST")} className="grid gap-4">
                <input type="hidden" name="action" value="project" />
                {!!client.convertedReferrals.length && <label className="grid gap-2 font-bold">الإحالة المرتبطة — اختيارية<select name="referralId" className="field font-normal"><option value="">مشروع جديد دون إحالة</option>{client.convertedReferrals.map((referral) => <option key={referral.id} value={referral.id}>{referral.name || referral.email || referral.id}</option>)}</select><span className="text-xs font-normal text-slate-500">اختيار الإحالة يربط هذا المشروع بها نهائيًا.</span></label>}
                <ProjectCoreFields />
                <ProjectLinksFields />
                <ProjectAttachmentsInput />
                <label className="grid gap-2 font-bold">
                  ملاحظات داخلية اختيارية
                  <textarea name="notes" placeholder="لا تظهر هذه الملاحظات للعميل" rows={3} className="field font-normal" />
                </label>
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="grid gap-2 font-bold">حالة المشروع<select name="status" defaultValue="PLANNING" className="field font-normal">{projectStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                  <label className="grid gap-2 font-bold">نسبة الإنجاز<input name="progress" type="number" min={0} max={100} defaultValue={0} className="field font-normal" /></label>
                  <ProjectDueDateInput value={null} />
                </div>
                <SaveButton saving={saving} label="حفظ المشروع" />
              </form>
            </CreationPanel>
          </div>}

          {!loading && client && section === "files" && <div className="mt-7 grid gap-7">
            <section><h2 className="text-xl font-black">تسليمات وملفات CyberWeel</h2><div className="mt-4"><ListEmpty empty={!files.length} text="لا توجد ملفات من الفريق بعد.">{files.map((file) => <a key={file.id} href={file.storageProvider === "VERCEL_BLOB" ? `/api/client/files/${file.id}` : file.url} target="_blank" rel="noreferrer" className="rounded-2xl border border-[#D8D2C4] bg-white p-5 shadow-sm"><strong>{file.name}</strong><p className="mt-1 text-sm text-slate-500">{file.projectTitle}</p></a>)}</ListEmpty></div></section>
            <section><h2 className="text-xl font-black">مواد أرسلها العميل</h2><div className="mt-4 grid gap-4">{submissions.map((submission) => <article key={submission.id} className="rounded-2xl border border-[#D8D2C4] bg-white p-5 shadow-sm"><div className="flex flex-wrap items-start justify-between gap-3"><div><strong>{submission.projectTitle}</strong><p className="mt-1 text-xs text-slate-500"><DateText value={submission.createdAt} withTime /></p></div><span className="rounded-full bg-[#F7F3EB] px-3 py-1 text-xs font-black text-[#9A7D43]">{submissionStatuses.find(([value]) => value === submission.status)?.[1] || dashboardLabel(submission.status, "حالة غير معروفة")}</span></div>{submission.note && <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-slate-600">{submission.note}</p>}{!!submission.links.length && <div className="mt-4 grid gap-2">{submission.links.map((link) => <a key={link} href={link} target="_blank" rel="noreferrer" dir="ltr" className="break-all text-left text-sm font-bold text-[#9A7D43] underline">{link}</a>)}</div>}{!!submission.files.length && <div className="mt-4 grid gap-2 sm:grid-cols-2">{submission.files.map((file) => <a key={file.id} href={`/api/client/files/${file.id}`} target="_blank" rel="noreferrer" className="rounded-lg bg-[#F7F3EB] px-3 py-3 text-sm font-bold">{file.name}</a>)}</div>}<form onSubmit={updateSubmission} className="mt-5 flex flex-wrap items-end gap-3"><input type="hidden" name="submissionId" value={submission.id} /><label className="grid min-w-56 gap-2 text-sm font-bold">حالة المراجعة<select name="status" defaultValue={submission.status} className="field font-normal">{submissionStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><SaveButton saving={saving} label="حفظ الحالة" /></form></article>)}{!submissions.length && <ListEmpty empty text="لم يرسل العميل مواد بعد.">{null}</ListEmpty>}</div></section>
            <CreationPanel title="إضافة ملف أو تسليم" description="الملفات الحالية في الأعلى، والإضافة عند الحاجة فقط." open={fileFormOpen} onToggle={() => setFileFormOpen((value) => !value)}>
              <form key={newFileFormVersion} onSubmit={(event) => void saveFile(event)} className="grid gap-3">
                <ProjectSelect projects={projects} />
                <input name="name" placeholder="اسم العرض — اختياري للملف، ومطلوب عند إضافة رابط" className="field" />
                <DeliveryFilesInput />
                <div className="grid gap-2">
                  <span className="text-center text-xs font-black text-slate-400">أو</span>
                  <input name="url" type="url" placeholder="رابط ملف اختياري https://..." className="field" />
                </div>
                <select name="kind" className="field"><option value="DELIVERABLE">تسليم نهائي</option><option value="WORKING">ملف عمل</option><option value="REFERENCE">مرجع</option><option value="CONTRACT">اتفاق أو عقد</option><option value="OTHER">أخرى</option></select>
                <SaveButton saving={saving} label="إرسال إلى العميل" />
              </form>
            </CreationPanel>
          </div>}

          {!loading && client && section === "invoices" && <div className="mt-7 grid gap-5">
            {!projects.length ? <ListEmpty empty text="أنشئ مشروعًا أولًا؛ الفواتير لا تُنشأ دون مشروع.">{null}</ListEmpty> : <>
              {projects.length > 1 && <label className="grid gap-2 font-bold">المشروع<select value={selectedProjectId} onChange={(event) => setSelectedProjectId(event.target.value)} className="field">{projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</select></label>}
              {projects.length === 1 && <p className="rounded-xl bg-white p-4 text-sm font-bold shadow-sm">المشروع المحدد تلقائيًا: {projects[0].title}</p>}

              {selectedProject && <details className="rounded-2xl border border-[#D8D2C4] bg-white shadow-sm"><summary className="cursor-pointer list-none p-6"><div className="flex items-center justify-between gap-3"><div><h2 className="text-xl font-black">ملخص اتفاق المشروع</h2><p className="mt-1 text-sm text-slate-500">{selectedProject.title} — للعرض فقط</p></div><ChevronDown className="h-5 w-5" /></div></summary><div className="grid gap-4 border-t border-[#D8D2C4] p-6 text-sm"><div><p className="font-black">{lang==="en"?"Commercial agreement acceptance":"قبول الاتفاق التجاري"}</p><p>{selectedProject.agreement?.acceptedAt ? (lang==="en"?"Accepted: ":"مقبول: ")+new Date(selectedProject.agreement.acceptedAt).toLocaleString(lang==="en"?"en":"ar") : (lang==="en"?"Current agreement not accepted; new invoices blocked.":"الاتفاق الحالي غير مقبول؛ إصدار الفواتير الجديدة متوقف.")}</p>{selectedProject.agreement?.acceptedAt && <p className="break-all text-xs">{lang==="en"?"Version / verified client ID: ":"الإصدار / معرّف العميل الموثق: "}{selectedProject.agreement.version} / {selectedProject.agreement.actorId}</p>}</div><ReadOnly label="نطاق المشروع" value={selectedProject.agreementDetails || selectedProject.description} /><ReadOnly label={`الخطة المالية — ${selectedProject.currency}`} value={selectedProject.financialPlan} /><ReadOnly label="المراحل" value={selectedProject.stages} /><ReadOnly label="الملاحظات الداخلية" value={selectedProject.notes} />{!!selectedProject.links?.length && <div><p className="font-black">روابط المشروع</p><div className="mt-2 grid gap-1">{selectedProject.links.map((link) => <a key={link} href={link} target="_blank" rel="noreferrer" className="text-[#9A7D43] underline">{link}</a>)}</div></div>}<p className="text-xs text-slate-500">لتعديل هذه البيانات انتقل إلى صفحة المشاريع.</p></div></details>}

              <section><h2 className="text-xl font-black">سجل الفواتير</h2><div className="mt-4"><ListEmpty empty={!selectedInvoices.length} text="لا توجد فواتير لهذا المشروع.">{selectedInvoices.map((invoice) => <div key={invoice.id} className="rounded-2xl border border-[#D8D2C4] bg-white p-5 shadow-sm"><div className="flex flex-wrap justify-between gap-3"><div className="flex items-center gap-2"><strong>{invoice.number}</strong><span className="rounded-full bg-[#F7F3EB] px-3 py-1 text-xs font-bold text-[#9A7D43]">{invoice.type === "RETURN" ? "مرتجع" : "فاتورة"}</span></div><span>{invoice.amount.toLocaleString(lang === "en" ? "en-US" : "ar")} {invoice.currency}</span></div><p className="mt-2 text-sm text-slate-500">{dashboardLabel(invoice.status, "حالة غير معروفة")} — <DateText value={invoice.dueAt} fallback="دون تاريخ استحقاق" /></p>{invoice.status !== "PAID" && <Link href="/admin/invoices" className="mt-3 inline-flex rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm font-black text-emerald-800">فتح صفحة الفواتير لتسجيل الدفع</Link>}</div>)}</ListEmpty></div></section>

              <section className="rounded-2xl border border-[#D8D2C4] bg-white shadow-sm">
                <button onClick={() => setInvoiceFormOpen((value) => !value)} className="flex w-full items-center justify-between gap-3 p-6 text-right">
                  <div><h2 className="text-xl font-black">إصدار فاتورة</h2><p className="mt-1 text-sm text-slate-500">تُسحب بيانات الاتفاق من المشروع ولا تُكرر هنا.</p></div>
                  <ChevronDown className={`h-5 w-5 transition ${invoiceFormOpen ? "rotate-180" : ""}`} />
                </button>
                {invoiceFormOpen && (
                  <form onSubmit={(event) => void submit(event, "POST", "تم إصدار الفاتورة وإشعار العميل")} className="grid gap-3 border-t border-[#D8D2C4] p-6">
                    <input type="hidden" name="action" value="invoice" />
                    <input type="hidden" name="projectId" value={selectedProjectId} />
                    <input type="hidden" name="currency" value={selectedProject?.currency || "USD"} />
                    <div className="rounded-xl bg-[#F7F3EB] p-4">
                      <p className="font-black">رقم الفاتورة يُنشأ تلقائيًا</p>
                      <p dir="ltr" className="mt-1 w-fit text-sm font-bold text-[#9A7D43]">{nextInvoiceNumber || "جارٍ تحديد الرقم..."}</p>
                    </div>
                    <input name="amount" type="number" min="0.01" step="0.01" required placeholder="المبلغ" className="field" />
                    <div className="grid gap-3 md:grid-cols-2">
                      <label className="grid gap-2 font-bold">نوع الفاتورة<select name="type" defaultValue="STANDARD" className="field font-normal"><option value="STANDARD">فاتورة</option></select></label>
                      <label className="grid gap-2 font-bold">الحالة<select name="status" defaultValue="DUE" className="field font-normal">{invoiceStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                      <div className="field bg-slate-50 font-bold">{selectedProject?.currency || "USD"}</div>
                      <NativeDateInput label="تاريخ الاستحقاق" ariaLabel="تاريخ الاستحقاق: يوم ثم شهر ثم سنة" />
                    </div>
                    <SaveButton saving={saving} label="إصدار الفاتورة" />
                  </form>
                )}
              </section>
            </>}
          </div>}

          {!loading && client && section === "messages" && <div className="mt-7 grid gap-5">
            <ListEmpty empty={!client.clientMessages.length} text="لا توجد رسائل بعد.">{[...client.clientMessages].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((message) => <article key={message.id} className="rounded-2xl border border-[#D8D2C4] bg-white p-5 shadow-sm"><div className="flex flex-wrap justify-between gap-3"><strong>{message.subject || (message.fromAdmin ? "تحديث من الإدارة" : "رسالة العميل")}</strong><span className="text-xs text-slate-500"><DateText value={message.createdAt} withTime /></span></div><span className="mt-2 inline-block rounded-full bg-[#F7F3EB] px-3 py-1 text-xs font-bold">{message.fromAdmin ? "الإدارة" : "العميل"}</span><p className="mt-3 whitespace-pre-wrap leading-7 text-slate-600">{message.body}</p></article>)}</ListEmpty>
            <CreationPanel title="إرسال رسالة أو تحديث" description="الرسائل الحالية في الأعلى، ونموذج الإرسال مطوي بالأسفل." open={messageFormOpen} onToggle={() => setMessageFormOpen((value) => !value)}>
              <form onSubmit={(event) => void submit(event, "POST", "تم إرسال الرسالة وإشعار العميل")} className="grid gap-3"><input type="hidden" name="action" value="message" /><ProjectSelect projects={projects} optional /><input name="subject" placeholder="عنوان الرسالة — اختياري" className="field" /><textarea name="body" required minLength={2} maxLength={5000} rows={5} placeholder="اكتب الرسالة أو التحديث..." className="field" /><p className="text-xs text-slate-500">بعد الإرسال لا يمكن تعديل الرسالة أو حذفها من الإدارة أو العميل.</p><SaveButton saving={saving} label="إرسال الرسالة" /></form>
            </CreationPanel>
          </div>}

          {!loading && client && section === "account" && <Editor title="إدارة حساب العميل">
            <div className="grid gap-4 text-sm">
              <div className="grid gap-3 rounded-xl bg-[#F7F3EB] p-4 md:grid-cols-2">
                <p><b>الاسم:</b> {client.name || "—"}</p>
                <p><b>البريد:</b> {client.email}</p>
                <p><b>الهاتف:</b> {client.phone || "—"}</p>
                <p><b>الحالة:</b> {client.isActive ? "فعال" : "معلّق"}</p>
              </div>
              <CreationPanel title="تعديل بيانات العميل" description="الاسم والبريد والهاتف وبيانات الحساب." open={accountFormOpen} onToggle={() => setAccountFormOpen((value) => !value)}>
              <form onSubmit={(event) => void saveClientAccount(event)} className="grid gap-3">
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="grid gap-2 font-bold">الاسم<input name="name" required minLength={2} defaultValue={client.name || ""} className="field font-normal" /></label>
                  <label className="grid gap-2 font-bold">البريد الإلكتروني<input name="email" type="email" required defaultValue={client.email} className="field font-normal" /></label>
                  <label className="grid gap-2 font-bold">رقم الهاتف<PhoneInput name="phone" defaultValue={client.phone || ""} className="field font-normal" /></label>
                  <label className="grid gap-2 font-bold">الشركة<input name="company" defaultValue={client.company || ""} className="field font-normal" /></label>
                  <label className="grid gap-2 font-bold">اللغة<select name="preferredLanguage" defaultValue={client.preferredLanguage || "ar"} className="field font-normal"><option value="ar">العربية</option><option value="en">English</option></select></label>
                  <label className="grid gap-2 font-bold">مصدر العميل<input name="clientSource" defaultValue={client.clientSource || ""} className="field font-normal" /></label>
                  <label className="grid gap-2 font-bold md:col-span-2">ملاحظات داخلية<textarea name="internalNotes" rows={3} defaultValue={client.internalNotes || ""} className="field font-normal" /></label>
                </div>
                <label className="grid gap-2 font-bold">كلمة مرور جديدة
                  <span className="relative">
                    <input name="password" type={showAccountPassword ? "text" : "password"} minLength={8} autoComplete="new-password" placeholder="اختيارية — 8 أحرف على الأقل" className="field w-full pl-12 font-normal" />
                    <button type="button" onClick={() => setShowAccountPassword((value) => !value)} aria-label={showAccountPassword ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"} className="absolute left-3 top-1/2 -translate-y-1/2 p-2">
                      {showAccountPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                    </button>
                  </span>
                </label>
                <div className="flex flex-wrap gap-3">
                  <SaveButton saving={saving} label="حفظ التعديلات" />
                  <button type="button" disabled={saving} onClick={() => void toggleClientStatus()} className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3 font-black text-amber-800 disabled:opacity-50">
                    {client.isActive ? <PauseCircle className="h-5 w-5" /> : <PlayCircle className="h-5 w-5" />}
                    {client.isActive ? "تعليق الحساب" : "تفعيل الحساب"}
                  </button>
                  <button type="button" onClick={() => onPreview()} className="rounded-xl border border-[#D8D2C4] px-5 py-3 font-black">إلغاء</button>
                </div>
              </form>
              </CreationPanel>
            </div>
          </Editor>}
        </section>
      </div>
    </main>
  );
}

function Editor({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="rounded-2xl border border-[#D8D2C4] bg-white p-6 shadow-sm"><h2 className="mb-5 text-xl font-black">{title}</h2>{children}</section>;
}

function CreationPanel({ title, description, open, onToggle, children }: { title: string; description: string; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return <section className="rounded-2xl border border-[#D8D2C4] bg-white shadow-sm"><button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full items-center justify-between gap-3 p-6 text-right"><div><h2 className="text-xl font-black">{title}</h2><p className="mt-1 text-sm text-slate-500">{description}</p></div><ChevronDown className={`h-5 w-5 shrink-0 transition ${open ? "rotate-180" : ""}`} /></button>{open && <div className="border-t border-[#D8D2C4] p-6">{children}</div>}</section>;
}

function LegacyProjectEdit({project,lang,saving,save}:{project:Project;lang:"ar"|"en";saving:boolean;save:(event:FormEvent<HTMLFormElement>,metadata:LegacyMetadataSave)=>Promise<LegacyMetadataResult>}) {
  // Frozen initial revision and initial fields are captured together; updated
  // parent props never silently attach a newer revision to an older draft.
  const [base,setBase]=useState<ProjectEditSnapshot>(project);
  const [draft,setDraft]=useState(()=>projectEditFields(project));
  const [latest,setLatest]=useState<ProjectEditSnapshot|null>(null);
  const [conflict,setConflict]=useState(false);
  const [conflicts,setConflicts]=useState<Partial<ProjectEditFields>>({});
  const [refreshError,setRefreshError]=useState(false);
  const [refreshing,setRefreshing]=useState(false);
  const running=useRef(false);
  const stale=conflict || project.updatedAt!==base.updatedAt;
  function change<K extends keyof ProjectEditFields>(key:K,value:ProjectEditFields[K]) {
    setDraft(current=>({...current,[key]:value}));
  }
  async function fetchLatest() {
    setRefreshing(true);setRefreshError(false);
    try {
      const response=await fetch(`/api/admin/partners?scope=projects&view=detail&projectId=${encodeURIComponent(project.id)}`,{cache:"no-store"});
      const data=await response.json();
      if(!response.ok || data.project?.id!==project.id || !parseProjectRevision(data.project.updatedAt)) throw new Error("detail");
      setLatest(data.project);
    } catch {setRefreshError(true);}
    finally {setRefreshing(false);}
  }
  function reviewLatest() {
    if(!latest || refreshing || refreshError || running.current || Date.parse(latest.updatedAt)<Date.parse(project.updatedAt)) return;
    const {merged,conflicts:overlapping}=rebaseProjectDraft(projectEditFields(base),draft,projectEditFields(latest));
    setConflicts(previous=>({...previous,...overlapping}));
    setBase(latest);setDraft(merged);setConflict(false);
  }
  // The parent project may still carry its earlier list snapshot after a
  // successful detail review. Only a newer list revision invalidates this base.
  const newerList=Date.parse(project.updatedAt)>Date.parse(base.updatedAt);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(conflict || newerList || running.current || !parseProjectRevision(base.updatedAt)) return;
    running.current=true;
    try {
      const result=await save(event,{expectedUpdatedAt:base.updatedAt, changes:projectEditChanges(projectEditFields(base),draft)});
      if(result.conflict){setConflict(true);await fetchLatest();}
      if(result.ok && result.project){setBase(result.project);setDraft(projectEditFields(result.project));setConflict(false);}
    } finally {running.current=false;}
  }
  return <form onSubmit={submit} inert={saving} aria-busy={saving} className="grid gap-4 border-t border-[#D8D2C4] p-6">
    <input type="hidden" name="action" value="project" />
    <input type="hidden" name="projectId" value={project.id} />
    {(stale && (conflict || newerList)) && <div role="alert" data-project-edit-conflict data-no-dashboard-translate className="rounded-xl bg-amber-50 p-4 text-amber-900">
      <p>{lang==="ar"?"عُدِّل المشروع من جهة أخرى. لم تُحفظ مسودتك. راجع أحدث البيانات قبل المتابعة.":"This project was changed elsewhere. Your draft was not saved. Review the latest data before continuing."}</p>
      <button type="button" disabled={refreshing||saving} onClick={()=>void fetchLatest()} className="font-bold underline">{lang==="ar"?"جلب أحدث البيانات":"Fetch latest data"}</button>
      {latest && !refreshError && Date.parse(latest.updatedAt)>=Date.parse(project.updatedAt) && <button type="button" data-project-rebase onClick={reviewLatest} disabled={refreshing||saving} className="ms-4 font-bold underline">{lang==="ar"?"مراجعة النسخة الجديدة والإبقاء على التغييرات غير المتعارضة":"Review latest version and keep non-conflicting edits"}</button>}
      {latest && <details className="mt-2"><summary>{lang==="ar"?"التغييرات الحالية على الخادم":"Current changes on the server"}</summary>
        <dl>{Object.entries(projectEditChanges(projectEditFields(base),projectEditFields(latest))).map(([key,value])=><div key={key}><dt className="font-bold">{projectEditFieldLabels[key as keyof ProjectEditFields][lang]}</dt><dd className="whitespace-pre-wrap">{Array.isArray(value)?value.join("\n"):value??"—"}</dd></div>)}</dl>
      </details>}
      {refreshError && <p>{lang==="ar"?"تعذر جلب البيانات الحالية. أعد المحاولة.":"Unable to fetch current data. Retry."}</p>}
    </div>}
    {!!Object.keys(conflicts).length && <details open data-project-conflict-copy data-no-dashboard-translate className="rounded-xl bg-amber-50 p-4">
      <summary>{lang==="ar"?"نسخة من تعديلاتك المتعارضة (لم تُطبّق)":"Your conflicting edits (not applied)"}</summary>
      <p>{lang==="ar"?"الحقول تعرض القيم الحالية؛ راجع مسودتك قبل كتابة تعديل جديد.":"The form shows current values; review your draft before making a new edit."}</p>
      <dl>{Object.entries(conflicts).map(([key,value])=><div key={key}><dt className="font-bold">{projectEditFieldLabels[key as keyof ProjectEditFields][lang]}</dt><dd className="whitespace-pre-wrap break-words">{Array.isArray(value)?value.join("\n"):value}</dd></div>)}</dl>
    </details>}
      <ProjectCoreFields project={project} draft={draft} change={change} />
      <ProjectLinksFields value={draft.links.length?draft.links:[""]} onChange={value=>change("links",value)} />
      <ProjectAttachmentsInput files={project.files.filter(file=>file.source!=="CLIENT")} />
      <label className="grid gap-2 font-bold">ملاحظات داخلية اختيارية<textarea name="notes" value={draft.notes} onChange={event=>change("notes",event.target.value)} placeholder="لا تظهر هذه الملاحظات للعميل" rows={3} className="field font-normal" /></label>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="grid gap-2 font-bold">حالة المشروع<select name="status" value={project.status} disabled className="field font-normal">{projectStatuses.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        <label className="grid gap-2 font-bold">نسبة الإنجاز<input name="progress" type="number" min={0} max={100} value={project.progress} readOnly className="field font-normal" /></label>
        <label className="grid gap-2 font-bold">موعد التسليم<DateInput name="dueAt" value={draft.dueAt} onChange={event=>change("dueAt",event.target.value)} className="field font-normal" /></label>
      </div>
      <p className="text-sm text-slate-500">تُدار الحالة ونسبة الإنجاز والمراحل والمبالغ من خطة التنفيذ. عملة المشروع مقفلة بعد الإنشاء.</p>
      <SaveButton saving={saving||conflict||newerList} label="حفظ بيانات المشروع" />
  </form>;
}

function ProjectCoreFields({ project, draft, change }: { project?: Project; draft?: ProjectEditFields; change?: <K extends keyof ProjectEditFields>(key: K, value: ProjectEditFields[K])=>void }) {
  return <>
    <label className="grid gap-2 font-bold">
      اسم المشروع
      <input name="title" defaultValue={draft ? undefined : project?.title || ""} value={draft?.title} onChange={event=>change?.("title",event.target.value)} required minLength={2} placeholder="اسم المشروع" className="field font-normal" />
    </label>
    <label className="grid gap-2 font-bold">
      الوصف المختصر
      <textarea name="description" defaultValue={draft ? undefined : project?.description || ""} value={draft?.description} onChange={event=>change?.("description",event.target.value)} placeholder="ملخص سريع يوضح فكرة المشروع" rows={3} className="field font-normal" />
    </label>
    <label className="grid gap-2 font-bold">
      تفاصيل الاتفاق ونطاق العمل
      <textarea name="agreementDetails" defaultValue={draft ? undefined : project?.agreementDetails || ""} value={draft?.agreementDetails} onChange={event=>change?.("agreementDetails",event.target.value)} placeholder="ما الذي يشمله المشروع وما الذي سيتم تنفيذه؟" rows={5} className="field font-normal" />
    </label>
    <label className="grid gap-2 font-bold">
      الخطة المالية
      <textarea name="financialPlan" readOnly={Boolean(project)} defaultValue={project?.financialPlan || ""} placeholder="قيمة الاتفاق، الدفعات، ومواعيدها" rows={4} className="field font-normal" />
    </label>
    <label className="grid gap-2 font-bold">
      العملة
      <select name="currency" defaultValue={project?.currency || "USD"} disabled={Boolean(project)} required className="field font-normal">
        <option value="USD">دولار</option>
        <option value="EUR">يورو</option>
        <option value="SYP">ليرة سورية</option>
        <option value="TRY">ليرة تركية</option>
      </select>
    </label>
    <label className="grid gap-2 font-bold">
      مراحل المشروع
      <textarea name="stages" readOnly={Boolean(project)} defaultValue={project?.stages || ""} placeholder={"اكتب كل مرحلة في سطر مستقل\nمثال: التحليل\nالتصميم\nالتنفيذ"} rows={5} className="field font-normal" />
    </label>
  </>;
}

function ProjectDueDateInput({value}:{value:string|null}) {
  return <NativeDateInput label="موعد التسليم" ariaLabel="موعد التسليم: يوم ثم شهر ثم سنة" value={value?.slice(0,10)||""} />;
}

function NativeDateInput({ label, ariaLabel, value = "" }: { label: string; ariaLabel: string; value?: string }) {
  return <label className="grid gap-2 font-bold">
    <span>{label}</span>
    <DateInput name="dueAt" defaultValue={value} aria-label={ariaLabel} className="field font-normal" />
  </label>;
}

function ProjectLinksFields({ initialLinks = [], value, onChange }: { initialLinks?: string[]; value?: string[]; onChange?: (links: string[])=>void }) {
  const [localLinks, setLocalLinks] = useState(initialLinks.length ? initialLinks : [""]);
  const links = value ?? localLinks;
  const setLinks = (next: (items:string[])=>string[]) => { if (value !== undefined && onChange) onChange(next(value)); else setLocalLinks(next); };

  return <fieldset className="grid gap-3 rounded-xl border border-[#D8D2C4] p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <legend className="font-black">روابط المشروع</legend>
        <p className="mt-1 text-xs text-slate-500">أضف أي عدد من الروابط. يمكنك كتابة الرابط كاملًا أو بدون https:// وسيُستكمل تلقائيًا.</p>
      </div>
      <button type="button" onClick={() => setLinks((items) => [...items, ""])} className="flex items-center gap-2 rounded-lg border border-[#D8D2C4] px-3 py-2 text-sm font-bold">
        <Plus className="h-4 w-4" />إضافة رابط
      </button>
    </div>
    {links.map((link, index) => (
      <div key={index} className="flex gap-2">
        <input
          name="links"
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          dir="ltr"
          value={link}
          onChange={(event) => setLinks((items) => items.map((item, itemIndex) => itemIndex === index ? event.target.value : item))}
          onBlur={(event) => {
            const value = event.currentTarget.value.trim();
            if (!value || /^https?:\/\//i.test(value)) return;
            const normalized = `https://${value.replace(/^\/+/, "")}`;
            setLinks((items) => items.map((item, itemIndex) => itemIndex === index ? normalized : item));
          }}
          placeholder="example.com أو https://example.com"
          className="field min-w-0 flex-1 text-left font-normal"
        />
        <button
          type="button"
          aria-label="حذف الرابط"
          onClick={() => setLinks((items) => items.length === 1 ? [""] : items.filter((_, itemIndex) => itemIndex !== index))}
          className="rounded-xl border border-red-200 px-3 text-red-700"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    ))}
  </fieldset>;
}

function ProjectAttachmentsInput({ files = [] }: { files?: Project["files"] }) {
  const attachments = files.filter((file) => file.kind === "PROJECT_ATTACHMENT");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  function clearSelection() {
    setSelectedFiles([]);
    if (inputRef.current) inputRef.current.value = "";
  }

  function addFiles(fileList: FileList | null) {
    const addedFiles = Array.from(fileList || []);
    const mergedFiles = [...selectedFiles, ...addedFiles].filter(
      (file, index, allFiles) => allFiles.findIndex((candidate) => projectFileIdentity(candidate) === projectFileIdentity(file)) === index,
    );
    setSelectedFiles(mergedFiles);
    if (inputRef.current && typeof DataTransfer !== "undefined") {
      const transfer = new DataTransfer();
      mergedFiles.forEach((file) => transfer.items.add(file));
      inputRef.current.files = transfer.files;
    }
  }

  function removeFile(fileIndex: number) {
    const remainingFiles = selectedFiles.filter((_, index) => index !== fileIndex);
    setSelectedFiles(remainingFiles);
    if (inputRef.current && typeof DataTransfer !== "undefined") {
      const transfer = new DataTransfer();
      remainingFiles.forEach((file) => transfer.items.add(file));
      inputRef.current.files = transfer.files;
    }
  }

  return <fieldset className="grid gap-3 rounded-xl border border-[#D8D2C4] p-4">
    <div>
      <legend className="font-black">مرفقات المشروع</legend>
      <p className="mt-1 text-xs text-slate-500">يمكن اختيار عدة ملفات. الحد الأقصى 25 ميغابايت لكل ملف.</p>
    </div>
    {!!attachments.length && <div className="flex flex-wrap gap-2">
      {attachments.map((file) => (
        <a key={file.id} href={`/api/client/files/${file.id}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-lg bg-[#F7F3EB] px-3 py-2 text-sm font-bold text-[#9A7D43]">
          <Paperclip className="h-4 w-4" />{file.name}
        </a>
      ))}
    </div>}
    <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-[#B89A5A] bg-[#F7F3EB] p-4 font-bold">
      <Paperclip className="h-5 w-5" />
      <span>{selectedFiles.length ? "إضافة ملفات أخرى" : "اختيار ملفات من الجهاز"}</span>
      <input
        ref={inputRef}
        name="attachments"
        type="file"
        multiple
        accept=".pdf,.doc,.docx,.xls,.xlsx,.zip,.png,.jpg,.jpeg,.webp,.txt"
        onChange={(event) => addFiles(event.target.files)}
        className="sr-only"
      />
    </label>
    {!!selectedFiles.length && <div className="grid gap-2 rounded-lg bg-emerald-50 p-3 text-sm font-bold text-emerald-800" aria-live="polite">
      <p>الملفات الجاهزة للرفع:</p>
      {selectedFiles.map((file, index) => <div key={projectFileIdentity(file)} className="group flex items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-blue-950 shadow-sm transition hover:border-blue-300 hover:bg-blue-100/70">
        <p className="min-w-0 truncate" dir="auto">{file.name}</p>
        <button type="button" onClick={() => removeFile(index)} className="shrink-0 rounded-full bg-white p-2 text-blue-700 opacity-100 shadow-sm transition hover:bg-red-50 hover:text-red-700 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100" aria-label={`إزالة ${file.name}`}><X className="h-4 w-4" /></button>
      </div>)}
      <button type="button" onClick={clearSelection} className="w-fit text-xs underline underline-offset-4">إزالة كل الملفات</button>
    </div>}
  </fieldset>;
}

function projectFileIdentity(file: File) {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function DeliveryFilesInput() {
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  function syncFiles(files: File[]) {
    setSelectedFiles(files);
    if (inputRef.current && typeof DataTransfer !== "undefined") {
      const transfer = new DataTransfer();
      files.forEach((file) => transfer.items.add(file));
      inputRef.current.files = transfer.files;
    }
  }

  function addFiles(fileList: FileList | null) {
    const mergedFiles = [...selectedFiles, ...Array.from(fileList || [])].filter(
      (file, index, allFiles) => allFiles.findIndex((candidate) => projectFileIdentity(candidate) === projectFileIdentity(file)) === index,
    );
    syncFiles(mergedFiles);
  }

  return <fieldset className="grid gap-3 rounded-xl border border-[#D8D2C4] p-4">
    <div>
      <legend className="font-black">رفع ملفات من الجهاز</legend>
      <p className="mt-1 text-xs text-slate-500">يمكن اختيار عدة ملفات، بحد أقصى 25 ميغابايت لكل ملف.</p>
    </div>
    <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-[#B89A5A] bg-[#F7F3EB] p-4 font-bold">
      <Paperclip className="h-5 w-5" />
      <span>{selectedFiles.length ? "إضافة ملفات أخرى" : "اختيار ملفات من الجهاز"}</span>
      <input ref={inputRef} name="attachments" type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.zip,.png,.jpg,.jpeg,.webp,.txt" onChange={(event) => addFiles(event.target.files)} className="sr-only" />
    </label>
    {!!selectedFiles.length && <div className="grid gap-2" aria-live="polite">
      {selectedFiles.map((file, index) => <div key={projectFileIdentity(file)} className="group flex items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-sm font-bold text-blue-950">
        <p className="min-w-0 truncate" dir="auto">{file.name}</p>
        <button type="button" onClick={() => syncFiles(selectedFiles.filter((_, fileIndex) => fileIndex !== index))} className="shrink-0 rounded-full bg-white p-2 text-blue-700 shadow-sm hover:bg-red-50 hover:text-red-700" aria-label={`إزالة ${file.name}`}><X className="h-4 w-4" /></button>
      </div>)}
      <button type="button" onClick={() => syncFiles([])} className="w-fit text-xs underline underline-offset-4">إزالة كل الملفات</button>
    </div>}
  </fieldset>;
}

function ProjectSelect({ projects, optional = false }: { projects: Project[]; optional?: boolean }) {
  return <select name="projectId" required={!optional} className="field"><option value="">{optional ? "رسالة عامة — دون مشروع" : "اختر المشروع"}</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</select>;
}

function SaveButton({ saving, label }: { saving: boolean; label: string }) {
  return <button disabled={saving} className="w-fit rounded-xl bg-[#B89A5A] px-5 py-3 font-black disabled:opacity-50">{saving ? "جارٍ الحفظ..." : label}</button>;
}

function ListEmpty({ empty, text, children }: { empty: boolean; text: string; children: React.ReactNode }) {
  return <div className="grid gap-3">{empty ? <div className="rounded-2xl border border-dashed border-[#D8D2C4] bg-white p-8 text-center text-slate-500">{text}</div> : children}</div>;
}

function ReadOnly({ label, value }: { label: string; value: string | null | undefined }) {
  return <div><p className="font-black">{label}</p><p className="mt-1 whitespace-pre-wrap leading-6 text-slate-600">{value || "لم تُضف هذه البيانات بعد."}</p></div>;
}
