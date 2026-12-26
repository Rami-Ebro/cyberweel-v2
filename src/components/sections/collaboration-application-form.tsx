"use client";

import { partnerContactError, partnerPhoneDigits, validatePhone, PHONE_ERROR_AR, PHONE_ERROR_EN } from "@/lib/partner-contact";
import { PhoneInput } from "@/components/ui/phone-input";
import { FormEvent, useRef, useState } from "react";
import { Check, Copy, Facebook, Instagram, Linkedin, MessageCircle, MoreHorizontal, Send } from "lucide-react";
import { translateDashboardText, applicationErrorMessage } from "@/lib/dashboard-i18n";

const workAreas = ["البرمجة والتطوير", "التصميم وتجربة المستخدم", "التسويق الرقمي", "تحليل الأعمال", "الذكاء الاصطناعي والأتمتة", "إدارة المشاريع", "صناعة المحتوى"];
const services = ["مواقع ومتاجر إلكترونية", "تطبيقات", "أتمتة وذكاء اصطناعي", "تصميم وهوية", "تسويق ومحتوى", "دعم تقني", "تحليل واستشارات"];
const paymentValidationMessage = "اختر طريقة دفع وأكمل تفاصيلها.";
const payments = ["شام كاش", "حوالة مالية", "تحويل بنكي", "أخرى"];
const educationLevels = ["الثانوية أو أقل", "دبلوم", "بكالوريوس", "ماجستير", "دكتوراه", "تدريب مهني / شهادة تخصصية", "أخرى"];

function CheckGroup({ name, options, step, arabic }: { name: string; options: string[]; step: number; arabic: boolean }) {
  return <div className="grid gap-2 sm:grid-cols-2">{options.map((option) => <label key={option} className="flex cursor-pointer items-center gap-3 rounded-xl border bg-white p-3"><input data-step={step} type="checkbox" name={name} value={option} className="size-4 accent-ink" /><span>{translateDashboardText(option, arabic ? "ar" : "en")}</span></label>)}</div>;
}

function PartnerWizard({ arabic }: { arabic: boolean }) {
  const tr = (text: string) => translateDashboardText(text, arabic ? "ar" : "en");
  const formRef = useRef<HTMLFormElement>(null);
  const [step, setStep] = useState(1);
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [availability, setAvailability] = useState("");
  const [educationLevel, setEducationLevel] = useState("");
  const [otherPayment, setOtherPayment] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const sending = useRef(false);

  function contactError(field: string) {
    const messages: Record<string, string> = {
      name: arabic ? "أدخل الاسم الكامل." : "Enter your full name.",
      email: arabic ? "تحقق من عنوان البريد الإلكتروني." : "Check your email address.",
      phone: arabic ? PHONE_ERROR_AR : PHONE_ERROR_EN,
    };
    setStep(1);
    setState("error");
    setErrorMessage(messages[field]);
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLInputElement>(`input[name="${field}"]`)?.focus());
  }

  function validContact(form: FormData) {
    const problem = partnerContactError(String(form.get("name") ?? ""), String(form.get("email") ?? ""), String(form.get("phone") ?? ""));
    if (problem) contactError(problem);
    return !problem;
  }

  function next() {
    const form = formRef.current;
    if (!form || sending.current || step >= 5) return;
    if (step === 1 && !validContact(new FormData(form))) return;
    const fields = Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[data-step="${step}"]`));
    if (!fields.every((field) => field.reportValidity())) return;
    const requiredGroup = step === 2 ? ["workAreas", "supportServices"] : [];
    for (const name of requiredGroup) {
      if (!form.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)) {
        form.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.focus();
        setErrorMessage(tr("يرجى إكمال الحقول المطلوبة في هذه المرحلة والتأكد من صحة البيانات."));
        setState("error");
        return;
      }
    }
    setState("idle");
    setErrorMessage("");
    setStep((value) => Math.min(5, value + 1));
  }

  async function submit() {
    const element = formRef.current;
    if (step !== 5 || !element || sending.current) return;
    const form = new FormData(element);
    if (!validContact(form) || !element.reportValidity()) return;
    const methods = form.getAll("paymentMethods");
    if (!methods.length || (methods.includes("أخرى") && !String(form.get("otherPaymentMethod") ?? "").trim())) {
      setErrorMessage(paymentValidationMessage);
      return setState("error");
    }
    sending.current = true;
    setState("sending");
    setErrorMessage("");
    try {
      const response = await fetch("/api/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...Object.fromEntries(form.entries()), type: "PARTNER",
          phone: partnerPhoneDigits(String(form.get("phone") ?? "")),
          workAreas: form.getAll("workAreas"), supportServices: form.getAll("supportServices"), paymentMethods: methods,
        }),
      });
      const result = await response.json().catch(() => null);
      if (response.ok && result?.ok === true) return setState("done");
      setState("error");
      if (response.status === 429) {
        const seconds = Number(response.headers.get("Retry-After"));
        if (Number.isFinite(seconds) && seconds > 0) {
          const minutes = Math.ceil(seconds / 60);
          setErrorMessage(arabic ? `تكررت المحاولات. أعد المحاولة بعد ${minutes} دقيقة.` : `Too many attempts. Retry in ${minutes} min.`);
        } else {
          setErrorMessage(arabic ? "تكررت المحاولات. حاول لاحقاً." : "Too many attempts. Try again later.");
        }
      } else if (result?.error === "INVALID_APPLICATION") {
        if (["name", "email", "phone"].includes(result.field)) return contactError(result.field);
        setErrorMessage(arabic ? "راجع الحقول الإلزامية في الخطوات السابقة." : "Check all required fields in the previous steps.");
      } else {
        setErrorMessage(applicationErrorMessage(result, arabic));
      }
    } catch {
      setErrorMessage(arabic ? "تعذر تأكيد استلام الطلب. تحقق من الاتصال." : "Unable to confirm receipt. Check your connection.");
      setState("error");
    } finally {
      sending.current = false;
    }
  }

  function partnerShareContent() {
    const url = `${window.location.origin}/partner?path=partner`;
    const title = arabic ? "كن شريكًا مع CyberWeel" : "Partner with CyberWeel";
    const text = arabic ? "شاركها مع من تجد فيه الكفاءة ليكون شريكًا في شبكة CyberWeel." : "Share this with someone whose skills would make them a strong CyberWeel partner.";
    return { url, title, text };
  }

  function openShareUrl(url: string) {
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function copyPartnerLink() {
    const { url } = partnerShareContent();
    try {
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2000);
      return true;
    } catch {
      setShareCopied(false);
      return false;
    }
  }

  function shareTo(platform: "whatsapp" | "telegram" | "facebook" | "linkedin") {
    const { url, text } = partnerShareContent();
    const encodedUrl = encodeURIComponent(url);
    const encodedText = encodeURIComponent(text);
    const targets = {
      whatsapp: `https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`,
      telegram: `https://t.me/share/url?url=${encodedUrl}&text=${encodedText}`,
      facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
      linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
    };
    openShareUrl(targets[platform]);
  }

  async function shareToInstagram() {
    openShareUrl("https://www.instagram.com/");
    await copyPartnerLink();
  }

  async function sharePartnerPage() {
    const { url, title, text } = partnerShareContent();
    if (navigator.share) {
      try {
        await navigator.share({ title, text, url });
      } catch {
        // Closing the native share sheet is not an application error.
      }
      return;
    }
    await copyPartnerLink();
  }

  if (state === "done") return <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-950"><h3 className="text-xl font-black">{arabic ? "تم إرسال طلب الشراكة بنجاح." : "Partnership application submitted successfully."}</h3><p className="mt-3 leading-7">{arabic ? "سيتم مراجعة البيانات وتفعيل الحساب بعد الموافقة من الإدارة." : "Your information will be reviewed and the account activated after administrative approval."}</p><p className="mt-4 inline-flex rounded-full bg-emerald-100 px-4 py-2 text-sm font-black">{arabic ? "حالة الطلب: قيد المراجعة" : "Application status: Under review"}</p><div className="mt-6 border-t border-emerald-200 pt-5"><p className="font-bold">{arabic ? "شارك صفحة «كن شريكًا» مع من تجد فيه الكفاءة؛ فقد تكون أنت بداية شراكة ناجحة." : "Share the partner page with someone whose skills stand out—you might spark a successful partnership."}</p><div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3"><button type="button" onClick={() => shareTo("whatsapp")} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400"><MessageCircle className="h-5 w-5" />WhatsApp</button><button type="button" onClick={() => shareTo("telegram")} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400"><Send className="h-5 w-5" />Telegram</button><button type="button" onClick={() => shareTo("facebook")} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400"><Facebook className="h-5 w-5" />Facebook</button><button type="button" onClick={() => shareTo("linkedin")} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400"><Linkedin className="h-5 w-5" />LinkedIn</button><button type="button" onClick={() => void shareToInstagram()} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400"><Instagram className="h-5 w-5" />Instagram</button><button type="button" onClick={() => void copyPartnerLink()} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400">{shareCopied ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}{shareCopied ? (arabic ? "تم النسخ" : "Copied") : (arabic ? "نسخ الرابط" : "Copy link")}</button></div><button type="button" onClick={() => void sharePartnerPage()} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-ink px-5 py-3 font-black text-white transition hover:opacity-90"><MoreHorizontal className="h-5 w-5" />{arabic ? "المزيد من خيارات المشاركة" : "More sharing options"}</button></div></div>;

  const titles = ["البيانات الأساسية", "معلومات العمل", "القدرة والتفرغ", "نبذة قصيرة", "معلومات الدفع"];
  const field = "w-full rounded-xl border bg-white p-3 outline-none focus:border-ink";
  return <form data-no-dashboard-translate ref={formRef} onSubmit={(event) => event.preventDefault()} className="space-y-6">
    <div aria-label={tr("تقدم التسجيل")}><div className="mb-2 flex items-center justify-between text-sm font-bold"><span>{tr(titles[step - 1])}</span><span>{step} / 5</span></div><div className="h-2 overflow-hidden rounded-full bg-stone-200"><div className="h-full bg-gold transition-all" style={{ width: `${step / 5 * 100}%` }} /></div></div>
    <section className={step === 1 ? "grid gap-4 sm:grid-cols-2" : "hidden"}>
      <input data-step="1" required name="name" maxLength={120} placeholder={tr("الاسم الكامل")} className={field} />
      <input data-step="1" required type="email" name="email" maxLength={254} placeholder={tr("البريد الإلكتروني")} className={field} />
      <input data-step="1" required type="tel" autoComplete="tel" name="phone" maxLength={40} placeholder={tr("رقم الهاتف")} className={field} />
      <input data-step="1" required type="number" min="1" max="120" name="age" inputMode="numeric" placeholder={tr("العمر")} className={field} />
      <input data-step="1" required name="countryRegion" maxLength={120} placeholder={tr("الدولة / المنطقة")} className={field} />
      <select data-step="1" required name="partnerType" defaultValue="" className={`${field} sm:col-span-2`}><option value="" disabled>{tr("نوع الشريك")}</option><option value="فرد مستقل">{tr("فرد مستقل")}</option><option value="فريق أو شركة">{tr("فريق أو شركة")}</option><option value="مستشار متخصص">{tr("مستشار متخصص")}</option></select>
    </section>
    <section className={step === 2 ? "space-y-5" : "hidden"}><div><h4 className="mb-2 font-black">{tr("مجال العمل")}</h4><CheckGroup name="workAreas" options={workAreas} step={2} arabic={arabic} /></div><div><h4 className="mb-2 font-black">{tr("الخدمات أو المجالات التي تستطيع دعمها")}</h4><CheckGroup name="supportServices" options={services} step={2} arabic={arabic} /></div><div className="grid gap-4 sm:grid-cols-2"><select data-step="2" required name="educationLevel" value={educationLevel} onChange={(event) => setEducationLevel(event.target.value)} className={field}><option value="" disabled>{tr("المستوى التعليمي / الشهادة")}</option>{educationLevels.map((value) => <option key={value} value={value}>{tr(value)}</option>)}</select>{educationLevel === "أخرى" && <input data-step="2" required name="educationLevelOther" maxLength={120} placeholder={tr("اكتب المستوى التعليمي أو الشهادة")} className={field} />}<input data-step="2" name="educationSpecialty" maxLength={160} placeholder={tr("التخصص (إن وجد)")} className={field} /><select data-step="2" required name="experienceLevel" defaultValue="" className={field}><option value="" disabled>{tr("مستوى الخبرة")}</option>{["مبتدئ", "متوسط", "متقدم", "خبير"].map((v) => <option key={v} value={v}>{tr(v)}</option>)}</select><input data-step="2" required type="number" min="0" max="70" name="experienceYears" placeholder={tr("عدد سنوات الخبرة")} className={field} /></div></section>
    <section className={step === 3 ? "space-y-4" : "hidden"}><select data-step="3" required name="availabilityType" defaultValue="" onChange={(e) => setAvailability(e.target.value)} className={field}><option value="" disabled>{tr("نوع التفرغ")}</option><option value="FULL_TIME">{tr("متفرغ بالكامل")}</option><option value="PART_TIME">{tr("متفرغ جزئياً")}</option></select>{availability === "PART_TIME" && <input data-step="3" required type="number" min="1" max="168" name="weeklyHours" placeholder={tr("عدد الساعات المتاحة أسبوعياً")} className={field} />}</section>
    <section className={step === 4 ? "space-y-3" : "hidden"}><label className="font-black" htmlFor="shortBio">{tr("نبذة قصيرة عنك أو عن خبرتك")} <span className="font-normal text-muted-foreground">{tr("(اختياري)")}</span></label><textarea data-step="4" id="shortBio" name="shortBio" maxLength={2000} rows={6} className={field} /></section>
    <section className={step === 5 ? "space-y-4" : "hidden"}><h4 className="font-black">{tr("طرق الدفع المعتمدة")}</h4><div onChange={() => { setOtherPayment(Boolean(formRef.current?.querySelector('input[name="paymentMethods"][value="أخرى"]:checked'))); if (errorMessage === paymentValidationMessage) { setErrorMessage(""); setState("idle"); } }}><CheckGroup name="paymentMethods" options={payments} step={5} arabic={arabic} /></div>{otherPayment && <input data-step="5" required name="otherPaymentMethod" maxLength={120} placeholder={tr("اكتب طريقة الدفع الأخرى")} onChange={() => { if (errorMessage === paymentValidationMessage) { setErrorMessage(""); setState("idle"); } }} className={field} />}</section>
    {state === "error" && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{errorMessage === paymentValidationMessage ? (arabic ? paymentValidationMessage : "Choose a payment method and complete its details.") : tr(errorMessage) || (arabic ? "يرجى إكمال الحقول المطلوبة في هذه المرحلة والتأكد من صحة البيانات." : "Please complete the required fields in this step and verify the information.")}</p>}
    <div className="flex gap-3"><button type="button" disabled={step === 1 || state === "sending"} onClick={() => { setState("idle"); setErrorMessage(""); setStep((v) => Math.max(1, v - 1)); }} className="rounded-xl border px-6 py-3 font-black disabled:opacity-40">{arabic ? "السابق" : "Back"}</button>{step < 5 ? <button key="next" type="button" onClick={next} className="flex-1 rounded-xl bg-ink px-6 py-3 font-black text-white">{arabic ? "التالي" : "Next"}</button> : <button key="send" type="button" onClick={submit} disabled={state === "sending"} className="flex-1 rounded-xl bg-ink px-6 py-3 font-black text-white">{state === "sending" ? (arabic ? "جارٍ الإرسال..." : "Submitting...") : (arabic ? "إرسال الطلب للمراجعة" : "Submit for review")}</button>}</div>
  </form>;
}

function AmbassadorForm({ arabic }: { arabic: boolean }) {
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [shareCopied, setShareCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const sending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    const form = new FormData(event.currentTarget);
    const parsedPhone = validatePhone(form.get("phone"));
    if (!parsedPhone.ok) {
      setState("error");
      setErrorMessage(arabic ? PHONE_ERROR_AR : PHONE_ERROR_EN);
      return;
    }
    sending.current = true;
    setState("sending");
    setErrorMessage("");
    try {
      const response = await fetch("/api/applications", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "AMBASSADOR", name: form.get("name"), email: form.get("email"), phone: parsedPhone.phone, age: form.get("age"), market: form.get("market"), details: form.get("details") }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(payload?.field === "phone" || payload?.code === "INVALID_PHONE"
          ? (arabic ? PHONE_ERROR_AR : PHONE_ERROR_EN)
          : applicationErrorMessage(payload, arabic, response.status, response.headers.get("Retry-After")));
        setState("error");
        return;
      }
      setState("done");
    } catch {
      setErrorMessage(arabic ? "تعذر تأكيد استلام الطلب. تحقق من الاتصال." : "Unable to confirm receipt. Check your connection.");
      setState("error");
    } finally {
      sending.current = false;
    }
  }

  function ambassadorShareContent() {
    const url = `${window.location.origin}/partner?path=ambassador`;
    const title = arabic ? "كن سفيرًا مع CyberWeel" : "Become a CyberWeel Ambassador";
    const text = arabic ? "شارك صفحة سفير CyberWeel مع شخص ترى أنه يستطيع بناء شبكة علاقات وفرص حقيقية." : "Share the CyberWeel Ambassador page with someone who can build meaningful connections and opportunities.";
    return { url, title, text };
  }

  function openShareUrl(url: string) {
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function copyAmbassadorLink() {
    const { url } = ambassadorShareContent();
    try {
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2000);
      return true;
    } catch {
      setShareCopied(false);
      return false;
    }
  }

  function shareTo(platform: "whatsapp" | "telegram" | "facebook" | "linkedin") {
    const { url, text } = ambassadorShareContent();
    const encodedUrl = encodeURIComponent(url);
    const encodedText = encodeURIComponent(text);
    const targets = {
      whatsapp: `https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`,
      telegram: `https://t.me/share/url?url=${encodedUrl}&text=${encodedText}`,
      facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
      linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
    };
    openShareUrl(targets[platform]);
  }

  async function shareToInstagram() {
    openShareUrl("https://www.instagram.com/");
    await copyAmbassadorLink();
  }

  async function shareAmbassadorPage() {
    const { url, title, text } = ambassadorShareContent();
    if (navigator.share) {
      try {
        await navigator.share({ title, text, url });
      } catch {
        // Closing the native share sheet is not an application error.
      }
      return;
    }
    await copyAmbassadorLink();
  }

  if (state === "done") return <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-950"><h3 className="text-xl font-black">{arabic ? "تم إرسال طلب السفير بنجاح." : "Ambassador application submitted successfully."}</h3><p className="mt-3 leading-7">{arabic ? "طلبك قيد المراجعة، ولم يُنشأ حساب الدخول بعد. بعد موافقة الإدارة سنرسل إلى بريدك رابطًا لتعيين كلمة المرور، صالحًا لمدة 24 ساعة. تحقّق أيضًا من الرسائل غير المرغوب فيها. إذا لم تصلك الدعوة بعد القبول، تواصل معنا لإعادة إرسالها." : "Your application is under review; a sign-in account has not been created yet. After approval, we will email a password setup link valid for 24 hours. Check your spam folder, and contact us to resend it if it does not arrive after approval."}</p><p className="mt-4 inline-flex rounded-full bg-emerald-100 px-4 py-2 text-sm font-black">{arabic ? "حالة الطلب: قيد المراجعة" : "Application status: Under review"}</p><div className="mt-6 border-t border-emerald-200 pt-5"><p className="font-bold">{arabic ? "شارك صفحة «كن سفيرًا» مع شخص ترى فيه القدرة على بناء العلاقات والفرص؛ فقد تكون أنت بداية فرصة جديدة له." : "Share the ambassador page with someone who can build relationships and opportunities—you might open a new door for them."}</p><div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3"><button type="button" onClick={() => shareTo("whatsapp")} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400"><MessageCircle className="h-5 w-5" />WhatsApp</button><button type="button" onClick={() => shareTo("telegram")} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400"><Send className="h-5 w-5" />Telegram</button><button type="button" onClick={() => shareTo("facebook")} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400"><Facebook className="h-5 w-5" />Facebook</button><button type="button" onClick={() => shareTo("linkedin")} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400"><Linkedin className="h-5 w-5" />LinkedIn</button><button type="button" onClick={() => void shareToInstagram()} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400"><Instagram className="h-5 w-5" />Instagram</button><button type="button" onClick={() => void copyAmbassadorLink()} className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-3 text-sm font-black transition hover:border-emerald-400">{shareCopied ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}{shareCopied ? (arabic ? "تم النسخ" : "Copied") : (arabic ? "نسخ الرابط" : "Copy link")}</button></div><button type="button" onClick={() => void shareAmbassadorPage()} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-ink px-5 py-3 font-black text-white transition hover:opacity-90"><MoreHorizontal className="h-5 w-5" />{arabic ? "المزيد من خيارات المشاركة" : "More sharing options"}</button></div></div>;

  return <form data-no-dashboard-translate onSubmit={submit} className="grid gap-4 sm:grid-cols-2"><p className="text-sm leading-7 sm:col-span-2">{arabic ? "الخطوات: تقديم الطلب ← مراجعة الإدارة ← بعد القبول يصلك بريد لتعيين كلمة المرور. لا تحتاج كلمة مرور الآن." : "Apply → administrative review → after approval, receive an email to set your password. No password is needed now."}</p><label className="grid gap-2 text-sm font-bold">{arabic ? "الاسم الكامل" : "Full name"}<input required name="name" className="rounded-lg border p-3" /></label><label className="grid gap-2 text-sm font-bold">{arabic ? "البريد الإلكتروني" : "Email"}<input required type="email" name="email" className="rounded-lg border p-3" /></label><label className="grid gap-2 text-sm font-bold">{arabic ? "رقم التواصل" : "Contact number"}<PhoneInput arabic={arabic} name="phone" maxLength={40} className="rounded-lg border p-3" onInvalid={() => { setState("error"); setErrorMessage(arabic ? PHONE_ERROR_AR : PHONE_ERROR_EN); }} onInput={(event) => { if (validatePhone(event.currentTarget.value).ok && (errorMessage === PHONE_ERROR_AR || errorMessage === PHONE_ERROR_EN)) { setState("idle"); setErrorMessage(""); } }} /></label><label className="grid gap-2 text-sm font-bold">{arabic ? "العمر" : "Age"}<input required type="number" min="1" max="120" name="age" inputMode="numeric" className="rounded-lg border p-3" /></label><label className="grid gap-2 text-sm font-bold sm:col-span-2">{arabic ? "البلد أو السوق" : "Country or market"}<input required name="market" className="rounded-lg border p-3" /></label><textarea name="details" rows={5} placeholder={arabic ? "معلومات إضافية (اختياري)" : "Additional information (optional)"} className="rounded-lg border p-3 sm:col-span-2" />{state === "error" && <p role="alert" className="text-red-700 sm:col-span-2">{errorMessage}</p>}<button disabled={state === "sending"} className="rounded-lg bg-ink px-5 py-3 font-semibold text-white sm:col-span-2">{state === "sending" ? (arabic ? "جارٍ الإرسال..." : "Submitting...") : (arabic ? "إرسال الطلب للمراجعة" : "Submit for review")}</button></form>;
}

export function CollaborationApplicationForm({ type, arabic }: { type: "PARTNER" | "AMBASSADOR"; arabic: boolean }) {
  return type === "PARTNER" ? <PartnerWizard arabic={arabic} /> : <AmbassadorForm arabic={arabic} />;
}
