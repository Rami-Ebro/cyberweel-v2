# Isolated financial integration audit (AMEL-015)

This is a **destructive synthetic fixture test**, not a production diagnostic.
It refuses any database URL other than the exact local QA URL and asserts the
local database identity and an empty User table before creating records.
Run it only against a new disposable PostgreSQL cluster.

1. Use a disposable PostgreSQL server bound to 127.0.0.1:55416, database and role
   `qa015`. Use `DATABASE_URL=postgresql://qa015@127.0.0.1:55416/qa015?schema=public`.
2. Apply the schema and reviewed migration in an isolated database (not Neon
   Production). For migration-preservation testing, start from the prior schema,
   insert synthetic historical invoices, apply the additive migration, verify
   the original rows and constraints, then discard that database.
3. Start the app on loopback port 3415 with local-only synthetic auth secrets,
   `ADMIN_SETUP_ENABLED=true`, `PARTNER_ADMIN_KEY=QA015-local-only-key`,
   `BLOB_READ_WRITE_TOKEN=vercel_blob_rw_qa015_synthetic`, and
   `VERCEL_BLOB_API_URL=http://127.0.0.1:55417`. Do not set mail or real external
   credentials. If using Next.js dev, the same-origin host is localhost:3415.
4. Run `node tests/integration/amel-015-blob-fixture.cjs` in a separate process.
5. Run `node tests/integration/amel-015-finance.mjs` with the exact local
   database environment. The script prints pass/fail evidence and writes
   `amel015-finance-results.json` in the OS temporary directory.
6. Stop the processes and discard the disposable database. This test never
   transfers money, sends mail, uploads to a real Blob service, or uses
   customer records.

The API/database integration harness complements `tests/amel-015.test.mjs`.
The refund scenario is an observation only: no clawback policy is inferred.
