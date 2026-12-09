# Vaanijyam Lane C — P0-5 Monitoring, P0-6 Turnstile/COD, Scale Phase-0 (2026-12-10)

Scope honoured: local harness/mock D1 + synthetic data only, real records
untouched, no credentials, **no deploy, no repo push** (parent single deploy).
No new modules. Coverage: local code paths only — NOT live site/D1/cron, real
webhook receiver, real Turnstile, or phone rendering.

## P0-5 Monitoring — alert receiver connect-ready, failure-tested

Existing code verified (`worker.js` monitoringReport/notifyOwnerAlerts,
hourly `scheduled()`): thresholds evaluated, active warn/critical POSTed to
`ALERT_WEBHOOK_URL` (https only; non-https = `partially_configured`, never
sent), codes/counts only (no PII), same alert set throttled to 1/hour,
`owner_notification`/`api_errors` honestly `not_connected` until connected.

New synthetic-failure tests (mock receiver, harness `laneC` checks, all PASS):
- Receiver returns **500**, then **throws**: `scheduled()` survives both,
  throttle meta is **not** stamped on failure, so the next run retries
  (2 receiver hits), structured `alert_notify_failed` JSON logged, no PII.
- Receiver recovers: next run sends once (payload carries `suspicious_login`),
  repeat run throttled (3 hits total), throttle stamped only on success.

**Founder action still needed (blocker for "connected", not for code):**
choose a receiver that turns an HTTPS POST into a phone alert (e.g. a
webhook-to-WhatsApp/Telegram/email relay account), set its URL as Worker
secret/var `ALERT_WEBHOOK_URL` (https), then verify `/api/health`
`ownerNotification: "connected"` and one real alert delivery. Also still
open: external uptime/API-error monitor watching `/api/health` (503 on DB
down) + storefront — `apiErrorTracking` stays `not_connected` until then.

## P0-6 COD abuse — Turnstile verified, risk draft written

Existing connect-ready path verified + new mock tests (all PASS):
- Neither key set → `/api/config` + `/api/health` = `not_connected`, siteKey
  null (honest; orders rely on rate limits + COD TTL, see draft).
- Secret set + **bad token** (mock siteverify `success:false`) → 422, no order.
- Secret set + **siteverify unreachable** (fetch throws) → fail-closed 422,
  no order. (Pre-existing: no token 422; good token 201, claim not burned;
  secret-only/site-only = `partially_configured`; both = `connected`.)
- Leads enforce identically when secret set.

Draft written, **unsigned**: `COD_ABUSE_PILOT_RISK_ACCEPTANCE_DRAFT_2026-12-10.md`
(controls in place: 30/hr/IP, 5/hr/phone hashed, max 3 active unverified COD
per phone, 48h reservation expiry; residual distributed-fake-order risk;
pilot guardrails + kill-switch blanks; founder sign/haan line). Connecting
Turnstile needs founder Cloudflare keys (site key FIRST, then secret).

## Scale Phase-0 — caps/pagination extended where safe

Verified existing: sync caps events 5000/audit 3000/ledger 8000 + 5 MB budget
shrink (÷4 to 100 floor), history pagination ≤500 for audit/ledger/events,
PUT reconstruction so capped saves cannot delete history, 6 MB PUT cap → 413.

Extended this lane (safe = append-only or mutation-preserving):
- **`automationRuns` sync cap 2000** (joins budget shrink; honest
  `sync.truncated.automationRuns`) with mutation-preserving reconstruction
  (`reconstructCappedMutable`): truncated prefix restored, slice edits
  (queued→cancelled) and appends survive. Test: 2,100 runs → GET returns
  2,000 + flag; capped PUT preserves all 2,100 and the cancellation.
- **History pagination extended** to `automationRuns`, `backupLog`, and
  `messages` (derived table; optional exact `conversationId` filter so one
  thread pages alone). Message text fully masked for non-owner roles
  (manager test PASS); existing PII scrub unchanged.
- Deliberately NOT capped: orders/customers/leads/payments/shipments/chats
  (mutable aggregates; capping would silently drop records/edits in admin
  views and PUT reconstruction cannot preserve their edits) — Phase 1/2.

### Benchmark re-run (local mock, synthetic, same bench as BENCHMARK_SCALE_2026-12-10.md)

| Scale | Admin GET | PUT req / status | New COD order | Monitoring |
|---|---|---|---|---|
| 1,000 orders | 4,705,945 B / 187 ms | 4,705,636 B / 200, 443 ms | 118 ms | 129 ms |
| 2,000 orders | 5,423,223 B / 525 ms | 5,422,834 B / 200, 1,108 ms | 169 ms | 333 ms |
| 10,000 orders | 26,568,878 B / 5,300 ms | 26,568,485 B / **413** | 2,021 ms | 2,492 ms |

Vs previous run: 2k PUT payload 5,556,756 → 5,422,834 B (−134 KB) and 10k GET
27,343,690 → 26,568,878 B (−775 KB) from the automationRuns cap joining the
shrink loop; 1k unchanged (runs below cap). Brick conclusion unchanged:
admin saves hard-fail 413 between 2,000 and ~2,200 orders under base
assumptions. Durations are indicative (shared VM, parallel lanes running).
Note: events-50 POST returned 500 in this bench run from a parallel lane's
in-flight events-dedup change; final harness rerun is green (288/0), so
that path is fixed — events bench number should be re-measured by parent
if needed.

### Phase-1 domain-write plan + thresholds (from BENCHMARK_SCALE §7, confirmed)

| Trigger | Action |
|---|---|
| Payload >3.5 MB or >1,000 orders or events >50k | Phase 0 (done: caps above; remaining: events SQL-slice load, events retention/rollup, stock_balances table, indexed expired-COD query) |
| >1,500 orders or capped payload >4.5 MB or PUT p50 >500 ms local | **Phase 1 underway**: domain endpoints (order transition/payment/shipment, stock adjust, lead PATCH) loading one aggregate by id, per-record CAS + idempotency, order placement by phone/product indexes; full-state PUT shrinks to catalogue/settings only |
| **~2,000 orders** | **Hard deadline: domain writes live (brick ≈2,163)** |
| Full state >25 MB (~3.3k orders) | Snapshot redesign (streamed export, not 10× full-JSON rows) |
| ~5k / ~10k orders | Phase 2 paginated admin reads / Phase 3 retire full-state sync |

Phase-1 acceptance: order POST + transition p50 <100 ms local at 10k
synthetic, rows/statements flat vs scale, concurrency/replay chaos tests
pass, PUT payload no longer grows with orders for daily ops. Rollback:
additive endpoints + UI flag per action; PUT fallback until Phase 3.

## Files changed

- `backend/worker.js` — automationRuns cap + reconstructCappedMutable +
  history collections/messages filter/masking.
- `backend/local_harness.mjs` — 13 `laneC` checks (Turnstile fail paths,
  alert receiver failure/recovery, caps/history/masking).
- `backend/API_CONTRACT.md` — caps + history collections synced.
- Research: this report + `COD_ABUSE_PILOT_RISK_ACCEPTANCE_DRAFT_2026-12-10.md`.

## Tests

Final harness rerun: **288 pass / 0 fail** (includes parallel lanes' tests;
an earlier run showed 5 fails from a parallel lane's in-flight events-dedup
change + this lane's seq assertion, both since fixed). No deploy/push/
founder message by this lane.
