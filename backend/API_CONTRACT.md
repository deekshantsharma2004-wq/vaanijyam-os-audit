# Vaanijyam Backend API Contract (synced to worker.js 2026-12-10, Lane 3)

Base: https://vaanijyam-api.vaanijyam.workers.dev
CORS: exact-origin allowlist only (no wildcard) —
https://vaanijyam.pages.dev (production) plus local dev origins
http://localhost:8000, http://127.0.0.1:8000, http://localhost:8080,
http://127.0.0.1:8080, http://localhost:5500, http://127.0.0.1:5500.
Any other origin is not echoed (it receives the production origin
header and the browser blocks it). Auth is Bearer-token, no cookies.
All bodies JSON unless noted. Errors: `{ok:false,error:"..."}` with proper status.
Unknown route/method: 404. Malformed JSON: 400. Oversize body: 413.
No PII in URLs. No secrets in code or responses (Turnstile site key is public).

## Public

- `GET /api/health` -> `{ok, service:"vaanijyam-api", status:"ok"|"degraded",
  db:bool, checks:{db:bool}, time, integrations:{turnstile:
  "not_connected"|"partially_configured"|"connected",
  paymentGateway:"not_connected", whatsapp:"not_connected",
  courier:"not_connected", ownerNotification:
  "not_connected"|"partially_configured"|"connected",
  apiErrorTracking:"not_connected"}}` (no setupRequired leak; HTTP 503 +
  `ok:false` when the DB check fails, so uptime monitors alert on status)
- `GET /api/config` -> `{ok:true, turnstile:{status, siteKey:string|null}}`
  Public storefront config; `siteKey` null until owner sets
  `TURNSTILE_SITE_KEY`. `partially_configured` = only one of site key /
  secret set. Cache: public, 60s.
- `GET /api/catalogue` -> `{ok:true, products:[{id,slug,name,category,price,
  orderable,photographyPending,sizes:[{size,price,stock,needsConfirmation}]}]}`
  Visible products only; prices/stock from DB; stock >1000 (needs-confirmation
  artefact) returns `stock:null, needsConfirmation:true`. Cache: public, 60s.
- `POST /api/orders` (`Idempotency-Key` header required, body ≤100 KB)
  body `{customer:{name,phone,email?,city,address,pin},
  items:[{productId|slug,size,qty}], paymentMethod:"COD", note?,
  turnstileToken?}`. Phone/PIN validated exactly as supplied (only
  +91/91/0 phone prefixes stripped; a 7-digit PIN is 422, never
  truncated). Server re-prices/re-validates stock from DB, reserves
  stock, creates/attaches customer by phone (never overwrites stored details).
  -> 201 `{ok:true, order:{id,total,status,paymentMethod:"COD",items}}`;
  idempotent replay -> 200 same body; same key + different body -> 409;
  in-flight claim -> 409 (retry reconciles, never duplicates).
  Limits: 30/hr/IP, 5/hr/phone, max 3 active unverified COD per phone.
  Unverified website COD carries `reservationExpiresAt` = +48h (auto-cancel +
  stock release on expiry). No-photo products: 422. Prepaid: 422
  "Online payment is not connected yet. Cash on Delivery is available."
  Turnstile: enforced only when `TURNSTILE_SECRET_KEY` is set; token from
  `turnstileToken` body field or `CF-Turnstile-Response` header; failure 422.
  Siteverify has a 5s deadline and fails closed on timeout, non-2xx,
  malformed JSON, `success !== true`, or a stale/unparseable
  `challenge_ts` (>5 min old) when present. Optional pinning, enforced
  only when configured by the owner: `TURNSTILE_EXPECTED_HOSTNAME`
  (comma-separated list; response `hostname` must match) and
  `TURNSTILE_EXPECTED_ACTION` (response `action` must match exactly —
  the storefront widget must then send the same `action`). Unset =
  no hostname/action enforcement.
- `POST /api/leads` (body ≤50 KB, `Idempotency-Key` optional but recommended)
  body `{name,phone,email?,source:"website"|"whatsapp"|"instagram"|"google"|
  "referral",message?,productId?,turnstileToken?}` -> 201 `{ok:true,lead:{id}}`;
  replay 200; key/body mismatch 409. Limits: 30/hr/IP, 10/hr/phone.
  Turnstile enforced as for orders.
- `POST /api/events` body `{events:[{type,path?,productId?,category?,query?,
  source?,medium?,device?,sessionId,orderId?,results?,seq?,eventId?,ts?}]}`
  max 50/batch.
  Accepted types (mapped server-side): page_view, product_view, category_view,
  search, add_to_cart, checkout_start, order_placed, whatsapp_click (+ raw
  session_start/view_item/view_item_list/begin_checkout/purchase).
  `purchase` requires a real website order id and dedupes. Search terms with
  digits/email are dropped. -> `{ok:true, accepted:n}` where `accepted` counts
  rows actually inserted (also on rate-limit: 600/hr/IP, accepted:0 —
  analytics never errors the storefront).
  Dedup (v2): key = hash of server-normalised content plus client identity
  (`eventId`/`clientEventId` validated ≤80 chars, unclamped safe-integer
  `seq`, and/or safe-integer `ts`). Exact replays are dropped; the same
  seq/eventId with different content, or a repeat with a new seq/ts/eventId,
  is a distinct event and is counted. Events with no identity dedupe on
  content + server date, so an identical no-identity event repeated the same
  day counts once — clients that need repeat counting must send
  seq/eventId/ts. Pre-v2 rows (legacy `session|type|clampedSeq` keys) still
  block exact replays. Events do not bump the admin state version.
- `POST /api/webhooks/{payment|whatsapp|courier}` -> 503
  `{ok:false, code:"integration_not_connected", provider,
  status:"not_connected"}`. Providers are NOT connected: payloads are
  never parsed/trusted/stored and no state changes. Unknown provider
  404, non-POST 405. The future contract (core.js, unit-tested with
  simulated payloads): HMAC-SHA256 hex signature over the raw body
  (`sha256=<hex>`), provider event id as idempotency key, monotonic
  duplicate/out-of-order decisions, amount must match order due,
  capped exponential retry (30s doubling, 1h cap, dead-letter after 8).
  Connecting a provider is a separate approved change wiring those
  decisions to core transitions — not a config-only switch.

## Auth

Password 10–128 chars, PBKDF2-SHA256 (100k, Workers cap), per-user salt.
Bearer token, stored SHA-256-hashed server-side, 7-day expiry.
Roles: owner, manager, staff, warehouse, sales, support, marketer, viewer.

Server-side permission matrix (worker.js `ROLE_PERMISSIONS` is the
authority; admin UI role definitions only control what is shown):

| Role | Finance | Customer PII in state | History | Export/snapshot | Monitoring | COD expiry | User admin/reset |
|---|---|---|---|---|---|---|---|
| owner | yes | unmasked | unmasked | yes | yes | yes | yes |
| manager | **no** | **masked** | masked | no | counts only | yes | no |
| staff/sales/support | no | unmasked (operational) | masked | no | no | no | no |
| warehouse/marketer/viewer | no | masked | no access | no | no | no | no |

Manager safe default (2026-12-10): finance collections are stripped,
revenue figures zeroed and customer PII masked server-side, and bulk
export/snapshots are owner-only. Whether manager should see
finance/PII is a **pending founder policy decision**; relaxing it
requires changing `ROLE_PERMISSIONS` and this contract together —
never the UI alone. Manager UI mirrors the safe default (no finance/
backup/staff/integrations modules, no export) and manager cannot delete
business records (products/tasks/content included) — deletion is owner-only.
Unknown roles are denied admin access outright.

- `GET /api/auth/status` -> `{ok:true, setupRequired:bool}`
- `POST /api/auth/setup` `{name,email,password}` — only when zero users
  (atomic; creates owner), rate-limited 10/hr/IP -> 201 `{ok:true,token,user}`;
  owner exists -> 409. (Owner account claimed 2026-12-09.)
- `POST /api/auth/login` `{email,password}` -> `{ok:true,token,user}`;
  generic 401; throttle is per IP+email pair (10 failures/15 min) plus a
  per-IP cap (30/15 min) -> 429 — distributed failures never lock the
  victim out from a fresh IP, a pair success clears its window, an
  established IP+email pair (successful sign-in from that IP within
  30 days) is exempt from the per-IP cap only (shared-NAT protection;
  pair cap still applies), and a disabled account with the correct
  password is recorded as a failure.
- `GET /api/auth/me` (Bearer) -> `{ok:true,user:{id,name,email,role}}`
- `POST /api/auth/logout` (Bearer) -> `{ok:true}` (revokes this session)
- `POST /api/auth/change-password` (Bearer) `{currentPassword,newPassword}`
  -> `{ok:true}`; revokes other sessions.
- `GET /api/auth/users` (owner) -> `{ok:true,users:[{id,email,name,role,
  disabled,created_at,last_login_at}]}`
- `POST /api/auth/users` (owner) `{name,email,password,role}` -> 201
  `{ok:true,user}`; role "owner" cannot be created (falls back to staff);
  duplicate email 409.
- `POST /api/auth/users/manage` (owner) `{id,action,...}` where action is
  `disable|enable|revoke-sessions|reset-password{newPassword}|set-role{role}`;
  self-disable/self-role-change and disabling the last active owner: 422.
  Disable/reset/set-role revoke the target's sessions.

## Admin (Bearer required; 401 without)

- `GET /api/admin/state` -> `{ok:true, state, version, user,
  sync:{truncated:{events|audit|ledger|automationRuns:{returned,total}}, caps,
  payloadBytesApprox}}`. Append-only history is capped for sync
  (events 5000 / audit 3000 / ledger 8000 / automationRuns 2000, payload budget ~5 MB; full history
  via `/api/admin/history`). Finance collections stripped for every
  non-owner role (manager included); manager/warehouse/marketer/viewer
  payloads are PII-masked + whole-payload scrubbed, and
  manager/marketer/viewer revenue figures (order totals, credit, COD
  amounts, item prices) are zeroed. Only the owner receives the full
  unmasked workspace. `state.today` advances to IST today.
- `PUT /api/admin/state` `{state, version}` (body ≤6 MB) ->
  `{ok:true, version:version+1, serverAudit, restampedAudit}`.
  Stale version -> 409 `{ok:false,error:"state_conflict",version:current}`.
  Oversize -> 413 `{ok:false,code:"state_too_large",error}` (no data changed).
  Viewer: 403 (read-only). Server-owned: events and backupLog never
  rewritten by a save — client backupLog appends/fabrications, rewrites
  and deletions are stripped to current server history for every role
  incl. owner (only server snapshot/export/cron flows write
  `verified:true, source:"server"` entries; legacy client-recorded
  entries are preserved and presented as unverified);
  capped audit/ledger slices are reconstructed (masked audit detail is
  aligned against the server-masked copy) so saves cannot delete history,
  and capped automationRuns slice mutations/appends merge with the
  truncated prefix restored — a capped slice that deletes or reorders
  runs is refused 403 rather than deleting the unseen prefix; seq
  counters never go backwards; appended audit entries are
  actor/date-restamped server-side; a `state_saved` audit row is appended.
  Money/approval guards (B1/B3/B5/B6/B10 + veto fixes F1–F10,
  2026-12-10): staff/sales/warehouse may record COD collection,
  prepaid capture and paid-order cancellation, and warehouse may
  decide returns (pending_inspection -> approved/rejected only;
  every other non-owner return-status move is 403) — the server
  replays the implied payment/refund/store-credit records from full
  finance state (finance itself stays stripped). Every non-owner
  role, manager included, is held to the core order/payment
  transition tables; the only non-owner paymentStatus changes are
  COD collect / prepaid capture / paid -> refund_pending (money
  roles) and cancelling an unpaid order (manager/money roles, with
  applied store credit restored server-side) — paid -> cancelled and
  every other payment move are owner-only, and validateState rejects
  a cancelled order whose cash paid has no matching refund record.
  Manager/support/marketer money transitions, refund payout, credit
  redemption, day-close and vendor payment are owner-only under the
  manager finance safe default. New orders/shipments/returns from
  any non-owner must start core-shaped (new/pending payment,
  catalogue prices, to-pack/packed, pending_inspection). Address
  fixes need logged evidence plus a non-blank address/city and valid
  6-digit PIN. Store settings/festival/COD threshold and Copilot
  draft decisions are owner-only for every non-owner (manager
  included; own saved views/reads/unapproved drafts only).
  Campaign/content/site approval, scheduling, publishing, campaign
  logging and automation switch-on are owner/manager decisions
  (policy pages owner-only), approver identity must be the session
  user, approvedBy/approvalDate change only in the approver
  transition (rescheduling approved records is owner/manager only),
  campaign audience/results are server-computed, content metrics
  owner-only, templates/flows are not marketer-writable. Consent
  changes need a recorded-consent evidence entry (appended audit +
  Admin-OS source + today's date; withdrawnDate is server-shaped:
  today on withdrawal, earlier date preserved, null while marketing
  is on). Review moderation is support/marketer/manager only; new
  chats cannot contain customer-authored messages and chat history
  is append-only for every non-owner. Ledger appends (manager
  included) must be explained by a validated transition or a manual
  adjustment with reason note + one consumed audit trace per entry
  naming its qty.
  Role guards: manager cannot change `staff` or finance collections,
  and masked finance/PII fields in a manager save are restored
  server-side (tamper = no-op, never a wipe); staff/sales/support/warehouse/
  marketer have protected collections + field-level diff authorisation +
  deletion bans (see worker.js PROTECTED/FIELD_ALLOW). Audit/ledger
  are append-only for EVERY role incl. owner: divergent rewrite
  403; restoring an older export retains current history (and current
  server-owned backupLog). Masked payloads never scrub `id`/`*Id`
  fields, and the generic phone/PIN masks use alphanumeric boundaries,
  so phone-like digit runs inside hex record ids survive verbatim.
  Demo-flag flips
  on existing records never take effect: 403 where the flip reaches the
  guard, and a 200 no-op where masked-role server restore reverts it
  first (e.g. a manager order flip on a field-allowlisted collection).
  Saves are one atomic D1 batch (diff + CAS/lock guard inside the batch).
- `POST /api/copilot` `{question}` (≤300 chars, 60/hr/IP) ->
  `{ok:true, intent, answer, source, period, evidence:[],
  llm:"not-connected", engine:"deterministic-records"}`.
  Deterministic answers from records only; PII extraction refused; role-gated.
  Manager Copilot runs on the manager-filtered state with a non-finance
  role, so it cannot leak revenue/PII or report masked zeros as real.
  Audit stores intent+role+time only, never the question text.
- `GET /api/admin/history?collection=audit|ledger|events|automationRuns|backupLog|messages&limit=1..500&offset=n[&conversationId=]`
  (owner/manager/staff/sales/support) -> `{ok:true, collection, records,
  total, limit, offset, hasMore}`. Bad collection: 422. Records are
  PII-masked for every role except owner (manager included; message text fully masked).
- `POST /api/admin/cod-expiry/run` (owner/manager) ->
  `{ok:true, expired:[orderId...]}`; idempotent (second run no-op).
- `POST /api/admin/snapshot` (owner) -> 201 `{ok:true, snapshot:{id,
  createdAt, createdBy, version, bytes, sha256, backupEntry}}`. Full-state
  snapshot in D1; newest 30 kept (daily cron: covers 7 daily + 4 weekly
  points in-DB; manual snapshots consume slots; offsite export is the
  durable weekly leg). A verified backupLog entry
  (`kind:"export", format:"snapshot", snapshotId, sha256`) is written in
  the same conditional batch, so it lands iff the snapshot lands; the
  scheduled daily snapshot does the same with actor `scheduled`.
- `GET /api/admin/snapshot` (owner) -> `{ok:true, snapshots:[{id,created_at,
  created_by,state_version,bytes,sha256}]}` (newest 30, no payload).
- `GET /api/admin/snapshot/:id` (owner) -> `{ok:true, snapshot:{exportedAt,
  version, state}}`; unknown id 404.
- `GET /api/admin/snapshot/:id/export` (owner; `:id` may be `latest`;
  30/hr/IP) -> raw stored snapshot bytes as file download
  `vaanijyam-snapshot-<id>.json` (`Content-Disposition: attachment`),
  headers `X-Snapshot-Id`, `X-Snapshot-Sha256`, `X-Snapshot-Created-At`.
  `sha256(file)` equals the listed sha256; integrity re-verified before
  serving, mismatch -> 500 (do not use). This is the offsite-copy route;
  procedure in `~/workspace/vaanijyam-research/RUNBOOK_2026-12-10.md`.
- `GET /api/admin/monitoring` (owner/manager) -> `{ok:true, monitoring:
  {generatedAt, stateVersion, fullStateBytes, snapshot:{count,latestAt,
  ageHours}, loginFailures:{last15m,last60m}, checks:{orphanPayments,
  negativeCredits, negativeAvailable, negativeReserved,
  codUnverifiedExpiringSoon, refundsPendingCount, oldestRefundAgeDays,
  codDeliveredUncollected}, thresholds, alerts:[{code,severity,status,
  value,threshold}], integrations}}` — counts/ages/bytes only, no PII.
  Alert codes: `backup_stale` (warn >25h, critical >48h/none),
  `state_payload_large` (warn >4MB, critical >5.5MB full state),
  `suspicious_login` (warn ≥10 failures/15m, critical ≥30/60m),
  `payment_mismatch` (orphan payment / negative credit, critical ≥1),
  `stock_inconsistency` (negative available/reserved, critical ≥1),
  `cod_unverified_expiring` (warn ≥1 expiring <24h), `api_errors` +
  `owner_notification` (honest `not_connected` until connected).
- `GET /api/admin/export` (owner only; manager and all other roles 403)
  -> `{ok:true, exportedAt,
  exportedBy, auditRecorded:bool, state}` — full current state (not counts);
  appends an `export_generated` audit row and a verified backupLog entry
  (`kind:"export", format:"json"`) atomically when the version allows
  (both reverted on conflict, `auditRecorded:false`).
- `POST /api/admin/reset-demo` (owner) `{confirm:"RESET"}` ->
  `{ok:true, version, snapshotId}`. Takes a pre-reset snapshot first (reset
  aborts if snapshot fails), removes demo/sample records, preserves real
  records/settings/price edits/ledger/audit and all login users.

## Scheduled (not HTTP)

`scheduled()` runs on the cron trigger set at deploy
(`deploy_backend.py`: hourly `0 * * * *`, mirrored in `backend/wrangler.toml`
`[triggers]`): expires unverified COD reservations past 48h, runs
retention cleanup (below), and takes a
snapshot when the newest is >24h old (daily snapshots, newest 30 kept).
Without the trigger it never fires; opportunistic sweeps (catalogue/order/
admin load) and manual snapshot/cod-expiry endpoints still work.
After the snapshot step it evaluates monitoring thresholds. If the owner
sets `ALERT_WEBHOOK_URL` (https Worker secret/var; preserved across
deploys), active warn/critical alerts are POSTed there as
`{service,generatedAt,alerts:[{code,severity,value,threshold}]}` — codes/
counts only, no PII, same alert set at most once/hour, 5s send deadline
(a hanging receiver logs `alert_notify_failed`, does not stamp the
throttle, and never hangs `scheduled()`). Unset = owner
notification `not_connected` (honest, no send). Snapshot/scheduled failure
logs structured `backup_failed`/`scheduled_failed`, notifies if connected,
and rethrows so the cron run is marked failed. Worker logs are structured
JSON (`{ts,level,event,method,path(route pattern),status,code}` —
whitelisted fields only, never messages/PII/secrets); external API-error
tracking is `not_connected` until a monitor watches `/api/health` + logs.

## Notes

- Demo seed records carry `demo:true`; real storefront records do not.
- `state.today` is IST; new real records use real dates.
- Idempotency keys: canonical-JSON body hash (turnstileToken excluded),
  claim-before-create, unknown-claim reconciliation by record id,
  30-day cleanup via scheduled retention.
- Retention cleanup (`cleanupRetention`): primary driver is the hourly
  `scheduled()` cron, independent of storefront traffic; accepted
  events batches also call it opportunistically. Windows:
  rate_limits 7 days, login_attempts 30 days, expired sessions
  immediately, idempotency keys 30 days. `rate_limits` is indexed
  `(kind, ip, at)` for limit checks and `(at)` for the age sweep
  (schema.sql + migration-safe `CREATE INDEX IF NOT EXISTS` in worker
  init). A cleanup failure logs `retention_failed` and retries on the
  next hourly run without blocking the daily snapshot.
