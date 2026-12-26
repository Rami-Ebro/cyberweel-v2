"use client";
import { useCallback, useEffect, useState } from "react";
import { AdminShell } from "@/components/admin/admin-shell";
import { useDashboardI18n } from "@/components/dashboard-i18n-provider";
type Row = { id:string; kind:string; status:string; attempts:number; providerEvent:string|null; errorCode:string|null; createdAt:string; acceptedAt:string|null; deliveredAt:string|null; lastCheckedAt:string|null; nextAttemptAt:string|null };
export default function MailDeliveryPage() {
  const {lang}=useDashboardI18n(), ar=lang==="ar";
  const [rows,setRows]=useState<Row[]>([]), [busy,setBusy]=useState(false), [message,setMessage]=useState("");
  const [counts,setCounts]=useState<{status:string;_count:{_all:number}}[]>([]);
  const load=useCallback(async()=>{
    const r=await fetch("/api/admin/mail-delivery",{cache:"no-store"});if(!r.ok) throw new Error("unavailable");
    const data=await r.json(); setRows(data.deliveries);setCounts(data.counts);
  },[]);
  useEffect(()=>{
    const refresh=()=>{void load().catch(()=>setMessage(ar?"غير متاح أو لا تملك الصلاحية":"Unavailable or access denied"));};
    const first=window.setTimeout(refresh,0);
    const timer=window.setInterval(()=>{if(document.visibilityState==="visible") refresh();},30_000);
    return ()=>{window.clearTimeout(first);window.clearInterval(timer);};
  },[load,ar]);
  async function run() {
    setBusy(true);setMessage("");
    try {
      const r=await fetch("/api/admin/mail-delivery",{method:"POST"});
      if(!r.ok)throw new Error("unavailable");
      const d=await r.json();await load();
      setMessage(ar?`محاولات الإرسال: ${d.attempted} · حالات تحقق منها المزود: ${d.checked}`:`Send attempts: ${d.attempted} · Provider status checks: ${d.checked}`);
    }catch{setMessage(ar?"تعذر تحديث سجل البريد":"Could not update delivery log");}finally{setBusy(false);}
  }
  const labels:Record<string,[string,string]>={PENDING:["قيد الانتظار","Pending"],SENDING:["قيد الإرسال","Sending"],RETRY:["إعادة محاولة مجدولة","Retry scheduled"],ACCEPTED:["قبله المزود فقط","Provider accepted only"],DELIVERED:["أكد المزود تسليمه","Provider-reported delivered"],DELAYED:["تأخر التسليم","Delayed"],UNKNOWN:["غير مؤكد — لا إعادة تلقائية","Unknown — no automatic retry"],FAILED:["فشل الإرسال","Send failed"],FAILED_DELIVERY:["فشل التسليم","Delivery failed"],BOUNCED:["ارتد البريد","Bounced"],COMPLAINED:["شكوى بريدية","Complaint"],SUPPRESSED:["حظر المزود الإرسال","Suppressed by provider"]};
  const label=(status:string)=>labels[status]?.[ar?0:1]||status;
  const kinds:Record<string,[string,string]>={PUBLIC_REQUEST:["طلب من الموقع","Public request"],INVITATION:["دعوة حساب","Account invitation"],PASSWORD_RESET:["استعادة كلمة المرور","Password reset"]};
  const kindLabel=(kind:string)=>kinds[kind]?.[ar?0:1]||kind;

  return <AdminShell active="mail-delivery" title={ar?"مراقبة البريد":"Email delivery monitoring"} description={ar?"سجل آمن للمالك فقط. قبول المزود لا يثبت الوصول إلى صندوق البريد.":"Owner-only metadata. Provider acceptance does not mean inbox delivery."}>
    <button className="rounded-xl border p-3 disabled:opacity-50" disabled={busy} onClick={()=>void run()}>{ar?"تحقق وحاول إرسال الطلبات المستحقة":"Check status and retry due requests"}</button>
    <p role="status">{message}</p>
    <ul className="flex flex-wrap gap-3">{counts.map(c=><li key={c.status}>{label(c.status)}: {c._count._all}</li>)}</ul>
    <div className="grid gap-2">{rows.map(r=><article key={r.id} className="rounded-xl border p-3"><p>{kindLabel(r.kind)} · {label(r.status)} · {new Date(r.createdAt).toLocaleString(ar?"ar":"en")}</p><p>{ar?"المحاولات":"Attempts"}: {r.attempts} · {r.errorCode||"—"}</p>{r.nextAttemptAt&&<p>{ar?"أقرب موعد لإعادة المحاولة":"Retry eligible from"}: {new Date(r.nextAttemptAt).toLocaleString(ar?"ar":"en")}</p>}{r.deliveredAt&&<p>{ar?"رصد تأكيد التسليم":"Delivery confirmation observed"}: {new Date(r.deliveredAt).toLocaleString(ar?"ar":"en")}</p>}</article>)}</div>
  </AdminShell>;
}
