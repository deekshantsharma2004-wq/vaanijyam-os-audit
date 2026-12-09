# Vaanijyam — Fresh Independent Checker C: Regression Fixes B1–B11 + A-Lows (2026-12-10)

**Role:** fresh independent checker C. Read-only except this report;
own adversarial probes in `/tmp` (`vjC_probe.mjs`, `vjC_probe2.mjs`,
`vjC_probe4.mjs`) against a fresh in-memory node:sqlite D1 mock.
Nothing deployed, pushed, or modified in app code; no live data;
founder not messaged. No execution-risk/security notice appeared.
Inputs: `REGRESSION_CHECKER_A_2026-12-10.md`,
`REGRESSION_CHECKER_B_2026-12-10.md`, `REGRESSION_FIXES_2026-12-10.md`.
Gates remain **1 PASS / 5 FAIL / 2 BLOCKED**, not handover-ready —
unchanged by this report.

## Verdict: VETO — do not deploy this delta yet

The builder's suite claims reproduce exactly (§1) and most fixes hold
under bypass variants (§2). But the B1 fix is incomplete in its own
claimed class: **a manager can still erase a prepaid refund
obligation** (F1, HIGH, probe-confirmed), and three further
claimed-fixed areas have medium bypass variants (F2–F4). Founder
approved deploy *after find/fix/re-check*; the re-check found the
money-transition gate still defeatable by the exact role it was
written to restrict. Fix F1 (and F2–F4 in the same round), add
regression tests, then a fresh checker round. This VETO is on
deploying *this delta as "B1–B11 fixed"*; it does not re-score gates.

Tree identity (sha256, identical before/after all runs, matching the
fixes doc): `backend/worker.js` `b90740ba…eeb`,
`backend/local_harness.mjs` `2b675ccf…b17e`,
`backend/API_CONTRACT.md` `aee5cf3d…38d7`, `copy/admin/core.js`
`12dd75e6…9f7`, `copy/admin/admin.js` `57ce2335…bae`,
`copy/admin/core.test.js` `787139c7…a6a`,
`copy/assets/js/checkout.js` `05090523…596`.

## 1. Suite re-runs (exact counts)

| Suite | Result |
|---|---|
| `node backend/local_harness.mjs` run 1 | **377 pass / 0 fail, exit 0** |
| `node backend/local_harness.mjs` run 2 | **377 pass / 0 fail, exit 0** (pass lines identical except timestamps/random IDs) |
| `node copy/admin/core.test.js` | **All 111 checks passed, exit 0** |
| `python3 backend/test_deploy_backend.py` | **Ran 3 tests, OK, exit 0** (schema 61 statements) |
| `node copy/admin/admin-css-coverage.test.js` | **PASS, 0 missing** (300 emitted / 311 defined), exit 0 |
| `node --check` worker/harness/core/admin/core.test/checkout/css-test | clean, exit 0 (7 files) |
| Own adversarial probes | probe1 **74 pass / 2 probe-artifact fails / 14 finding-flags**; probe2 **9 pass / 1 artifact fail / 1 finding**; probe4 **4 pass / 0 fail / 1 finding** (§2) |

Probe-artifact fails, resolved by follow-up probes (not app defects):
raw cancel mutations lacking the release ledger entry were blocked
for the wrong reason (corrected core/raw variants in probe2/4);
manager `creditApplied` tamper returns 200 as a restored no-op
(owner state verified unchanged); manager core-cancel on the masked
zero-price view is a core no-op (order verified unchanged).

**Secrets scan** (7 changed files): private-key/AWS/GitHub-token/
Slack/Stripe-style/bearer-literal patterns **0 hits** in all seven.
Generic secret-assignment pattern: worker.js 1 and admin.js 1, both
variable assignments from env/sessionStorage, not literals;
local_harness.mjs 34 fixture test passwords (counted, not
reproduced). Env names in worker.js only: `ALERT_WEBHOOK_URL`, `DB`,
`TURNSTILE_EXPECTED_ACTION`, `TURNSTILE_EXPECTED_HOSTNAME`,
`TURNSTILE_SECRET`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_SITE_KEY`.
No prod value set or invented.

## 2. Per-finding verification (code inspection + bypass variants)

### B1 — Non-owner money transitions: **INCOMPLETE (F1 HIGH, F2 MEDIUM)**
Holds: staff collect replays exactly one payment; stale-version
replay 409 with still one payment; fresh re-collect creates no
second payment; duplicate order record in one PUT 422 (duplicate id),
no double payment; collect over COD due 422 unchanged; shortfall
without reason 422, sales shortfall-with-reason replays exact amount
and shortfall; sales capture-prepaid and warehouse collect/cancel
replay exactly one record; warehouse return approval with tampered
`creditAmount=999999` is recomputed server-side, one matching
credit, re-approve creates no second; staff/support return approval
403; manager collect/capture/`refund_pending`-cancel 403;
support/marketer collect does not persist; manager `creditApplied`
tamper does not persist.
- **F1 HIGH — manager refund erasure.** Manager has no order
  transition table (`authorizeLowRolePut` tables apply to low roles
  only) and `authorizeNonOwnerPut`'s `moneyMove` list omits
  `paid → cancelled`. Raw manager PUT cancelling a prepaid-paid
  order with `paymentStatus:"cancelled"` (+ matching release ledger
  entry) returned **200**; owner state after: `cancelled/cancelled`,
  payments `[paid]`, **no refund_pending/refunded record** —
  validateState accepts cancelled+cancelled and its paid-payment
  rule exempts cancelled orders. This is the same silent
  customer-money loss class as original B1, by the role the fix
  explicitly made owner-only for money transitions.
- **F2 MEDIUM — manager flips rejected return to approved.** The
  return gate only fires from `pending_inspection`; manager PUT
  `rejected → approved` returned **200** and persisted (no credit,
  no restock ledger expected for that transition).
- Fix: apply ORDER_MOVES/PAY_MOVES (or stricter) to manager in
  `authorizeNonOwnerPut`; treat *any* manager paymentStatus change
  as a money move; return status changes by non-owners only
  warehouse `pending_inspection → approved/rejected`, all other
  return-status moves denied. Add harness tests for both variants.

### B2 — Address fix: holds, one low gap
Warehouse/manager fix with evidence persists; without evidence 403;
evidence cannot be reused on a second save (403); blank address does
not wipe. **F6 LOW:** warehouse fix with evidence but PIN `000000`
persisted — address-fix path does not validate PIN/address shape
(B8 rules not mirrored here).

### B3 — Consent fabrication: holds, one low gap
Evidence + fabricated source 403; backdated date + `today` spoof
403 (workspace-date guard); one evidence entry cannot cover two
customers 403; lead boolean flip with evidence only 403; warehouse
flip does not persist. **F7 LOW:** `consentDetail.withdrawnDate`
fabricated (`1999-01-01`) persists alongside a legit-shaped record —
attributable via restamped audit, but the field itself is unchecked.

### B4 — Manager settings: holds
Delete other's saved view, edit own view in place, other's
notificationReads, new draft `createdBy:"Owner"`, unknown settings
key, delete festival key, COD threshold — all 403. Own unapproved
draft + own reads 200; editing an existing draft 403.

### B5 — Marketer self-approval: **INCOMPLETE (F3 MEDIUM)**
Holds: policy-page approve by manager 403; banner activate 403;
automation pause and messaging pause allowed, resume 403; new
content with metrics 403; manager campaign log with fake
audience/results is server-recomputed (queued=eligible, bogus id
dropped); marketer rewrite on a *published* post and on a
*scheduled* campaign (with approvedBy change) 403.
- **F3 MEDIUM — attribution/schedule immutability gap.** When status
  is unchanged and equals `approved`, the `approvedBy` guard
  (`after.status !== "approved"`) does not fire: marketer rewrote
  `approvedBy` on an approved campaign, an approved site page, and
  an approved content post (all 200, persisted), and rescheduled an
  approved campaign (`scheduledDate` → 2099, 200). Approval
  attribution is forgeable and approved scheduling is marketer-
  mutable, contradicting "approver identity is the session user,
  never client-supplied."
- Fix: `approvedBy`/`approvalDate`/`scheduledDate`/`publishedDate`
  immutable for non-approvers unless an approver transition occurs
  in the same save.

### B6 — Manager ledger mint: **INCOMPLETE (F4 MEDIUM)**
Holds: qty 100001 403, float qty 403, staff manual entry 403,
unexplained `sale` entry 403. **F4:** three manager `receiving`
entries (+100 each) sharing **one** `stock_receiving` audit entry
returned 200, all persisted — `manualOk` uses `appendedAudit.some(...)`
without consuming the audit entry, so one trace can cover N entries
(each up to the 100000 cap). Fix: consume one matching audit entry
per ledger entry (and/or match qty in audit detail).

### B7 — Login throttle: holds (documented residual confirmed)
10 failures same IP+email → correct login same pair 429; fresh IP
200. Per-IP cap: 30 failures across accounts from one IP → correct
login from that IP 429 (F8 LOW, already documented shared-NAT
residual in the fixes doc). IP source is `CF-Connecting-IP` only.

### B8 — Server validation: holds, one low gap
Order phone starting 5, `+91-0000000000`, 5-digit PIN, `a@@b.com`,
spaced email — all 422; lead bad phone/email 422. **F9 LOW:**
7-digit PIN `3020189` is truncated by `cap(pin,6)` to `302018` and
accepted 201 — silent truncation instead of rejection (phone
similarly slice-normalised, which is at least a recognised format).

### B9 — Idempotency fingerprint: holds
Static: fingerprint includes cart + name/phone/address/city/PIN
(`checkout.js:93-99`, address includes state as appended in the
payload); 409 "different details" clears the stored key
(`checkout.js:249`). Server: same key + corrected address 409 with
matching message; fresh key + corrected address 201 new order; true
duplicate replays same order id.

### B10 — Review/chat fabrication: holds, one medium-low gap
Sales publish 403; support reject without reason 403, with reason
200; rejected→published 403; manager new customer-authored chat
403; manager append customer message 403; support history rewrite
403. **F5 LOW-MEDIUM:** manager edited an existing chat message
text in place (200, persisted) — manager chat check covers length
and appends only, not history immutability (low roles are
append-only). Fix: prefix-equality check for manager too.

### B11 — Snapshot retention: holds
Manager snapshot create 403; 35 seeded rows (identical timestamps)
+ create → exactly 30 retained, 201.

### Checker-A lows: mostly hold, glued variants remain
Medium-case replay deduped (probe); sessionId/source/searchTerm
per harness. Task id `TASK-9812345678abcdef` verbatim for manager,
same token inside the title intact, manager save-back 200 with
owner title unchanged — no ID corruption. Underscore-glued phone
masked. **F10 LOW:** suffix-glued and single-letter-glued forms
survive in manager view: `7000011111call`, `a7000011111`,
`302001pin`, `p302001` (prefix-glued `call…`/`pin…` are masked as
claimed). Same free-text-masking family as A §3.4/3.5.

## 3. Required before deploy

1. Fix F1 + F2 (manager transition tables / complete moneyMove /
   return-status immutability) with harness regression tests for
   the exact variants above.
2. Fix F3 + F4 in the same round (claimed-fixed areas); F5–F10
   fix or explicitly document as accepted lows.
3. Fresh independent checker round on the new delta (hashes will
   change); suites re-run x2.
4. Deploy itself, gates (still 1/5/2), pilot/handover claims, and
   manager-finance policy remain separate founder decisions —
   nothing here makes the system handover-ready.

## 4. Coverage statement

Covered: B1–B11 + A-low fix surfaces by code inspection
(worker.js auth/PUT gates/replay/ledger/consent/settings-diff via
core.js/checkout.js) and ~100 own adversarial probe checks across
all 8 roles on a fresh mock (money replay double-create, consent
evidence forgery/reuse/backdating, settings/marketer/ledger
bypass, throttle pair/IP, validation variants, idempotency
409/replay, review/chat transitions, snapshot retention incl.
timestamp ties, glued PII vs ID corruption), full suite re-runs
with exact counts, secrets scan.
NOT covered: live deployment/site/D1, real alert receiver, live
Turnstile, real iPhone/device visual check of gated admin buttons,
Cloudflare account/plan limits, load/scale beyond harness,
`api.test.mjs` (targets live API — not run), pen test, legal
review, gate re-scoring, client/founder interviews.
