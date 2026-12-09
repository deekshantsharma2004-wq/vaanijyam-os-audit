# Vaanijyam Backend/API Security + Robustness Audit — 2026-12-09

Scope: `~/workspace/vaanijyam-build/backend/` (worker.js 611 lines, schema.sql, contract, tests),
injected `copy/admin/core.js`, admin/storefront clients. Read-only audit: no edits, no deploy,
no live writes. Live probes were GET health/status/catalogue, unauthenticated admin GETs (401),
and CORS preflights only. `api.test.mjs` was NOT run (it creates real orders on production);
`local_harness.mjs` (in-memory SQLite, offline) was run: **30/30 PASS**. Extra adversarial
PoCs were run against the same local harness pattern in /tmp — results marked **[PoC]**.
Prior checker veto fixes (poison events, staff price/audit-wipe/order-total tamper, viewer
finance stripping) were re-verified and hold; they are in Verified-OK, not re-reported.

## ⚠️ TIME-SENSITIVE: live owner account is unclaimed right now

Live `GET /api/health` and `/api/auth/status` at 2026-12-09 ~15:14 IST both return
`setupRequired:true`. Until the founder claims it, **anyone on the internet can become owner**
(HIGH-1). This is the single most urgent item in this report.

---

## HIGH

### HIGH-1 · First-run setup is open to the whole internet, and advertises itself
- Evidence: `worker.js:248` (status), `:588` (health leaks `setupRequired`), `:250-262` (setup:
  only guard is `userCount===0`; no setup secret, no rate limit). Admin URL is linked from the
  storefront footer, API base is in public JS.
- Scenario: attacker polls `/api/health`, sees `setupRequired:true`, POSTs `/api/auth/setup`
  with own email/password → full owner: all customer PII, finance, create more logins
  (including another owner, `worker.js:298` ROLES includes `owner`), reset-demo. Founder is
  then locked out (setup 409s forever; no recovery endpoint exists).
- Mitigating factor: the INSERT is atomic (`...WHERE (SELECT COUNT(*) FROM users)=0`, `:257`),
  so two racers can't both win — but the first racer wins permanently.
- Fix (do both): (1) **Operational, today:** founder claims owner immediately with a strong
  unique password. (2) Code: require a one-time `SETUP_TOKEN` Worker secret (constant-time
  compare) for `/api/auth/setup`, rate-limit it, and drop `setupRequired` from `/api/health`.

### HIGH-2 · Whole-state PUT gives every non-viewer role near-total write; audit log is forgeable and unattributed
- Evidence: `worker.js:445-451` PROTECTED lists are the only server-side role limits on
  `PUT /api/admin/state`. Staff/warehouse/sales/support/marketer can freely rewrite/delete
  orders, customers, leads, chats, returns, reviews, campaigns, issues, shipments,
  `sitePages`/`siteBanners`, vendors, `purchaseOrders`, events, `backupLog`. Manager can
  additionally rewrite products/prices, credits, payments, expenses. Non-owners must preserve
  the audit/ledger *prefix* (`:513-518`) but may **append arbitrary audit entries with any
  actor name**; the server adds no audit entry of its own on PUT (contract promises one) and
  never stamps actor/IP/time server-side — `currentActor` is set (`:529`) but unused by save.
- **[PoC]** As staff: deleted a lead, changed an order's `customerPhone`, renamed a site page
  to "HACKED BY STAFF", appended a forged audit entry `actor:"Owner", action:"fake_approval"`
  — PUT returned 200, all four persisted.
- Scenario: a disgruntled/compromised staff login silently deletes leads/customers, edits
  order phone/address (COD diversion), and plants audit entries blaming the owner. There is
  no trustworthy record of who did it.
- Fix: move mutations to per-action endpoints with per-role authorisation, or at minimum:
  server-stamp audit entries (actor from session, server timestamp, changed-collection diff)
  and reject client-appended audit rows whose actor ≠ session user; add orders/customers/
  leads/sitePages/siteBanners/purchaseOrders/events to role-appropriate protected sets;
  forbid record deletion except owner/manager (tombstone instead).

### HIGH-3 · Viewer/warehouse PII masking is bypassed via orders (and chats/notes)
- Evidence: `filterStateForRole` (`worker.js:462-474`) masks `customers.phone/email/address/pin`
  and `leads.phone` for warehouse/viewer, but orders carry `customerName`, `customerPhone`,
  `deliveryAddress/City/Pin`, `note` (set at `:363-365`) and are returned unmasked; chats,
  customerNotes, issues, returns are also unmasked. Finance stripping (payments/expenses/
  credits = []) is real, but order totals/creditApplied still expose revenue.
- **[PoC]** Viewer GET state: customers masked, yet order PII returned in full
  (phone + address + name of a real-shaped order).
- Scenario: the "safe" read-only viewer account given to an outsider/accountant leaks every
  customer's phone and home address.
- Fix: mask/strip PII fields on orders, chats, notes, issues for warehouse/viewer (and
  consider sales/support/marketer minimisation); add a regression test asserting no phone/
  address pattern anywhere in the filtered payload.

### HIGH-4 · Oversell: orders don't reserve stock; all state writes are non-atomic read-modify-write
- Evidence: `core.js:234-300` `createOrder` checks `balances().available` but writes **no
  ledger reservation** — reservation happens only on admin "confirm" (`core.js:349-368`).
  `handleOrder` (`worker.js:341-368`) loads state, mutates, saves, bumps version with no
  transaction/CAS. Same pattern for admin PUT (version check `:498` then long multi-batch
  `saveState` `:158-199`; `bumpVersion` `:200-204` is itself read-modify-write), store-credit
  redemption (state PUT), and idempotency (check `:319`, insert at end `:370`).
- **[PoC]** Product with stock 3: two sequential orders of qty 3 both returned 201
  (VN-1035, VN-1036) — 6 units sold against 3, no concurrency needed. Catalogue stock does
  not decrease on order, so the storefront keeps selling.
- Scenario: launch-day demand or one fake-order spammer (HIGH/MED-2) creates unlimited
  unfulfillable COD orders; confirm-time then fails for real customers. Concurrent PUTs with
  the same version can both pass the 409 check and clobber each other (lost update, credit
  double-spend); concurrent same-key orders can both create before either inserts the key.
- Fix: reserve stock in the ledger at order creation (release on cancel/expire unpaid COD
  after N hours); make version bump a CAS (`UPDATE meta SET value=value+1 WHERE key=? AND
  value=?`, check changes=1) and reject on mismatch; claim the idempotency key *before*
  creating the order (insert placeholder, unique constraint arbitrates); ideally wrap
  order+ledger+customer in one D1 batch.

### HIGH-5 · Normal admin saves silently delete fresh analytics events
- Evidence: events deliberately don't bump `stateVersion` (`worker.js:427-431`), but admin
  PUT runs full `saveState`, and `syncCollection` **deletes any row absent from the incoming
  list** (`:153`). An admin who loaded state before new events arrived deletes them on save —
  with no 409, because the version never changed. Owner PUT also writes back a stale
  `seq.event`, causing future EVT-id reuse (`ON CONFLICT DO NOTHING` then drops new events);
  non-owner PUT after events can 403 on "counters cannot go backwards" (`:521-524`).
- **[PoC]** Events 2307 → +1 event (2308, version unchanged) → admin PUT of pre-event state
  → 200, events back to 2307; the new event is gone.
- Fix: exclude `events` (and other append-only/server-owned collections) from admin PUT
  sync entirely — server restores them like STRIPPED collections (`:503`), or make
  syncCollection never delete for append-only tables. Same review for `backupLog`.

---

## MED

### MED-1 · No account lifecycle: cannot revoke users, sessions, or change passwords
No list/disable/delete user, role-change, password-change/reset, or session-revoke endpoint
(`handleAuth` `:246-310`); `authUser` checks only expiry (7 days, `:223-236`). A leaked staff
password/token is valid for 7 days and the only remedy is direct D1 surgery. Owner can also
mint additional **owner** accounts (`:298`). Fix: owner-only user admin (disable, role,
force password reset, revoke all sessions), forbid creating `owner` via API or require
re-auth; purge expired sessions.

### MED-2 · Public order/lead abuse: no phone verification; customer record overwrite by phone number
`handleOrder` trusts any 10-digit phone: an order with a victim's number **overwrites their
stored name/city/address/PIN/email** (`worker.js:351-354`) and attaches the order to them.
COD needs no payment/OTP, rate limit is 30/hr/IP (`:326`) with a check-then-insert race
(`rateLimit` `:90-98`) and no CAPTCHA — distributed fake orders are effectively unlimited,
polluting CRM and (once HIGH-4 is fixed naively) locking stock. Leads: 30/hr/IP, phone not
format-validated (`core.js:1486+` accepts name-only), no dedupe enforcement. Fix: never
overwrite existing customer fields from an unauthenticated order (store delivery details on
the order only — already done); add OTP or at least a confirmation step before treating COD
as real; CAPTCHA/Turnstile on orders+leads; atomic rate limiting (single INSERT…SELECT or
CF rate-limit binding).

### MED-3 · Login throttling is per-IP only and racy; no per-account protection
`worker.js:268-271`: 10 failures/15 min **per IP**, counted before insert — parallel attempts
all pass the check; IP rotation defeats it entirely; no account lockout/backoff/CAPTCHA.
PBKDF2-600k per attempt (incl. unknown users, `:278`) is a CPU cost an attacker can force.
Failures are also never cleared on success (self-DoS on shared NAT). Fix: per-account +
per-IP counters with exponential backoff, atomic increment, Turnstile after N failures.

### MED-4 · Token + full PII state in browser storage; missing security headers
Token in `sessionStorage` (`admin.js:231`) and the **entire workspace state (all PII/finance)
cached in `localStorage`** (`admin.js:245-246`), not cleared on logout (`clearSession`
`:238-243`) — next user of a shared device can read it. Live headers: Pages sends only
`nosniff` + `referrer-policy` (no CSP, HSTS, frame-ancestors/X-Frame-Options — admin is
frameable/clickjackable; no `_headers` file in `copy/`); Worker JSON has no
`Cache-Control: no-store` (authenticated state/login responses), no `X-Content-Type-Options`.
Any single XSS miss = token theft, and `esc()` discipline (311 call sites) is the only wall.
Fix: `_headers` with CSP/HSTS/frame-ancestors for Pages (stricter for /admin/), `no-store`
on all API responses, clear cached state on logout/401, consider not caching state at all.

### MED-5 · Analytics poisoning + unbounded growth everywhere
Events: 600 req/hr/IP × 50 = 30k events/hr/IP (`worker.js:399-435`); type/product/purchase
validation is good (Verified-OK), but `source/category/sessionId/searchTerm` are free text,
`results` integer is unbounded, and there is no retention. `rate_limits`, `login_attempts`
(email+IP PII), `sessions`, `idempotency_keys` (no expiry; replay returns order id/total to
anyone presenting the key — keys are UUIDs, so risk is low but keys never die) all grow
forever; no indexes on `login_attempts(at,ip)` / `rate_limits(kind,ip,at)` (schema.sql).
Every request also does full-table loads (`loadState` sequential per collection; catalogue
loads products+ledger uncached on every storefront hit; events scan all purchase events).
Fix: retention jobs, indexes, cap event fields to allowlists, cache catalogue (ETag/short
TTL), expire idempotency keys after 7-30 days.

### MED-6 · Non-transactional saves can tear state; body cap is read-then-check
`saveState` writes ~30 collections in sequential batches (`worker.js:158-199`) — a failure
midway leaves orders saved but audit/ledger not, with version unbumped. `readBody` (`:83-89`)
reads the whole body into memory before the 3MB check (no Content-Length precheck), and the
same 3MB cap applies to admin state PUT — as orders/events grow, legitimate saves will start
413-ing and the admin bricks itself. Passwords have no max length (3MB password → PBKDF2
input). Fix: batch/atomic writes where D1 allows, Content-Length precheck, per-endpoint caps
(small for auth/events, larger+monitored for state), password max ~128.

### MED-7 · Backup/export/restore is theatre at the API layer
`GET /api/admin/export` (`worker.js:567-575`) returns only row **counts**. Real export is
client-side from state (admin.js backup view) — meaning any role holding state (incl. staff)
can exfiltrate it via the API regardless of the UI's "Owner or Manager only" warning, and
"restore/import" is just a state PUT subject to HIGH-2. No server-side backup, snapshot, or
restore endpoint; recovery depends entirely on D1 platform Time Travel (unverified here).
Fix: owner-only server export (full JSON, audit-logged), scheduled D1 export to R2, tested
restore drill; document Time Travel window.

### MED-8 · Offline/409 client behaviour loses work and over-promises
On 409 the admin discards local changes and reloads (`admin.js:287-292`, toast only — the
user's edit is gone). On network failure it toasts "will retry" (`:304`) but sets no retry
timer — retry happens only on the next manual edit. Role-rejection also reloads, discarding
unrelated unsaved edits in the same debounce window. Fix: real retry with backoff, preserve
and diff local changes on 409, honest copy.

---

## LOW

- **LOW-1** CORS allows `http://localhost/127.0.0.1` any port in production (`worker.js:70`).
  Bearer (not cookie) auth limits impact; still remove for prod. Live preflight verified:
  evil origin gets `ACAO: https://vaanijyam.pages.dev` (blocked), good origin echoed.
- **LOW-2** Password policy: ≥10 chars only, no breach/common-password check (`:255,302`).
- **LOW-3** GET side effects: catalogue/state GET can seed the DB (`ensureSeed` `:205-215`,
  concurrent first-hits can double-seed/clobber) and state GET bumps version at IST midnight
  (`:482-486`), causing spurious admin 409s; any authenticated role's GET can trigger it.
- **LOW-4** Error/log hygiene: 500s are generic (good) but `console.error` logs raw
  `e.message` (`:607`) which can embed record data; malformed JSON types (`null` body)
  throw TypeError → 500 instead of 400. Core 422 messages echo product/order ids (minor).
- **LOW-5** `login_attempts` stores email+IP indefinitely (PII retention); events store
  search terms (PII-filtered, capped — acceptable) with no retention policy.
- **LOW-6** Setup/users 409 reveals account existence (users endpoint is owner-only; setup
  only pre-claim — negligible once HIGH-1 is fixed).
- **LOW-7** Catalogue exposes exact per-size stock counts publicly (`:594-599`) — competitor
  intelligence; consider banding (in/low/out). Also no cache headers → every page load hits
  D1 via Worker.

---

## Verified OK (checked, holds — incl. prior veto fixes)

- **Password hashing:** PBKDF2-HMAC-SHA256, 600,000 iterations, 16-byte random salt, 256-bit
  output (`worker.js:57-62,238-243`) — meets OWASP guidance. Timing-equalised unknown-user
  path + `timingSafeEqual` (`:273-279`); generic login error.
- **Session tokens:** 192-bit random, stored only as SHA-256 hash, 7-day expiry, logout
  deletes server-side (`:223-236,289-293`).
- **Setup race (double-owner):** atomic conditional INSERT (`:257`); second setup 409s
  (harness PASS). The exposure is the unclaimed window (HIGH-1), not the race.
- **SQL injection:** every value bound via `?` placeholders; dynamic table/column names come
  only from internal constants (`COLLECTIONS`, cols extractors) — no user input reaches SQL
  text. No string-built WHERE/orderBy from requests.
- **Price/stock tamper (public):** server re-prices from DB via Core, client `price/total`
  ignored (harness: order with `total:1` charged real ₹995); hidden products unorderable;
  qty positive-int, ≤100/line, aggregated, stock-checked at creation; prepaid honestly 422.
- **Idempotency:** body-hash stored; same key + different body → 409 (`:319-325`); replay
  returns original order. (Race/expiry caveats: HIGH-4/MED-5.)
- **Role guards that exist:** viewer PUT 403; staff cannot change products/settings/staff/
  automations/templates/flows; finance collections stripped on GET **and restored server-side
  on PUT** so filtered clients can't delete them; audit/ledger prefix preservation; seq
  monotonic; order total = Σ items enforced; `validateState` referential checks strong
  (unique ids, FK existence, status enums, credit balance bounds). Harness PASS on all.
- **Analytics poison (prior veto):** unknown types dropped, fake productId dropped,
  `purchase` requires a real Website order and dedupes, path query-string stripped,
  search-term PII filter. Harness PASS. (Volume/free-text caveats: MED-5.)
- **CORS:** exact-origin allowlist, no credentials, `Vary: Origin`; live preflight from evil
  origin not reflected. Unauthenticated `/api/admin/state` and `/api/admin/export` → 401 live.
- **XSS:** admin `esc()` escapes &<>"' and is used consistently incl. audit text, search,
  charts; storefront rich-text escapes per line; checkout escapes name. No unescaped
  user-field interpolation found in spot checks (href/src constructions escaped or static).
  Residual risk is absence of CSP (MED-4), not a found sink.
- **Errors:** generic 500, no stack traces to client; body size cap exists (MED-6 caveat);
  JSON content-type enforced by parse.
- **Secrets:** none in backend code/repo files scanned; deploy script uses the Cloudflare
  connector surrogate, token never read into code. No PII in URLs (API is path-only; events
  strip query strings).
- **Reset-demo:** owner-only + `confirm:"RESET"`, preserves non-demo records and real
  ledger/audit (`:537-566`) — reasonable, though subject to HIGH-2's audit-trust limits.
- **Live catalogue:** 154 products, fields limited to id/slug/name/category/price/sizes —
  no cost/PII leakage.

## Method / limits
Code review of worker.js + core.js paths above; local harness 30/30; local PoCs for HIGH-2/3/4/5;
live GET/preflight probes only (health `setupRequired:true`, catalogue 154, admin 401s, CORS,
headers). Not tested live (by instruction): order/lead creation, login throttling, setup claim.
D1 Time Travel/backup posture and Cloudflare account settings were out of scope/unverified.
