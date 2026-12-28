# AMEL-028 — candidate quality gate (QA only)

The proposed GitHub Actions workflow is **not yet active or required on main**.
It runs the tested candidate merge commit on pull requests to main and on
merge-group candidates. It has read-only contents access, does not persist
checkout credentials, and references no repository or deployment secrets.
It cannot promote or deploy an application. Do not change main ruleset or
bootstrap the workflow without separate owner authorization.

The workflow uses Node 24.24.0, pinned checkout v6.1.0 and setup-node v6.5.0,
a checksum-verified Gitleaks v8.30.1 binary from its official release, and the
PostgreSQL 18.7 official image immutable index digest. It scans new commits
with Gitleaks' default rules, redacts findings, and ignores candidate-authored
allowlists and inline allow comments. Runtime and all-dependency npm audit
fail for any known vulnerability (low or greater).

The ordinary build-time DATABASE_URL is a non-working synthetic loopback
address; production migration is disabled. The AMEL-028 integration step uses
a disposable local PostgreSQL service with an exact synthetic user, database,
port and password, guarded against external database use. The replay must
start with an empty public schema. One historical SQLite DATETIME conversion
is done in memory for that empty QA fixture only; no tracked migration is
modified. Test data is synthetic, and the service disappears with the job.
The integration scripts run separately from the full top-level regression
suite. No mail, file-storage or real account keys are injected.

The stable proposed status check is **cyberweel-quality-gate**, associated with
GitHub Actions (previous repository checks identified app ID 15368). The
actual check name and source must be inspected from the bootstrap PR rather
than assumed. A successful job is not itself branch protection.

## Activation plan — not executed

1. Review the exact candidate workflow and scripts in a controlled PR after
   owner approval, and ensure any Vercel linkage cannot accidentally deploy a
   test fixture. Run it on a clean candidate and an isolated, deliberately
   failing synthetic candidate. Verify the real GitHub check-run identity,
   source and expected status.
2. After separate approval, preserve main's existing PR-only, no-delete and
   no-force-push rules. Add **Require status checks to pass** specifying the
   observed unique check and GitHub Actions source, not "any source." Require
   the tested branch to be up to date with main. If a merge queue is enabled,
   require the same check for merge groups.
3. Protect the quality workflow, scanner settings, package/lockfiles and test
   changes against intentional bypass using independent review where a real
   qualified reviewer exists, and an organization-level required workflow if
   available. A sole owner cannot self-approve. Do not invent reviewers or
   claim a repository-owned workflow prevents deliberate sabotage by an
   authorized owner.
4. Verify a failing or missing check actually blocks a disposable PR from
   merging, a new push invalidates stale results, and the bypass list is
   restricted. Do not merge the failing test PR. The initial bootstrap and
   rule activation require explicit authorization and are outside AMEL-028 QA.
   A passing gate is not permission to deploy or a replacement for browser,
   finance, backup/recovery, permissions, and performance release QA.

## خطة الاعتماد المختصرة

المرشح الحالي محلي فقط؛ لم تُفعّل قاعدة الدمج في GitHub ولم يُدفع أي فرع.
بعد موافقتك المنفصلة، يجري اختبار workflow في PR تجريبي سليم وآخر يفشل
عمدًا ببيانات اصطناعية، والتحقق من اسم الـ check الفعلي
`cyberweel-quality-gate` ومصدره GitHub Actions. ثم فقط تُضاف القاعدة
الإلزامية إلى main مع الحفاظ على قواعده الحالية واختبار منع الدمج عند
الفشل أو غياب الفحص. لا نشر ولا بيانات إنتاج ولا شراء خدمات.
