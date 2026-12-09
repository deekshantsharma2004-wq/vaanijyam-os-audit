# Vaanijyam Regression Checker A — 2026-12-10

**Role:** fresh independent checker A, read-only except this report
(probe in `/tmp/vjA_probe.mjs`). Nothing deployed, pushed, or modified
in app code; no live test data; founder not messaged. Local mocks only
(node:sqlite D1 mock, stubbed `fetch`). No execution-risk/security
notice appeared.

**Context:** founder approved deploy 2026-12-10 02:45 IST; this check
asks whether Phase 1/2 (findings B backupLog server-owned, C analytics
dedup v2, D monitoring timeout, E Turnstile hardening, H PII ID
corruption) created new errors elsewhere, plus mistakes/improvements/
missing + solutions. Baseline deployed commit `c207a35`, deployment
`4c3f3f9e`, gates **1 PASS / 5 FAIL / 2 BLOCKED**, not handover-ready —
unchanged by this report. Prior checker report:
`REMEDIATION_REPORT_2026-12-10.md`.

## Verdict: PASS (no veto) for the local release candidate

No regression or new defect of blocking severity found. Five
low-severity known-limit/improvement items (§3), none introduced as a
deploy blocker; two were already documented in the prior report.
This PASS does **not** re-score gates (still 1/5/2), does not make the
system handover-ready, and does not cover live deployment (§5).

Tree identity (sha256, identical before/after all runs, matching prior
checker): `backend/worker.js` `bed8ec03…334e`,
`backend/local_harness.mjs` `cb89fc37…0062`,
`copy/admin/core.js` `c7911f0d…127d`, `copy/admin/admin.js`
`9af6c4fb…a99c4`, `copy/admin/core.test.js` `988380d0…ad4`.

## 1. Suite re-runs (exact counts)

| Suite | Result |
|---|---|
| `node backend/local_harness.mjs` run 1 | **338 pass / 0 fail, exit 0** |
| `node backend/local_harness.mjs` run 2 | **338 pass / 0 fail, exit 0** (pass/fail lines identical except timestamps/random IDs) |
| `node copy/admin/core.test.js` | **All 109 checks passed, exit 0** |
| `python3 backend/test_deploy_backend.py` | **Ran 3 tests, OK, exit 0** (schema 61 statements) |
| `node copy/admin/admin-css-coverage.test.js` | **PASS, 0 missing** (300 emitted / 311 defined), exit 0 |
| `node --check` worker/harness/core/admin | clean, exit 0 |
| Own adversarial probe `/tmp/vjA_probe.mjs` | **40 pass / 0 fail / 5 known-limit, exit 0** (§2–3) |

## 2. Adversarial probes (novel, not in existing tests)

- **B backupLog, other routes/roles:** manager/warehouse/marketer/
  sales/viewer each got 403 on `GET /api/admin/export`,
  `POST /api/admin/snapshot`, and `POST /api/admin/reset-demo`
  (15/15); warehouse `GET /api/admin/history?collection=backupLog`
  403; manager snapshot-file export 403 while manager history shows
  the server entry with intact 64-hex `sha256`. Owner PUT type
  confusion — `backupLog` as `"fabricated"`, `{verified:true}`,
  `[null]`, `[{id:"BACKUP-SRV-fake",verified:true,source:"server"}]`,
  and `42` — all stripped to current history, PUT 200 (not bricked).
  Nested `settings.backupLog` fake entry did not enter the top-level
  log.
- **C dedup collisions/replay/concurrent:** overlong eventIds
  (81 chars, differing at char 81) not truncation-merged (1 then 0,
  both no-identity); float/string `seq` treated as no identity
  (1 then 0); unsafe `seq` 9007199254740992/…993 not clamped into
  distinct accepts (1 then 0); same-batch duplicate counted once
  with distinct seq counted (accepted=2 of 3); **4 concurrent
  identical batches total accepted=1** (1+0+0+0).
- **D webhook:** `http://` (non-https) `ALERT_WEBHOOK_URL` never
  fetched (0 hits) and monitoring honestly reports
  `partially_configured`; https receiver returning **302** treated as
  failure with no throttle stamp (retried on next `scheduled()`,
  2 hits); receiver rejecting late at 6.5 s — `scheduled()` bounded
  at **5,017 ms**, no unhandled rejection after waiting past the
  late rejection.
- **E Turnstile malformed (lead route):** second hostname in comma
  list passes (201); trailing-dot hostname, action case mismatch
  (`Lead` vs `lead`), `success:"true"` string, array body, numeric
  `challenge_ts`, `challenge_ts` +61 s future, fetch throw, and
  missing `res.ok` all fail closed 422 (9/9).
- **H PII/ID:** crafted task id `TASK-9812345678abcdef` verbatim for
  manager and warehouse; known customer phone glued to letters
  (`call<phone>`) masked in manager payload; standalone unknown
  phone and email masked; manager and warehouse unchanged save-backs
  both 200 (no ID-corruption deletion refusal).

**Secrets scan** (worker.js, local_harness.mjs, API_CONTRACT.md,
core.js, admin.js, core.test.js): private-key/AWS/GitHub-token/
bearer-literal/generic-secret-assignment patterns **0 hits** in all
six files. `password:` assignments: 26 in local_harness.mjs
(fixture test passwords, counted not reproduced), 3 in worker.js,
6 in admin.js (form-field code). Env names in worker.js only:
`ALERT_WEBHOOK_URL`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_SECRET`,
`TURNSTILE_SITE_KEY`, `TURNSTILE_EXPECTED_HOSTNAME`,
`TURNSTILE_EXPECTED_ACTION`, `DB`. Wrangler Turnstile keys remain
commented out; no prod value set or invented.

## 3. Defects / improvements (none blocking)

All low severity, analytics-accuracy or free-text-masking edges.
Suggested fixes are post-deploy improvements, not deploy gates;
changing code now would invalidate the checked hashes and require a
fresh checker round.

1. **C — sessionId truncation merge (low).** `backend/worker.js:1252`
   caps `sessionId` at 60 chars before hashing, so two sessions
   differing only after char 60 with same seq/content dedupe into
   one (probe: accepted 1 then 0). Pre-existing normalisation, not a
   Phase 2 regression. Fix: hash the full sessionId into the dedup
   identity while storing the capped form, or reject >60.
2. **C — source case overcount (low).** `worker.js:1253` preserves
   source case in content, so `Google` vs `google` same seq counts
   twice (probe: 1 then 1). Fix: lowercase source/medium before
   content hashing.
3. **C — searchTerm truncation merge (low, partly by design).**
   `worker.js:1259-1262` keeps first 3 words; distinct queries
   sharing them + same seq dedupe (probe: 1 then 0). Privacy-coarse
   by design; fix only if search analytics need finer grain (hash
   full coarse query into identity, store 3-word form).
4. **H — unknown glued phone not masked (low, already documented).**
   `worker.js:1441-1472` alphanumeric boundaries mean
   `call7000011111` and `70000_11111` survive in a task title for
   manager (known phones are still literal-masked — probe-confirmed).
   Documented in prior report §H limitations. Fix if desired:
   additional glued-pattern pass for digit runs of exactly 10
   starting 6–9 flanked by letters, excluding `id`/`*Id` fields
   (already exempt in `scrubPii`, `worker.js:1549-1571`).
5. **H — unknown glued PIN not masked (low).** `maskPin` copies
   (`worker.js:1646-1651`, history `2174-2179`, PUT `2258-2263`)
   require alphanumeric boundaries, so `pin302001` survives in a
   task title (known PINs are literal-masked). Same fix family as
   #4; keep all three copies identical or capped-audit alignment
   breaks.

No other mistake/missing item found in B/C/D/E/H surfaces probed.
Missing-by-design items remain as prior report: real alert receiver,
prod Turnstile keys/pinning, human DR drill, client data — gates
unchanged.

## 4. Regression conclusion

Phase 1/2 delta shows no new errors elsewhere on available evidence:
full harness green twice consecutively (338/0 ×2 — the H flakiness
signature would be intermittent red), core 109/109, deploy-backend
3/3, CSS coverage PASS, syntax clean, 40 novel adversarial probes
pass, secrets clean, hashes unchanged. Deploy decision remains the
founder's approved step with prior report §6 plan (dry-run first,
no env change, health must stay `not_connected` for Turnstile/
webhook, post-deploy read-only smoke, named rollback target).

## 5. Coverage NOT covered

Live deployment/site/D1, real alert receiver, live Turnstile,
real iPhone/device visual check, Cloudflare account/plan limits,
client/founder interviews, legal review, pen test, gate re-scoring,
`api.test.mjs` (targets live API / creates real orders — not run),
load/scale beyond existing harness, browser/UI interaction.
