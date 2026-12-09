# Vaanijyam P0 Closure — Independent Checker Verdict (2026-12-10)

## Verdict: **VETO** (do not deploy/push the P0-closure delta yet)

Two defects in the claimed areas, both reproduced independently on a
synthetic in-memory mock D1 (no live data, no deploy, no push, real
records untouched). Everything else checked passed. Fixes are small;
re-check after fix + regression tests.

Coverage: local code (`copy/` + `backend/`), pack working-tree diff,
lane reports read. NOT covered: live site/D1 (no live test data by
instruction), Lane B staging D1 drill re-run (report reviewed only —
21/21, cleanup verified in-report), real Turnstile/webhook receiver,
phone rendering.

## Blocking findings

### B1. Manager/warehouse/marketer save-back bricks once audit > 3,000
Reproduced: seed audit to 3,408 entries with **one** masked detail
(`call 9812345678 once`) inside the capped 3,000 slice → manager GET
(slice masked) → unchanged PUT save-back = **403 "Audit history cannot
be rewritten."** Warehouse identical; marketer same code path. Owner
save-back passes.
Cause: this delta added `detail` to the audit reconstruction key
(`backend/worker.js:2061-2062`, key = at/actor/action/ref/**detail**).
Masked roles receive scrubbed detail, so suffix alignment in
`reconstructAppendOnly` (`worker.js:1850`) fails, the raw slice falls
through to the append-only prefix check, and every save is refused —
permanently, once audit exceeds the 3,000 cap (`worker.js:1828`) and
any slice detail contains a name/phone/PIN that masking touches.
This is a regression vs the pre-delta key and contradicts the
"save-back accepted" matrix claim at scale (harness audit is small).
Fix direction: key on unmasked fields (e.g. at/atIso/actor/action/ref)
or restore the masked audit slice server-side before reconstruction;
add a >3,000-audit masked save-back regression test per masked role.

### B2. Owner capped automationRuns delete-one silently deletes the prefix
Reproduced: 2,110 runs → owner GET capped slice 2,000 → delete **one**
run from the slice → PUT 200 → total **1,999** (110 truncated-prefix
runs silently gone with the intended one).
Cause: `reconstructCappedMutable` (`worker.js:1874`) returns the raw
incoming slice when suffix alignment fails (any slice deletion/reorder),
and owner has no deletion guard. Contradicts its own comment ("truncated
prefix … can never be deleted by a capped save") and API_CONTRACT
"capped … slices are reconstructed so saves cannot delete history".
Manager is protected (deletion guard 403, verified, runs intact); no
admin UI delete-run path found, so exposure is owner API/import —
still a silent data-loss path in a claimed-safe mechanism.
Fix direction: on alignment failure with a truncated slice, refuse
(403/409) or merge by id (prefix ∪ incoming, deletions only of ids the
client actually carried); add delete-one-from-slice regression test.

## Verified PASS (independent re-run + own probes)

- Tests re-run fresh: core **108/108**, harness **288 pass / 0 fail**,
  CSS coverage **0 missing** (300 emitted / 311 defined).
- Manager matrix beyond harness: snapshot list/create/export,
  reset-demo, users list/create/manage all 403; history
  audit/ledger/events/messages/automationRuns/backupLog PII-clean;
  deletions vendors/issues/campaigns/shipments/customers/orders/leads/
  returns/reviews/sitePages all 403; finance inject + order-total
  tamper = server-restored no-op; Copilot revenue question role-refused
  on filtered state. Server matrix `worker.js:1261-1274`, UI mirrors it.
- Unknown role: state/monitoring/history/export/snapshot/copilot/users/
  reset-demo all 403 (`worker.js:1894`).
- Audit/ledger append-only in effect: manager audit-detail and owner
  ledger-qty rewrites are silent no-ops in state (prefix restored);
  manager audit truncate 403; owner audit prefix-restore retains
  history (201→202); owner backupLog wipe retained. Fabricated audit
  append is actor/date-restamped server-side.
- Demo flip: owner product/customer flips and delete+recreate same-id
  flip 403 (`worker.js:2194`); manager order flip silently reverted
  (FIELD_ALLOW restore) — flag cannot change either way.
- Events dedup: replay 0, intra-batch duplicate accepted once, alias
  type (`view_item` vs `product_view`) deduped, different type same seq
  accepted; unique index holds one row.
- Turnstile fail-closed: bad token, siteverify throw, and malformed
  siteverify JSON all 422 with no order (`worker.js:202`).
- Alerts: http webhook never sent + `partially_configured`; https
  receiver 500 → not throttled, retry sends once, then throttles;
  payload codes/counts only, no PII (`worker.js:683`).
- Pack diff secrets/PII scan clean: only synthetic test phones
  (9000000031/32) and test emails; no credentials. Pack copies of
  core/admin/worker/harness/schema/contract identical to sources.
- Docs consistency: deployment `375d2a36` / commit `a2d3c3e` consistent
  across README, GAP master, traceability, RELEASE_EVIDENCE; delta
  labelled local/not-live everywhere checked; RELEASE_EVIDENCE sha256
  hashes match current local sources exactly; COD draft clearly
  unsigned/not-accepted with founder decision blanks.

## Residual risks / notes (non-blocking)

- Events without `seq` are never deduped (replay duplicates); seq
  clamps at 100,000 (100001 vs 100002 collide); missing sessionId shares
  the `unknown` dedup bucket across clients. Acceptable if client always
  sends session+seq — confirm storefront does.
- Turnstile: siteverify HTTP 500 with `success:true` body would be
  accepted (`res.ok` unchecked, `worker.js:202-217`); no hostname/action
  check; no fetch timeout on siteverify or alert webhook (hang stalls
  order/cron until platform kill). Low, harden opportunistically.
- Manager can append a fabricated backupLog entry (append-only permits
  appends; actor not restamped unlike audit). Minor integrity noise.
- Contract/release-evidence wording overstates: "demo flips 403 for
  every role" (manager FIELD_ALLOW flips are 200 no-ops) and "capped
  saves cannot delete history" (B2). Correct with the fixes.
- Lane B staging PASS and Lane C benchmark accepted as reported, not
  re-run; human offsite leg, monitoring receiver, Turnstile keys,
  manager policy, scale wall ~2,163 orders remain open as documented.

## Required before deploy/push
1. Fix B1 + B2 with regression tests in harness (masked capped-audit
   save-back per masked role; owner delete-one-from-capped-slice).
2. Correct the two contract wordings above.
3. Fresh checker re-run of core/harness/CSS + the two probes, then
   parent single deploy/push + live smoke.
