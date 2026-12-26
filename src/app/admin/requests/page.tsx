"use client";
import { useCallback, useEffect, useState } from "react";
import { AdminShell } from "@/components/admin/admin-shell";
import { useDashboardI18n } from "@/components/dashboard-i18n-provider";
type RequestRow = { id: string; kind: string; subject: string; fields: { name: string; label: string; value: string }[]; attachmentNames: string[]; deliveryStatus: string; createdAt: string; referralId: string | null };
export default function PublicRequestsPage() {
  const { lang } = useDashboardI18n();
  const ar = lang === "ar";
  const [rows, setRows] = useState<RequestRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(async (next?: string) => {
    try {
      const r = await fetch("/api/admin/requests" + (next ? "?cursor=" + encodeURIComponent(next) : ""), { cache: "no-store" });
      if (!r.ok) throw new Error("unavailable");
      const result = await r.json();
      setRows((old) => next ? [...old, ...result.requests] : result.requests);
      setCursor(result.nextCursor);
      setError(false);
    } catch { setError(true); }
  }, []);
  useEffect(() => { void Promise.resolve().then(() => load()); }, [load]);
  return <AdminShell active="requests" title={ar ? "طلبات الموقع" : "Public Requests"} description={ar ? "الطلبات المحفوظة مستقلًا عن البريد" : "Durable requests saved independently of email"}>
    <button type="button" className="rounded-xl border p-3" onClick={() => void load()}>{ar ? "تحديث" : "Refresh"}</button>
    {error && <p role="alert">{ar ? "تعذر تحميل الطلبات أو لا تملك صلاحية عرضها." : "Requests are unavailable or access is denied."}</p>}
    {!error && !rows.length && <p>{ar ? "لا توجد طلبات." : "No requests."}</p>}
    <div className="grid gap-3">{rows.map((row) => <article key={row.id} className="rounded-xl border p-4 break-words">
      <h2 className="font-bold" data-no-dashboard-translate>{row.subject}</h2>
      <p>{new Date(row.createdAt).toLocaleString(ar ? "ar" : "en")} · {ar ? "حالة إشعار البريد" : "Email notification"}: {row.deliveryStatus === "ACCEPTED" ? (ar ? "قبله مزود البريد" : "Provider accepted") : (ar ? "غير مؤكد" : "Not confirmed")}</p>
      <dl data-no-dashboard-translate>{row.fields.map((field, i) => <div key={i}><dt className="font-bold">{field.label}</dt><dd className="whitespace-pre-wrap">{field.value}</dd></div>)}</dl>
      {row.referralId && <a href="/admin/referrals" className="underline">{ar ? "الإحالة محفوظة" : "Referral saved"}</a>}
      {row.attachmentNames.map((name, i) => <a key={i} href={`/api/admin/requests?id=${encodeURIComponent(row.id)}&attachment=${i}`} className="block underline" data-no-dashboard-translate>{name}</a>)}
    </article>)}</div>
    {cursor && <button type="button" onClick={() => void load(cursor)}>{ar ? "المزيد" : "Load more"}</button>}
  </AdminShell>;
}
