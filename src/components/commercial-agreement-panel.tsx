"use client";

import { useState } from "react";
import { useDashboardI18n } from "@/components/dashboard-i18n-provider";

export type CommercialAgreementView = {
 version:string; acceptedAt:string|null; actorId:string|null; ready:boolean;
 snapshot:{title:string;description:string|null;agreementDetails:string|null;currency:string;financialPlan:string|null;stages:string|null;dueAt:string|null;links:string[];pricedStages:Array<{id:string;name:string;position:number;amount:string;currency:string}>};
};
export function CommercialAgreementPanel({projectId,agreement,onAccepted}:{projectId:string;agreement:CommercialAgreementView;onAccepted:()=>void}) {
 const {lang}=useDashboardI18n(); const t=(ar:string,en:string)=>lang==="en"?en:ar;
 const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const snapshot=agreement.snapshot;
 async function accept() {
  if (!confirmed||busy||agreement.acceptedAt||!agreement.ready)return;
  setBusy(true);setMessage("");
  try{
   const r=await fetch("/api/client/agreements",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({projectId,version:agreement.version,accept:true})});
   if (!r.ok){setMessage(t("تعذر قبول الاتفاق. أعد تحميل الصفحة وراجع الإصدار الحالي.","Unable to accept. Reload and review the current agreement."));return;}
   onAccepted();
  }catch{setMessage(t("تعذر الاتصال بالخادم.","Unable to connect."));}
  finally{setBusy(false);}
 }
 return <section className="mt-5 rounded-xl border border-slate-200 p-4">
  <h4 className="font-black">{t("الاتفاق التجاري","Commercial agreement")}</h4>
  <dl className="mt-3 space-y-2 text-sm">
   <div><dt className="font-bold">{t("اسم المشروع","Project title")}</dt><dd data-no-dashboard-translate>{snapshot.title}</dd></div>
   <div><dt className="font-bold">{t("وصف المشروع","Project description")}</dt><dd data-no-dashboard-translate className="whitespace-pre-wrap">{snapshot.description||"—"}</dd></div>
   <div><dt className="font-bold">{t("نطاق العمل وشروط الاتفاق","Scope and commercial terms")}</dt><dd data-no-dashboard-translate className="whitespace-pre-wrap">{snapshot.agreementDetails||"—"}</dd></div>
   <div><dt className="font-bold">{t("الخطة المالية والعملة","Financial plan and currency")}</dt><dd data-no-dashboard-translate className="whitespace-pre-wrap">{snapshot.financialPlan||"—"} · {snapshot.currency}</dd></div>
   <div><dt className="font-bold">{t("المراحل والأسعار المعتمدة","Stages and agreed prices")}</dt><dd data-no-dashboard-translate>{snapshot.pricedStages.length?<ul>{snapshot.pricedStages.map(stage=><li key={stage.id}>{stage.position}. {stage.name} — {stage.amount} {stage.currency}</li>)}</ul>:snapshot.stages||"—"}</dd></div>
   <div><dt className="font-bold">{t("موعد التسليم","Delivery date")}</dt><dd>{snapshot.dueAt||"—"}</dd></div>
   <div><dt className="font-bold">{t("روابط الاتفاق","Agreement links")}</dt><dd data-no-dashboard-translate>{snapshot.links.map(link=><div key={link} className="break-all">{link}</div>)}</dd></div>
   <div><dt className="font-bold">{t("إصدار الاتفاق","Agreement version")}</dt><dd className="break-all" dir="ltr">{agreement.version}</dd></div>
  </dl>
  {agreement.acceptedAt?<p className="mt-3 text-green-700 font-bold">{t("تم قبول الإصدار الحالي في","Current version accepted on")} {new Date(agreement.acceptedAt).toLocaleString(lang==="en"?"en":"ar")}</p>:!agreement.ready?<p className="mt-3">{t("بانتظار استكمال الشروط من الإدارة؛ لا يمكن إصدار فاتورة جديدة.","Waiting for the administrator to complete the terms; new invoices are blocked.")}</p>:<>
   <label className="mt-4 flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/>{t("قرأت الشروط والأسعار وأوافق على هذا الإصدار المحدد. قد تصدر مطالبة دفع المرحلة الأولى بعد القبول.","I have reviewed and accept these terms and prices for this exact version. The first-stage invoice may be issued after acceptance.")}</label>
   <button type="button" disabled={!confirmed||busy} onClick={()=>void accept()} className="mt-3 rounded-lg bg-slate-900 px-4 py-2 font-bold text-white disabled:opacity-50">{busy?t("جارٍ الحفظ","Saving"):t("توثيق قبول الاتفاق","Record agreement acceptance")}</button>
  </>}
  {message&&<p role="alert" className="mt-2 text-red-700">{message}</p>}
 </section>;
}
