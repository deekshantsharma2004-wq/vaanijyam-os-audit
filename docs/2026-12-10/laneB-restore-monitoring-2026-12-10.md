# Vaanijyam Lane B — Restore Drill + Monitoring/Alerting (2026-12-10)

Scope honoured: isolated local harness/mock D1 only, synthetic data only
(900000xxxx phones, `@test.in` logins), no credentials, live D1/records
untouched, **no deploy** (parent is single deployer). Sources:
`PRODUCTION_READINESS_ASSESSMENT_2026-12-10.md` (Gate G FAIL: restore never
rehearsed, no alerting), `RUNBOOK_2026-12-10.md` §2, `backend/worker.js`
snapshot/export/health/scheduled routes.

## 1. Restore drill — evidence

New repeatable drill: `~/workspace/vaanijyam-build/backend/restore_drill.mjs`
(`node backend/restore_drill.mjs`). Two independent in-memory SQLite DBs
(same `schema.sql`, same worker+core bundle as `local_harness.mjs`):
DB-A seeded from local `products.json` (154 products) + synthetic COD
order/lead/event → owner snapshot → raw export → sha256 verified →
post-snapshot order placed on A → restore into **fresh DB-B** (total-D1-loss
case: owner re-setup, seed, then runbook path `PUT /api/admin/state` with
snapshot state) → consistency checks → post-restore order on B → restore
**in place** again → checks again. Corrupted-copy negative control included.

**Result: 32/32 PASS** (both restores). Snapshot: 777,289 bytes, state
version 3; counts incl. products 154, orders 35, customers 23, ledger 916,
payments 28, expenses 3, audit 197, events 2,308.

Consistency checks, exact on both restores:
- Per-collection counts match snapshot for all 32 collections (audit = +1,
  the server `state_saved` entry from the restore PUT); every snapshot
  record id present.
- Relations: 0 orphans (order→customer, order-item→product,
  shipment/return/payment→order, credit→customer, ledger→product).
  Relational rows rebuilt in fresh DB (order_items 36, variants 857,
  stock_ledger 916).
- Finance reconcile exactly (`financeSummary` snapshot vs restored):
  grossOrderValue 45,665; deliveredOrderValue 33,920; cashCollected 37,790;
  cashRetained 36,995; refundsPending 795; storeCreditOutstanding 995;
  expensesTotal 1,900; contribution 34,100; codPendingCourier 2,545.
- Stock: ledger balances identical across 850 product-sizes; 0 negative
  available. Restored state passes `validateState`; system usable after
  restore (new COD order 201).
- RPO window proven: post-snapshot order absent after restore.
- Known limits proven, not hidden: analytics `events` **not** restored
  (2,308 in snapshot vs 2,307 seed events in fresh DB — server-owned by
  design); login users/sessions and the snapshots table are **not** in the
  snapshot (owner re-setup required, staff accounts must be re-created);
  `seq` never goes backwards; capped audit/ledger reconstruction can merge
  history on in-place restore (runbook §2.3 already states this).

Timings (local SQLite, this machine — **not** real D1): snapshot create
~25ms, export ~19ms, fresh-DB restore PUT ~73ms, fresh-DB total incl.
owner setup + seed + restore + verify fetch ~324ms, in-place restore PUT
~71ms. Machine time is negligible at this state size; real RTO is dominated
by human steps (notice, decide, decrypt offsite copy, owner re-setup if
needed, reconcile post-snapshot orders) and unmeasured real-D1 latency.

### RPO / RTO — honest statement
- **RPO: up to ~24h** *if* the hourly cron trigger is live (daily snapshot
  when newest >24h) **and** an offsite export exists; in-D1 snapshots do
  not survive D1/account loss. Worst case = age of last manual
  snapshot/offsite export (unknown until owner routine runs). Anything
  after the snapshot is lost from state and must be reconciled manually.
- **RTO: UNVERIFIED on real D1.** Isolated drill restore itself is
  sub-second at ~0.78MB state, but no staging/real-D1 drill, no timed
  human procedure, no offsite-copy retrieval test. Do not quote an RTO to
  the client until a staging-D1 drill with the real offsite file is timed.
- There is still **no one-click restore endpoint**; restore = owner PUT
  per runbook §2.3. That path is now drill-proven in isolation.

## 2. Monitoring / alerting — audit + implemented

Before: `/api/health` only (always HTTP 200 even if DB down),
`console.error("api_error", path)`, no thresholds, no notification route,
scheduled snapshot failure silent-ish (unhandled rejection, no log/alert),
COD sweep failures swallowed.

Implemented in `backend/worker.js` (+ contract/runbook sync):
1. **Health detail:** `status:"ok"|"degraded"`, `checks:{db}`, HTTP **503**
   when DB check fails (uptime monitors alert on status alone);
   integrations now also report `ownerNotification` and
   `apiErrorTracking:"not_connected"` honestly. Public payload stays
   PII-free; detail is owner/manager-only (below).
2. **`GET /api/admin/monitoring`** (owner/manager, 403 otherwise):
   snapshot count/latest/age-hours, full-state bytes, login failures
   15m/60m, checks (orphan payments, negative credits, negative
   available/reserved stock, COD unverified expiring <24h, refund-pending
   count/oldest age, COD delivered-uncollected), thresholds, alerts.
   Counts/ages/bytes only — test asserts no email/phone in payload.
3. **Alert thresholds** (`ALERT_THRESHOLDS`): `backup_stale` warn >25h /
   critical >48h or no snapshot · `state_payload_large` warn >4MB /
   critical >5.5MB full state (early warning under 6MB PUT cap) ·
   `suspicious_login` warn ≥10 failures/15m / critical ≥30/60m ·
   `payment_mismatch` critical ≥1 (orphan payment or negative credit) ·
   `stock_inconsistency` critical ≥1 (negative available/reserved) ·
   `cod_unverified_expiring` warn ≥1 · `api_errors` and
   `owner_notification` reported `not_connected` until connected.
4. **Owner notification, connect-ready:** hourly `scheduled()` evaluates
   thresholds after the snapshot step; only if owner sets
   `ALERT_WEBHOOK_URL` (https Worker secret/var — deploy script preserves
   both plain vars and secrets) it POSTs active warn/critical alerts as
   `{service,generatedAt,alerts:[{code,severity,value,threshold}]}` —
   codes/counts only, no PII, same alert set at most once/hour (meta
   throttle). Non-https value = `partially_configured`, never sent.
   **Current status: `not_connected`** (no env set by this lane; connecting
   needs founder/owner choice of receiver).
5. **Structured error logging:** single JSON line, whitelisted fields only
   (`ts,level,event,method,path` as route pattern e.g.
   `/api/admin/snapshot/:id/export`, `status,code`). Never error messages,
   bodies, emails, phones, IPs, tokens, or record ids. Events:
   `api_error`, `suspicious_login` (login throttle 429),
   `snapshot_integrity_failed`, `state_too_large`, `cod_expiry_failed`,
   `backup_failed`, `scheduled_failed`, `alert_notify_failed`.
6. **Scheduled failure is loud:** COD sweep failure logs and continues
   (snapshot priority); snapshot/monitoring failure logs
   `backup_failed`/`scheduled_failed`, notifies webhook if connected,
   and rethrows so the cron run is marked failed.

Tests: 13 new `laneB-mon` checks in `backend/local_harness.mjs` — health
shape/503, monitoring role gate + codes/thresholds + no-PII, suspicious-
login firing, payment/stock fault injection → critical → clear after
removal, webhook send-once + throttle + no-PII, connected/
partially_configured honesty, structured-log JSON without snapshot id.
**Full harness: 167 pass / 0 fail** at final run (includes other lanes'
concurrent additions); drill 32/32. No core/admin UI changes.

Docs synced: `backend/API_CONTRACT.md` (health, monitoring endpoint,
scheduled/webhook/logging), `RUNBOOK_2026-12-10.md` §2.3 drill status,
new §2.4 monitoring, §4.1/§7 limits.

## 3. Remaining (not done by this lane)
- **Deploy** of worker changes — parent single deployer, founder approval.
  After deploy verify: health shape, monitoring as owner, next scheduled
  run, snapshot freshness.
- **Connect owner notification:** founder/owner picks receiver (e.g.
  webhook-to-phone service) and sets `ALERT_WEBHOOK_URL` secret; until
  then alerts are visible only via monitoring endpoint/logs.
- **External uptime + API-error tracking:** point a monitor (founder-
  approved tool/account, free tier first) at `/api/health` + storefront
  home; alert on 503/5xx. Currently `not_connected`.
- **Real-D1 restore drill** on staging with a real offsite export, timed,
  incl. owner re-setup + post-snapshot reconciliation — required before
  quoting RTO. Offsite export routine itself (runbook §2.2) still depends
  on owner execution.
- Cron trigger liveness on the deployed Worker remains to be confirmed at
  deploy time (RPO depends on it); monitoring `backup_stale` will surface
  it within ~25h either way once deployed.
- Payment-gateway mismatch alerting beyond orphan/negative checks needs a
  connected gateway + reconciliation feed (gateway `not_connected`).

Coverage: local code + isolated drill + harness only. NOT covered: live
site/API/D1, Cloudflare cron/logs, real webhook receiver, real devices.
