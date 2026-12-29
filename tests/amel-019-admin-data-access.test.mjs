import * as permissionMessages from "../src/lib/admin-permission-message.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { randomBytes } from "node:crypto";
import test from "node:test";
import ts from "typescript";
import { Prisma } from "@prisma/client";
import * as projectPagination from "../src/lib/project-pagination.ts";
import { NextRequest, NextResponse } from "next/server.js";
import { adminNotificationScope, unreadAdminNotifications } from "../src/lib/admin-notification-scope.ts";

const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
function load(path, deps) {
  const { outputText } = ts.transpileModule(source(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const loaded = { exports: {} };
  runInNewContext(outputText, {
    module: loaded, exports: loaded.exports, URL, Date, console,
    require(name) {
      if (name === "@/lib/admin-permission-message") return permissionMessages;
      if (name === "next/server") return { NextRequest, NextResponse };
      if (name === "@prisma/client") return { Prisma };
      if (name === "node:crypto") return { randomBytes };
      assert.ok(Object.hasOwn(deps, name), `Unmocked: ${name}`);
      return deps[name];
    },
  }, { filename: path });
  return loaded.exports;
}
const request = (path, body, origin = "http://localhost") => new NextRequest(`http://localhost${path}`, {
  method: body === undefined ? "GET" : "PATCH", headers: { origin, "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const normalized = value => JSON.parse(JSON.stringify(value));
const access = (userId, permissions = [], isOwner = false) => ({ userId, permissions, isOwner });
const forbidden = () => assert.fail("unexpected DB operation");
function deps(db, viewer) {
  return {
    "@/lib/db": { db },
    "@/lib/project-pagination": projectPagination,
    "@/lib/admin-permissions": { currentAdminAccess: async () => viewer, canAdmin: async (_req, p) => Boolean(viewer?.isOwner || viewer?.permissions.includes(p)) },
    "@/lib/request-security": { hasTrustedOrigin: r => r.headers.get("origin") === r.nextUrl.origin, invalidOriginResponse: () => NextResponse.json({}, { status: 403 }) },
    "@/lib/admin-notification-scope": { adminNotificationScope, unreadAdminNotifications },
    "@/lib/client-invitation": {},
    "@/lib/accept-collaboration": {},
    "@/lib/admin-user-profile": {},
    "@/lib/ambassador-rewards": {},
    "@/lib/account-invitation-policy": {},
    "@/lib/admin-audit": {},
    "@/lib/user-identity": { clientAccessWhere: () => ({}) },
    "@/lib/legacy-partner-payment-policy": {},
    "@/lib/stage-invoice-link": { lockProject: forbidden },
    "@/lib/project-metadata-policy": { projectMetadataPolicy: forbidden },
    "@/lib/project-edit-revision": { parseProjectRevision: forbidden, nextProjectRevision: forbidden },
    "@/app/api/admin/projects/route": { POST: forbidden },
  };
}

const notifications = [
  ["ref", "REFERRAL_CREATED", "/admin/referrals"],
  ["ai", "AI_CHAT_LEAD", "/admin/referrals?source=AI_CHAT"],
  ["direct", "AMBASSADOR_DIRECT_REFERRAL", "/admin/referrals"],
  ["partner", "PARTNER_APPLICATION", "/admin/partners?section=partners"],
  ["amb", "AMBASSADOR_ACCEPTED", "/admin/ambassadors"],
  ["project", "PARTNER_STAGE_REVIEW", "/admin/partners?section=projects"],
  ["client", "CLIENT_SUBMISSION", "/admin/clients/client-1?manage=files"],
  ["unknown", "FUTURE_KIND", "/admin/referrals"],
  ["wrong", "REFERRAL_CREATED", "/admin/partners?section=partners"],
  ["old", "REFERRAL_CREATED", "/admin/referrals"],
].map(([id, kind, href]) => ({ id, kind, href, title: id, body: "synthetic body", createdAt: new Date(id === "direct" ? "2030-01-01" : "2026-01-01"), readAt: id === "old" ? new Date("2026-01-02") : null }));

function store() {
  const receipts = [];
  function matches(row, where) {
    if (!where) return true;
    if (where.AND && !where.AND.every(w => matches(row, w))) return false;
    if (where.OR && !where.OR.some(w => matches(row, w))) return false;
    if (where.id && row.id !== where.id) return false;
    if (typeof where.kind === "string" && row.kind !== where.kind) return false;
    if (where.kind?.in && !where.kind.in.includes(row.kind)) return false;
    if (typeof where.href === "string" && row.href !== where.href) return false;
    if (typeof where.href === "object" && where.href?.startsWith && !row.href.startsWith(where.href.startsWith)) return false;
    if (typeof where.href === "object" && where.href?.endsWith && !row.href.endsWith(where.href.endsWith)) return false;
    if (Object.hasOwn(where, "readAt") && where.readAt !== row.readAt) return false;
    if (where.createdAt?.lte && row.createdAt > where.createdAt.lte) return false;
    if (where.reads?.none && receipts.some(r => r.notificationId === row.id && r.userId === where.reads.none.userId)) return false;
    return true;
  }
  function selectRow(row, select) {
    if (!row) return null;
    return Object.fromEntries(Object.entries(select).map(([key, value]) => [
      key,
      key === "reads" ? receipts.filter(r => r.notificationId === row.id && r.userId === value.where.userId).map(r => ({ readAt: r.readAt })) : row[key],
    ]));
  }
  const db = {
    adminNotification: {
      findMany: async ({where, select, take}) => notifications.filter(n => matches(n, where)).slice(0,take ?? notifications.length).map(n => selectRow(n,select)),
      findFirst: async ({where, select}) => selectRow(notifications.find(n => matches(n,where)), select),
      count: async ({where}) => notifications.filter(n => matches(n,where)).length,
      updateMany: forbidden,
    },
    adminNotificationRead: { createMany: async ({data, skipDuplicates}) => {
      assert.equal(skipDuplicates, true);
      for (const row of data) {
        if (!receipts.some(r => r.userId === row.userId && r.notificationId === row.notificationId)) receipts.push(row);
      }
    } },
  };
  return { db, receipts };
}

for (const [role, permissions, ids] of [
  ["referral", ["referrals"], ["ref", "ai", "direct", "old"]],
  ["partner", ["partners"], ["partner"]],
  ["ambassador", ["ambassadors"], ["amb"]],
  ["project", ["projects"], ["project"]],
  ["client files", ["clients","files"], ["client"]],
]) {
  test(`notification GET applies ${role} module and kind/destination pairing`, async () => {
    const { db } = store();
    const route = load("src/app/api/admin/notifications/route.ts", deps(db, access(role, permissions)));
    const response = await route.GET(request("/api/admin/notifications"));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"),"private, no-store");
    const result = await response.json();
    assert.deepEqual(result.notifications.map(n => n.id), ids);
    assert.equal(result.unread, ids.filter(id => id !== "old").length);
    assert.equal(Object.hasOwn(result.notifications[0], "reads"), false);
  });
}
test("unauthenticated, zero-permission and overview-only, clients-only and files-only accounts cannot read or acknowledge notifications", async () => {
  for (const viewer of [null, access("none"), access("overview", ["overview"]), access("only-clients", ["clients"]), access("only-files", ["files"])]) {
    const route = load("src/app/api/admin/notifications/route.ts", deps(new Proxy({}, { get: forbidden }), viewer));
    assert.equal((await route.GET(request("/api/admin/notifications"))).status, 403);
    assert.equal((await route.PATCH(request("/api/admin/notifications",{ all: true }))).status, 403);
  }
});
test("single and all acknowledgement are individual, idempotent and cannot cross permissions", async () => {
  const { db, receipts } = store();
  const route = id => load("src/app/api/admin/notifications/route.ts", deps(db, access(id, ["referrals"])));
  const first = route("first"), second = route("second");
  const read = r => r.GET(request("/api/admin/notifications")).then(res => res.json());
  const patch = (r, body, origin) => r.PATCH(request("/api/admin/notifications", body, origin));
  assert.equal((await patch(first,{ id: "partner" })).status,404);
  assert.equal((await patch(first,{ id: "wrong" })).status,404);
  assert.equal((await patch(first,{ id: "ref" },"https://foreign.invalid")).status,403);
  assert.equal((await patch(first,{id:"old"})).status,200);
  assert.equal(receipts.length,0); // keep unattributed legacy read history untouched
  await Promise.all([patch(first,{id:"ref"}),patch(first,{id:"ref"})]);
  assert.equal(receipts.length,1);
  assert.equal((await read(first)).unread,2);
  assert.equal((await read(second)).unread,3);
  assert.equal((await patch(first,{all:true})).status,200);
  assert.deepEqual(receipts.map(r=>r.notificationId).sort(),["ai","direct","ref"]);
  assert.equal((await read(first)).unread,0);
  assert.equal((await read(second)).unread,3);
  assert.ok((await read(first)).notifications.every(n=>n.readAt));
  assert.equal(notifications.find(n=>n.id==="ref").readAt,null);
});
test("owner sees unclassified historical alerts but mark-all is still individual", async () => {
  const { db, receipts }=store();
  const route=load("src/app/api/admin/notifications/route.ts",deps(db,access("owner",[],true)));
  const result=await route.GET(request("/api/admin/notifications")).then(r=>r.json());
  assert.equal(result.notifications.length,10);
  assert.equal(result.unread,9);
  assert.equal((await route.PATCH(request("/api/admin/notifications",{all:true}))).status,200);
  assert.equal(receipts.length,9);
  assert.ok(receipts.every(r=>r.userId==="owner"));
});

test("ambassador status response contains only ID, new status and active flag, even with unexpected sensitive fixture fields", async () => {
  const calls=[];
  const db={
    ambassador:{ update:async input=>{ calls.push(input);return { id:"amb",userId:"user",status:input.data.status,payoutDetails:"private",user:{passwordHash:"secret"} }; } },
    user:{ update:async input=>{ calls.push(input);return { isActive:input.data.isActive,passwordHash:"secret",internalNotes:"private" }; } },
    $transaction:async callback=>callback(db),
  };
  const route=load("src/app/api/admin/ambassadors/route.ts",deps(db,access("admin",["ambassadors"])));
  const response=await route.PATCH(request("/api/admin/ambassadors",{id:"amb",status:"SUSPENDED"}));
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ambassador:{id:"amb",status:"SUSPENDED",user:{isActive:false}}});
  assert.deepEqual(normalized(calls[0].select),{id:true,userId:true,status:true});
  assert.deepEqual(normalized(calls[1].select),{isActive:true});
});

test("overview-only receives aggregate counts and no detailed referral query", async () => {
  let aggregateCalls=0;
  const db={$queryRaw:async (parts) => {
    aggregateCalls++;
    assert.match(parts.join(""), /"role" = 'CLIENT' OR "clientEnabled" = true/);
    return [{clients:5n,projects:5n,invoices:5n,referrals:5n,partners:5n,ambassadors:5n}];
  }, partnerReferral:{findMany:forbidden}};
  const route=load("src/app/api/admin/partners/route.ts",deps(db, access("admin",["overview"])));
  const result=await route.GET(request("/api/admin/partners?scope=all")).then(r=>r.json());
  assert.equal(result.stats.referrals,5); assert.deepEqual(result.referrals,[]); assert.equal(aggregateCalls,1);
});
test("project-only cannot query full referral record and permitted overview row projection never asks for financial, payout or contact fields",async()=>{
  const count=async()=>0;
  const db={partner:{findMany:async()=>[]},user:{findMany:async()=>[],count},clientProject:{findMany:async()=>[],count},partnerReferral:{findMany:forbidden,count}};
  const projectRoute=load("src/app/api/admin/partners/route.ts",deps(db,access("projects",["projects"])));
  assert.deepEqual((await projectRoute.GET(request("/api/admin/partners?scope=all")).then(r=>r.json())).referrals,[]);
  db.partnerReferral.findMany=async ({select,take})=>{
    assert.deepEqual(normalized(select),{id:true,name:true,status:true,createdAt:true,source:true,partner:{select:{user:{select:{name:true}}}},ambassador:{select:{user:{select:{name:true}}}}});
    assert.equal(take,8); return [{id:"ref",name:"Synthetic",status:"NEW",createdAt:new Date(),source:"DIRECT",partner:null,ambassador:null}];
  };
  const referralRoute=load("src/app/api/admin/partners/route.ts",deps(db,access("both",["referrals"])));
  const result=await referralRoute.GET(request("/api/admin/partners?scope=overview")).then(r=>r.json());
  assert.equal(result.referrals.length,1); assert.equal(result.referrals[0].name,"Synthetic");
});

test("new access and notification copy translated for English dashboard", () => {
  const dict = source("src/lib/dashboard-i18n.ts");
  for (const label of ["لا توجد إشعارات متاحة وفق صلاحيات حسابك.", "تعذر تحديث الإشعارات.", "تعذر تأكيد قراءة الإشعار.", "تعذر تأكيد قراءة كل الإشعارات.", "عرض تفاصيل الإحالات يتطلب صلاحية إدارة الإحالات."]) {
    assert.ok(dict.includes(JSON.stringify(label) + ': "'), label);
  }
});
