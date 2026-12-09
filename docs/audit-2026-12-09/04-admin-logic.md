# Vaanijyam Deep Audit — Direction 4: Admin Logic / Use-Cases Correctness

Date: 2026-12-09 · Auditor: independent subagent (read-only; no site files edited)
Scope: `~/workspace/vaanijyam-build/copy/admin/` — `core.js` (1020 lines), `core.test.js` (692), `admin.js` (1041), `index.html`
Model: `~/workspace/vaanijyam-research/VAANIJYAM_V3_WORKING_MODEL_2026-12-08.md` (deterministic logic, stock ledger, state machines, idempotency, counts reconcile, finance honesty, no fake metrics, integrations honest NOT CONNECTED)
Method: ran shipped tests; wrote throwaway adversarial probes in `/tmp/vaanijyam-audit4/probe.js` (126 probes) + `probe2.js` (16 probes); static XSS/escaping audit of `admin.js`. Severity is calibrated for a **demo** admin (localStorage, no backend): HIGH = money/stock/count correctness reachable through normal UI/core calls; MED = reachable logic/reconciliation gap or corrupt-state failure; LOW = edge, legacy/tamper-only, or cosmetic.

---

## 1. Possible-mistakes list (written before probing)

1. Illegal order transitions succeed (pack a new order, deliver a packed order, cancel after ship/deliver) or mutate state before failing.
2. COD gate bypass: ship unverified COD; verify after cancel/deliver; collect before delivery; collect after store credit issued (double benefit).
3. Duplicate ship/collect/confirm/credit/restock creates duplicate ledger, payment or credit records (idempotency failure).
4. Prepaid failed/pending orders proceed to dispatch; prepaid money captured before stock exists.
5. Return window off-by-one (exactly 7 days), future/invalid delivery dates accepted, garbage `exchangeDays` opens the window forever.
6. Store credit double-spend: credit issued twice, or issued with no redemption/balance tracking so it can be honoured repeatedly off-record.
7. Stock ledger goes negative: damage/quarantine eats reserved stock, competing confirms oversell, duplicate line items under-count, quarantine release double-counts.
8. Finance does not reconcile to payment/expense/credit records; "complete" contribution claimed with token/missing costs; refund/credit double-counted.
9. Action Centre counts do not reconcile to the module lists they open.
10. Search misses obvious queries (item name, payment status, phone formats), silently truncates, or returns hidden products as orderable.
11. Customer 360 totals disagree with payments/credits (returned orders, unshipped prepaid, refund-pending).
12. Inbox takeover is cosmetic: replies ignore takeover/consent; no way to release takeover.
13. Product visibility toggle has no effect, wrong first-toggle effect, or breaks in-flight orders.
14. Corrupt/old localStorage is accepted and then crashes, shows fake zeros, duplicates IDs, or creates stock/money from negative records.
15. XSS: user inputs (expense label, task, chat reply, channel, settings) stored raw and rendered unescaped.
16. Date handling: fixed demo "today" (2026-12-08) freezes return windows/overdue counts forever once persisted; date-only values render with fake times / shift day by timezone.

---

## 2. Test + probe results (evidence)

### Shipped tests
`node core.test.js` → **all 36 checks passed**, exit 0. (Seed determinism, COD flow, idempotency duplicates, cancel/refund, zero-stock confirm, returns restock/quarantine/reject/window, stock adjustments, price/visibility, counts reconcile, finance triple-check, prepaid-failed guard, COD double-benefit guard, hidden-product order block, exchangeDays=0, search.)

### Adversarial probes — what held (PASS)
- **Exhaustive COD lifecycle matrix** (6 statuses × 8 actions, fresh seed per cell, deep-compare on failure): only legal transitions succeed — new→confirm/verify_cod/cancel; confirmed→pack/verify_cod/cancel; packed→ship/cancel; shipped→deliver; delivered→collect_cod; cancelled→nothing. **Every failure left state byte-identical** (no partial mutation, no audit entry).
- **COD ship gate**: unverified packed COD cannot ship, no ledger side effect. Verify allowed in new/confirmed/packed; duplicate verify fails.
- **Duplicates**: duplicate ship/verify/confirm/collect/inspect/createReturn all fail with no extra ledger/payment/credit records.
- **Cancel after ship/deliver/cancelled**: all rejected, no mutation.
- **Return window edge**: delivered 2026-12-01, today 2026-12-08 (exactly 7 days) → allowed; 2026-11-30 (8 days) → rejected; future 2026-12-09, `garbage`, `2026-13-01` → rejected. (`2026-02-30` rolls over to 2026-03-02 in JS Date.parse and is then rejected as out-of-window — safe here, see L6.)
- **Stock ledger**: competing confirms for the last units — first succeeds, second fails, `available` stops at 0; damage/quarantine of reserved stock rejected; damage of exactly `available` leaves `onHand = reserved`; duplicate line items aggregate (qty 11 vs available 10 → confirm rejected); double `release_quarantine` rejected; quarantine math (`return_quarantine` +quarantine only, onHand/available unchanged) correct.
- **Input validation**: qty 1.5 / "2" / NaN / Infinity / 0 / −1 / null all rejected; bad customer/product/size/method rejected with nothing created; expense/price NaN/Infinity/negative/zero rejected.
- **Finance seed reconciliation**: gateway ₹9,945 + COD collected ₹3,585 = collected ₹13,530; COD pending courier ₹2,545; refunds pending ₹795; store credit issued ₹995; expenses ₹1,900; contribution ₹9,840; missingCosts = [Product cost, Ad spend], complete=false. Cancel-prepaid delta: gateway +₹995, refundsPending +₹995, contribution Δ0 — no double count.
- **Counts seed**: toPack 2, newOrders 4, paymentExceptions 2, returnsPending 1, overdueReturns 1, lowStock 2, unreadChats 9, pendingApprovals 3 — all recompute correctly from records.
- **XSS rendering**: payload `<img src=x onerror="alert(1)">` is stored raw by core (expense label/category, task title, chat reply, order channel, audit detail) but **every** `admin.js` render path passes user data through `esc()` (90 call sites; toast/sign-in use `textContent`; search query, settings values, image src/alt, data-attributes all escaped). No unescaped interpolation of user data found. See L7 for the residual core-side risk.
- **Integrations honesty**: all providers stage 0 "Discovered" / "Not connected" (catalogue: "Demo local fetch only"); no fake connected claims. Visibility/price edits honestly labelled as not syncing to the live static storefront.

### Adversarial probes — what failed (findings below)
Prepaid capture before stock check; store credit with no redemption path; Action Centre cards that don't reconcile to their destination lists; finance "complete" on ₹1 token costs; Customer 360 ignoring issued credit; corrupt localStorage accepted (crashes, fake zeros, duplicate IDs, negative-qty stock creation); settings blank → exchangeDays 0; garbage exchangeDays opening return window; collect_cod without COD verification (legacy state); takeover/consent not enforced; search gaps + silent truncation; low-stock counting hidden products; frozen persisted "today"; unbounded qty/price/expense amounts.

---

## 3. Findings

### HIGH

**H1. Prepaid money is captured at order creation, before any stock validation — zero-stock and absurd orders show as paid and enter finance.**
- Reproduction: create Prepaid order for a zero-stock size → `ok:true, paymentStatus:'paid'`, payment record created; `confirm` then fails (insufficient stock) but `financeSummary().gatewayCollected` already includes it (seed ₹9,945 → ₹11,340 in probe). Same with qty 1,000,000,000 → order total ₹995,000,000,000 recorded as paid, gatewayCollected ₹995,000,009,945, still unconfirmed.
- Where: `core.js:216` (`paymentStatus: … 'paid'`), `core.js:225` (`addPayment(..., 'Prepaid', 'paid')` inside `createOrder`, `core.js:177`); stock is only checked later in `confirm` (`core.js:241` ff.). V3 requires backend re-validation of price/stock on every important operation and no duplicate/false money effects.
- Fix prescription: create prepaid orders as `paymentStatus:'pending'` with **no** paid payment record; validate stock availability at creation **and** reserve atomically at confirm; only transition to `paid` + create the payment record on a verified capture event after reservation succeeds. Until a gateway exists, label the demo action honestly (e.g. "Mark prepaid received (demo)") and gate it on confirmed status. Add a test: zero-stock prepaid order creates no payment and does not change `gatewayCollected`.

**H2. Store credit is issued with no redemption, balance, expiry or spend record — double-spend cannot be prevented or even detected.**
- Reproduction: `Object.keys(Core)` contains no credit/redeem/spend function. Credits stay `status:'issued'` forever; `financeSummary` subtracts all issued credit from contribution permanently (`core.js:671` ff.); Customer 360 does not show credit balance at all (seed customer C1: totalSpent ₹995, credit ₹995 issued, net position invisible). If staff honour a credit manually, nothing records it — the same credit can be honoured again, and finance keeps deducting it after use.
- Where: credit creation `core.js:410` `inspectReturn`; no counterpart mutator; `admin.js` Returns view lists credits read-only; `admin.js:468` `totalSpent` ignores credits.
- Fix prescription: add `redeemCredit(state, creditId, orderId, amount)` with guards (credit exists, status `issued`, amount ≤ balance, same customer), status/balance transitions (`issued → partially_redeemed → redeemed`), audit entry, and finance counting only the **outstanding** liability. Show outstanding credit balance in Customer 360. Add double-redeem and over-redeem tests. Until then, label credits in UI "issued — redemption not tracked in demo".

**H3. Action Centre counts do not reconcile to the lists they open (V3: every count reconciles to actual records).**
- Reproduction (seed): "Pending approvals" = **3** (returnsPending 1 + paymentExceptions 2, `core.js:651`) but the card opens Returns, which shows **1** pending return. "Payment exceptions" = **2** (VN-1005 delivered COD uncollected + VN-1018 prepaid failed) but the card opens Finance, whose Payments table contains a record only for VN-1018 — VN-1005 has **no payment record**, so one of the two exceptions cannot be found or acted on from the destination. "Overdue returns" = 1 opens the unfiltered Returns list.
- Where: `core.js:617` `actionCounts`, `core.js:651`; card destinations `admin.js:203` `viewAction` (line 213: pendingApprovals → `'returns'`).
- Fix prescription: either split pendingApprovals into its two real queues with separate cards/destinations, or make the destination a filtered exceptions list containing exactly the counted records (including delivered-uncollected COD orders, which need an order-level row, not only payment rows). Add a reconciliation test asserting each card count equals the length of the list its destination renders.

### MED

**M1. Finance "complete" flips true on token costs — contribution honesty is presence-based, not coverage-based.**
- Reproduction: add expense ₹1 "Product cost" + ₹1 "Ad spend" → `missingCosts:[]`, `complete:true`, UI prints "Contribution is complete for the demo data" (`admin.js` viewFinance). Category matching also fails on `" product_cost "` (leading/trailing space not trimmed, `core.js:696` ff. `hasCostCategory`), so a real cost can be recorded yet still reported missing.
- Fix: trim + normalise category before compare; base completeness on cost coverage for the period (e.g. product cost recorded for every delivered order / COGS per order), or downgrade wording to "both cost categories have at least one entry — amounts not verified". Never print "complete" from presence alone.

**M2. Customer 360 totalSpent disagrees with payments/credits.**
- Reproduction (seed): C1 totalSpent ₹995 although the ₹995 order was returned and ₹995 store credit issued (net spend ₹0, credit not shown). C2 totalSpent ₹1,985 includes VN-1014 ₹990 prepaid still in `new` (paid, unshipped). C4 payments list shows Prepaid/paid ₹795 + Refund/refund_pending ₹795 while totalSpent excludes the cancelled order — the two panels tell different stories with no explanation.
- Where: `admin.js:468` `totalSpent` (paid/collected orders only; returns/credits/refunds ignored).
- Fix: define and label precisely — e.g. "Paid (net of store credit issued and refunds pending)" computed from payment + credit records, or show three lines: Paid, Store credit outstanding, Refunds pending. Reconcile the 360 payments panel with the headline figure.

**M3. Corrupt/old localStorage passes `validState` and then crashes, fakes zeros, duplicates IDs, or creates stock.**
- Reproduction: `validState` (`admin.js:111`) checks only that 11 keys are arrays, products non-empty, settings is an object. Accepted variants and results: `seq` deleted → `createOrder` throws `Cannot read properties of undefined (reading 'order')`; `seq.order` reset to 1000 → new order duplicates existing ID VN-1001 (2 records, transitions then hit the first match); `products:[{}]` → `actionCounts` throws, `counts()` (`admin.js:156`) swallows it and the Action Centre/nav render **0** for every count (fake metrics, the exact V3 failure); `today` deleted → overdueReturns silently drops 1 → 0; `version:999` accepted with no migration; an order with qty −5 confirms successfully and **creates stock** (`reserved:-5, available:10 → 15`); a tampered `sale` ledger entry of 999 drives `onHand:-989, reserved:-999`. Corrupt JSON reseeds silently, destroying demo data with no warning (`admin.js:125` `loadState`).
- Fix: deep-validate on load (version equality/migration, `seq`/`today`/`settings.exchangeDays` types, per-record shape: positive integer qty, known statuses, unique IDs, ledger types/qty), and on failure show an explicit "demo data was reset because saved data was invalid" notice instead of silent reseed or fake zeros. `counts()`/`financeSummary` failures must render an error state, never 0. Core mutators should re-validate item qty/price from persisted orders before writing ledger entries (defence in depth), not trust stored records.

**M4. Settings save can silently close the exchange window; core accepts garbage window values.**
- Reproduction: clearing the exchange-days field and saving stores `exchangeDays = parseInt('') || 0` = **0** (`admin.js:931`) — returns then allowed only same-day, with no warning and **no audit entry** (settings bypass core entirely, `admin.js:925`). Typing −5 stores −5 and the policy summary prints "-5-day exchange window". In core, `exchangeDays:'abc'` or `NaN` makes `age > windowDays` always false (`core.js:376-379`), so a return for an order delivered 2020-01-01 is **accepted**; `Infinity` likewise.
- Fix: route settings through a core `updateSettings` mutator that validates `exchangeDays` as an integer 0–365, rejects blank/negative with an error toast, and writes an audit entry. In `createReturn`, treat non-finite/negative windowDays as a configuration error (`fail`), never as open window.

**M5. Inbox takeover and consent are not enforced anywhere.**
- Reproduction: `replyChat` succeeds with takeover off, on, and for a customer with `consent:false` (seed C6); there is no release-takeover function; takeover flag changes nothing except a badge. V3: "AI drafts, human takeover stops AI sending, consent re-checked at send time."
- Where: `core.js:572` `replyChat`, `core.js:583` `takeoverChat` (idempotent, audit once — that part is correct).
- Fix: since no AI sender exists in the demo, either implement the contract (reply requires takeover or explicitly records manual send; consent check for marketing-type replies; `releaseTakeover`) or label the control honestly "Takeover flag (demo — does not stop any automated sending; none is connected)". Do not present it as a functioning V3 control.

**M6. Search misses obvious queries and truncates silently.**
- Reproduction: searching the ordered item name ("Flora Teal") returns 0 orders; searching payment status "paid" returns 0; phone "91 9000000001" (spaced format) returns 0 while "+91-9000000001" works; hidden products are returned with no hidden marker; query "a" matches 18 orders / 154 products / 12 customers but UI shows `slice(0, 6)` of each with no count or "more results" note (`admin.js:948,954,959`).
- Where: `core.js:715` `searchAll` (orders match id/status/channel/customer name/phone only).
- Fix: index order item names + paymentStatus + total; normalise phone digits (strip non-digits on both sides); badge hidden products in results; show "Showing 6 of N" per group.

**M7. Persisted demo "today" never advances — return windows and overdue counts freeze at 2026-12-08 forever.**
- Reproduction: `TODAY='2026-12-08'` (`core.js:18`) is baked into seeded state and persisted; `loadState` never refreshes `state.today`. A browser returning days later still allows returns against the frozen date and overdue returns never age. This is by design for a deterministic demo, but once persisted it silently becomes wrong rather than visibly demo-dated.
- Fix: on load, either advance `state.today` to the real current date (and accept seed data ageing), or stamp the UI "Demo date fixed at 8 Dec 2026" wherever windows/overdue are shown. Pick one; do not leave it implicit.

**M8. Low-stock count includes hidden products and ignores zero-size products.**
- Reproduction: hiding a low-stock product leaves `lowStock` unchanged (2 → 2); a product with `sizes:[]` and zero stock is never counted low. Inventory low-stock filter uses the same per-size rule, so count and list agree with each other but not with "products needing reorder" once hidden.
- Where: `core.js:617` `actionCounts` lowStock branch.
- Fix: exclude `visible===false` products from lowStock (or split "low stock (visible)"), and count products with no sizes / zero total available as low/out-of-stock explicitly.

### LOW

**L1. `collect_cod` does not check `codVerified`** (`core.js:316`). Normal flow cannot reach delivered unverified (ship gate), but a legacy/tampered delivered COD order with `codVerified:false` collects successfully (probe). Add the check for defence in depth, mirroring the prepaid guards. Related: `verify_cod` is allowed on a shipped order (`core.js:279` blocks only cancelled/delivered) — harmless, but restrict to new/confirmed/packed for a clean state machine.

**L2. Returns are whole-order only; rejected returns can be recreated unlimited times.** `createReturn` (`core.js:366`) always returns all items at full order total (e.g. VN-1004, 2 items, ₹2,590) — no partial return/exchange of one item, which is the stated 7-day *exchange* use-case. After rejection, recreation + approval issues full credit (probe: ₹1,990) — legitimate re-inspection, but with no attempt limit or reason recorded. Fix: item-level return quantities; record rejection reason and cap/flag repeat attempts.

**L3. Unbounded amounts.** Qty 1e9, price ₹1e15, expense ₹1e15 all accepted; `money()` rounds ₹0.6 → ₹1 and rejects ₹0.4 as "must be greater than zero" (confusing message). Add sane caps (qty, price, expense) and a rounding-aware error. Where: `core.js:177,498` and `addExpense`.

**L4. Visibility toggle first-flip no-op on migrated state.** If `visible` is undefined (treated visible everywhere, orderable), `toggleVisibility` (`core.js:517`, `!product.visible`) sets it `true` — audit says "now visible", nothing changed. Fix: `product.visible = product.visible === false ? true : false`. Note: hiding a product does not block confirm/pack/ship of existing orders (probe: all succeed) — reasonable, but document it.

**L5. Audit gaps.** Failed transitions write no audit entry; settings save writes none; audit actor is always "Admin (demo)" and `at` is date-only, so same-day ordering relies on array position. V3 traceability wants actor/timestamp per event. Fix: audit settings + rejected high-value actions (or explicitly scope demo audit), add time component when a real clock is introduced (see M7).

**L6. Date rendering.** `fmtDate` (`admin.js:45`) parses date-only strings as UTC midnight and renders a time: "8 Dec 2026, 5:30 am" in IST, and **7 Dec, 7:00 pm** in America/New_York — a fake time and a day shift outside UTC+ zones. Fix: render date-only values as dates (parse components, no timezone conversion, no time). Also `addTask` accepts `due:'not-a-date'` verbatim; validate date inputs in core. JS `Date.parse('2026-02-30')` rollover (→ Mar 2) should be guarded by a component round-trip check in `dayNum`.

**L7. XSS residual (core side).** Rendering is safe today (see PASS above), but core stores raw HTML payloads in channel/expense/task/chat/audit fields with no sanitisation or length limits. Any future consumer that forgets `esc()` inherits stored XSS. Fix: cap field lengths in core mutators and document "all stored text is untrusted; escape on render" at the top of `core.js`; keep the `esc()` discipline covered by a static test like the existing `admin.js` regression checks.

**L8. Minor honesty/consistency.** Cancelled failed-prepaid order keeps `paymentStatus:'failed'` (not `cancelled`) — counts exclude it correctly, but the record reads oddly. Expense category `" product_cost "` not recognised (see M1). Create-order UI silently coerces qty 0/negative to 1 (`Math.max(1, parseInt(...)||1)`) instead of surfacing core's validation error.

---

## 4. Verdict

The deterministic core is genuinely strong where the shipped tests point: state machine, COD ship gate, idempotency, ledger math, duplicate prevention and seed reconciliation all survive adversarial probing, and integrations/visibility honesty labels are correct. The failures are at the seams the tests don't cover: **money captured before stock exists (H1), store credit with no spend side (H2), and counts that don't reconcile to their destination lists (H3)** — exactly the V3 "dashboard says X while records say Y" class. Fix H1–H3 and M3 (corrupt-state fake zeros) before calling this admin logic correct; M1/M2/M4 are honesty fixes of the same family. No site files were edited; probes live in `/tmp/vaanijyam-audit4/`.
