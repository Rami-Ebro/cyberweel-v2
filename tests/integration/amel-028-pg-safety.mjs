import assert from "node:assert/strict";

// Explicit opt-in for a disposable database. Never use an existing application's
// DATABASE_URL, and never allow a remote host or query option to redirect it.
export function qaDatabase() {
  const raw = process.env.AMEL028_PG_URL;
  assert.ok(raw, "AMEL028_PG_URL must explicitly name a disposable local database");
  const url = new URL(raw);
  assert.ok(["postgres:", "postgresql:"].includes(url.protocol));
  assert.equal(url.hostname, "127.0.0.1");
  assert.ok(["5432", "55428"].includes(url.port));
  assert.ok(["qa028", "qa028baseline"].includes(url.pathname.slice(1)));
  assert.equal(url.username, "qa028");
  assert.equal(url.hash, "");
  assert.deepEqual([...url.searchParams.entries()], [["schema", "public"]]);
  return { raw, port: Number(url.port), dbname: url.pathname.slice(1), user: url.username, password: decodeURIComponent(url.password) };
}

export async function verifyQaDatabase(db, target) {
  const [actual] = await db.$queryRaw`SELECT current_database() AS name, current_user AS username, inet_server_port() AS port, current_setting('server_version') AS version`;
  assert.equal(actual.name, target.dbname);
  assert.equal(actual.username, target.user);
  assert.ok(actual.port === target.port || (process.env.GITHUB_ACTIONS === "true" && target.port === 55428 && actual.port === 5432), "Database service port mismatch");
  assert.match(actual.version, /^(?:1[678])\./);
  return actual;
}
