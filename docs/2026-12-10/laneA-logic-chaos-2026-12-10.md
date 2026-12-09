# Vaanijyam LANE A — Deep Logic Audit + Chaos + Integration-Logic Simulation
Date: 2026-12-10 (IST) · No integrations connected, no credentials, no live test data, real records untouched, NO deploy (parent is single deployer).
Read first: PRODUCTION_READINESS_ASSESSMENT_2026-12-10.md, DEEP_AUDIT_PARALLEL_2026-12-09.md, FINAL_CHECKER_DEPLOY_2026-12-10.md.
Baseline re-run before edits: core 98/98, harness 127/127. Final: **core 106/106 PASS, harness 185 pass / 0 fail** (harness total includes parallel lanes' additions during this round; Lane A added 8 core checks + 17 harness checks). Syntax `node --check` OK on core.js + worker.js. Note: parallel lanes were editing worker.js/harness concurrently; their changes were preserved, not reverted.

## 1. Business-rule re-verification (what was exercised)
- **Order state machine**: exhaustive matrix test — COD + Prepaid × {new, confirmed, packed, shipped, delivered, cancelled} × {confirm, pack, ship, deliver, cancel, collect_cod, verify_cod, capture_prepaid, bogus}. Permitted transitions succeed; every forbidden one fails **and leaves state byte-identical** (core.test.js:2363).
- **Payment/COD**: unpaid prepaid cannot confirm/pack/ship/deliver; capture once-only (one paid payment); unverified COD cannot ship; collect only after delivery + verified + shortfall-reason rule (existing) + double-collect no-op.
- **Stock reservation/ledger**: reservation at creation, release on cancel, sale on dispatch, restock/quarantine on return, exchange-hold reserve/convert/release/expire (existing lane1 tests + new legacy cases below). Available/reserved never negative in matrix + contention tests.
- **Store credit**: capped at cash paid (shortfall excluded), redemption contribution-neutral, restore-on-cancel/return, exhausted-credit redeem rejected, one credit per return.
- **Finance formulas**: profit null / complete false, cashRetained ≤ cashCollected, COD pending = in-transit + delivered-uncollected (single definition), refund payout contribution-neutral, credit issue never raises contribution.
- **Returns/exchange**: window, one live return, QC worn/damaged gate, disposition, credit cap, exchange hold lifecycle.
- **Assignment/SLA**: ghost/deactivated assignee rejected (probe), myQueue/slaStatus (existing ops test), bulk assign dedupe (fixed below).
- **Copilot grounding/roles**: revenue/finance refused without finance module, unknown role refused, PII intent refused, summary evidence now role-filtered (fix F10). Viewer seeing order *value* in summary is by role design (viewer has orders module; finance collections are stripped server-side) — noted, not changed.
- **Redeem credit on delivered-uncollected COD** is allowed by design (reduces COD due before collection; shipment codAmount syncs). Not a defect.

## 2. Defects found + fixed (file:line evidence)
All were reproduced with adversarial probes before fixing; probe suite is clean after.
- **F1 Phantom reservation release minted stock.** Cancel of a legacy confirmed/packed order with `stockReserved=false` still wrote a `release` ledger entry → reserved −1, available inflated. Ship of an unreserved packed order likewise drove reserved negative. Fix: cancel releases only an existing reservation (core.js:591); pack/ship reserve-first (stock-checked) for legacy orders; capture_prepaid stock-checks in all pre-dispatch statuses. Worker low-role ledger expectation updated to match (worker.js:1549).
- **F2 Failed return inspection mutated state.** `inspectReturn` recorded QC before validating disposition/worn-gate/existing-credit, so a rejected approve left QC + audit behind — violating core's own "validation precedes mutation" rule. Fix: validate everything (peek QC without mutating) first (core.js:816). `recordReturnQc` with non-object QC threw TypeError; now fails cleanly.
- **F3 createReturn side effects on failure.** Bad reasonCode burned a return seq id; failed exchange hold left seq advanced. Fix: reason validated before seq; hold failure rolls back record + seq.
- **F4 RTO receive could restock delivered/collected orders.** Tampered shipment `rto-initiated` + delivered order → restock + paymentStatus erased to cancelled. Fix: initiate/receive RTO require order `shipped` + valid items (core.js:3670).
- **F5 validateState accepted impossible money states** (manager/owner PUT tamper surface): COD `refund_pending`, cancelled-but-`paid` (cash counted, no refund reserve), shipped unpaid prepaid, two full payments double-counting cash, `collected` with no payment record, refunds > cash paid, fabricated free-standing store credit (the assessment's 999999 residual), credit redemptions not reconciling, ndrAttempts 99. Fix: status×method×payment matrix (core.js:5040), per-order payment aggregates + collected/paid/refund reconciliation (core.js:5082), credit must trace to exactly one approved return capped at its creditAmount + redemption reconciliation (core.js:5146), return↔order/customer linkage, ndrAttempts 0–3.
- **F6 validateState threw on torn records.** Null record in any collection crashed (→ 500 instead of clean 422). Fix: shape guard rejects non-object records (core.js:4949).
- **F7 Duplicate selections double-counted.** pickList counted a duplicated order twice; bulkAssignWork assigned + audited twice; packingSlips duplicated. Fix: dedupe in all three (core.js:6349/6367), matching bulkOrderAction.
- **F8 Day-close accepted future/garbage dates.** Future close would block the real close that day; garbage silently closed today. Fix: invalid/future date rejected (core.js:6554).
- **F9 NDR contact failure left unaudited mutations.** Failed reattempt (cap reached) kept corrected address/alternate number, dropped only the log entry. Fix: validate payload + reattempt eligibility before any mutation (core.js:6469). Same class: logCodAttempt cancelled-by-customer now pre-validates items.
- **F10 Copilot summary evidence leaked module links** to roles without those modules (e.g. marketer → Open Orders). Fix: evidence filtered by role modules.

## 3. Chaos tests (controlled, harness + core)
- **Duplicate submit / idempotency**: concurrent same key+body → exactly one order (201 + 409 in-flight), replay returns original id (harness laneA). Existing laneB torn-claim reconcile tests still pass.
- **Concurrent stock contention**: two buyers race for full remaining stock (3 units) → one 201, one clean 422, available ends exactly 0, no oversell.
- **Expired session**: session row expired → 401; garbage token → 401; fresh login unaffected.
- **Partial write / torn state**: mid-batch fault during admin PUT → 500, version + data unchanged, retry succeeds exactly once. (Order-path torn save already covered by laneB tests.)
- **Duplicate transitions** (core): double collect/cancel/refund/redeem/inspect/capture all no-ops with money/stock unchanged.
- **Duplicate/out-of-order webhook simulation**: see §4 — decision layer tested with simulated payloads; live route refuses everything while not connected.

## 4. Integration logic WITHOUT connecting
New pure contract layer in core.js (no provider account, credential, outbound call or mutation; statuses stay honest):
- `INTEGRATION_CONTRACTS` (core.js:6784): payment/whatsapp/courier `not_connected`, turnstile `connect_ready` (Worker siteverify only when owner sets secret — existing behaviour, re-verified by harness laneB/lane3 checks).
- `verifyWebhookSignature` (core.js:6881): HMAC-SHA256 hex over raw body (`sha256=<hex>` or bare), timing-safe, empty secret never verifies. Pure-JS SHA-256 validated against known vectors + Node crypto HMAC in tests.
- `normalizeIntegrationEvent`: provider event-type allowlists, event id required (idempotency key), order ref required for payment/courier, integer-rupee amount, ISO occurredAt; adversarial payloads rejected.
- `decideIntegrationEvent` (core.js:6935): duplicate event id → ignore-duplicate; captured-after-paid / failed-after-paid / status regression → ignore-stale; delivered-before-dispatched → reject; amount ≠ due → reject (never adjusted); refund only when refund_pending. Returns `connected:false, status:'not_connected'` — decision only, never applied today.
- `integrationRetryDelayMs` (core.js:7036): 30s doubling, 1h cap, deterministic jitter, null after 8 attempts (dead-letter for owner review).
- Worker route `POST /api/webhooks/{payment,whatsapp,courier}` (worker.js:1092): **503 `integration_not_connected`**, payload never parsed/trusted/stored, no state read/write; unknown provider 404, non-POST 405. Health now reports whatsapp/courier `not_connected` alongside paymentGateway. Contract documented in backend/API_CONTRACT.md. Connecting later = separate approved change wiring decisions to core transitions behind verified signatures — deliberately not a config-only switch.

## 5. Test counts
- core.test.js: 98 → **106 checks, all PASS** (+8 laneA: matrix, chaos duplicates, failed-transition side effects, legacy reservation, validateState matrix/aggregates/fabrication/torn, bulk/pick/day-close, finance invariants, integration contracts).
- local_harness.mjs: **185 pass / 0 fail** final run (127 baseline + parallel lanes' additions + 17 laneA checks: 3 webhook 503s, 404, 405, no-order-created, health statuses, concurrent duplicate ×2, stock contention ×3, expired/garbage session ×2, torn PUT ×4).

## 6. Remaining risks / not covered
- Real D1 concurrency/limits, live site, real iPhone: NOT covered (mock D1 sqlite harness only) — unchanged from assessment.
- Manager/owner whole-state PUT can still rewrite history within validateState's rules (e.g. edit prices, audit content); F5 closes fabricated credit + impossible money combos, but append-only server audit remains the structural fix (assessment P1-1/P1-2, other lane's scope).
- Credit minted only via approved return is now enforced — if owner ever wants manual goodwill credit, it needs a core action + audit, not a raw PUT.
- Webhook handler wiring, outbox/dead-letter tables, provider reconciliation: intentionally not built until founder connects a provider.
- Concurrent duplicate submit second caller gets 409 in-flight (not the replay body) — client must retry; exactly-one-order invariant holds.
- Copilot keyword routing limits (period/refund routing) unchanged; grounding/refusals verified only for tested intents.
- No deploy done by this lane; parent deploys once with all lanes.
