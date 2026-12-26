import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const projectRoute = await readFile(new URL("../src/app/api/admin/projects/route.ts", import.meta.url), "utf8");
const clientAdminRoute = await readFile(new URL("../src/app/api/admin/clients/[clientId]/route.ts", import.meta.url), "utf8");
const firstStageInvoice = await readFile(new URL("../src/lib/first-stage-invoice.ts", import.meta.url), "utf8");
const acceptanceRoute = await readFile(new URL("../src/app/api/client/agreements/route.ts", import.meta.url), "utf8");
const clientDashboardRoute = await readFile(new URL("../src/app/api/client/dashboard/route.ts", import.meta.url), "utf8");

test("new projects defer the first-stage invoice until explicit client acceptance", () => {
  assert.doesNotMatch(projectRoute, /await createFirstStageInvoice/);
  assert.match(acceptanceRoute, /await createFirstStageInvoice\(tx,project/);
  assert.match(clientAdminRoute, /return createCanonicalProject\(new NextRequest/);
  assert.match(clientAdminRoute, /body: JSON.stringify\(\{ ...body, clientId \}\)/);
  assert.match(firstStageInvoice, /await tx\.clientInvoice\.create\(\{/);
  assert.match(firstStageInvoice, /status: "DUE"/);
  assert.match(firstStageInvoice, /dueAt: issuedAt/);
  assert.match(firstStageInvoice, /title: "مطالبة دفع للمرحلة الأولى"/);
});

test("client stage cards use invoice due dates rather than execution start dates", () => {
  assert.match(clientDashboardRoute, /const stageInvoices = project\.invoices/);
  assert.match(clientDashboardRoute, /\.filter\(\(invoice\) => invoice\.type === "STANDARD"\)/);
  assert.match(clientDashboardRoute, /dueAt: invoiceLinks\?\.get\(stage\.id\)\?\.dueAt \|\| null/);
  assert.doesNotMatch(clientDashboardRoute, /dueAt: stage\.startsAt/);
});
