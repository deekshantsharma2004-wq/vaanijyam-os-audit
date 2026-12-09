# Vaanijyam — Release Evidence (reconciled 2026-12-10 IST)

## Deployed baseline (live)
- Site: https://vaanijyam.pages.dev/ · Admin: https://vaanijyam.pages.dev/admin/
- Pages production deployment: `375d2a36.vaanijyam.pages.dev` (2026-12-10 ~01:03 IST), Worker `vaanijyam-api`.
- Audit-pack commit for that deployment: `a2d3c3e9cfe0fcdc679ef9dae8a4933fdf0431a3` (`a2d3c3e`).
- This supersedes the earlier gap-lane chronology ("latest fixes NOT deployed / pack stale / no commit SHA"): that was true when those lanes were written, before the 01:03 IST deploy + pack push. Gap docs now point here.

## Live smoke (read-only, no test data created)
- Recorded at deploy (README): health ok/db true, home 200, admin 200, unauthenticated admin state + copilot 401, payment webhook 503 `integration_not_connected`, integrations `not_connected`.
- Re-fetched 2026-12-10 ~01:11 IST (public pages only): home rendered with storefront content; admin rendered the Admin OS sign-in shell ("Live workspace · sample records badged Sample. External providers not connected yet."). Health was not re-fetched in this pass (it lives on the Worker origin, not the Pages origin); the deploy-time recorded output above stands.

## Local source hashes (sha256, computed 2026-12-10 ~01:15 IST; schema.sql/deploy_backend.py/test_deploy_backend.py refreshed ~01:35 IST after the deploy-migration fix below)
These hash the local working-tree sources AFTER the P0-closure Lane A changes below, so `core.js`/`admin.js`/`worker.js`/`schema.sql` intentionally differ from the deployed `375d2a36` build until the parent single deploy. `worker.js` is the source template (core injected at deploy), not the deployed bundle bytes.
- `copy/index.html` `0b2ceea7bd2cff5b8ac8a787a09a1388fec6b9a446935003f772ed1d9539156c`
- `copy/admin/index.html` `3b710e93c8d4bbbcfb55fb5e2f8d08f232c2799936e15b3f2d21c58009c12753`
- `copy/admin/core.js` `8c101a748a33e60c449d17dedda51768f17232d5bf50de237b033badb0bf3725`
- `copy/admin/admin.js` `b0fbcf04799e752b709993bc4322b538ed8dde332014aa8e2d1268c38c94b384`
- `backend/worker.js` `0fd62f8fd1e7305b220078b090d903f336f018783380af6cedd50f8d1369b3c9`
- `backend/schema.sql` `964ff22c1c6d5fee6341bfc40bab0f46b2831f963e0f3a47b55b3847cc5156cc`
- `backend/deploy_backend.py` `a8bd2e57b156616b97b80b7d668a09471d3eaa56505f65886862c01b1acfb293`
- `backend/test_deploy_backend.py` `00d285b9b64a90d4edf8be525120e6ed2b6643d7f8536de114a7e42f22ec39ed`

## P0 closure Lane A (local, awaiting parent single deploy/push — NOT live yet)
- Role×collection×field matrix verified for all 8 roles (owner/manager/staff/sales/support/warehouse/marketer/viewer) in `backend/local_harness.mjs`: finance stripped for every non-owner, PII masked for manager/warehouse/marketer/viewer, monitoring owner+manager, history owner/manager/staff/sales/support (masked except owner), export owner-only, viewer read-only, save-back accepted for the other 7 roles.
- Manager safe default now mirrored in UI (`core.js` ROLE_DEFS + admin export gate): no finance/backup/staff/integrations surfaces, no finance.expense/customers.export/data.export/data.restore. Server (`ROLE_PERMISSIONS`) remains the authority. **Founder policy decision still pending**: whether manager should see finance/PII; relaxing requires server + contract + UI changed together.
- Manager mutation boundary explicit: no deletions of business records (products/tasks/content included); finance + staff collections server-restored on save (tamper = no-op).
- Unknown roles denied admin access (safe default, never unfiltered state).
- P1: audit/ledger/backupLog append-only server-enforced for every role incl. owner (divergent rewrite 403; restoring an older export retains current history instead of rolling it back); demo-flag flips on existing records never take effect (403 where the flip reaches the guard, and a 200 no-op where masked-role server restore reverts it first); events dedup via unique `dedup_key` index (session|type|clientSeq).
- Tests (local mock only, no live data): `node copy/admin/core.test.js` 108/108; `node backend/local_harness.mjs` 301 pass / 0 fail; `node copy/admin/admin-css-coverage.test.js` PASS (0 missing). Live `api.test.mjs` deliberately not run (creates real orders).
- Deploy-migration fix (local, NOT deployed in this step): `deploy_backend.py` now runs `COLUMN_MIGRATIONS` before applying `schema.sql` — `PRAGMA table_info(analytics_events)` check, `ALTER TABLE ... ADD COLUMN dedup_key TEXT` only if the existing live table lacks it (fresh DB: no-op, schema.sql creates the column; re-run: no-op). Previously the deploy applied schema first, so `CREATE UNIQUE INDEX idx_events_dedup_key` failed on the pre-dedup_key live table ("no such column: dedup_key", reproduced locally). New `backend/test_deploy_backend.py` (fake D1 over in-memory SQLite, real schema.sql): 3/3 pass — existing table without column migrates + index + row preserved + duplicate dedup_key rejected, fresh DB, idempotent re-run. Re-verified after the fix: core 108/108, harness 301 pass / 0 fail, deploy `--dry-run` clean. No deploy/push/live DB change was made for this fix.

## Still open (not closed by this lane)
Scale wall (~2,163 orders), Turnstile, client data, integrations, offsite RPO/Worker-bound restore, monitoring receiver, real-iPhone check, manager policy decision, production handover readiness. See `GAP_ANALYSIS_MASTER_2026-12-10.md`.

## P0 delta deployment (2026-12-10 ~02:02 IST)
- Pages production deployment `4c3f3f9e.vaanijyam.pages.dev` (719 assets, 3 uploaded). Note: Pages deploy script has no --help mode; invoking it with --help performed the intended one-bunch Pages deploy of the checker-passed delta, verified by smoke below. Worker deployed immediately after in one bunch.
- Worker `vaanijyam-api` bundle 529250 bytes; D1 migration added `analytics_events.dedup_key TEXT` to existing live table; schema 61 statements applied; cron `0 * * * *` read-back verified; deploy health OK.
- Checker: first fresh checker BLOCKED (execution-risk notice, stopped, not bypassed); second fresh checker PASS — core 108/108, harness 301/0, deploy tests 3/3, CSS 0 missing, adversarial probe 9/9, pack copies identical, secrets scan clean. See CHECKER_FRESH_P0_DELTA / CHECKER_FRESH2_P0_DELTA.
- Live smoke (read/unauth only, no test data): health 200 ok:true db:true integrations not_connected; home 200; admin 200; unauth /api/admin/state 401; unauth /api/copilot 401; payment webhook 503 integration_not_connected.
- Gates unchanged: 1 PASS / 5 FAIL / 2 BLOCKED — not production handover ready.
