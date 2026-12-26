import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { mapStageInvoices, stageHasPaidInvoice } from "../src/lib/stage-invoice-link.ts";

const stage = (id, amount, currency = "USD") => ({ id, amount: String(amount), currency });
const invoice = (id, amount, stageId = null, currency = "USD", status = "DUE", paidAt = null) =>
  ({ id, amount: String(amount), stageId, currency, status, paidAt });
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("explicit stage links win even when equal amounts and invoice order differ", () => {
  const stages = [stage("a", 100), stage("b", 100)];
  const links = mapStageInvoices(stages, [invoice("i-b", 100, "b"), invoice("i-a", 100, "a")]);
  assert.equal(links.get("a").id, "i-a"); assert.equal(links.get("b").id, "i-b");
});

test("unambiguous historical rows are readable without changing them", () => {
  const invoices = [invoice("i-a", 100), invoice("i-b", 200)];
  const links = mapStageInvoices([stage("a", 100), stage("b", 200)], invoices);
  assert.equal(links.get("b").id, "i-b"); assert.equal(invoices[1].stageId, null);
});

test("ambiguous, cross-project, duplicate, or mismatched legacy links fail closed", () => {
  const stages = [stage("a", 100), stage("b", 200)];
  for (const invoices of [
    [invoice("i", 100, "foreign")],
    [invoice("i", 110, "a")],
    [invoice("i", 100, "a", "EUR")],
    [invoice("i", 100, "a"), invoice("j", 100, "a")],
    [invoice("i", 100), invoice("j", 200), invoice("k", 200)],
    [invoice("i", 200)],
  ]) assert.equal(mapStageInvoices(stages, invoices), null);
  assert.equal(mapStageInvoices([stage("a", 100), stage("b", 100)], [invoice("i", 100)]), null);
});

test("historical payment flag cannot replace an actual paid invoice", async () => {
  const stages = [stage("a", 100)];
  for (const [row, expected] of [[invoice("i", 100, "a"), false], [invoice("i", 100, "a", "USD", "PAID"), false], [invoice("i", 100, "a", "USD", "PAID", new Date()), true]]) {
    const tx = { projectStage: { findMany: async () => stages }, clientInvoice: { findMany: async () => [row] } };
    assert.equal(await stageHasPaidInvoice(tx, "p", "a"), expected);
  }
});

test("unique stage relation is additive; migration contains no data rewrite", () => {
  const migration = source("prisma/migrations/20261226153800_stage_invoice_unique_link/migration.sql");
  assert.match(migration, /ADD COLUMN "stageId" TEXT/);
  assert.match(migration, /CREATE UNIQUE INDEX "ClientInvoice_stageId_key"/);
  assert.match(migration, /FOREIGN KEY \("stageId"\)/);
  assert.doesNotMatch(migration, /\b(?:UPDATE|DELETE FROM|TRUNCATE|INSERT INTO)\s+"/i); // ON UPDATE CASCADE is not a data statement
});

test("every referral writer acquires the common identity lock and checks before insert", () => {
  for (const path of ["src/app/api/referrals/route.ts", "src/app/api/ambassador/dashboard/route.ts", "src/app/api/ai/lead/route.ts"]) {
    const route = source(path);
    assert.ok(route.indexOf("await lockReferralIdentity(") < route.indexOf("partnerReferral.create("));
    assert.ok(route.lastIndexOf("await findDuplicateReferral(") < route.indexOf("partnerReferral.create("));
    assert.match(route, /DUPLICATE_REFERRAL_EMAIL/);
  }
});

test("settlement transition remains atomic, retired writers cannot set stage payment", () => {
  const route = source("src/app/api/admin/rewards/route.ts");
  assert.match(route, /action === "stage_create" \|\| action === "stage_update"/);
  assert.doesNotMatch(route, /tx\.projectStage\.update/);
  assert.match(route, /stageHasPaidInvoice\(tx, current\.projectId, current\.projectStageId\)/);
  assert.match(route, /where: \{ id: reward\.id, status: reward\.status, updatedAt: reward\.updatedAt \}/);
  assert.match(route, /claimed\.count !== 1/);
});

test("cancelled amounts are not included in expected, earned, or paid ledger totals", () => {
  const dashboard = source("src/app/api/ambassador/dashboard/route.ts");
  assert.match(dashboard, /reward\.status === "EXPECTED"\) summary\.expected = summary\.expected\.add\(reward\.amount\)/);
  assert.match(dashboard, /summary\.total = summary\.expected\.add\(summary\.earned\)\.add\(summary\.paid\)/);
  assert.doesNotMatch(dashboard, /plannedProjectAmount\(/);
});
