"use client";

import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import { FormEvent, Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useDashboardI18n } from "@/components/dashboard-i18n-provider";
import { dashboardErrorMessage } from "@/lib/dashboard-labels";

const LOGIN_REDIRECT_DELAY_MS = 1500;

function ResetPasswordForm() {
  const { tr } = useDashboardI18n();
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!done) return;
    const timer = window.setTimeout(() => {
      router.replace("/login");
    }, LOGIN_REDIRECT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [done, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");

    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") || "");
    const confirmPassword = String(form.get("confirmPassword") || "");

    if (password !== confirmPassword) {
      setMessage("كلمتا المرور غير متطابقتين");
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/partner/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await response.json();

      if (!response.ok) {
        setMessage(dashboardErrorMessage(data.error, "تعذر تغيير كلمة المرور"));
        return;
      }

      setDone(true);
      setMessage("تم تغيير كلمة المرور بنجاح. سيتم نقلك إلى تسجيل الدخول...");
    } catch {
      setMessage("تعذر الاتصال بالخادم. حاول مرة أخرى.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-md rounded-3xl border border-[#D8D2C4] bg-white p-7 shadow-xl">
      <p className="text-sm font-bold text-[#B89A5A]">{tr("بوابة حسابات CyberWeel")}</p>
      <h1 className="mt-2 text-3xl font-black">{tr("كلمة مرور جديدة")}</h1>

      {!token ? (
        <p className="mt-6 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{tr("رابط الاستعادة غير مكتمل")}</p>
      ) : !done ? (
        <form onSubmit={submit} className="mt-7 space-y-4">
          <div className="relative">
            <input name="password" type={showPassword ? "text" : "password"} required minLength={8} placeholder={tr("كلمة المرور الجديدة — 8 أحرف على الأقل")} className="w-full rounded-xl border border-[#D8D2C4] px-4 py-3 pl-12 outline-none focus:border-[#B89A5A]" />
            <button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute left-3 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-500 hover:bg-[#F7F3EB]" aria-label={showPassword ? tr("إخفاء كلمة المرور") : tr("إظهار كلمة المرور")}>
              {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </div>

          <div className="relative">
            <input name="confirmPassword" type={showConfirm ? "text" : "password"} required minLength={8} placeholder={tr("تأكيد كلمة المرور الجديدة")} className="w-full rounded-xl border border-[#D8D2C4] px-4 py-3 pl-12 outline-none focus:border-[#B89A5A]" />
            <button type="button" onClick={() => setShowConfirm((value) => !value)} className="absolute left-3 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-500 hover:bg-[#F7F3EB]" aria-label={showConfirm ? tr("إخفاء التأكيد") : tr("إظهار التأكيد")}>
              {showConfirm ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </div>

          <button disabled={loading} className="w-full rounded-xl bg-[#111827] px-4 py-3 font-extrabold text-white disabled:opacity-60">{tr(loading ? "جارٍ الحفظ..." : "حفظ كلمة المرور الجديدة")}</button>
        </form>
      ) : null}

      {message && <p role="status" className={`mt-4 rounded-xl p-3 text-sm font-semibold ${done ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{tr(message)}</p>}
      <p className="mt-6 text-sm text-slate-600"><Link href="/login" className="font-bold text-[#9A7D43]">{tr("العودة إلى تسجيل الدخول")}</Link></p>
    </div>
  );
}

export default function ResetPasswordPage() {
  const { lang, tr } = useDashboardI18n();
  return (
    <main data-no-dashboard-translate dir={lang === "ar" ? "rtl" : "ltr"} className="min-h-screen bg-[#F7F3EB] px-4 py-12 text-[#111827]">
      <Suspense fallback={<div className="mx-auto max-w-md rounded-3xl border border-[#D8D2C4] bg-white p-7 text-center shadow-xl">{tr("جارٍ تحميل صفحة الاستعادة...")}</div>}>
        <ResetPasswordForm />
      </Suspense>
    </main>
  );
}
