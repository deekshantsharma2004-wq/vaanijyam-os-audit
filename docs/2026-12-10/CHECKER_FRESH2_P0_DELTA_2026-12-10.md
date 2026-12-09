# Vaanijyam P0 Delta — Fresh Independent Checker #2 Verdict (2026-12-10)

## Verdict: **PASS** (no HIGH/blocking finding; pre-push staging item below)

Second fresh checker (first fresh checker was BLOCKED by an
execution-risk notice during discovery; no such notice appeared in
this run, nothing was bypassed). Synthetic in-memory mock only.
No deploy, no push, no live DB/records/test data, no founder message.

Coverage: prior re-run verdict, `deploy_backend.py`
(`ensure_column_migrations`/`COLUMN_MIGRATIONS`), its test file,
`schema.sql` dedup_key index order, all four named test suites re-run
fresh, own adversarial probe (9 checks), pack-vs-source byte compare
(5 files + test file), RELEASE_EVIDENCE hash verification (8/8),
secrets/PII scan of pack git diff (staged + unstaged).
NOT covered: live site/D1 (incl. whether D1's query API accepts
`PRAGMA table_info` — see F3), real Turnstile/webhook, phone
rendering, Lane B staging drill, full worker.js re-audit beyond the
P0 delta surfaces probed.

## Evidence

- Prior verdict read: `P0_CLOSURE_CHECKER_RERUN_VERDICT_2026-12-10.md`
  PASS (B1/B2 fixed), with a RELEASE_EVIDENCE refresh item. That item
  is now done: worker.js hash listed `0fd62f8f…` matches current
  source, harness count listed 301/0, demo-flip wording aligned
  (403 / 200 no-op, never takes effect).
- Deploy migration code: `COLUMN_MIGRATIONS=[("analytics_events",
  "dedup_key","TEXT")]`; identifiers regex-validated (hardcoded only);
  `apply_schema` runs `ensure_column_migrations` BEFORE schema
  statements; missing table = no-op (fresh DB), present column =
  no-op, else `ALTER TABLE … ADD COLUMN` (all-NULL, so the unique
  index cannot conflict with existing rows). `schema.sql`:
  `analytics_events` created with `dedup_key` (line 28), unique index
  `idx_events_dedup_key` later (line 53) — correct order for fresh
  DBs; pre-existing tables are migrated first by the deploy script.
  Worker runtime also ALTERs (catch-all) + creates the index in
  `ensureBackendSchema`, so dedup self-heals even if a deploy path
  skipped the script migration.
- Suites re-run fresh by this checker:
  - `test_deploy_backend.py`: pytest absent in this env; unittest
    fallback per task: **3/3 OK** (existing table without dedup_key
    migrates + index + row preserved + duplicate rejected + multiple
    NULLs allowed + ALTER exactly once before index; fresh DB no
    ALTER; re-run idempotent).
  - `node copy/admin/core.test.js`: **108/108**.
  - `node backend/local_harness.mjs`: **301 pass / 0 fail** (incl.
    veto B1 ×3 roles, B2, P0 role matrix, dedup).
  - `node copy/admin/admin-css-coverage.test.js`: **0 missing**
    (300 emitted / 311 defined).
  - `deploy_backend.py --dry-run`: clean, 61 schema statements,
    bundle 529,250 bytes, core marker ×1. No network.
- Own adversarial probe (fresh mock, variations beyond harness):
  **9 pass / 0 fail** — manager whole-payload PII scan clean
  (seed name/phone/PIN/address absent), finance collections empty,
  manager export 403, snapshot 403, manager expense injection via
  PUT is a 200 no-op (owner view clean), manager demo→real flip on
  a masked customer never takes effect (200 no-op via server
  restore, owner still sees demo=true — matches contract wording),
  owner audit middle-entry delete 403 "Audit history cannot be
  rewritten.", events dedup replay accepted 0, same seq different
  type accepted 1.
- Pack copies byte-identical to sources (`cmp`): worker.js,
  schema.sql, deploy_backend.py, core.js, admin.js, and
  test_deploy_backend.py. RELEASE_EVIDENCE sha256s verified 8/8
  against current sources (index.html, admin/index.html, core.js,
  admin.js, worker.js, schema.sql, deploy_backend.py,
  test_deploy_backend.py).
- Secrets/PII scan of pack git diff (staged + unstaged, 1,222 added
  lines): clean. Only synthetic fixtures — phones
  9000000031/32, B1 fixture 9812345678, `@test.in` /
  `@staging.invalid` emails, harness bearer-token variables (no
  literal tokens), Turnstile test tokens. No credentials, keys, or
  credentialed URLs.

## Findings (none blocking)

- **F1 MED (process, pre-push)**: pack git state is not push-ready
  as staged: `backend/test_deploy_backend.py` is untracked,
  `backend/__pycache__/deploy_backend.cpython-312.pyc` is untracked
  and NOT gitignored, and `backend/deploy_backend.py`,
  `backend/schema.sql`, `RELEASE_EVIDENCE_2026-12-10.md` have
  unstaged modifications. Parent staging must add the test file +
  unstaged mods and exclude `__pycache__` (a blanket `git add -A`
  would ship the .pyc; pushing only the current index would ship a
  pack missing the migration fix its own RELEASE_EVIDENCE describes).
- **F2 LOW**: events dedup key clamps client seq to [0, 100000]
  (`worker.js` dedupKeyOf): distinct events with seq 100001 and
  100002 in one session+type collide — probe confirmed second is
  dropped (accepted 0). Only bites after 100k events in one session;
  consider rejecting/clamping differently or widening.
- **F3 LOW (unverified live)**: `PRAGMA table_info` via the D1 query
  API is proven only against mock SQLite. If D1 rejected it, deploy
  would fail loudly in `ensure_column_migrations` before any schema
  statement or worker upload — old worker/DB untouched (safe fail,
  not data loss). First real deploy is the proof.
- **F4 LOW (known residual, re-confirmed)**: events without `seq`
  are never deduped — probe replay accepted 1+1. Already recorded
  in prior verdict; unchanged.
- **F5 INFO**: `COLUMN_MIGRATIONS` type must be a single identifier
  (regex), so a future column needing e.g. `TEXT DEFAULT 'x'`
  cannot be expressed without code change — safe-by-default, note
  for the next migration author. Hypothetical: a pre-existing
  non-unique index named `idx_events_dedup_key` would make
  `CREATE UNIQUE INDEX IF NOT EXISTS` a no-op (app-level dedupSeen
  check + write lock still guard the common path).
- Prior residuals stand (not re-litigated): owner full-list
  automationRuns delete by design, Turnstile hardening, manager
  fabricated backupLog append, scale wall ~2,163 orders, manager
  finance/PII policy decision pending founder.

## Bottom line

P0 delta (B1/B2 fixes + deploy dedup_key migration + pack/evidence
refresh) is verified locally at the stated coverage. Deploy/push may
proceed on parent/founder authority after F1 staging hygiene; this
checker did not deploy or push.
