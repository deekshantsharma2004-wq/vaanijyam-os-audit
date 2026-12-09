# Vaanijyam — Veto Fixes F1–F10 (Checker C, 2026-12-10)

**Scope:** local code only (`~/workspace/vaanijyam-build`). Nothing
deployed/pushed, no live data touched, founder not messaged. No
execution-risk/security notice appeared. Inputs:
`REGRESSION_CHECKER_C_2026-12-10.md` (VETO F1–F10),
`REGRESSION_FIXES_2026-12-10.md`. Baseline before edits reproduced:
harness 377/0. Gates remain **1 PASS / 5 FAIL / 2 BLOCKED**, not
handover-ready — unchanged by this report. A fresh independent
checker round on this delta is still required before any deploy.

## Per-finding fixes

### F1 HIGH — Manager paid→cancelled refund erasure
- `backend/worker.js`: `ORDER_MOVES`/`PAY_MOVES` hoisted to shared
  tables; `authorizeNonOwnerPut` now applies them to **every**
  non-owner role (manager included — previously manager had no
  table). Collected-only-after-delivered, paid-only-prepaid,
  refund_pending-only-cancelled and unpaid-prepaid-cannot-advance
  mirrored from core.
- PaymentStatus changes by non-owners are an explicit allowlist:
  COD collect / prepaid capture / paid→refund_pending (money roles
  staff/sales/warehouse, server replay unchanged), and cancelling an
  **unpaid** order (pending_cod/pending/failed→cancelled with order
  cancelled; manager/money roles). Everything else — paid→cancelled,
  collected→anything, refund payout, pending→failed — is owner-only
  (403). Support/marketer order tamper remains a protected-restore
  no-op (verified unchanged).
- `copy/admin/core.js` `validateState`: a cancelled order (or
  paymentStatus cancelled) with cash paid must carry refund records
  equalling cash paid — cancelled/cancelled + paid payment + no
  refund record is invalid state for **every role, owner included**
  (422). Legitimate refund payout (cancelled/cancelled **with**
  refunded record) still validates.
- Adjacent same-class holes closed: manager new orders/shipments/
  returns must start core-shaped (new status, pending payment,
  catalogue prices, to-pack/packed, pending_inspection) — no
  fake-price order or minted approved return in one save; manager
  cancelling an unpaid order with applied store credit now restores
  that credit server-side (masked client view cannot); RTO receive
  (shipped→cancelled only with shipment rto-initiated→rto-received)
  is the one legitimate exception to the order table — warehouse
  paid RTO works with refund replay, manager paid RTO is 403, and
  the ledger gate no longer expects a release entry on top of the
  RTO restock.
- Tests (harness): exact checker variant (manager raw cancel +
  release ledger) 403/order intact; staff paid→cancelled 403;
  support/marketer tamper does not persist; owner erasure 422;
  manager new→delivered 403; fake-price order 403; minted approved
  return 403; manager unpaid COD cancel works; manager unpaid
  credit-applied cancel restores credit; owner refund payout valid;
  manager paid RTO 403; warehouse paid RTO + refund replay.
  Core test: refund_pending valid, erasure variant invalid
  ("refund obligation missing"), refunded payout valid.

### F2 MEDIUM — Manager rejected→approved return
- Return status may change **only** as warehouse
  pending_inspection→approved/rejected; every other non-owner
  return-status move is 403. New returns must start
  pending_inspection on a delivered order with matching customer.
- Test: warehouse reject works; manager and warehouse
  rejected→approved both 403, return intact.

### F3 MEDIUM — approvedBy rewrite / reschedule approved
- `approvedBy`/`approvalDate` change only in the approver transition
  to `approved` in the same save (manager approver, identity =
  session user, date = today) across campaigns/contentPosts/
  sitePages; `createdBy` immutable; `scheduledDate` immutable for
  non-approvers once approved/scheduled/published/logged (draft
  planning edits still allowed); content `publishedDate`/
  `publishedManually` only in the approver publish transition;
  site-page `updatedBy`/`updatedDate` only via a page transition
  under the session name. New content/site pages cannot carry
  approval/published dates.
- Tests: marketer approvedBy rewrite on approved campaign, site
  page and content post 403; approvalDate rewrite 403; reschedule
  approved campaign 403; manager reschedule works; marketer draft
  schedule edit works.

### F4 MEDIUM — One audit trace covering N ledger entries
- `authorizeLedgerAppends` manual path now **consumes** one matching
  `stock_<type>` audit trace per ledger entry, and the trace detail
  must name the entry's qty (core adjustStock shape
  `"<name> size <size> qty <qty> — <note>"`), so a qty-5 trace cannot
  explain a qty-100000 entry. Existing harness warehouse/manager
  adjustment fixtures updated to the core audit shape.
- Tests: 3 entries + 1 trace 403/none persisted; qty mismatch 403;
  2 entries + 2 qty-matching traces works.

### F5 LOW-MEDIUM — Manager chat-history edit
- Chat history prefix-equality (append-only) now enforced for every
  non-owner role in `authorizeNonOwnerPut`, manager included;
  appends remain staff-only. Masked history is restored server-side
  before the gate, so legitimate saves align.
- Tests: manager and support history edits 403/history intact;
  manager staff append works.

### F6 LOW — Address fix invalid PIN
- Address-fix path (low roles + manager) now validates shape after
  evidence: non-blank address/city and PIN `^[1-9]\d{5}$` (B8 rules
  mirrored). New non-owner orders with a delivery PIN must carry a
  valid one.
- Test: warehouse PIN `000000` and manager PIN `12345`, both with
  evidence, 403/PIN intact. (Legit warehouse fix still passes, B2.)

### F7 LOW — consentDetail.withdrawnDate fabrication
- `withdrawnDate` is server-shaped: null while marketing is on;
  today on withdrawal, earlier withdrawal date preserved (core
  recordConsent shape). Applies to customer consent changes, new
  customers, and lead consent withdrawnDate.
- Tests: fabricated `1999-01-01` with otherwise legit record 403/
  consent intact; legit opt-out works with withdrawnDate = today;
  legit re-consent clears it.

### F8 LOW — Per-IP login lockout (shared NAT) review
- Per-IP cap (30 failures/15 min) no longer locks out an
  **established IP+email pair** (successful sign-in from that IP
  within 30 days); the pair cap (10/15 min) still applies to that
  pair, and accounts with no successful history from the IP still
  hit the per-IP cap, so cross-account credential stuffing from one
  IP stays throttled. Residual: a first-time user behind a shared
  NAT IP with 30 recent failures from others still waits out the
  15-minute window (or uses another network).
- Tests: 30 cross-account failures from one IP → established pair
  correct login 200; unestablished account correct login 429.

### F9 LOW — 7-digit PIN truncation
- Order PIN validated exactly as supplied (no `cap(pin,6)`
  truncation): `3020189` → 422. Phone validation strict
  (`validPhoneInput`, mirrors storefront validPhone): only
  +91/91/0 prefixes stripped; overlong/letter-glued numbers → 422
  on orders and leads, never slice-normalised.
- Tests: 7-digit PIN 422; overlong phone order 422; lead 422.

### F10 LOW — Glued suffix / single-letter phone+PIN masking
- `maskText`: single-letter prefix (`a7000011111`) and suffix-glued
  (`7000011111call`) phones masked. `maskPinText`: single-letter
  prefix (`p302001`) and suffix-glued (`302001pin`) PINs masked.
  Known phone/PIN literal scrub now has alphanumeric/hyphen/
  underscore boundaries, so `TASK-9812345678abcdef` stays verbatim
  even when the digits are a known customer's phone; id/*Id fields
  remain scrub-exempt and masked free text is restored on save-back.
- Tests: all four glued forms masked in manager view, id token
  intact; manager save-back accepted, owner title uncorrupted.
- Residual: a known PIN hyphen-merged after a phone
  (`9812345678-302001`) in a free-text field outside the
  maskPinText surfaces (audit/task/issue/ledger/history) keeps the
  PIN half visible — the phone half is masked; ID-token integrity
  was prioritised. Unhyphenated letter+phone tokens
  (`TASK9812345678abcdef`) are indistinguishable from glued phones
  and are masked (save-back restores them).

## Files changed
- `backend/worker.js`, `backend/local_harness.mjs`,
  `backend/API_CONTRACT.md`
- `copy/admin/core.js`, `copy/admin/core.test.js`
- `copy/admin/admin.js`, `copy/assets/js/checkout.js` untouched.
  GITHUB_AUDIT_PACK copies not touched (stale by design until next
  pack refresh).

## Suite results (after fixes, exact)
| Suite | Result |
|---|---|
| `node backend/local_harness.mjs` run 1 | **413 pass / 0 fail, exit 0** (377 baseline + 36 new F1–F10 checks) |
| `node backend/local_harness.mjs` run 2 | **413 pass / 0 fail, exit 0** |
| `node copy/admin/core.test.js` | **All 112 checks passed, exit 0** (111 + 1 new F1 validateState) |
| `python3 backend/test_deploy_backend.py` | **Ran 3 tests, OK, exit 0** (schema 61 statements) |
| `node copy/admin/admin-css-coverage.test.js` | **PASS, 0 missing** (300 emitted / 311 defined), exit 0 |
| `node --check` worker/harness/core/admin/core.test/checkout/css-test | clean, exit 0 (7 files) |
| Secrets scan (5 changed files) | private-key/AWS/GitHub/Slack/Stripe/bearer-literal patterns **0 hits**; worker env names only `ALERT_WEBHOOK_URL`, `DB`, `TURNSTILE_EXPECTED_ACTION`, `TURNSTILE_EXPECTED_HOSTNAME`, `TURNSTILE_SECRET`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_SITE_KEY` |

## Tree identity (sha256, after fixes)
- `backend/worker.js` `08672da6cd5f553a3723ac7b823bab8b1a45ed9f32b3f847f5498b4416987885`
- `backend/local_harness.mjs` `e497cd383a6272bd3064c96993a38211b692c109ae13627af0787c5b79457156`
- `backend/API_CONTRACT.md` `d979788bd3fce04d7c0df26801f3b6012c31ddc5a4484956c072b810c342250e`
- `copy/admin/core.js` `c22f458d12ab29836626e1c60bd7099637fb008b05d01ada52f05703a7081b1b`
- `copy/admin/admin.js` `57ce23356e678e62af852c61c0299ae975f0f451137f589a044d8a83ec053bae` (unchanged)
- `copy/admin/core.test.js` `52a67bf27b76cab4f9f93074027fff9409fb2fb6c8dc7e7139e4b5869137fa4e`
- `copy/assets/js/checkout.js` `050905236acda45201420555adb774c3bf4c969dc6097550c09facc983656596` (unchanged)
- `copy/admin/admin-css-coverage.test.js` `f7752a254494197c22851a3d0e9e0ba4ebade89383d13cceaca189cb795a3881` (unchanged)

## Remaining / not covered
- Fresh independent checker round on this delta required before
  deploy (checker C §3); deploy itself, gates (still 1/5/2),
  pilot/handover claims and manager-finance policy remain separate
  founder decisions. Nothing here makes the system handover-ready.
- Pre-existing, unchanged: manager core order actions
  (confirm/cancel/etc.) are no-ops on the masked zero-price view
  (checker-C artifact) — server gates/replay above are raw-PUT
  verified; making the manager UI order actions work under finance
  masking is a separate design decision, not claimed fixed here.
- Not covered: live deployment/site/D1, real alert receiver, live
  Turnstile, real-device visual check, load/scale beyond harness,
  `api.test.mjs` (targets live API — not run), pen test, legal
  review, gate re-scoring.
