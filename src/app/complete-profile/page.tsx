"use client";

import { PhoneInput } from "@/components/ui/phone-input";

import { upload } from "@vercel/blob/client";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BriefcaseBusiness, FileImage, Megaphone, ShieldCheck, X } from "lucide-react";
import { Logo } from "@/components/brand/logo";
import { dashboardErrorMessage } from "@/lib/dashboard-labels";
import { useDashboardI18n } from "@/components/dashboard-i18n-provider";
import { translateProfileLocation } from "@/lib/dashboard-i18n";

type Role = "PARTNER" | "AMBASSADOR";
type Profile = Record<string, string | number | null>;
const educationLevels = ["الثانوية أو أقل", "دبلوم", "بكالوريوس", "ماجستير", "دكتوراه", "تدريب مهني / شهادة تخصصية"];

const ambassadorLocations: Record<string, string[]> = {
  "سوريا": ["دمشق", "ريف دمشق", "حلب", "إدلب", "حمص", "حماة", "اللاذقية", "طرطوس", "درعا", "السويداء", "دير الزور", "الرقة", "الحسكة", "القنيطرة"],
  "السعودية": ["الرياض", "جدة", "مكة المكرمة", "المدينة المنورة", "الدمام", "الخبر", "الطائف", "تبوك", "أبها", "القصيم", "أخرى"],
  "الإمارات": ["دبي", "أبوظبي", "الشارقة", "عجمان", "رأس الخيمة", "الفجيرة", "أم القيوين", "العين", "أخرى"],
  "الأردن": ["عمّان", "إربد", "الزرقاء", "العقبة", "السلط", "المفرق", "جرش", "مادبا", "أخرى"],
  "لبنان": ["بيروت", "طرابلس", "صيدا", "صور", "زحلة", "جونية", "بعلبك", "أخرى"],
  "العراق": ["بغداد", "أربيل", "البصرة", "الموصل", "السليمانية", "النجف", "كربلاء", "كركوك", "أخرى"],
  "مصر": ["القاهرة", "الجيزة", "الإسكندرية", "المنصورة", "طنطا", "أسيوط", "سوهاج", "الأقصر", "أسوان", "أخرى"],
  "تركيا": ["إسطنبول", "أنقرة", "غازي عنتاب", "هاتاي", "مرسين", "بورصة", "إزمير", "أنطاليا", "شانلي أورفا", "أخرى"],
  "رومانيا": ["بوخارست", "كلوج نابوكا", "تيميشوارا", "ياش", "براشوف", "كونستانتسا", "كرايوفا", "أخرى"],
  "قطر": ["الدوحة", "الريان", "الوكرة", "أخرى"],
  "الكويت": ["مدينة الكويت", "حولي", "الفروانية", "الأحمدي", "الجهراء", "أخرى"],
  "البحرين": ["المنامة", "المحرق", "الرفاع", "أخرى"],
  "عُمان": ["مسقط", "صلالة", "صحار", "نزوى", "أخرى"],
  "أخرى": ["أخرى"],
};

const contactMethods = ["واتساب", "بريد إلكتروني", "اتصال هاتفي", "تيليغرام", "أخرى"];
const payoutMethods = ["شام كاش", "محفظة إلكترونية", "حوالة بنكية", "حوالة مالية", "نقدًا / كاش", "أخرى"];
const MAX_QR_SIZE = 2 * 1024 * 1024;
const QR_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp"]);

function formatShamCashNumber(value: string) {
  return value.replace(/\D/g, "").slice(0, 16).replace(/(\d{4})(?=\d)/g, "$1 ");
}

function parseSavedLocation(saved: unknown) {
  const value = typeof saved === "string" ? saved.trim() : "";
  if (!value) return { country: "", city: "" };
  const [country = "", ...rest] = value.split(" — ");
  return { country: country.trim(), city: rest.join(" — ").trim() };
}

function parseSavedContactMethod(saved: unknown) {
  const value = typeof saved === "string" ? saved.trim() : "";
  if (!value) return { method: "", detail: "" };
  const [method = "", ...rest] = value.split(" — ");
  if (contactMethods.includes(method)) return { method, detail: rest.join(" — ").trim() };
  return { method: "أخرى", detail: value };
}

function parseSavedPayoutDetails(saved: unknown) {
  const value = typeof saved === "string" ? saved.trim() : "";
  if (!value) return { details: "", walletUrl: "", qrUrl: "" };
  const lines = value.split(/\r?\n/);
  const wallet = lines.find((line) => line.startsWith("رابط المحفظة: "))?.slice("رابط المحفظة: ".length).trim() || "";
  const qr = lines.find((line) => line.startsWith("رابط QR: "))?.slice("رابط QR: ".length).trim() || "";
  const detailsLine = lines.find((line) => line.startsWith("البيانات: "));
  if (detailsLine) return { details: detailsLine.slice("البيانات: ".length).trim(), walletUrl: wallet, qrUrl: qr };
  return { details: value, walletUrl: wallet, qrUrl: qr };
}

export default function CompleteProfilePage() {
  const router = useRouter();
  const { lang, tr } = useDashboardI18n();
  const [role, setRole] = useState<Role | null>(null);
  const [profile, setProfile] = useState<Profile>({});
  const [accountEmail, setAccountEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [educationLevel, setEducationLevel] = useState("");
  const [country, setCountry] = useState("");
  const [city, setCity] = useState("");
  const [contactMethod, setContactMethod] = useState("");
  const [contactDetail, setContactDetail] = useState("");
  const [payoutMethod, setPayoutMethod] = useState("");
  const [payoutDetails, setPayoutDetails] = useState("");
  const [shamCashConfirm, setShamCashConfirm] = useState("");
  const [walletUrl, setWalletUrl] = useState("");
  const [qrFile, setQrFile] = useState<File | null>(null);
  const [existingQrUrl, setExistingQrUrl] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const capability = new URLSearchParams(window.location.search).get("capability");
    const query = capability ? `?capability=${encodeURIComponent(capability)}` : "";
    fetch(`/api/profile${query}`, { cache: "no-store" })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) {
          router.replace("/login");
          return;
        }
        const loadedProfile = payload.profile || {};
        setRole(payload.role);
        setProfile(loadedProfile);
        setAccountEmail(String(payload.accountEmail || ""));
        setPhone(String(loadedProfile.phone || ""));
        if (payload.role === "PARTNER" && loadedProfile.educationLevel) {
          const savedEducationLevel = String(loadedProfile.educationLevel);
          setEducationLevel(educationLevels.includes(savedEducationLevel) ? savedEducationLevel : "أخرى");
        }
        if (payload.role === "AMBASSADOR") {
          const savedLocation = parseSavedLocation(loadedProfile.country);
          const savedContact = parseSavedContactMethod(loadedProfile.contactMethod);
          const savedPayout = parseSavedPayoutDetails(loadedProfile.payoutDetails);
          setCountry(Object.prototype.hasOwnProperty.call(ambassadorLocations, savedLocation.country) ? savedLocation.country : savedLocation.country ? "أخرى" : "");
          setCity(savedLocation.city || "");
          setContactMethod(savedContact.method);
          setContactDetail(savedContact.detail);
          setPayoutMethod(payoutMethods.includes(String(loadedProfile.payoutMethod || "")) ? String(loadedProfile.payoutMethod) : loadedProfile.payoutMethod ? "أخرى" : "");
          setPayoutDetails(savedPayout.details);
          if (loadedProfile.payoutMethod === "شام كاش" && /^\d{16}$/.test(savedPayout.details)) setShamCashConfirm(savedPayout.details);
          setWalletUrl(savedPayout.walletUrl);
          setExistingQrUrl(savedPayout.qrUrl);
        }
      })
      .catch(() => setMessage("تعذر تحميل بيانات الحساب. حاول مرة أخرى."));
  }, [router]);

  const cityOptions = useMemo(() => ambassadorLocations[country] || [], [country]);
  const locationValue = country && city ? `${country} — ${city}` : "";
  const normalizedTelegram = contactDetail.trim() ? (contactDetail.trim().startsWith("@") ? contactDetail.trim() : `@${contactDetail.trim()}`) : "";
  const contactValue = contactMethod === "تيليغرام"
    ? (normalizedTelegram ? `تيليغرام — ${normalizedTelegram}` : "")
    : contactMethod === "أخرى"
      ? (contactDetail.trim() ? `أخرى — ${contactDetail.trim()}` : "")
      : contactMethod;
  const contactConfirmation = contactMethod === "واتساب" && phone.trim()
    ? `سيتم التواصل معك عبر واتساب على الرقم: ${phone.trim()}`
    : contactMethod === "اتصال هاتفي" && phone.trim()
      ? `سيتم التواصل معك هاتفيًا على الرقم: ${phone.trim()}`
      : contactMethod === "بريد إلكتروني" && accountEmail
        ? `سيتم التواصل معك عبر البريد الإلكتروني: ${accountEmail}`
        : contactMethod === "تيليغرام" && normalizedTelegram
          ? `سيتم التواصل معك عبر تيليغرام على: ${normalizedTelegram}`
          : contactMethod === "أخرى" && contactDetail.trim()
            ? `سيتم التواصل معك بالطريقة التالية: ${contactDetail.trim()}`
            : "";
  const supportsWalletLink = ["شام كاش", "محفظة إلكترونية", "أخرى"].includes(payoutMethod);
  const supportsQr = ["شام كاش", "محفظة إلكترونية", "أخرى"].includes(payoutMethod);
  const shamCashNumberValid = /^\d{16}$/.test(payoutDetails);
  const shamCashConfirmed = shamCashNumberValid && payoutDetails === shamCashConfirm;

  const payoutDetailsHint = payoutMethod === "شام كاش"
    ? "أدخل رقم حسابك في شام كاش المكوّن من 16 رقمًا."
    : payoutMethod === "محفظة إلكترونية"
      ? "اكتب اسم المحفظة ورقم الحساب أو المعرّف المرتبط بها."
      : payoutMethod === "حوالة بنكية"
        ? "اكتب اسم البنك واسم صاحب الحساب ورقم الحساب أو IBAN عند توفره."
        : payoutMethod === "حوالة مالية"
          ? "اكتب الاسم الكامل وبيانات الاستلام المطلوبة للحوالة."
          : payoutMethod === "نقدًا / كاش"
            ? "اكتب المدينة أو نقطة الاستلام المناسبة للتنسيق مع الإدارة."
            : payoutMethod === "أخرى"
              ? "اذكر طريقة الاستلام التي تفضلها والبيانات اللازمة لها."
              : "اختر طريقة استلام العمولة أولًا، ثم أدخل البيانات اللازمة فقط.";

  function chooseQr(file: File | null) {
    if (!file) return setQrFile(null);
    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    if (file.size <= 0 || file.size > MAX_QR_SIZE || !QR_EXTENSIONS.has(extension)) {
      setMessage("صورة QR يجب أن تكون PNG أو JPG أو WebP وبحجم لا يتجاوز 2 ميغابايت.");
      return;
    }
    setMessage("");
    setQrFile(file);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!role || saving) return;
    setSaving(true);
    setMessage("");
    try {
      if (role === "AMBASSADOR" && !contactValue) {
        throw new Error(contactMethod === "تيليغرام" ? "أدخل اسم المستخدم على تيليغرام." : "أدخل طريقة التواصل وبياناتها.");
      }
      if (role === "AMBASSADOR" && payoutMethod === "شام كاش" && !shamCashNumberValid) {
        throw new Error("رقم حساب شام كاش يجب أن يتكوّن من 16 رقمًا فقط.");
      }
      if (role === "AMBASSADOR" && payoutMethod === "شام كاش" && !shamCashConfirmed) {
        throw new Error("رقما حساب شام كاش غير متطابقين. راجع الرقم وأعد التأكيد.");
      }
      const formData = new FormData(event.currentTarget);
      let finalQrUrl = existingQrUrl;

      if (role === "AMBASSADOR" && qrFile) {
        const ambassadorId = String(profile.id || "");
        if (!ambassadorId) throw new Error("تعذر تحديد حساب السفير");
        const cleanName = qrFile.name.replace(/[^\p{L}\p{N}._-]+/gu, "-");
        const blob = await upload(`ambassadors/${ambassadorId}/payout/${crypto.randomUUID()}-${cleanName}`, qrFile, {
          access: "private",
          handleUploadUrl: "/api/ambassador/payout-upload",
          clientPayload: JSON.stringify({ ambassadorId, originalName: qrFile.name, size: qrFile.size }),
        });
        finalQrUrl = blob.url;
      }

      const body: Record<string, unknown> = { ...Object.fromEntries(formData), capability: role };
      if (role === "AMBASSADOR") {
        body.contactMethod = contactValue;
        const lines = [`البيانات: ${payoutDetails.trim()}`];
        if (supportsWalletLink && walletUrl.trim()) lines.push(`رابط المحفظة: ${walletUrl.trim()}`);
        if (supportsQr && finalQrUrl) lines.push(`رابط QR: ${finalQrUrl}`);
        body.payoutDetails = lines.join("\n");
      }

      const response = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(dashboardErrorMessage(payload.error, "تعذر حفظ الملف"));
      router.replace(payload.redirectTo);
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "أكمل جميع الحقول المطلوبة وتحقق من البيانات.");
      setSaving(false);
    }
  }

  if (!role) {
    return <main dir={lang === "ar" ? "rtl" : "ltr"} className="grid min-h-screen place-items-center bg-[#f5f1e8] p-5">{message ? <div className="rounded-2xl border bg-white p-6 text-center"><p role="alert">{tr(message)}</p><button type="button" onClick={() => window.location.reload()} className="mt-4 rounded-xl bg-slate-950 px-5 py-3 font-bold text-white">{lang === "ar" ? "المحاولة مجددًا" : "Try again"}</button></div> : <div role="status" aria-label={lang === "ar" ? "جارٍ تحميل بيانات الحساب" : "Loading account details"} className="h-12 w-12 animate-spin rounded-full border-4 border-[#bd9850] border-t-transparent" />}</main>;
  }

  const isAmbassador = role === "AMBASSADOR";
  const Icon = isAmbassador ? Megaphone : BriefcaseBusiness;

  return (
    <main dir="rtl" className="relative min-h-screen overflow-hidden bg-[#f5f1e8] px-4 py-10 text-slate-950 sm:py-16">
      <div className="pointer-events-none absolute -right-40 -top-40 h-[32rem] w-[32rem] rounded-full bg-white/80 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-52 -left-36 h-[34rem] w-[34rem] rounded-full bg-[#bd9850]/10 blur-3xl" />
      <form onSubmit={submit} className="relative mx-auto max-w-3xl overflow-hidden rounded-[32px] border border-slate-200 bg-white shadow-[0_30px_90px_rgba(17,24,39,0.12)]">
        <header className="bg-[#101827] p-6 text-white sm:p-9">
          <div className="flex items-start justify-between gap-5">
            <div><p className="text-sm font-black text-[#d5b873]">خطوة واحدة قبل بدء العمل</p><h1 className="mt-2 text-3xl font-black sm:text-4xl">استكمال ملف {isAmbassador ? "السفير" : "شريك التنفيذ"}</h1><p className="mt-4 max-w-2xl leading-8 text-white/60">{isAmbassador ? "نحتاج بيانات التواصل ونطاق العمل الجغرافي وطريقة استلام العمولة حتى تبدأ مشاركة رابطك ومتابعة نتائجك بوضوح." : "نحتاج بياناتك المهنية حتى نعرض لك المشاريع المناسبة وتبدأ التنفيذ من لوحة عملك مباشرة."}</p></div><span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-white"><Logo size={46} /></span>
          </div>
          <div className="mt-7 flex w-fit items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-4 py-3"><Icon size={21} className="text-[#d5b873]" /><strong>{isAmbassador ? "سفير CyberWeel" : "شريك تنفيذ CyberWeel"}</strong></div>
        </header>

        <div className="p-6 sm:p-9">
          <div className="mb-6 flex items-center gap-3 rounded-2xl bg-[#f5f1e8] p-4 text-sm leading-7 text-slate-600"><ShieldCheck size={22} className="shrink-0 text-[#9f7d3d]" /><p>تستخدم هذه المعلومات لإدارة العمل أو تسوية العمولات، ولا تُعرض للعامة.</p></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2 text-sm font-black">رقم التواصل<PhoneInput previousValue={typeof profile.phone === "string" ? profile.phone : null} required name="phone" maxLength={40} value={phone} onChange={(event) => setPhone(event.target.value)} className="rounded-xl border border-slate-200 px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>
            <label className="grid gap-2 text-sm font-black">العمر<input required type="number" min="1" max="120" inputMode="numeric" name="age" defaultValue={profile.age || ""} className="rounded-xl border border-slate-200 px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>
            {isAmbassador ? <>
              <div className="grid gap-3 rounded-2xl border border-slate-200 bg-[#fcfbf8] p-4 sm:col-span-2">
                <div><p className="text-sm font-black">العنوان</p><p className="mt-1 text-xs font-medium leading-6 text-slate-500">الدولة — المدينة/المنطقة. نحتاج المنطقة الجغرافية ونطاق العمل فقط، وليس العنوان التفصيلي.</p></div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="grid gap-2 text-sm font-black">الدولة<select required value={country} onChange={(event) => { setCountry(event.target.value); setCity(""); }} className="rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10"><option value="" disabled>اختر الدولة</option>{Object.keys(ambassadorLocations).map((item) => <option data-no-dashboard-translate key={item} value={item}>{translateProfileLocation(item, lang)}</option>)}</select></label>
                  <label className="grid gap-2 text-sm font-black">المدينة / المنطقة<select required disabled={!country} value={city} onChange={(event) => setCity(event.target.value)} className="rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10 disabled:bg-slate-100 disabled:text-slate-400"><option value="" disabled>{country ? "اختر المدينة أو المنطقة" : "اختر الدولة أولًا"}</option>{cityOptions.map((item) => <option data-no-dashboard-translate key={item} value={item}>{translateProfileLocation(item, lang)}</option>)}</select></label>
                </div>
                <input type="hidden" name="country" value={locationValue} />
              </div>
              <label className="grid gap-2 text-sm font-black">طريقة التواصل المفضلة<select required value={contactMethod} onChange={(event) => { setContactMethod(event.target.value); setContactDetail(""); }} className="rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10"><option value="" disabled>اختر طريقة التواصل</option>{contactMethods.map((method) => <option key={method} value={method}>{method}</option>)}</select></label>
              <label className="grid gap-2 text-sm font-black">طريقة استلام العمولة<select required name="payoutMethod" value={payoutMethod} onChange={(event) => { setPayoutMethod(event.target.value); setQrFile(null); setShamCashConfirm(""); }} className="rounded-xl border border-slate-200 bg-white px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10"><option value="" disabled>اختر طريقة الاستلام</option>{payoutMethods.map((method) => <option key={method} value={method}>{method}</option>)}</select></label>
              {contactMethod === "تيليغرام" && <label className="grid gap-2 text-sm font-black sm:col-span-2">اسم المستخدم على تيليغرام<input required dir="ltr" maxLength={100} value={contactDetail} onChange={(event) => setContactDetail(event.target.value)} placeholder="@username" className="rounded-xl border border-slate-200 px-4 py-3 text-left outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>}
              {contactMethod === "أخرى" && <label className="grid gap-2 text-sm font-black sm:col-span-2">طريقة التواصل وبياناتها<input required maxLength={200} value={contactDetail} onChange={(event) => setContactDetail(event.target.value)} placeholder="مثال: Signal — اسم المستخدم أو الرقم" className="rounded-xl border border-slate-200 px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>}
              <input type="hidden" name="contactMethod" value={contactValue} />
              {contactConfirmation && <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold leading-7 text-emerald-800 sm:col-span-2"><ShieldCheck size={20} className="mt-1 shrink-0" /><p>{contactConfirmation}</p></div>}
              {payoutMethod === "شام كاش" ? <div className="grid gap-4 rounded-2xl border border-amber-200 bg-amber-50/60 p-4 sm:col-span-2">
                <div><p className="text-sm font-black">رقم حساب شام كاش</p><p className="mt-1 text-xs font-medium leading-6 text-slate-600">أدخل رقم الحساب المكوّن من 16 رقمًا كما يظهر داخل تطبيق شام كاش. سيظهر كل 4 أرقام كمجموعة لتسهيل المراجعة.</p></div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="grid gap-2 text-sm font-black">رقم الحساب<input required inputMode="numeric" autoComplete="off" dir="ltr" maxLength={19} pattern="[0-9]{4} [0-9]{4} [0-9]{4} [0-9]{4}" value={formatShamCashNumber(payoutDetails)} onChange={(event) => setPayoutDetails(event.target.value.replace(/\D/g, "").slice(0, 16))} placeholder="1234 5678 9012 3456" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-left font-mono tracking-wider outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>
                  <label className="grid gap-2 text-sm font-black">أعد إدخال رقم الحساب<input required inputMode="numeric" autoComplete="off" dir="ltr" maxLength={19} pattern="[0-9]{4} [0-9]{4} [0-9]{4} [0-9]{4}" value={formatShamCashNumber(shamCashConfirm)} onChange={(event) => setShamCashConfirm(event.target.value.replace(/\D/g, "").slice(0, 16))} placeholder="1234 5678 9012 3456" className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-left font-mono tracking-wider outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>
                </div>
                {shamCashConfirm && <p className={`rounded-xl p-3 text-sm font-bold ${shamCashConfirmed ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{shamCashConfirmed ? "✓ رقم الحساب مطابق وجاهز للحفظ." : "رقما الحساب غير متطابقين أو لم يكتمل إدخال 16 رقمًا."}</p>}
                <div className="rounded-xl border border-amber-200 bg-white p-3 text-xs font-bold leading-6 text-amber-900">راجع رقم الحساب من داخل تطبيق شام كاش قبل الحفظ. لن يطلب منك CyberWeel كلمة المرور أو PIN أو رمز التحقق أو رمز الأمان.</div>
              </div> : <label className="grid gap-2 text-sm font-black sm:col-span-2">بيانات استلام العمولة<textarea required maxLength={1400} rows={4} value={payoutDetails} onChange={(event) => setPayoutDetails(event.target.value)} placeholder={payoutDetailsHint} className="rounded-xl border border-slate-200 px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /><span className="text-xs font-medium leading-6 text-slate-500">{payoutDetailsHint}</span></label>}
              {supportsWalletLink && <label className="grid gap-2 text-sm font-black sm:col-span-2">{payoutMethod === "شام كاش" ? "شاركنا حسابك" : "رابط المحفظة"} <span className="font-normal text-slate-400">اختياري</span><input type="url" dir="ltr" value={walletUrl} onChange={(event) => setWalletUrl(event.target.value)} maxLength={500} placeholder="https://..." className="rounded-xl border border-slate-200 px-4 py-3 text-left outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /><span className="text-xs font-medium leading-6 text-slate-500">أضف رابط المحفظة إن كانت الخدمة توفر رابط استقبال أو دفع مباشر.</span></label>}
              {supportsQr && <div className="sm:col-span-2 rounded-2xl border border-dashed border-[#bd9850] bg-[#f7f3eb] p-4">
                <div className="flex items-start justify-between gap-3"><div><p className="text-sm font-black">QR للاستلام <span className="font-normal text-slate-400">اختياري</span></p><p className="mt-1 text-xs font-medium leading-6 text-slate-500">ارفع صورة QR الخاصة بشام كاش أو المحفظة. PNG/JPG/WebP حتى 2 ميغابايت.</p></div><FileImage className="h-6 w-6 text-[#9f7d3d]" /></div>
                <label className="mt-3 inline-flex cursor-pointer items-center rounded-xl bg-white px-4 py-3 text-sm font-black shadow-sm ring-1 ring-slate-200 hover:ring-[#bd9850]">اختيار صورة QR<input type="file" accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp" className="sr-only" onChange={(event) => chooseQr(event.target.files?.[0] || null)} /></label>
                {qrFile && <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 text-sm"><span className="min-w-0 truncate">{qrFile.name}</span><button type="button" onClick={() => setQrFile(null)} className="shrink-0 text-rose-600" aria-label="إزالة صورة QR"><X className="h-4 w-4" /></button></div>}
                {!qrFile && existingQrUrl && <p className="mt-3 text-xs font-bold text-emerald-700">يوجد QR محفوظ حاليًا، وسيبقى ما لم ترفع صورة جديدة.</p>}
              </div>}
            </> : <>
              <label className="grid gap-2 text-sm font-black">المستوى التعليمي / الشهادة<select required name="educationLevel" value={educationLevel} onChange={(event) => setEducationLevel(event.target.value)} className="rounded-xl border border-slate-200 px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10"><option value="" disabled>اختر المستوى التعليمي</option>{educationLevels.map((level) => <option key={level} value={level}>{level}</option>)}<option value="أخرى">أخرى</option></select></label>
              {educationLevel === "أخرى" && <label className="grid gap-2 text-sm font-black">المستوى التعليمي أو الشهادة<input required name="educationLevelOther" maxLength={120} defaultValue={profile.educationLevel && !educationLevels.includes(String(profile.educationLevel)) ? profile.educationLevel : ""} className="rounded-xl border border-slate-200 px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>}
              <label className="grid gap-2 text-sm font-black">التخصص <span className="font-normal text-slate-400">إن وجد</span><input name="educationSpecialty" maxLength={160} defaultValue={profile.educationSpecialty || ""} className="rounded-xl border border-slate-200 px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>
              <label className="grid gap-2 text-sm font-black">التخصص المهني / مجال العمل<input required name="specialty" maxLength={1000} defaultValue={profile.specialty || ""} className="rounded-xl border border-slate-200 px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>
              <label className="grid gap-2 text-sm font-black">التوفر الحالي<input required name="availability" maxLength={1000} defaultValue={profile.availability || ""} placeholder="متاح لمشروع، ساعات أسبوعية..." className="rounded-xl border border-slate-200 px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>
              <label className="grid gap-2 text-sm font-black">رابط معرض الأعمال <span className="font-normal text-slate-400">اختياري</span><input name="portfolioUrl" maxLength={500} defaultValue={profile.portfolioUrl || ""} className="rounded-xl border border-slate-200 px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>
              <label className="grid gap-2 text-sm font-black sm:col-span-2">الخبرة المهنية<textarea required name="experience" maxLength={5000} rows={5} defaultValue={profile.experience || ""} className="rounded-xl border border-slate-200 px-4 py-3 outline-none transition focus:border-[#bd9850] focus:ring-4 focus:ring-[#bd9850]/10" /></label>
            </>}
          </div>
          {isAmbassador && profile.profileCompletedAt && <label className="mt-4 grid gap-2 text-sm font-black">{lang === "ar" ? "كلمة المرور الحالية لحساب CyberWeel (عند تغيير رقم الهاتف أو بيانات الاستلام)" : "Current CyberWeel password (when changing your phone or payout details)"}<input name="currentPassword" type="password" autoComplete="current-password" maxLength={256} className="rounded-xl border border-slate-200 px-4 py-3" /></label>}
          <button disabled={saving} className="mt-6 w-full rounded-2xl bg-[#101827] px-6 py-4 font-black text-white transition hover:bg-[#bd9850] hover:text-slate-950 disabled:opacity-60">{saving ? (qrFile ? "جارٍ رفع QR وحفظ الملف..." : "جارٍ حفظ الملف...") : "حفظ وبدء العمل"}</button>
          {message && <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-700">{message}</p>}
        </div>
      </form>
    </main>
  );
}