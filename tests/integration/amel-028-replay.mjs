import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { qaDatabase } from "./amel-028-pg-safety.mjs";

const target = qaDatabase();
const psql = process.env.AMEL028_PSQL || "psql";
const env = { PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, PGPASSWORD: target.password, LC_ALL: "C" };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = path.join(root, "prisma/migrations");
function sql(input) {
  const r = spawnSync(psql, ["-X", "-v", "ON_ERROR_STOP=1", "-qAt", "-h", "127.0.0.1", "-p", String(target.port), "-U", target.user, "-d", target.dbname], { input, env, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.error) throw r.error;
  assert.equal(r.status, 0, "Local migration command failed: " + r.stderr);
  return r.stdout.trim();
}
const metadata = sql("SELECT current_database() || '|' || current_user || '|' || inet_server_port() || '|' || current_setting('server_version');");
const [dbname, user, port, version] = metadata.split("|");
assert.equal(dbname,target.dbname); assert.equal(user,target.user); assert.ok(port===String(target.port) || (process.env.GITHUB_ACTIONS === "true" && target.port===55428 && port==="5432"),"Database service port mismatch"); assert.match(version,/^(?:1[678])\./);
assert.equal(sql("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public';"),"0","QA replay requires an empty schema; no existing records may be overwritten");
const migrations = fs.readdirSync(dir, { withFileTypes:true }).filter(e=>e.isDirectory()).map(e=>e.name).sort();
assert.equal(migrations.length,42,"Review changed migrations before adjusting the fixture replay count");
for (const name of migrations) {
  let migration = fs.readFileSync(path.join(dir,name,"migration.sql"),"utf8");
  if (name === "20260713110839_init_smart_links") {
    assert.equal((migration.match(/\bDATETIME\b/g)||[]).length,6);
    // Historical SQL was SQLite-style; translate only for this new disposable
    // PostgreSQL database. Never rewrite the tracked production migration.
    migration = migration.replace(/\bDATETIME\b/g, "TIMESTAMP(3)");
  }
  sql(migration);
  console.log("REPLAY", name);
}
assert.equal(sql("SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE';"), "34");
assert.equal(sql('SELECT count(*) FROM "AmbassadorRewardLevel";'), "3");
assert.equal(sql('SELECT count(*) FROM "User";'), "0");
console.log(JSON.stringify({status:"PASS",target:target.dbname,port:target.port,version,migrations:migrations.length,tables:34,rewardLevelDefaults:3,productionWrites:0}));
