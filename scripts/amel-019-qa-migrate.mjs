import { spawnSync } from "node:child_process";
import path from "node:path";

function fail() {
  console.error("[AMEL-019 QA] Refused: deployment or QA database identity did not match the verified scope.");
  process.exit(1);
}
const expected = process.argv[2];
if (process.env.VERCEL !== "1" || process.env.VERCEL_ENV !== "preview" ||
    process.env.VERCEL_GIT_COMMIT_REF !== "amel/preview-006" ||
    typeof expected !== "string" || !/^[a-f0-9]{40}$/.test(expected) ||
    process.env.VERCEL_GIT_COMMIT_SHA !== expected) fail();

const allowed = new Set(["sslmode","channel_binding","schema","connection_limit","connect_timeout","pool_timeout","pgbouncer"]);
function verifiedUrl(raw, direct) {
  let u;
  try { u = new URL(raw); } catch { fail(); }
  if (!["postgres:","postgresql:"].includes(u.protocol) || u.port && u.port !== "5432" ||
      !u.username || !u.password || u.pathname !== "/neondb" || u.hash) fail();
  const host = direct
    ? /^ep-billowing-dew-a2f5r7g0(?:\.c-[0-9]+)?\.eu-central-1\.aws\.neon\.tech$/
    : /^ep-billowing-dew-a2f5r7g0(?:-pooler)?(?:\.c-[0-9]+)?\.eu-central-1\.aws\.neon\.tech$/;
  if (!host.test(u.hostname)) fail();
  const seen = new Set();
  for (const [key,value] of u.searchParams) {
    if (!allowed.has(key) || seen.has(key)) fail();
    seen.add(key);
    if (key === "sslmode" && !["require","verify-ca","verify-full"].includes(value)) fail();
    if (key === "channel_binding" && !["require","prefer"].includes(value)) fail();
    if (key === "schema" && value !== "public") fail();
    if (key === "pgbouncer" && (direct || value !== "true")) fail();
    if (["connection_limit","connect_timeout","pool_timeout"].includes(key) && !/^[0-9]+$/.test(value)) fail();
  }
  if (!seen.has("sslmode")) fail();
  return u.toString();
}
verifiedUrl(process.env.DATABASE_URL, false);
const direct = verifiedUrl(process.env.DATABASE_URL_UNPOOLED, true);
const prisma = path.join(process.cwd(),"node_modules",".bin","prisma");
const env = {...process.env,DATABASE_URL:direct,DIRECT_URL:direct};
const guardSql = `DO $$ BEGIN
IF current_database() <> 'neondb' OR EXISTS (SELECT 1 FROM public."User")
OR EXISTS (SELECT 1 FROM public."ClientInvoice") OR EXISTS (SELECT 1 FROM public."ClientProject")
OR EXISTS (SELECT 1 FROM public."AmbassadorReward") OR EXISTS (SELECT 1 FROM public."AdminNotification")
OR EXISTS (SELECT 1 FROM public."_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL)
OR (SELECT count(*) FROM public."_prisma_migrations" WHERE finished_at IS NOT NULL) NOT IN (36,38)
THEN RAISE EXCEPTION 'QA base not empty or migration state mismatch'; END IF;
END $$;`;
const check = spawnSync(prisma,["db","execute","--schema","prisma/schema.prisma","--stdin"],{env,input:guardSql,encoding:"utf8"});
if(check.error || check.status !== 0) {console.error("[AMEL-019 QA] preflight failed",check.stderr?.slice(0,500));process.exit(1);}
console.log("[AMEL-019 QA] Empty business tables and expected migration history verified.");
console.log("[AMEL-019 QA] Verified Preview scope; applying reviewed migrations on dedicated QA only.");
for (const args of [["migrate","deploy"],["migrate","status"]]) {
  const result = spawnSync(prisma,args,{env,stdio:"inherit"});
  if (result.error || result.status !== 0) process.exit(result.status ?? 1);
}
console.log("[AMEL-019 QA] QA Migrations verified; no synthetic business records created.");
