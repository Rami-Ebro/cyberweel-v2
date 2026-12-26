import { requestLanguage } from "@/lib/request-language";
import { Activity, ChevronDown, Link2, MousePointerClick, Power } from "lucide-react";
import { AdminShell } from "@/components/admin/admin-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requireAdminPermission } from "@/lib/admin-auth";
import { db } from "@/lib/db";
import { DateText } from "@/components/ui/date-text";
import { toggleSmartLink } from "./actions";
import { DeleteSmartLinkButton } from "./delete-smart-link-button";
import { QrCodeActions } from "./qr-code-actions";
import { CreateSmartLinkForm, EditDestinationForm } from "./smart-link-forms";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return { title: (await requestLanguage()) === "en" ? "Smart Link Management" : "إدارة الروابط الذكية", robots: { index: false, follow: false } };
}

export default async function SmartLinksAdminPage() {
  await requireAdminPermission("smart_links");

  const smartLinks = await db.smartLink.findMany({
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { scans: true } } },
  });

  const activeLinks = smartLinks.filter((link) => link.isActive).length;
  const totalVisits = smartLinks.reduce((sum, link) => sum + link._count.scans, 0);

  return (
    <AdminShell active="smart-links" eyebrow="الروابط الذكية" title="إدارة الروابط الذكية" description="أنشئ الروابط المختصرة، غيّر وجهاتها، حمّل رمز QR، وتابع الزيارات من مكان واحد.">

        <section aria-label="ملخص الروابط" className="grid gap-4 sm:grid-cols-3">
          <SummaryCard icon={Link2} label="إجمالي الروابط" value={smartLinks.length} />
          <SummaryCard icon={Activity} label="الروابط النشطة" value={activeLinks} />
          <SummaryCard icon={MousePointerClick} label="إجمالي الزيارات" value={totalVisits} />
        </section>

        <Card className="mt-8">
          <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
            <CardHeader><CardTitle className="font-display text-2xl text-ink">إنشاء رابط جديد</CardTitle></CardHeader>
            <ChevronDown className="ml-6 size-5 transition group-open:rotate-180" />
          </summary>
          <CardContent className="border-t pt-6">
            <CreateSmartLinkForm />
          </CardContent>
          </details>
        </Card>

        <Card className="mt-8 overflow-hidden">
          <CardHeader className="border-b">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle className="font-display text-2xl text-ink">الروابط الحالية</CardTitle>
              <span className="text-sm font-semibold text-muted-foreground">
                {smartLinks.length} رابط
              </span>
            </div>
          </CardHeader>
          <CardContent className="px-0">
            {smartLinks.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <Link2 className="mx-auto size-10 text-camel" />
                <p className="mt-4 font-bold text-ink">لا توجد روابط بعد</p>
                <p className="mt-2 text-sm text-muted-foreground">أنشئ أول رابط من النموذج أعلاه.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/50">
                      <TableHead>الرابط</TableHead>
                      <TableHead>الوجهة</TableHead>
                      <TableHead>QR</TableHead>
                      <TableHead>الحالة</TableHead>
                      <TableHead>الزيارات</TableHead>
                      <TableHead>تاريخ الإنشاء</TableHead>
                      <TableHead className="text-left">الإجراء</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {smartLinks.map((smartLink) => (
                      <TableRow key={smartLink.id}>
                        <TableCell className="min-w-56 align-top">
                          <p className="font-bold text-ink">{smartLink.title}</p>
                          <span
                            className="mt-1 inline-flex text-sm font-semibold text-camel"
                            dir="ltr"
                          >
                            /r/{smartLink.slug}
                          </span>
                          <p className="mt-1 text-xs text-muted-foreground">
                            ثابت بعد الإنشاء
                          </p>
                        </TableCell>
                        <TableCell className="align-top">
                          <EditDestinationForm
                            id={smartLink.id}
                            destinationUrl={smartLink.destinationUrl}
                          />
                        </TableCell>
                        <TableCell className="align-top">
                          <QrCodeActions
                            slug={smartLink.slug}
                            destinationUrl={smartLink.destinationUrl}
                          />
                        </TableCell>
                        <TableCell className="align-top">
                          <Badge
                            variant="outline"
                            className={
                              smartLink.isActive
                                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                : "border-border bg-muted text-muted-foreground"
                            }
                          >
                            {smartLink.isActive ? "نشط" : "متوقف"}
                          </Badge>
                        </TableCell>
                        <TableCell className="align-top text-lg font-bold text-ink">
                          {smartLink._count.scans.toLocaleString("ar")}
                        </TableCell>
                        <TableCell className="whitespace-nowrap align-top text-sm text-muted-foreground">
                          <DateText value={smartLink.createdAt} />
                        </TableCell>
                        <TableCell className="align-top text-left">
                          <div className="flex min-w-max flex-wrap justify-end gap-2">
                            <form action={toggleSmartLink}>
                              <input type="hidden" name="id" value={smartLink.id} />
                              <input
                                type="hidden"
                                name="nextState"
                                value={String(!smartLink.isActive)}
                              />
                              <Button
                                type="submit"
                                size="sm"
                                variant={smartLink.isActive ? "outline" : "default"}
                              >
                                <Power />
                                {smartLink.isActive ? "تعطيل" : "تفعيل"}
                              </Button>
                            </form>
                            {!smartLink.isActive ? (
                              <DeleteSmartLinkButton
                                id={smartLink.id}
                                title={smartLink.title}
                              />
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
    </AdminShell>
  );
}

function SummaryCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Link2;
  label: string;
  value: number;
}) {
  return (
    <Card className="gap-3 py-5">
      <CardContent className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-bold text-muted-foreground">{label}</p>
          <p className="mt-2 text-3xl font-bold text-ink">{value.toLocaleString("ar")}</p>
        </div>
        <span className="grid size-12 place-items-center rounded-full bg-camel/15 text-camel">
          <Icon className="size-5" />
        </span>
      </CardContent>
    </Card>
  );
}
