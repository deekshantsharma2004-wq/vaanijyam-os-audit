# Vaanijyam — Fresh Independent Checker B: Untouched-Areas Hunt (2026-12-10)

**Role:** fresh checker B, independent of Phase 1/2 builders. Read-only
except this report; probes in `/tmp` against a local node:sqlite D1 mock
(harness pattern), no live data, nothing deployed/pushed/modified,
founder not messaged. Known blocked items (Turnstile/monitoring
receiver/payment/WhatsApp/courier unconnected, client data missing,
~2,163-order scale wall, manager policy pending) are **not** re-reported
as new. Baseline `c207a35` / deployment `4c3f3f9e`, gates 1 PASS /
5 FAIL / 2 BLOCKED, not handover-ready — unchanged by this report.

## Verdict

**PASS for deploying the approved B/C/D/E/H delta — with HIGH
pre-existing findings in untouched areas that block any pilot/handover
claim.** Rationale: every finding below is in code the B/C/D/E/H delta
did not touch (tree hashes match the remediation report exactly:
worker.js `bed8ec03…334e`, core.js `c7911f0d…127d`, admin.js
`9af6c4fb…a99c4`, core.test.js `988380d0…ad4`), so withholding this
deploy fixes none of them and leaves the finding-H save-back defect
live. None is a regression created by Phase 1/2 fixes. "Deploy-blocking"
below therefore means blocking *this delta*; pilot/handover blocking is
stated separately. This PASS does not re-score gates and must not be
quoted as production/handover ready.

**Evidence run:** `node copy/admin/core.test.js` once — **All 109
checks passed, exit 0**. Two own probe scripts
(`/tmp/vj_checkerB_probe.mjs`, `/tmp/vj_checkerB_probe2.mjs`, fresh
in-memory DB, all 8 roles created/logged in, real website order placed
locally) — results cited per finding as P/Q probes. Code inspection of
worker.js (auth/order/lead/admin PUT/Copilot/history/cron/snapshot),
core.js (order/return/credit/settings/Copilot/roles), admin.js action
gating, storefront JS/HTML claims.

## Findings (new, untouched areas)

### B1 — HIGH · Money transitions broken/silent-loss for every non-owner role
Finance collections are stripped on GET and restored whole on PUT for
all non-owners (`backend/worker.js:1436` STRIPPED, `:2275`), but the
admin UI offers money actions to those roles with no role gate
(`copy/admin/admin.js:1631,1966` Collect COD; `:4303` inspect return;
warehouse role even carries `returns.decide`). Probe results:
- **Staff Collect COD → PUT 422** "collected payments do not reconcile…
  marked collected with no collected payment record" (payment record
  stripped server-side; `core.js:402` collect_cod). Order unchanged.
- **Staff cancel prepaid-paid order → PUT 422** "refund pending does
  not equal cash paid". Unchanged.
- **Warehouse approve return → PUT 200, return approved + restocked,
  but NO store-credit record created** (credits stripped; client-side
  `inspectReturn` at `core.js:806` computed credit from an empty
  payments list, server restored `creditAmount` ₹1,195 on the return
  but no credit exists). **Silent customer-money loss** — worst of the
  set. `validateState` does not require a credit for an approved
  return with `creditAmount > 0`.
- Manager Collect COD fails inside core on the zeroed-total masked
  payload (no-op). Same mechanism by inspection: capture-prepaid,
  record-refund, redeem-credit, day-close creation (dayCloses is
  finance-stripped) and purchase-payment (`amountPaid` restored) are
  owner-only in effect while UI/core present them as staff workflows.
- **Fix:** server-side money-transition endpoints (or PUT
  reconciliation that replays the intended transition against full
  state) so stripped roles can act without seeing finance; until then
  hide/gate these actions by role in UI **and** make return approval
  by a stripped role fail loudly, never silently credit-less. Add
  `validateState` rule: approved return with creditAmount>0 must have
  a matching credit.
- **Deploy-blocking (delta): No. Pilot/handover-blocking: Yes.**

### B2 — HIGH · Warehouse/manager/marketer address fix silently reverted
`FIELD_ALLOW.orders` permits deliveryAddress/City/Pin with logged
evidence (`worker.js:1667`, authorizeLowRolePut address-fix check), but
the masked-role restore at `worker.js:2317` overwrites those fields
from current state before authorisation. Probe Q2: warehouse fixed a
real website order's address/PIN with an `address-fixed` attempt →
PUT **200**, address/PIN **unchanged** after. Staff (PII-visible) same
fix persisted (Q2b). NDR/COD-desk address correction by warehouse —
the role that needs it — silently does nothing while reporting
success; dispatch can go to the wrong address.
- **Fix:** restore only when incoming equals the masked blank, or
  exempt address fields when a valid address-fix evidence entry is
  appended in the same save (mirror the authorisation rule).
- **Deploy-blocking: No. Pilot-blocking: Yes** (wrong-address dispatch).

### B3 — HIGH · Staff/sales/support can fabricate customer consent
`FIELD_ALLOW.customers = ["consent","consentDetail"]` and leads allow
`consent` (`worker.js:1670`). Probe P5: staff flipped a customer to
`consent:true` with invented `consentDetail{whatsapp,marketing,
source:"fabricated"}` → PUT 200, persisted. Consent is the gate for
campaign/automation audiences, so this manufactures outreach
permission — a privacy/DPDP exposure, not just data quality.
- **Fix:** consent changes only via a recorded-consent action with
  source evidence; server diff must reject consentDetail source/date
  fabrication and any false→true flip without an evidence record.
- **Deploy-blocking: No. Pilot-blocking: Yes** before any outreach.

### B4 — MEDIUM-HIGH · Manager settings gate is a bypass (incl. Copilot draft approval)
`authorizeSettingsDiff` (`core.js:4743`) returns `null` for manager
after only checking *existing* draft status changes. Probe P6:
manager set `codHighValueThreshold=1`, created a festival window, and
**added a brand-new Copilot draft already `status:"approved"`,
`decidedBy:"Owner"`** → PUT 200, all persisted. This contradicts the
worker comment that festival/store settings stay protected and the
owner-only draft-decision rule. Manager can likewise edit/delete
others' saved views/notification reads by inspection.
- **Fix:** apply the low-role settings rules to manager too, with an
  explicit manager allowlist; new drafts must start unapproved for
  every non-owner.
- **Deploy-blocking: No. Pilot-blocking: before staff logins issued.**

### B5 — MEDIUM · Marketer self-approval + fabrication beyond send-approve
Marketer holds `marketing.send-approve`, but server diff
(`worker.js:1685-1692` FIELD_ALLOW campaigns/contentPosts/sitePages/
messageTemplates; automations not protected for marketer) allows
more. Probe Q1 (valid enums, one PUT 200): campaign draft→approved
(`approvedBy:"Owner"`), content draft→published with fabricated
`metrics{reach:999999}`, **policy site page → published-demo**
(core `transitionSitePage` reserves policy publish to owner),
automation off→on, message-template body rewritten. Campaign
`audienceIds/audienceSnapshot/results` are also directly writable
(validateState checks existence only), so a no-consent audience and
fake results can be recorded without the core audience computation.
- **Fix:** server-enforce transition tables + approval actor =
  session user (never client-supplied `approvedBy`), policy-page
  owner gate, metrics/results/audience server-computed only.
- **Deploy-blocking: No. Pilot-blocking: before marketer login.**

### B6 — MEDIUM · Manager can append arbitrary stock-ledger entries
Manager is not a low role, so ledger appends need no explanation
(append-only prefix is the only guard). Probe P7: manager appended
`receiving +500` with ref "manual" → PUT 200, persisted, stock minted.
Manager price/product edits may be intended; unexplained ledger mint
under a finance/PII-restricted safe default is not evidenced as
intended. (Positive: manager order status jump new→delivered/collected
was rejected 422 by validateState, probe P8.)
- **Fix:** apply the low-role ledger-explanation rule to manager, or
  record an explicit founder decision that manager owns stock.
- **Deploy-blocking: No.**

### B7 — MEDIUM · Login throttle is a victim-lockout lever; disabled-login audit wrong
Throttle counts failures by `ip OR email` (`worker.js:883`). Probe Q4:
10 wrong-password attempts for staff email from 10 different IPs →
victim's correct login from a fresh IP got **429** for 15 minutes;
renewable indefinitely by an unauthenticated attacker who knows an
email. Probe Q4b: disabled account with correct password returns 401
but the attempt is recorded `success=1` (also resets the throttle
window via last-success). Positives: generic errors, timing-equalised
unknown email, owner cannot demote/disable self, set-role cannot
create owners.
- **Fix:** throttle per IP+email pair (and per IP), never email alone;
  record disabled correct-password as failure for audit/throttle.
- **Deploy-blocking: No. Fix before staff expansion.**

### B8 — MEDIUM-LOW · Server order validation weaker than storefront
Storefront `validPhone` requires `[6-9]\d{9}`, `validPin`
`[1-9]\d{5}` (`copy/assets/js/store.js`), but server accepts any
10 digits / any 6 digits (`worker.js:1027`). Probe P9: order with
phone `0000000000`, PIN `000000`, garbage email → **201 created**,
stock reserved. Direct-API COD abuse / unreachable orders bypass the
UI rules; email is stored unvalidated. (Empty lead correctly 422.)
- **Fix:** mirror storefront phone/PIN rules server-side; validate or
  drop email.
- **Deploy-blocking: No.**

### B9 — MEDIUM-LOW · Checkout idempotency fingerprint excludes address
Fingerprint = cart lines + phone only (`copy/assets/js/checkout.js:91,213`).
If a response is lost and the customer retries with a corrected
address/name/city/PIN, the same session key is reused, server body-hash
differs → 409 "already used with different details… refresh" — but
refresh reuses the same stored key, so checkout is stuck until cart or
phone changes or the session ends. Inspection finding (server 409
behaviour is by design; client recovery is missing).
- **Fix:** include name/address/city/PIN in the fingerprint, and on
  409-with-different-details clear the stored key with a clear message.
- **Deploy-blocking: No.**

### B10 — LOW-MEDIUM · Review/chat fabrication by roles without those modules
Staff/sales have no reviews module in `ROLE_DEFS`, yet
`FIELD_ALLOW.reviews` lets them publish/hide/respond (probe P11: staff
published a received review, PUT 200). Support fabricated a whole chat
with a customer message "I consent to marketing" (probe P12, PUT 200)
— new-chat creation has no message-authorship check (existing-chat
appends do). Fix: align FIELD_ALLOW/NO_CREATE with ROLE_DEFS modules;
new chats must not contain customer-authored messages.
- **Deploy-blocking: No.**

### B11 — LOW · Snapshot retention prunes to newest 10
Every snapshot creation deletes all but the newest 10
(`worker.js:646`; probe Q6: 12 creates → 10 retained). With daily cron
snapshots that is ~10 days in-DB, which cannot satisfy a 7-daily +
4-weekly retention shape from DB snapshots alone — offsite export
cadence (already a known blocked decision) is the only weekly leg.
State this explicitly in the runbook so "snapshots exist" is never
read as weekly retention. **Deploy-blocking: No.**

## Checked clean (positive evidence, untouched areas)

- **Copilot role/PII:** 20 probe questions across viewer/marketer/
  warehouse/support — revenue/COD-pending refused for all non-finance
  roles, customers refused for warehouse, top-product units-only,
  summary counts-only (no money), no PII in any answer. Manager runs
  on masked state mapped to staff (`worker.js:2198`).
- **History endpoint:** staff messages text masked, audit/events/
  backupLog scrubbed of known PII (probe Q5); owner-only historyPii.
- **Cron/snapshot:** `scheduled()` ran clean locally, no duplicate
  same-day snapshot (Q7); snapshot list/export owner-only in code.
- **Storefront honesty:** no fake claims found in HTML/JS (free
  shipping/razorpay/etc. appear only in the product.js claim-strip
  regex); checkout states COD-only, delivery charge/timeline **not**
  included and confirmed before dispatch, 7-day store-credit exchange;
  catalogue 154 products, 21 photography-pending flagged unorderable,
  no duplicate slug/id, no non-positive prices, no empty sizes.
- **Auth/session basics:** setup-once race guard, generic login error,
  session revocation on disable/reset/role-change, change-password
  revokes other sessions (inspection).
- **Admin save guards:** demo-flag flip, append-only audit/ledger/
  backupLog, deletion guard, manager order-jump rejection (P8) all
  held in probes/inspection; Phase 1/2 fixes show no collateral
  breakage in the areas probed (core 109/109).

## Coverage statement

Covered: auth/session/roles, order state machine/COD/stock (core +
server diff), finance/credit/refund paths via role PUTs, leads/
support/reviews, Copilot role/PII, admin save/append-only/demo-flag
(inspection + probes), storefront checkout/catalogue honesty
(inspection + catalogue data checks), cron/snapshot (local run).
NOT covered: live site/D1/devices, real iPhone visual, pen test,
legal review, load/scale re-benchmark, admin.js full visual audit,
email/WhatsApp/courier/payment (known unconnected), gate re-scoring.
Findings B1–B11 are pre-existing in the baseline, not regressions
from B/C/D/E/H; fixing them is new founder-gated work, sequenced
B1/B2/B3 before any pilot, B4/B5/B7 before staff logins.
