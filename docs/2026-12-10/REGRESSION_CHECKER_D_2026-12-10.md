# Vaanijyam — Fresh Independent Checker D: Veto Fixes F1–F10 (2026-12-10)

**Role:** fresh independent checker D. Read-only except this report;
own adversarial probes in `/tmp` (`vjD_probe.mjs`, `vjD_probe2.mjs`)
against a fresh in-memory node:sqlite D1 mock, all 8 roles
(owner/manager/staff/sales/support/warehouse/marketer/viewer).
Nothing deployed, pushed, or modified in app code; no live data;
founder not messaged. No execution-risk/security notice appeared.
Inputs: `REGRESSION_CHECKER_C_2026-12-10.md` (VETO F1–F10),
`REGRESSION_VETO_FIXES_2026-12-10.md` (builder claims harness
413/0 ×2, core 112). Gates remain **1 PASS / 5 FAIL / 2 BLOCKED**,
not handover-ready — unchanged by this report.

## Verdict: PASS — this F1–F10 delta may deploy

Every builder claim reproduced exactly (§1), and every F1–F10 fix
held under my own bypass variants beyond the harness cases (§2),
including the exact Checker-C money-erasure class by every
non-owner role. No new HIGH/MEDIUM finding. Three low observations
(§3) do not block this delta. This PASS covers deploying *this
delta only*; it does not re-score gates, pilot, or handover.

Tree identity (sha256, identical before/after all runs, matching
the fixes doc exactly): `backend/worker.js` `08672da6…7885`,
`backend/local_harness.mjs` `e497cd38…7156`,
`backend/API_CONTRACT.md` `d979788b…250e`, `copy/admin/core.js`
`c22f458d…81b1b`, `copy/admin/admin.js` `57ce2335…3bae`,
`copy/admin/core.test.js` `52a67bf2…7fa4e`,
`copy/assets/js/checkout.js` `05090523…6596`,
`copy/admin/admin-css-coverage.test.js` `f7752a25…3881`.

## 1. Suite re-runs (exact counts)

| Suite | Result |
|---|---|
| `node backend/local_harness.mjs` run 1 | **413 pass / 0 fail, exit 0** (413 PASS lines, 0 FAIL) |
| `node backend/local_harness.mjs` run 2 | **413 pass / 0 fail, exit 0** |
| `node copy/admin/core.test.js` | **All 112 checks passed, exit 0** |
| `python3 backend/test_deploy_backend.py` | **Ran 3 tests, OK, exit 0** (schema 61 statements) |
| `node copy/admin/admin-css-coverage.test.js` | **PASS, 0 missing** (300 emitted / 311 defined), exit 0 |
| `node --check` worker/harness/core/admin/core.test/checkout/css-test | clean, exit 0 (7 files) |
| Own adversarial probes | probe1 **99 pass / 11 fails, all 11 probe artifacts** (below); probe2 targeted retest **21 pass / 0 fail** |

Probe1 artifact fails, each resolved in probe2 (not app defects):
wrong `inspectReturn` call shape in my probe (return stayed
pending, cascading the F2 sequence — corrected call approves
legitimately and all approved→rejected flips then block);
F3 approvalDate/createdBy/backdated-approvalDate "200s" were
masked-field restore no-ops (owner values verified unchanged in
probe2); F4 legit-entry 422 was my ledger-id numeric suffix
tripping seq validation (clean ids persist, trace reuse still
403); F6 legit-fix 403 was my core-created order having no
delivery address (public-order fixture: warehouse+manager legit
fixes pass, invalid PINs still 403).

**Secrets scan** (7 files): private-key/AWS/GitHub-token/Slack/
Stripe-style/bearer-literal patterns **0 hits** in all seven.
Worker env names only: `ALERT_WEBHOOK_URL`, `DB`,
`TURNSTILE_EXPECTED_ACTION`, `TURNSTILE_EXPECTED_HOSTNAME`,
`TURNSTILE_SECRET`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_SITE_KEY`.
No prod value set or invented.

## 2. Per-finding verification (code + bypass variants)

### F1 HIGH — Manager refund erasure: FIXED
Code: shared `ORDER_MOVES`/`PAY_MOVES` applied to every non-owner
in `authorizeNonOwnerPut`; paymentStatus allowlist (money roles
collect/capture/refund_pending; unpaid cancel manager/money);
core `validateState` requires refunds == cash on any cancelled
order. Probes: paid→cancelled/cancelled blocked/no-persist for
**all 7 non-owner roles** (marketer 200 restore no-op, verified
intact); cancel keeping `paymentStatus:"paid"` 422 refund-
obligation for manager/staff/warehouse; manager/support/marketer/
viewer paid→refund_pending no-persist; manager delete of paid
order 403; duplicate-id cancelled copy 403; delivered/collected
→cancelled (both payment variants) blocked; manager pending→
failed 403; manager minting new paid/collected orders and a
delivered shipment 403; owner Rs 1 partial-refund erasure 422;
re-collect creates no second payment. Legit paths (harness):
unpaid cancel, credit restore, refund payout, warehouse RTO.

### F2 MEDIUM — Return flip: FIXED
Only warehouse pending_inspection→approved/rejected. Probes:
pending→approved blocked for manager/staff/sales/support/
marketer; approved→rejected blocked for all 7 non-owner roles;
rejected→approved blocked for all 7; warehouse approve with
inflated items (qty 99 × Rs 999999) 403 on ledger explanation,
credit never minted; creditAmount tamper on approved return does
not persist (restore no-op); a second raw pending return on an
already-credited order can be *created* by manager but its
approval is 422 (duplicate approved return) — credits unchanged
Rs 995 → Rs 995, no double credit (low observation §3).

### F3 MEDIUM — approvedBy/reschedule: FIXED
Probes (marketer, approved records): approvedBy=null,
scheduledDate=null, content publishedDate/publishedManually,
content reschedule to 2099, page updatedBy/approvedBy rewrite —
all 403. approvalDate null/1999 and createdBy rewrite return 200
but owner values verified **unchanged** (masked-field restore).
Manager approving as "Owner" 403; manager backdated approvalDate
does not persist (see §3 low).

### F4 MEDIUM — Ledger trace reuse: FIXED
Trace consumption + qty-in-detail verified: one trace naming two
qtys covering two entries 403; qty 50 vs trace 5 and qty 5 vs
trace 50 both 403; warehouse one-trace-two-entries 403; staff
manual 403; type-mismatch and ref-mismatch traces 403; legit
single entry persists; **same trace reused in a later save 403**;
warehouse two entries + two traces works; over-cap 100001 403.

### F5 LOW-MEDIUM — Chat history: FIXED
Manager delete/reorder/timestamp-edit/append-customer/new
customer-authored chat all 403, history intact; support and
marketer edits do not persist; support staff-append works.

### F6 LOW — Address-fix PIN: FIXED
Warehouse PIN `30201a`/`000000`, blank city, manager blank
address, leading-zero PIN, staff fix without evidence — all 403,
PIN intact. Legit warehouse and manager fixes with evidence and
valid PIN persist.

### F7 LOW — withdrawnDate fabrication: FIXED
WithdrawnDate=today while marketing on 403; new customer with
withdrawnDate and no evidence 403; lead withdrawnDate `1999-01-01`
403. Legit opt-out/re-consent per harness.

### F8 LOW — Per-IP lockout: FIXED as claimed
30 cross-account failures from one IP: established IP+email pair
correct login 200; unestablished account 429; pair cap (10
same-pair failures) still locks the established pair 429.
Documented shared-NAT first-time residual stands.

### F9 LOW — PIN/phone truncation: FIXED
Order PIN `3020189`/`30201`/`030201`/`30201a` all 422; letter-
glued and 91+11-digit phones 422; lead letter phone 422; +91 and
0-prefix valid phones 201 (recognised formats only).

### F10 LOW — Glued PII masking: FIXED
Manager/warehouse/marketer/viewer views: `x7000011111y`,
`7000011112x`, `_7000011113`, `7000011114_`, `p302001x`,
`302002p`, `_302003`, and hyphen phone-PIN all masked;
`TASK-7000011115abcdef` id token verbatim in every view; manager
save-back 200 with owner title uncorrupted.

## 3. Low observations (non-blocking)

1. A manager can raw-create a second `pending_inspection` return
   on an order that already has an approved return. It cannot be
   approved (422 duplicate-approved, no credit minted), so this is
   operational clutter, not money loss. Optional: block creation
   when a live/approved return exists, mirroring core.
2. Raw manager approval leaves `approvalDate` undefined (field is
   stripped/restored in the manager view) rather than today.
   Attribution (`approvedBy` = session user) is correct and
   backdating does not persist; date completeness is cosmetic.
3. Pre-existing, builder-disclosed: manager core order actions are
   no-ops on the masked zero-price view; F8 shared-NAT and F10
   hyphen-PIN residuals as documented in the fixes doc.

## 4. Coverage statement

Covered: F1–F10 fix surfaces by code inspection (worker.js
transition tables/payment allowlist/return gate/ledger trace
consumption/consent/chat/address gates/masking, core.js
validateState refund rule) and ~120 own adversarial probe checks
across all 8 roles on a fresh mock (money transitions by every
role, return flips/double-credit, marketer/manager approval
forgery, ledger trace reuse/qty tricks, chat rewrite variants,
address/consent fabrication, throttle pair/IP, PIN/phone
validation, glued PII + save-back), full suite re-runs ×2 with
exact counts, secrets scan, hash identity before/after.
NOT covered: live deployment/site/D1, real alert receiver, live
Turnstile, real iPhone/device visual check, Cloudflare
account/plan limits, load/scale beyond harness, `api.test.mjs`
(targets live API — not run), pen test, legal review, gate
re-scoring, client/founder interviews. Deploy execution, gates
(still 1/5/2), pilot/handover claims, and manager-finance policy
remain separate founder decisions — nothing here makes the
system handover-ready.
