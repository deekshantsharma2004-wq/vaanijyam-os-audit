# Vaanijyam — Data Integrity + Operational Failure Modes Audit (audit2)

Date: 2026-12-09 · Read-only audit. No edits, no deploy, no live writes, no account creation, no POST records.
Scope: `copy/admin/core.js` (4,262 lines) + `core.test.js`, `copy/admin/admin.js`, `backend/worker.js` + `schema.sql`, storefront `assets/js/api.js|checkout.js`. Live GET only: `/api/health`, `/api/auth/status`, `/api/catalogue`, storefront + admin HTML.
Prior: `audit-2026-12-09/04-admin-logic.md` + `06-checker-verdict.md` — prior fixes re-verified, not re-reported as new (see Verified-OK).

## Verdict

Core business logic in a single state copy is strong (66/66 tests pass). The danger is now at the **system seams**: whole-workspace sync, demo-reset, shipment↔order divergence, and account recovery. Three things can lose real money/records in normal daily use today: (1) owner account is still unclaimed on the live system, (2) demo-reset does the opposite of its label, (3) an RTO'd order can still be delivered and COD-collected after restock. Do not hand to client staff until H1–H4 are closed.

Counts: **7 HIGH · 12 MED · 8 LOW**.

Method evidence: `node core.test.js` → 66/66 PASS. `node backend/api.test.mjs` → 11 passed, 0 failed, 1 skipped (login wrong-password skipped because setup still required). Adversarial probes run in `/tmp/probe4.js`, `/tmp/probe5.js`, `/tmp/probe_reset.js` (throwaway, seed state only). Live GET 2026-12-09 ~15:16 IST: health `db:true, setupRequired:true`; catalogue 154 products, Rhea stock 101110/size (see H5).

Seed trace (deterministic): 154 products, 909 ledger, 34 demo orders (22 delivered/2 shipped/2 packed/2 confirmed/4 new/2 cancelled), 22 demo customers, 28 payments, 2 returns, 1 credit, 3 expenses, 2,307 demo events, 36 leads, 28 shipments, 4 POs. Finance seed: gateway ₹23,700 + COD ₹14,090 = collected ₹37,790; COD pending courier ₹2,545; refunds pending ₹795; credit outstanding ₹995; expenses ₹1,900; contribution ₹34,100, `complete:false`, missing Product cost + Ad spend. Action counts reconcile (toPack 2, newOrders 4, paymentExceptions 2, overdueReturns 1, lowStock 2, stockNeedsConfirmation 1, codRemittance 2/₹2,545 = finance COD pending).

---

## HIGH

### H1. Live owner account is unclaimed — first visitor to /admin becomes owner; no password-reset/recovery path exists
- Evidence: live GET `/api/auth/status` → `{"setupRequired":true}`; `/api/health` same. `worker.js:248` setup allowed while `userCount==0`; setup insert is race-guarded (`WHERE COUNT=0`) but **anyone** who reaches the setup form first wins. No forgot-password, change-password, disable-user, list-users, or session-revoke endpoint in `handleAuth`; UI excludes creating a second owner (`admin.js:2465` filters `owner` out of login-role options; API itself would allow it).
- Impact: account takeover of the whole OS before handover, or permanent lockout if the sole owner forgets the password (recovery = direct D1 surgery by whoever controls the Cloudflare account).
- Fix: owner claims account immediately at handover (before sharing the admin URL); gate setup behind a one-time setup token set as a Worker secret; add password change + owner-initiated reset for staff + second-owner creation in UI; document Cloudflare-account recovery as break-glass.

### H2. Whole-workspace sync loses concurrent work — version check is not atomic, and admin saves delete intervening analytics events
- Evidence: admin PUT (`worker.js:486-535`) loads state, compares `b.version`, then `saveState` + `bumpVersion` as separate steps — two PUTs with the same version interleaved both pass; last writer wins, first writer's mutation (pack, collect, credit redeem) silently vanishes, and `syncCollection` DELETEs rows absent from the incoming copy. Events deliberately do not bump version (`handleEvents`), so **any** admin save deletes real events recorded since that admin loaded the workspace, even with no race. Public order/lead handlers load partial state, mutate, and `saveState` also rewrites `settings/seq/today/messagingPaused` meta from that snapshot — concurrent order + admin save can roll `seq` backwards; two simultaneous website orders can mint the same `VN-` id (seq read-modify-write), and idempotency is checked before / inserted after creation (`worker.js:319,370`), so concurrent retries with the same key can both create orders. Event ids have the same seq race (`worker.js:417`): collisions are `ON CONFLICT DO NOTHING` while `accepted` still counts them.
- Impact: two staff packing/collecting at once, or festival traffic + admin use, = lost updates, deleted events, possible duplicate/overwritten orders. Client 409 handling discards the local change with only a toast (`admin.js:287-291`).
- Fix: move mutations to per-record/per-action server endpoints that run Core transitions server-side inside a D1 batch/transaction; make version bump a compare-and-swap (`UPDATE meta SET value=value+1 WHERE value=?`, check changes); exclude `events` (and other append-only collections) from admin PUT sync; allocate order/event ids atomically (DB sequence/UUID) and claim the idempotency key before creating the order.

### H3. Demo-reset does the opposite of its label — samples come back, real records are deleted, state can become unloadable
- Evidence: UI promises "Sample records will be removed. Real records are preserved" (`admin.js:3601`). Handler (`worker.js:537-566`) builds `fresh = Core.seedState(catalogue)` — i.e. **re-seeds all 34 demo orders/22 customers/2,307 events/finance samples** — then appends non-demo records. Simulated reset (`/tmp/probe_reset.js`): demo orders back to 34, finance back to sample ₹37,790 collected; real vendor + real PO deleted ( `addVendor`/`createPurchaseOrder` stamp `demo:true` unconditionally, `core.js:3254,3278`); real order's shipment deleted (`ensureShipment` stamps `demo:true` even for real orders, `core.js:2998`) — if that order was packed/shipped/delivered, `validateState` then fails ("has no shipment record") and admin refuses to load the workspace; real settings (email, exchangeDays) and price/visibility edits reset to seed; appended non-opening ledger duplicates the fresh seed's demo ledger ids (LED-851…909 duplicate in the constructed state; D1 upsert collapses them, but the handler never validates `fresh` before saving); export/restore log wiped (`recordExport` stamps `demo:true`, `core.js:3481`). Ledger entries carry no demo flag at all, so demo vs real stock movements are indistinguishable to reset.
- Impact: owner can never reach a clean live workspace; first reset after real trading deletes real vendors/POs/shipments/settings and resurrects sample money in every total.
- Fix: implement true purge: start from current state, delete `demo:true` records + ledger/audit tied to demo refs, keep products/settings/seq; stop stamping real mutator records `demo:true` (shipment/vendor/PO/backup inherit demo only from a demo parent); validate the result and abort reset if invalid; add a reset test with a packed real order + real PO + edited price/settings.

### H4. RTO restocks the goods but the order stays deliverable and COD-collectable; prepaid RTO never refunds
- Evidence: probe — shipped COD order → `initiate_rto` → `receive_rto` restocks via `return_restock`, sets `paymentStatus='cancelled'`, but `order.status` stays `'shipped'` (`core.js:3049-3062`). `transitionOrder('deliver')` does not check shipment status, so deliver then `collect_cod` both succeed: stock back on shelf **and** cash collected for goods never delivered. Prepaid RTO: order stays `shipped/paid`, no refund-pending record, finance `refundsPending` unchanged — customer money held with no queue anywhere. `mark_ndr`/`reattempt` also never touch the order, and NDR attempts are unbounded (probe: 5 cycles → `ndrAttempts` 12, increments on both mark and reattempt, no cap/escalation).
- Fix: on `receive_rto`, move order to a terminal state (`cancelled`/`rto`); prepaid → `refund_pending` payment record; block `deliver`/`collect_cod` when shipment is `ndr`/`rto-*`; cap NDR attempts (e.g. 3) then force RTO decision; count attempts once per failed attempt.

### H5. Rhea 101,110-per-size artefact is flagged in admin but fully orderable live
- Evidence: prior LOW-4 partially fixed — `stockAnomalies`/`stockHealth` flag it "needs confirmation", excluded from healthy (151 healthy + 2 out + 1 needs-confirmation = 154). But live GET `/api/catalogue` still serves `stock:101110` for all 6 Rhea sizes, and probe `createOrder` qty 100 succeeds (₹1,69,500). Storefront cart caps at 10/line, but repeat orders/admin orders never dent it; availability, reorder and low-stock logic treat it as infinite stock.
- Fix: confirm real Rhea stock with client/source and correct the catalogue + opening ledger via a documented adjustment; until confirmed, cap orderable availability for anomalous sizes (e.g. block ordering / cap at next-highest plausible) in `createOrder` and catalogue response — display flag alone is not a control.

### H6. Server authorisation is by collection, not by action — low roles can move money/stock; `validateState` accepts fabricated finance
- Evidence: `PROTECTED` (`worker.js:445-450`) only blocks staff-level roles from changing expenses/payments/settings/staff/products/credits/automations/templates/flows. Warehouse/sales/support/marketer can still PUT changed `orders` (verify/collect/cancel), append `ledger` entries (prefix check only stops rewriting history, `worker.js:513-518`), edit customers/leads/issues. Manager can change payments/expenses. Owner bypasses append-only checks entirely. `validateState` probes all accepted: fake ₹9,99,999 paid payment, ledger `sale` qty 99,999 driving availability deeply negative, duplicate approved returns, delivered order with `deliveredAt:null`, shipment delivered while order new, duplicate customer phone, size price −100, credit `redeemedAmount` mismatch, empty audit. Order-total-vs-items is the only extra server check.
- Impact: a staff login (or a buggy/malicious client) can fabricate collections, drain stock, or corrupt reconciliation while passing every server gate; role preview in UI implies finer control than the server enforces.
- Fix: server-side action endpoints with per-action role checks (H2 fix subsumes this); until then, tighten PUT: forbid non-owner changes to orders/ledger beyond Core-transition-shaped diffs, and extend `validateState` with cross-record invariants (non-negative balances, payment↔order status consistency, one approved return per order, shipment↔order status consistency, size price > 0, credit balance+redeemed = amount).

### H7. Store credit applied to an order is destroyed if the order is cancelled
- Evidence: probe — redeem ₹100 of CR-101 onto new COD order VN-1013, cancel → credit balance stays ₹895 (₹100 gone), no restoration, no audit of the loss. Prepaid variant: redeem ₹200, capture ₹795, cancel → refund-pending is ₹995 (full total, `addPayment` default) while ₹200 credit is not restored — cash refund overstates by ₹200 and finance `refundsPending` no longer reconciles to gateway collected.
- Fix: on cancel, restore `creditApplied` to the originating credit(s) (needs redemption→order linkage already in `credit.redemptions`) with audit; refund-pending amount = cash actually captured (`total - creditApplied`).

---

## MED

### M1. New orders don't reserve stock — oversell promise until confirm
Probe: two COD orders each for the full available qty (Anika S, 3) both created OK; second confirm fails. Website customer gets "order placed" for stock another order already claimed. Fix: reserve at creation (with expiry for unverified COD) or label website orders "subject to stock confirmation" and auto-check at creation against confirmed+new demand.

### M2. COD collection = courier remittance in one click; no amount, shortfall, or mismatch path
`collect_cod` takes no amount; `syncShipmentForOrder` sets `codRemittedDate` on collect. No partial collection, courier fee, short-remittance, or ageing beyond pending list. Finance `codCollected` counts full due the moment staff clicks, even if courier remits less/later. Shipment `codAmount` goes stale if credit is redeemed after shipping (probe: shipment ₹995 vs remittance/finance ₹795). Finance COD-pending also includes RTO-delivered `paymentStatus='cancelled'` orders that `codRemittancePending` excludes — the two lists diverge after H4. Fix: split delivered → collected-by-courier → remitted-to-store with amounts + variance reason; recompute `codAmount` on redeem; single shared COD-pending predicate.

### M3. Purchases payables don't reconcile; payment can be recorded on draft/cancelled POs; purchase cash never reaches Finance
Seed: `vendorPayables` total ₹14,481 includes ordered-but-unreceived PO-102 ₹7,016, while `purchaseSummary.payableOrders=2` counts only partially/received — headline payable ≠ actionable list. `recordPurchasePayment` (`core.js:3340`) has no status check: probe paid ₹100 on draft PO-101, and vendor payable dropped because `paid` sums all POs while `total` excludes draft/cancelled. No payment record (date/method/ref) — only `amountPaid` counter. Finance contribution ignores purchase payments entirely (not an expense), so cash out to vendors is invisible in Finance. Fix: payable = received value − paid; block payment on draft/cancelled; store payment records; show vendor payables + purchase payments in Finance (labelled, not necessarily in contribution).

### M4. Receive-purchase duplicate lines over-receive and produce a state the server then rejects
Probe: one `receivePurchase` call with the same line twice at full remaining qty → accepted 16 on an 8-qty line, ledger +16, then `validateState` fails "over-received" — UI shows success, sync PUT 422s, client reloads and the receiving vanishes. Rejected qty also never closes a PO (remaining counts accepted only, so the same units can be rejected repeatedly). Fix: aggregate plan lines by product+size before validating (as `aggregateItems` does for orders); count accepted+rejected toward line completion or add explicit short-close.

### M5. Refunds pending forever; no refunded transition
Cancelled prepaid → `refund_pending` with no mutator to mark refunded (no gateway, no manual "refund sent" record). Finance subtracts it from contribution permanently; staff have no queue-clearing action. Same for prepaid RTO (H4) once fixed. Fix: `recordRefund` action (amount/date/method/ref) moving payment to `refunded`, finance counts pending only until recorded.

### M6. Returns: whole-order only, rejected returns recreatable unlimited, no damage disposition
`createReturn(state, orderId)` always returns all items at full total — the 7-day **exchange** use-case (one size wrong) forces full return + full credit. Probe: reject RET-102 → recreate same day → approve path open again, no attempt limit/reason recorded. Inspection disposition is only restock/quarantine; damaged returns must quarantine then be written off via generic stock adjustment with no link to the return. Fix: item-level return quantities, rejection reason + repeat flag, `damage` disposition writing a damage ledger entry tied to return id.

### M7. Lead→customer→order linkage can point at another customer's order; duplicate customers/leads accumulate with no merge
Probe: qualified lead converted with `customerId=C1` + an order belonging to a different customer — accepted; lead-source revenue then double-counts if two leads link the same order. `addLead` duplicate phone/handle only warns and still creates. Website orders dedupe customers by phone (worker), but admin has no add/merge customer at all; a phone typo creates a permanent second customer splitting credit/consent/history. Fix: validate `order.customerId === customerId` on conversion; unique-order-per-lead-conversion; customer merge tool re-pointing orders/credits/chats/consent with audit.

### M8. Consent enforcement gaps at the seams (nothing sends yet — fix before WhatsApp connects)
Campaign `logged` correctly recomputes audience (opt-outs excluded — verified). But: `replyChat` marketing check uses legacy `cust.consent`, not `consentDetail` — probe: withdrawn in detail + legacy true → marketing reply allowed. Transactional automations (COD verification, shipping updates) count every order eligible with no WhatsApp-consent/opt-out check and no per-customer dedupe (24 orders ≠ 24 customers); lead follow-up counts leads regardless of lead consent. Opt-out cancels queued automation runs but not scheduled campaign audience snapshots (only recomputed at `logged`). Fix: single `consentOf` source everywhere; transactional vs marketing eligibility explicit per automation; dedupe by customer; re-check consent at send time in the future sender, not only at log time.

### M9. Analytics funnel is not measuring what the labels say (real events)
Seed funnel is monotonic (511 sessions → 7 purchases, 1.4%), but real-event wiring breaks it: no `add_to_cart` track call exists anywhere in storefront JS (cart step will read 0 for real traffic); `order_placed` carries no `productId`, so top-viewed purchases/revenue stay 0 for real orders; search `results` count is dropped by `api.js` (zero-result searches never recorded); `medium` is never sent (source rows split from seed mediums); `sessionId` is permanent in localStorage (never rotates — "sessions" = devices forever, conversion inflates, returning buyers counted once); funnel steps are independent session sets, not sequential, so a purchase session need not appear in earlier steps. WhatsApp clicks are never tracked despite the funnel row. Fix: wire add_to_cart + productId on purchase + results count; rotate session id after 30 min inactivity; label funnel as reach-per-step or make it sequential.

### M10. Staff-mistake surface: price/stock edits are one-click, unconfirmed, and partly irreversible
`editPrice` accepts ₹1 (probe) with no confirmation, approval, or undo; delta-shifting size prices collapses differentials at the ₹1 floor and cannot be restored exactly. `adjustStock` accepts `adjustment_in` 100,000 with no note/reason required — creates stock from nothing, bypassing purchases. Only 4 `confirm()` dialogs exist in admin (deactivate staff, import, reset, sign-out); cancel order, collect COD, approve return, price edit have none. There is no product create/edit/photo management at all — a wrong photo/name cannot be fixed by staff, only by redeploying static catalogue. Fix: confirm dialogs with old→new values on money/stock actions, reason required for adjustments, price-change approval or at least audit-visible revert, product edit (name/photo/visibility) in admin.

### M11. Scale ceiling: whole state (752 KB seed, 404 KB events) ships on every save; 3 MB body cap is a hard wall
Seed state JSON is 752,492 bytes before any real trading; every admin mutation PUTs all of it, server loads ~30 collections and diffs every row. `readBody` rejects >3 MB — roughly 4× seed, reachable with ~10k events + orders/audit growth, after which **admin cannot save anything**. Catalogue GET recomputes balances per size over the full ledger (≈154×6×909 iterations, grows with every movement). No pagination, archival, or event retention. Festival load = admin saves contending with order/event writes on one D1 database with sequential collection sync (partial-save window if a batch fails mid-`saveState`: collections already written stay written, version not bumped). Fix: per-action endpoints (H2), events excluded from workspace state, ledger balance materialisation or one-pass `ledgerBalances` in catalogue, retention/archival policy before festival season.

### M12. Backup discipline is manual, untested, and restore is owner-only in practice
Export is a client-side file download; server `/api/admin/export` returns only table counts. No scheduled/offsite backup; `exportOverdue` relies on `backupLog` inside the same state (reset wipes it, import can fabricate it). Restore replaces the whole workspace via PUT — non-owner restore of an older file is blocked by audit/ledger prefix checks, UI doesn't say so; owner restore bypasses append-only history entirely. CSV export doesn't neutralise leading `= + - @` (spreadsheet formula injection via customer/vendor names). Fix: scheduled D1 export to separate storage + restore drill; label restore owner-only; prefix-escape CSV cells; record exports server-side.

---

## LOW

- **L1. Credit expiry is unenforced by design but invisible as a liability risk.** `expiresAt:null` ("to be confirmed by owner", UI says so — honest), but if a date is ever set, balance silently drops to 0 with status still `issued`, no expiry job/audit/customer notice. Decide validity with owner; add expiry sweep + audit.
- **L2. COD verification is a bare flag.** No evidence (call outcome/OTP/timestamp/verifier beyond audit actor), allowed before confirm, any staff-level role can set it (H6). Record method + outcome; consider verify only on confirmed orders.
- **L3. Issue SLA is one-size-fits-all.** Every issue due next day regardless of priority/category; breach = date comparison only, no ageing/escalation/assignment load view; owner defaults to "Store team". Seed already has 2 breached. Add priority-based SLA + escalation list.
- **L4. Seed data small inconsistencies.** LEAD-111 `firstResponseDate` 2026-12-09 is after seed today 2026-12-08; demo totals are labelled in aggregate notes (good) but Finance headline numbers themselves carry no sample/real split — after real orders arrive, contribution mixes sample + real until reset (which currently never cleans, H3).
- **L5. Margin guard / reorder are sample-grade.** Margin uses base price not size price and latest PO cost including drafts; reorder suggestion is a fixed "top up to 5" formula. Both labelled sample in UI — keep labels until real costs exist.
- **L6. Staff records ≠ login users.** Deactivating a staff record doesn't disable their login; changing staff role doesn't change login role; invite is demo-only. Two sources of truth will confuse onboarding. Link `staff.userId` and drive both from one screen.
- **L7. Training/onboarding gaps in UI.** No in-app help, checklists, or guided first-run (claim owner → reset demo → verify stock → test order); 25 modules with sample data is a lot for new staff. Add a launch checklist module state and per-module one-line "what to do here".
- **L8. Docs drift.** Backend README says PBKDF2 100k (code: 600k) and "reset-demo preserves real records" (H3); API contract reset line ends with "?". Update after fixes.

---

## Operational risk register

| Risk | Trigger | Impact | Current control | Gap / owner action |
|---|---|---|---|---|
| Owner takeover / lockout | Admin URL shared before setup; password forgotten | Full OS compromise or permanent lockout | PBKDF2 600k, login rate-limit per IP, 7-day sessions | H1: claim now, setup token, reset path, second owner |
| Lost update between two staff | Simultaneous pack/collect/redeem | Money/stock action silently reverted | Version 409 + toast | H2: per-action server mutations |
| Demo reset after real trading | Owner clicks reset to "go live" | Real PO/vendor/shipment/settings deleted, samples return | Confirm dialog, owner-only | H3: true purge + test; **do not use reset until fixed** |
| RTO double-dip | Courier returns goods, staff marks delivered/collects | Stock + cash both kept, customer dispute | None | H4: terminal RTO state |
| Oversell on festival day | Many COD orders, confirm lag | Cancellations, angry customers | Stock check at create + confirm | M1 reserve-at-create; H5 Rhea correction |
| Courier COD shortfall | Remittance < collected | Cash leak invisible in Finance | Pending list reconciles to finance (seed) | M2 split collect/remit with variance |
| WhatsApp connect day | Provider connected to existing automations/campaigns | Messages to opted-out customers, template rejections | Consent recompute at campaign log; kill switch | M8 consent seams; send-time re-check; template approval lead time |
| Payment gateway connect day | Prepaid enabled | Capture-before-reserve, refund, webhook duplicate risks return | Prepaid honestly rejected today; core capture guard exists | Webhook idempotency + signature verify + refund flow (M5) must ship with gateway, not after |
| D1/Worker limits | Festival traffic + events growth | Admin saves fail (3 MB), slow catalogue | Rate limits on order/lead/events | M11: shrink state, archive events |
| Single Cloudflare account | Account lockout/compromise | Storefront + API + DB all down/lost | None documented | Second admin on CF account, scheduled export (M12), recovery doc |
| Staff error | Wrong price, duplicate pack, wrong collect | Wrong charges, double dispatch | Idempotent transitions (duplicate pack/ship/collect fail safely — verified) | M10 confirmations + reasons |
| Complaint SLA breach | Issue queue grows | Repeat contacts, refunds | Breached count in Action Centre | L3 priority SLA + escalation |

Migration note (payment/WhatsApp later): core already models prepaid capture, refund-pending, consent, templates, automation would-send logs — good bones. The unsafe part is transport: whole-state PUT cannot absorb provider webhooks safely (duplicates, ordering, signature). Budget the per-action API (H2) as part of connecting either provider, not as cleanup after.

---

## Verified OK (prior fixes hold — do not re-report)

- Core tests 66/66; API tests 11 pass / 1 skip. Order state machine: ship unpaid prepaid, deliver cancelled, return before delivery, duplicate ship/verify/collect all fail without side effects.
- Prepaid zero-stock/absurd-qty creates no order/payment (prior H1 fixed); capture only after stock re-validation, exactly once.
- Store credit partial redeem, over-redeem and double-spend blocked in single state; finance liability = outstanding balance only (prior H2 fixed; cancel-loss is H7, a different path).
- Payment-exception count = destination list; COD pending subtracts credit applied; finance contribution labelled not-profit, `complete:false`, missing costs named (prior H3/M1 fixed).
- COD ship gate (unverified cannot ship), collect requires verified + delivered + no approved return; return needs collected COD (double-benefit guard).
- Return window edge (7 days ok, 8 rejected, garbage/future rejected), exchangeDays misconfiguration fails closed, settings validated + audited.
- Stock ledger: reserve/release/sale/return-restock/quarantine/damage/adjust guards; outgoing adjustments cannot touch reserved stock; available never negative via core mutators.
- Corrupt-state validation rejects tampered variants in tests; admin refuses invalid server state instead of fake zeros.
- Consent: campaign audience excludes no-consent/withdrawn/frequency-capped; opt-out cancels queued runs; kill switch pauses messaging; review requests consent-filtered.
- Sample labelling: demo records badged, aggregate sample-mix notes present, integrations honest (not connected), DEMO AWBs.
- Idempotency (sequential): order replay returns same order, price tamper ignored, prepaid rejected 422 while gateway unconnected.
- Search, charts, funnel/lead/social/CRM aggregates reconcile to seed records in tests; stock health counts sum to 154 with Rhea excluded from healthy.

## Recommended fix order

1. H1 claim owner + setup token (today, before URL sharing).
2. H3 disable/fix reset-demo before any real record depends on it.
3. H4 RTO terminal state + prepaid refund queue.
4. H7 credit restore on cancel; M5 refund recording.
5. H2/H6 per-action server API with role checks (also unblocks payment/WhatsApp).
6. H5 Rhea stock correction with client; M1 reserve-at-create.
7. M2–M4, M6–M12, then LOW.
