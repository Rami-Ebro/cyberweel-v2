import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import * as crypto from "node:crypto";
import ts from "typescript";
import { runInNewContext } from "node:vm";

const secret = "synthetic-qa-auth-secret-only-not-production";
const token = "a".repeat(64);
const binding = hash => crypto.createHmac("sha256", secret)
  .update("auth-session-password-v1\0").update(hash ?? "").digest("hex");
const baseRow = {
  userId: "synthetic-owner", passwordHash: "synthetic-password-hash",
  passwordBinding: binding("synthetic-password-hash"),
  expiresAt: new Date(Date.now() + 60000), name: "QA", email: "qa@example.invalid",
  phone: null, createdAt: new Date("2026-12-01"), profileOwner: true,
  profilePermissions: ["overview"],
};
function load(path, deps) {
  const mod = { exports: {} };
  const src = fs.readFileSync(path, "utf8");
  runInNewContext(ts.transpileModule(src, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }}).outputText, {
    module: mod, exports: mod.exports, Buffer, Date,
    process: { env: { AUTH_SECRET: secret } },
    require: name => {
      assert.ok(Object.hasOwn(deps, name), "Unexpected dependency " + name);
      return deps[name];
    },
  });
  return mod.exports;
}
test("joined admin session validates one SQL query, parameterized token fingerprint, expiry, role, status and credential binding; no credential fields returned", async () => {
  let rows = [baseRow], calls = 0;
  const db = { $queryRaw: async (parts, fingerprint) => {
    calls++;
    assert.equal(fingerprint, crypto.createHash("sha256").update(token).digest("hex"));
    assert.match(parts.join("?"), /s\."tokenHash" = \?/);
    assert.match(parts.join("?"), /u\."role" = 'ADMIN' AND u\."isActive" = true/);
    assert.match(parts.join("?"), /a\."id" IS NULL OR a\."isActive" = true/);
    return rows;
  }};
  const auth = load("src/lib/partner-auth.ts", {
    "@/lib/db": {db}, "@/lib/partner-contact": {}, "node:crypto": crypto,
  });
  assert.equal(await auth.readAdminSession(undefined), null);
  assert.equal(await auth.readAdminSession("legacy-signed-token"), null);
  assert.equal(calls, 0);
  const account = await auth.readAdminSession(token);
  assert.equal(calls, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(account)), {
    userId:baseRow.userId,name:"QA",email:"qa@example.invalid",phone:null,
    createdAt:baseRow.createdAt.toISOString(),isOwner:true,permissions:["overview"],
  });
  for (const altered of [
    [], [{...baseRow, expiresAt: new Date(0)}],
    [{...baseRow, passwordHash: "changed-password"}],
    [{...baseRow, passwordBinding: "bad"}],
    [{...baseRow, passwordBinding: "0".repeat(64)}],
  ]) {
    rows=altered;
    assert.equal(await auth.readAdminSession(token), null);
  }
  rows=[{...baseRow,profileOwner:null,profilePermissions:null}];
  assert.deepEqual(JSON.parse(JSON.stringify(await auth.readAdminSession(token))).permissions, []);
  rows=[{...baseRow,profileOwner:false,profilePermissions:["clients"]}];
  const restricted = await auth.readAdminSession(token);
  assert.equal(restricted.isOwner,false);
  assert.deepEqual(JSON.parse(JSON.stringify(restricted.permissions)),["clients"]);
  rows=[]; // revoked or role/status changed since previous request
  assert.equal(await auth.readAdminSession(token),null);
});
test("admin permission wrapper does not cache and does not return account/credential info",async()=>{
 let session={userId:"qa",name:"QA",email:"qa@example.invalid",phone:null,createdAt:new Date(),isOwner:false,permissions:["clients"]};
 const mod=load("src/lib/admin-permissions.ts",{
   "@/lib/partner-auth":{PARTNER_SESSION_COOKIE:"qa",readAdminSession:async()=>session},
 });
 const req={cookies:{get:()=>({value:token})}};
 assert.deepEqual(JSON.parse(JSON.stringify(await mod.currentAdminAccess(req))),{userId:"qa",isOwner:false,permissions:["clients"]});
 assert.equal(await mod.canAdmin(req,"overview"),false);
 session={...session,isOwner:true};
 assert.equal(await mod.canAdmin(req,"overview"),true);
 session=null;
 assert.equal(await mod.canAdmin(req,"overview"),false);
});
