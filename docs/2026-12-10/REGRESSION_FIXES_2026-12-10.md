# Vaanijyam — Regression Fixes B1–B11 + Checker-A Lows (2026-12-10)

**Scope:** local code only. Nothing deployed/pushed, no live data touched,
founder not messaged. No security notice appeared. Baseline suites before
edits: harness 338/0, core 109/109 (re-run to confirm).

**Role decision (least-privilege, consistent with existing matrix):**
only the owner sees finance. Staff/sales/warehouse keep money workflows
via **server replay** (below) without unmasking finance. Manager stays
finance/PII-restricted, so manager money transitions are owner-only
until the founder relaxes the manager finance default. Manager remains
the marketing/content **approver** (not creator); policy pages and
store settings are owner-only.

## Per-finding fixes

### B1 — Non-owner money transitions
- `backend/worker.js`: new `authorizeNonOwnerPut` + `replayMoneyTransitions`.
  Staff/sales/warehouse Collect COD, capture-prepaid and cancel
  prepaid-paid now succeed: the server creates the implied
  collected/paid/refund-pending payment record from full finance state
  (amount validated against COD due; shortfall reason required).
  Warehouse return approval recomputes credit via core
  `returnCreditCap` on full state, restores applied-credit portion and
  creates the matching store-credit record. Cancel restores applied
  store credit. Stripped finance is cloned before replay so the
  current snapshot is never mutated.
- Manager/support/marketer money transitions, refund payout, credit
  redemption (incl. new orders with creditApplied), return decisions
  by non-warehouse roles: **403 server-side**. Day-close, vendor
  payment, redeem, expense remain stripped/restored no-ops for
  non-owners and are now hidden in UI.
- `copy/admin/core.js` `validateState`: approved return with
  `creditAmount > 0` must have a credit record for the full amount —
  credit-less approval is now invalid state, never silent loss.
- `copy/admin/admin.js`: Collect COD / capture / cancel-paid shown
  only to owner/staff/sales/warehouse; inspect only owner/warehouse;
  redeem + PO-pay + day-close owner-only. Role matrix: manager loses
  `returns.decide` + `settings.edit`.
- Tests: harness manager-collect 403, staff collect + payment replay,
  staff cancel prepaid + refund replay, manager return-approve 403,
  warehouse approve + matching credit; core credit-less/mismatch
  validateState + matrix checks.

### B2 — Warehouse address fix reverted
- Masked-role restore now restores deliveryAddress/City/Pin only when
  incoming is blank/`[masked]`; a real correction persists.
  Authorisation still demands logged `address-fixed`/`address-corrected`
  evidence (extended to manager). PII masking elsewhere unchanged.
- Tests: warehouse fix without evidence 403; with evidence 200 and
  address/PIN persisted.

### B3 — Fabricated consent
- Any customer/lead consent change by a non-owner requires an appended
  `consent_updated`/`opt_out` audit entry for that record in the same
  save (actor restamped to session user), source
  `Recorded in Admin OS`/`Opt-out recorded in Admin OS`, and today's
  date. New customers/leads cannot be created with consent without the
  same evidence. Legitimate flow preserved: owner/manager/staff/sales/
  support Record consent / Record opt-out buttons (core
  `recordConsent`); consent buttons hidden for marketer/warehouse/viewer.
- Residual (documented): a staffer using the legitimate button is
  indistinguishable from a real recording — but it is now attributable
  (restamped audit) and cannot carry a fabricated source/date.
- Tests: staff fabricated flip 403; support recorded flow 200.

### B4 — Manager settings bypass
- `core.authorizeSettingsDiff`: manager gated exactly like low roles —
  own saved views/reads and own **unapproved** new Copilot drafts only.
  COD threshold, festival, store settings, draft decisions, deleting
  others' views: owner-only. UI settings/festival forms owner-only.
- Tests: core settings-gate cases updated/added; harness manager
  threshold/festival/pre-approved-draft all 403.

### B5 — Marketer self-approval/fabrication
- Server transition tables for campaigns/content/site pages/banners
  (all non-owners). Approve/schedule/publish/log/banner-activate and
  undoing an approval/publication: owner/manager only; policy page
  approve/publish owner-only. `approvedBy` must equal the session
  user. Campaign audience/results server-computed (new draft and at
  log time); content metrics/metricsSource owner-only; automation
  switch-on and lastRunDate owner/manager; messaging resume
  owner/manager (pause still allowed for marketer); templates/flows
  added to marketer PROTECTED + NO_CREATE; automationRuns NO_CREATE
  for marketer. Marketer loses `marketing.send-approve` in matrix.
  UI buttons gated to match; approve handlers pass session name.
- Tests: marketer campaign approve/audience-results/content
  publish+metrics/policy publish/automation-on 403, template rewrite
  does not persist, marketer campaign audience server-recomputed
  consent-only, manager approval as "Owner" 403 / own name 200.

### B6 — Manager ledger mint
- Ledger authorisation extracted to shared `authorizeLedgerAppends`
  (low roles unchanged) and applied to manager: entries must match a
  validated transition or be a manual adjustment with reason note +
  matching `stock_<type>` audit entry, qty cap and available-stock
  bounds. No stock mint without trace.
- Tests: manager unexplained receiving +500 403; explained +5 with
  audit trace 200.

### B7 — Login throttle / disabled audit
- Throttle per IP+email pair (10/15 min, pair success clears window)
  plus per-IP cap (30/15 min); never email alone. Disabled account
  with correct password returns 401 and is recorded `success=0`.
- Tests: 10 failures from 10 IPs → victim correct login from fresh IP
  200; disabled correct-password 401 + failure record.

### B8 — Server order validation
- Orders: phone `[6-9]\d{9}`, PIN `[1-9]\d{5}` (mirrors storefront),
  email validated when present. Leads: same phone rule + email check.
- Tests: phone `0000000000`, PIN `000000`, garbage email all 422.

### B9 — Idempotency fingerprint
- `copy/assets/js/checkout.js`: fingerprint now includes cart +
  name/phone/address/city/PIN; corrected retry gets a fresh key,
  true duplicate reuses it. A server 409 "different details" clears
  the stored key. Server dedup behaviour unchanged (existing tests).
- Tests: core static checks on fingerprint/409-clear.

### B10 — Review/chat fabrication
- Review moderation only support/marketer/manager, following core
  transitions (publish/reject-with-reason/respond); `rejectionReason`
  added to FIELD_ALLOW. New chats cannot contain customer-authored
  messages (all non-owners); manager chat appends staff-only.
- Tests: staff publish 403, support publish 200, fabricated customer
  chat 403.

### B11 — Snapshot retention
- Prune/list raised 10 → **30**: with daily cron this covers 7 daily +
  4 weekly points in-DB (manual snapshots consume slots); offsite
  export remains the durable weekly leg. Documented in worker comment
  + API_CONTRACT. No schema change.
- Test: 35 seeded rows + create → exactly 30 retained.

### Checker-A lows
1. sessionId: dedup hash uses full sessionId (≤500), stored capped 60.
2. source/medium lowercased before hashing/storage; legacy compare
   lowercases too.
3. searchTerm: stored first-3-words (privacy), dedup hash uses full
   coarse query (never stored); legacy compare uses 3-word shape.
4. Glued phone (`call7000011111`, `70000_11111`) masked in maskText;
   hyphen/underscore id tokens excluded, id/*Id fields still exempt.
5. Glued PIN (`pin302001`) masked; three maskPin copies replaced by
   one shared `maskPinText` so they cannot drift.
- Tests: long-session not merged, source-case replay deduped,
  search beyond 3 words not merged, glued phone/PIN masked with id
  token intact, manager save-back accepted.

## Files changed
- `backend/worker.js` (b90740ba…), `backend/local_harness.mjs`
  (2b675ccf…), `backend/API_CONTRACT.md` (aee5cf3d…)
- `copy/admin/core.js` (12dd75e6…), `copy/admin/admin.js`
  (57ce2335…), `copy/admin/core.test.js` (787139c7…)
- `copy/assets/js/checkout.js` (05090523…)
No new modules. GITHUB_AUDIT_PACK copies not touched (stale by design
until next pack refresh).

## Suite results (after fixes)
| Suite | Result |
|---|---|
| `node backend/local_harness.mjs` ×2 | **377 pass / 0 fail** both runs (338 baseline + 39 new) |
| `node copy/admin/core.test.js` | **All 111 checks passed** (109 + 2 new; 1 stale manager-festival assertion updated to B4 policy) |
| `python3 backend/test_deploy_backend.py` | Ran 3 tests, OK |
| `node copy/admin/admin-css-coverage.test.js` | PASS, 0 missing (300 emitted / 311 defined) |
| `node --check` worker/harness/core/admin/core.test/checkout | clean |
| Secrets scan (7 changed files) | 0 real secrets; only pre-existing fixture test passwords in harness |

## Remaining / founder decisions
- **Manager finance policy still pending**: manager money transitions
  stay owner-only until founder decides manager may see finance/PII
  (then ROLE_PERMISSIONS + contract + UI together).
- Consent recording by staff/support is attributable, not proof of
  customer consent — process control, documented above.
- Per-IP login cap (30/15 min) can throttle a shared NAT IP after
  many failures; pair throttle is the primary control.
- Snapshot weekly leg still depends on offsite export cadence
  (known blocked decision); 30 in-DB snapshots cover 7d+4w only if
  manual snapshots don't consume the slots.
- Not covered: live deploy/site/D1, real-device visual check of the
  gated admin buttons, pen test, gate re-scoring (still 1 PASS /
  5 FAIL / 2 BLOCKED, not handover-ready). A fresh checker round on
  this delta is required before deploy; deploy itself was not done.
