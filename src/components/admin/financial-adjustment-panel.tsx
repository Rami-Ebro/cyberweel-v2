"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useDashboardI18n } from "@/components/dashboard-i18n-provider";

type Source = { id: string; label: string; amount: string; currency: string };
type Row = {id:string;originalInvoiceId?:string;rewardId?:string;refundId?:string;corrections?:Array<{amount:string;status:string}>;refund?:{originalInvoice:{number:string}};amount:string;currency:string;status:string;reason:string;reference:string|null;evidence:string|null;originalInvoice?:{number:string};reward?:{project:{title:string};projectStage:{name:string}}};
export function FinancialAdjustmentPanel({kind,sources,onChanged}:{kind:"refund"|"recovery"|"correction";sources:Source[];onChanged:()=>void}) {
  const {lang}=useDashboardI18n();
  const en=lang==="en", t=(ar:string,english:string)=>en?english:ar;
  const [rows,setRows]=useState<Row[]>([]);
  const [refundSources,setRefundSources]=useState<Source[]>([]);
  const [isOwner,setOwner]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [sourceId,setSourceId]=useState("");
  const [executing,setExecuting]=useState<string|null>(null);
  const pendingKey=useRef<{ signature:string;key:string }|null>(null);
  const choices=kind==="correction"?refundSources:sources;
  const source=choices.find(item=>item.id===sourceId);
  const load=useCallback(async()=>{
    const response=await fetch("/api/admin/financial-adjustments",{cache:"no-store"});
    if(!response.ok) return;
    const data=await response.json();
    setRows(kind==="refund"?data.refunds:kind==="correction"?data.corrections:data.recoveries);
    if(kind==="correction")setRefundSources((data.refunds as Row[]).filter(row=>row.status==="EXECUTED").map(row=>({id:row.id,label:row.originalInvoice?.number??row.id,amount:(Number(row.amount)-(row.corrections??[]).filter(c=>c.status==="EXECUTED").reduce((sum,c)=>sum+Number(c.amount),0)).toFixed(2),currency:row.currency})).filter(row=>Number(row.amount)>0));
    setOwner(Boolean(data.isOwner));
  },[kind]);
  useEffect(()=>{
    void Promise.resolve().then(load);
    const refresh=()=>void load();
    window.addEventListener("cw-financial-adjustment",refresh);
    return ()=>window.removeEventListener("cw-financial-adjustment",refresh);
  },[load]);
  async function send(payload:Record<string,unknown>) {
    setBusy(true);setMessage("");
    try{
      const res=await fetch("/api/admin/financial-adjustments",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind,...payload})});
      if(!res.ok) { const data=await res.json().catch(()=>null);throw new Error(en?"Operation rejected; verify the status, evidence and amount.":data?.error||"تعذر حفظ العملية"); }
      setMessage(t("تم تسجيل القيد دون تحويل أي أموال","Record saved. No money was transferred."));
      await load();window.dispatchEvent(new Event("cw-financial-adjustment"));onChanged();return true;
    }catch(error){setMessage(error instanceof Error?error.message:t("تعذر حفظ العملية","Unable to save adjustment"));return false;}finally{setBusy(false);}
  }
  async function draft(event:FormEvent<HTMLFormElement>){
    event.preventDefault(); if(!source)return;
    const form=event.currentTarget,data=new FormData(form);
    const fields={ [kind==="refund"?"originalInvoiceId":kind==="correction"?"refundId":"rewardId"]:source.id,amount:data.get("amount"),currency:source.currency,reason:data.get("reason") };
    const signature=JSON.stringify(fields);
    if(pendingKey.current?.signature!==signature) pendingKey.current={signature,key:crypto.randomUUID()};
    if(await send({verb:"create",requestKey:pendingKey.current!.key,...fields})){pendingKey.current=null;form.reset();setSourceId("");}
  }
  async function execute(event:FormEvent<HTMLFormElement>,id:string){
    event.preventDefault();const data=new FormData(event.currentTarget);
    const date=new Date(String(data.get("executedAt")));
    if(!Number.isFinite(date.getTime()))return;
    if(await send({verb:"execute",id,reference:data.get("reference"),evidence:data.get("evidence"),executedAt:date.toISOString()}))setExecuting(null);
  }
  const labels:Record<string,string>={DRAFT:t("مسودة","Draft"),APPROVED:t("معتمد","Approved"),EXECUTED:t("منفذ","Executed"),CANCELLED:t("ملغى","Cancelled")};
  return <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900">
    <h2 className="text-xl font-black">{kind==="refund"?t("المرتجعات المعتمدة المرتبطة","Linked refund register"):kind==="correction"?t("تصحيح مرتجع منفذ بقيد مستقل","Documented executed-refund correction"):t("استرداد العمولة المدفوعة","Manual commission recovery")}</h2>
    <p className="mt-2 text-sm text-slate-500">{t("مسودة ← اعتماد المالك ← تسجيل التنفيذ الفعلي مع مرجع وإثبات. لا يحرك هذا السجل الأموال ولا يقاصّ الأرصدة تلقائياً.","Draft → owner approval → record completed external transfer with reference and evidence. This register does not move money or automatically offset balances.")}</p>
    {message&&<p role="status" className="my-3 rounded-lg border p-3">{message}</p>}
    <form onSubmit={draft} className="mt-4 grid gap-3 md:grid-cols-3">
      <label className="grid gap-1">{kind==="refund"?t("الفاتورة المدفوعة","Paid invoice"):kind==="correction"?t("المرتجع المنفذ","Executed refund"):t("المكافأة المدفوعة","Paid reward")}<select required value={sourceId} onChange={e=>setSourceId(e.target.value)} className="field"><option value="">{t("اختر","Choose")}</option>{choices.map(s=><option key={s.id} value={s.id}>{s.label} — {s.amount} {s.currency}</option>)}</select></label>
      <label className="grid gap-1">{t("المبلغ","Amount")} ({source?.currency||"—"})<input className="field" name="amount" type="number" min="0.01" step="0.01" max={source?.amount} required /></label>
      <label className="grid gap-1">{t("سبب العملية","Reason")}<input className="field" name="reason" required maxLength={1000}/></label>
      <button disabled={busy||!source} className="rounded-xl bg-slate-800 px-5 py-3 text-white disabled:opacity-50 md:col-span-3">{t("إنشاء مسودة","Create draft")}</button>
    </form>
    <div className="mt-4 grid gap-3">{rows.map(row=><article key={row.id} className="rounded-xl border p-4">
      <div className="flex flex-wrap items-center gap-3"><strong>{row.originalInvoice?.number||row.refund?.originalInvoice.number||[row.reward?.project.title,row.reward?.projectStage.name].filter(Boolean).join(" · ")}</strong><span>{row.amount} {row.currency} · {labels[row.status]}</span><span>{row.reason}</span></div>
      {row.status==="EXECUTED"&&<p className="mt-2 break-all text-sm">{t("مرجع التنفيذ","Execution reference")}: {row.reference}</p>}
      <div className="mt-3 flex flex-wrap gap-3">
        {row.status==="DRAFT"&&isOwner&&<button type="button" disabled={busy} onClick={()=>void send({verb:"approve",id:row.id})} className="rounded-lg border px-3 py-2">{t("اعتماد المالك","Owner approval")}</button>}
        {row.status==="APPROVED"&&<button type="button" disabled={busy} onClick={()=>setExecuting(row.id)} className="rounded-lg border px-3 py-2">{t("توثيق التنفيذ الخارجي","Record external execution")}</button>}
        {(row.status==="DRAFT"||row.status==="APPROVED")&&<button type="button" disabled={busy} onClick={()=>{const reason=window.prompt(t("سبب الإلغاء","Cancellation reason"));if(reason?.trim())void send({verb:"cancel",id:row.id,reason})}} className="rounded-lg border px-3 py-2">{t("إلغاء","Cancel")}</button>}
      </div>
      {executing===row.id&&row.status==="APPROVED"&&<form onSubmit={e=>void execute(e,row.id)} className="mt-3 grid gap-3 md:grid-cols-3">
        <label>{t("مرجع التحويل الفريد","Unique external transfer reference")}<input className="field" name="reference" maxLength={180} required/></label>
        <label>{t("دليل التنفيذ المتحقق منه خارج النظام","Externally verified evidence description")}<input className="field" name="evidence" maxLength={2000} required/></label>
        <label>{t("وقت التنفيذ الفعلي بعد الاعتماد","Actual execution time after approval")}<input className="field" type="datetime-local" name="executedAt" step="1" required/></label>
        <button disabled={busy} className="rounded-lg bg-slate-800 px-3 py-2 text-white md:col-span-3">{t("تسجيل التنفيذ مع الدليل (لا تحويل)","Record execution evidence (no transfer)")}</button>
      </form>}
    </article>)}</div>
    {!rows.length&&<p className="mt-4 text-sm">{t("لا توجد قيود","No adjustment records")}</p>}
  </section>;
}
