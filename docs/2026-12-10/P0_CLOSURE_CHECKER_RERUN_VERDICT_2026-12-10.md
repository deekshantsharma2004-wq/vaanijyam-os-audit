# Vaanijyam P0 Closure — Independent Checker Re-run Verdict (2026-12-10)

## Verdict: **PASS** (B1 + B2 fixed; deploy/push may proceed after the
RELEASE_EVIDENCE refresh item below — parent refreshes before push)

Fresh independent re-run on synthetic in-memory mock D1 only. No deploy,
no push, no live data touched. Prior VETO:
`P0_CLOSURE_CHECKER_VERDICT_2026-12-10.md` (B1 masked capped-audit
save-back brick; B2 owner capped automationRuns delete-one prefix loss).

Coverage: local code (`copy/` + `backend/`), own probe (39 checks),
core/harness/CSS re-runs, pack working-tree diff secrets scan, contract
wording. NOT covered: live site/D1, real Turnstile/webhook, phone
rendering, Lane B staging drill re-run.

## B1 — FIXED, independently reproduced at prior scale

Own probe (not the harness regression): audit seeded to exactly **3,408**
with five masked variants inside the capped 3,000 slice — phone
(`call 9812345678 once`), PIN-only (`302001`), email, known customer
name, and phone-in-actor — at slice-start/mid/near-end positions.

- Manager, warehouse, marketer: GET slice 3,000, all variants masked;
  unchanged save-back **200** each, audit grows by exactly the +1 server
  `state_saved` entry; all five original details intact in DB.
- Rewrite blocked: each masked role × phone/PIN/name variant detail
  rewrite → **403 "Audit history cannot be rewritten."**, count unchanged
  (9/9).
- Legitimate append on capped masked save-back (manager): 200, appended
  entry actor restamped server-side (forged actor not kept).
- Mechanism: `backend/worker.js` PUT handler keys the server audit copy
  in server-masked form (`scrubPii` + PIN mask on the carried suffix)
  for manager/warehouse/marketer, so unchanged slices align in
  `reconstructAppendOnly` while any detail rewrite breaks alignment and
  hits the append-only prefix check. Restored prefix is unmasked.

## B2 — FIXED, independently reproduced at prior scale

Own probe: automationRuns seeded to exactly **2,110**, owner slice 2,000,
prefix = first 110 run ids tracked individually.

- Delete-one mid-slice → **403** "Automation run history cannot be
  deleted or reordered from a capped save…", total 2,110, prefix intact.
- Delete-last-of-slice, reorder-two, delete-one+append-fake, empty-runs
  → all 403, total + prefix intact.
- Delete-first-of-slice → 200 with the dropped run **restored**
  (suffix alignment), total 2,110, prefix intact — nothing lost.
- Unchanged capped save-back 200; carried-run status change
  (cancellation path) 200 with change persisted, prefix + total intact.
- Mechanism: `reconstructCappedMutable` returns null when alignment
  fails and the client demonstrably carried only a capped slice
  (carried existing ids ≤ sync slice length < server total); caller
  refuses 403. Full-list carriers (> slice) may still delete, by design.

## Test suites re-run fresh

- Core: **108/108** (`node copy/admin/core.test.js`).
- Harness: **301 pass / 0 fail** (`node backend/local_harness.mjs`),
  including the new veto B1 (×3 roles save-back + rewrite) and B2
  regression checks — matches the claimed 301/0.
- CSS coverage: **0 missing** (300 emitted / 311 defined).
- Own independent probe: **39 pass / 0 fail**.

## Pack diff + contract

- Pack copies identical to sources for worker/harness/contract/schema/
  core/core.test/admin.js/admin.css/index.html/css-coverage test.
- Secrets/PII scan of pack diff added lines (610 lines, 11 modified +
  1 new file): clean. Only synthetic fixtures — test phones
  9000000031/32, B1 fixture 9812345678, `@test.in` emails, harness test
  passwords, demo seed name already shipped in core seed. No
  credentials, tokens, or credentialed URLs. Long hex strings are the
  RELEASE_EVIDENCE sha256 hashes + deployed commit SHA.
- Contract wording corrected (both prior overstatements):
  `backend/API_CONTRACT.md` now states capped automationRuns
  delete/reorder slices are refused 403 rather than deleting the unseen
  prefix, masked audit detail aligns against the server-masked copy,
  and demo-flag flips "never take effect: 403 where the flip reaches
  the guard, and a 200 no-op where masked-role server restore reverts
  it first".

## Deploy-prep refresh item (not a veto — parent refreshes before push)

`GITHUB_AUDIT_PACK/docs/2026-12-10/RELEASE_EVIDENCE_2026-12-10.md` is
stale against the fix delta and must be refreshed in the same push:
1. `backend/worker.js` sha256 listed `153c6440…` vs current
   `0fd62f8fd1e7305b220078b090d903f336f018783380af6cedd50f8d1369b3c9`
   (other five listed hashes verified current).
2. Harness count listed 288 pass / 0 fail → now **301 / 0**.
3. Demo-flip line still says "forbidden for every role" — align with
   the corrected contract wording (403 / 200 no-op, never takes effect).

## Residual notes (non-blocking, unchanged from prior verdict)

- Owner carrying a full (>slice) automationRuns list may still delete
  runs — intended owner right, not the capped-save data-loss path.
- Prior residuals stand: events without `seq` never deduped, Turnstile
  `res.ok`/hostname/timeout hardening, manager fabricated backupLog
  append, scale wall ~2,163 orders, manager policy decision pending.
