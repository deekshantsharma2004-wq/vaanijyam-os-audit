# Vaanijyam — Production Readiness Assessment
Date: 2026-12-10 (IST) · Audit/docs only. No production edits, no deploy, no live test data, no credentials used, no invented details or scores.

Sources read: `DEEP_AUDIT_PARALLEL_2026-12-09.md` (4 lanes + checker), `P0_FIX_CHECKER_VERDICT_2026-12-09.md` (narrow VETO), `CLIENT_ASKS_P0_2026-12-09.md`, code in `~/workspace/vaanijyam-build/copy/` + `backend/` (current local state, re-grepped 2026-12-10), veto-fix screenshots/measurements on disk. Local tests re-run by this assessor 2026-12-10: `core.test.js` **86/86 PASS**, `admin-css-coverage.test.js` **233 emitted / 241 defined / 0 missing**, `backend/local_harness.mjs` **107 pass / 0 fail** (sqlite mock D1 — real D1 NOT covered). Live site, live D1, real iPhone Safari, Cloudflare plan/settings: **NOT verified in this assessment** — anything about them below is labelled Reported or UNVERIFIED.

## Verdict (one line)
**NOT production-ready for full client handover / real volume.** The P0 fix round materially closed the finance, atomicity (locally), and dashboard-CSS defects, and the two checker-veto residuals appear fixed in local code — but there is no independent sign-off on the veto fix, no evidence the fixed build is deployed, client-policy data (measurements, delivery) is still missing, external integrations are all not connected, and backup-restore/monitoring/performance are unproven. A **controlled, COD-only, low-volume pilot** is defensible only after the must-fix list in §6 (items 1–6) is closed with evidence.

Note on gates A–H: the mandate's exact gate definitions were not in the supplied files; gates below are this assessor's mapping of the mandate phases. If ChatGPT's master mandate defines A–H differently, re-map — the evidence per gate stands either way.

---

## 1. What exists / implemented / tested / unverified / incomplete / missing

### Exists & implemented (verified in code)
- **Storefront:** 17 HTML pages (home, shop, category, product, cart, checkout, account, wishlist, collections, story, letters, size-guide, contact, policy, privacy, terms, 404), 154 products in `data/products.json`, 660 product WebP images, filters/sort/search/Quick Buy (per deep-audit lane-ui census), CSP meta + canonical/OG on pages, robots disallows `/admin/`, sitemap 151 URLs.
- **Admin OS:** 26 modules / 7 groups (`admin.js` 4,369 lines), `core.js` 5,207 lines deterministic business logic: guarded order/shipment/return/COD transitions, stock reservation ledger at order creation, store credit, NDR/RTO, priority list, segments, funnel, reorder suggestions, automations (eligibility + would-send logs), deterministic Copilot, assignment/`myQueue`/`slaStatus` core functions (added post-audit; core-tested).
- **Backend:** Cloudflare Worker (`worker.js` 1,701 lines) + D1 schema (JSON-blob rows + extracted columns/indexes, `schema.sql` 62 lines): auth (8 roles), public orders/leads/events, admin whole-workspace state GET/PUT with CAS + write lock + diff authorisation for low roles, PII masking for warehouse/viewer, idempotency keys with canonical body hash, Turnstile connect-ready (enforced only if secret set), COD reservation TTL sweep, owner-only snapshots (keep 10, sha256), pre-reset snapshot, `scheduled()` cron handler (daily snapshot + COD expiry — fires only if cron trigger configured), `/api/health`.
- **Honesty labelling:** sample/demo badges, NOT CONNECTED integration labels, prepaid rejected server-side (422) until a gateway exists, finance `profit: null`, `complete: false`.

### Tested (evidence on disk / re-run)
- Core logic: 86 checks PASS incl. P0-1 refund-neutral, P0-2 credit-redemption-neutral, P0-3 credit capped at cash paid, P0-4 gross≠collected/profit incomplete, P0-5 single COD-pending definition, assignment/SLA, labelling regression ("gross order value is never labelled Revenue in admin.js"), Copilot refusals/role masking, purgeDemo preservation.
- CSS class coverage: 0 missing (was ~59–63 undefined at deep audit).
- Backend harness: 107 pass incl. fault-injection (mid-batch throw → no duplicate order, claim `unknown`, lease reconcile), CAS tamper abort, per-phone COD cap, 48h TTL, snapshot owner-only, GET caps (events 5000/audit 3000 + truncation flag), oversize PUT 413.
- Veto-fix screenshots + `measurements.json` on disk: phone 393/360 + laptop 1440, no h-overflow, stat labels not truncated, "Order value (7D)" labelling. **No independent checker verdict file for the veto fix exists in the supplied sources** — screenshots are builder evidence, not sign-off.

### Unverified (claimed/reported, not proven here)
- That the current local build is what is deployed live; live rendering after 2026-12-09 18:02; real iPhone Safari behaviour; owner account claimed (Reported by founder 2026-12-09; not live-verified); Cloudflare plan (Free vs Paid — decides whether whole-workspace PUT exceeds D1 per-invocation query limits); cron trigger actually configured (TTL sweep + daily snapshot depend on it); Turnstile secret/widget deployed (health honestly reports `not_connected` until then); real D1 batch-size limits under large diffs; Pages response headers in production.

### Incomplete (implemented partially)
- Whole-workspace sync: mitigated (caps, history preservation, 413, diff batch) **not eliminated** — `loadState` + whole-state PUT remain; 6MB cap can still brick saves as append-only history grows.
- Assignment/SLA: core functions + tests exist; admin UI wiring is thin (1 grep hit in `admin.js` vs 23 in `core.js`) — no proven My Queue daily workflow, no escalation ladder.
- COD verification: still one boolean (`codVerified`) + ship/collect guards; no confirmation desk (attempts, outcomes, retry times, risk score).
- Finance: cash-basis contribution only; no revenue/COGS/profit model, no period parameter, no GST/tax/discount/shipping fields on orders.
- Integrations page: hardcoded status array, not state-driven; stage semantics inconsistent ("Data flowing (7 of 9)" vs "Connected — live").
- Audit log: actor restamped server-side, but action/detail content still client-authored; owner/manager whole-state tamper remains (checker probe: fabricated credit balance 999999 accepted by `validateState`).

### Missing (not present)
- Garment measurements (154 products size-codes only); delivery charge/timeline/COD zones; PIN checker checks nothing (format only, then "shared on request").
- Bulk fulfilment / pick list / pack sheet / label & invoice print (grep: no bulk path).
- Any connected external provider: payment, WhatsApp Business, courier, Meta, GA4, Search Console, Google Ads, Email, provider webhooks — all **Not connected**; no webhook route, no outbox/dead-letter tables.
- Monitoring/alerting (no Sentry/uptime/alert wiring in code), support runbooks, day-close/handover, restore-from-snapshot rehearsal (snapshot create/list/download exist; no restore endpoint found in worker — restore is manual), GST invoice generation, customer order-tracking page.
- 21/154 products have no photo (bathrobe/kids) and are unorderable yet listed in shop grid.

---

## 2. Coverage register — 20 mandate phases
Status key: **Audited** = evidence read/measured · **Partial** = some evidence, gaps named · **Not** = no evidence gathered · **Blocked** = cannot assess without client/founder/live access.

| # | Phase | Coverage | Finding summary |
|---|---|---|---|
| 1 | Discovery | Partial | Client/business facts largely unknown: no client discussion yet (per memory/context), volumes/RTO rates unknown, delivery/exchange policy unconfirmed. Catalogue facts verified (154 products, 660 photos). Discovery cannot close until client asks (§7) answered. |
| 2 | Business process | Audited (code) | Order→confirm→pack→ship→deliver, COD verify-before-ship, collect-after-deliver, shortfall reason, NDR 3-attempt cap→RTO→restock, 7-day exchange to store credit — all guarded in core. Weak: no assignment workflow in UI, no bulk, no day-close, COD desk missing. |
| 3 | Finance accuracy | Audited | Formulas documented §3. P0 money bugs fixed + regression-tested locally. Still cash-snapshot, not accounting: no COGS/profit/period/GST. |
| 4 | Staff ops / role matrix | Audited | §4. 8 roles, server-enforced. Manager near-owner; PII masking only warehouse/viewer. |
| 5 | UX / WCAG | Partial | Code/screenshot audit only; no WCAG conformance test, no screen-reader/keyboard test, no real iPhone. Positives: 44px targets, focus-visible, reduced-motion, aria attributes present (37 in admin.js; 16–33/page storefront), contrast measured ≥4.5:1 on sampled pairs (lane-ui). Defects: PDP/home phone fold, admin density, duplicate page titles, paragraph walls. WCAG level: **UNVERIFIED — do not claim AA.** |
| 6 | OWASP + threat model | Partial | §5. Code-level review done (lane-backend + re-grep). No pen test, no live header check, no dependency scan evidence. |
| 7 | Integration register | Audited | §5 table. 4 first-party syncs claimed live (Reported, not live-verified); 11 external rows Not connected (8 real providers). |
| 8 | Automation / Copilot eval | Partial | Deterministic keyword Copilot, role-gated, PII refusal, sample disclosure, evidence links; known routing defects (period ignored in finance answers, refund routing inconsistency, empty segment text). Automations evaluate eligibility + would-send logs only — nothing sends. No eval set / accuracy measurement exists. |
| 9 | Performance | Partial | Only measured numbers in §5; everything else UNVERIFIED. No Lighthouse run in evidence. |
| 10 | Monitoring / alerting | Audited (absence) | `/api/health` exists (db check, Turnstile/payment status). No alerting, no error tracking, no uptime monitor in code. Plan in §5. |
| 11 | Backup / DR | Partial | Snapshots implemented (owner-only, keep 10, sha, pre-reset, scheduled-if-cron). No restore endpoint/rehearsal, no off-site copy, RPO/RTO unproven (§5). |
| 12 | Demo data safety | Audited | `demo:true` flags, SAMPLE badges, purgeDemo with reference closure preserves real records (tested, incl. zero sample money after purge). Residual: manager/owner PUT can flip demo flag on a real record → later reset deletes it; demo staff logins survive purge. |
| 13 | SEO | Audited (code) | Sitemap 151 URLs incl. 133 product URLs serving one JS shell with generic title/meta/OG; per-product meta only after JS fetch of ~1MB JSON. Only index has static JSON-LD. Product SEO / WhatsApp share previews: **not working as-is** for non-JS crawlers. |
| 14 | Support runbooks | Not (absent) | No runbook found in code/research supplied. First-run, daily-ops, incident runbooks all missing. |
| 15 | Legal / commercial flags | Partial (flag only) | §5. Policy/privacy/terms pages exist; GSTIN/legal entity/support email unconfirmed (client ask). No legal review evidence. Nothing invented here. |
| 16 | Failure / chaos testing | Partial | Harness fault-injection PASS (mid-save throw, CAS tamper, TTL, caps). No true concurrency test on real D1 (parallel orders for last unit, parallel PUT, lock expiry under load), no large-state perf test, `api.test.mjs` targets production (guarded by ALLOW_LIVE_TEST; must never run casually). |
| 17 | Launch gates A–H | Audited | §6 gate table. |
| 18 | Controlled launch plan | Proposed | §6. Plan only — not executed, needs founder haan. |
| 19 | Incident process | Proposed | §6. No process exists today; draft provided. |
| 20 | Risk / must-fix / defer / confirmations | Audited | §6–§7. |

---

## 3. Finance accuracy — metric formulas as implemented (`core.js` `financeSummary`, ~L1330–1470)
```
grossOrderValue        = Σ order.total for non-cancelled orders        [demand only]
deliveredOrderValue    = Σ order.total for delivered orders
cashCollected          = Σ payments(Prepaid, paid) + Σ payments(COD, collected)
refundsPending         = Σ payments(status=refund_pending)
refundsPaid            = Σ payments(status=refunded)
cashRetained           = cashCollected − refundsPaid − refundsPending
storeCreditOutstanding = Σ creditBalanceOf(credits)        [liability]
storeCreditRedeemed    = Σ creditRedeemedOf(credits)
expensesTotal          = Σ expenses.amount                 [all-time, free-text category]
contribution           = cashRetained − expensesTotal
                         − storeCreditOutstanding − storeCreditRedeemed   [NOT profit]
profit                 = null, profitStatus = "incomplete — per-order product cost,
                         fees and period matching are not recorded"
complete               = false (always)
missingCosts           = ["Product cost","Ad spend"] not present as expense categories
codPendingRows         = COD orders, shipped|delivered, paymentStatus ∉ {collected,cancelled},
                         amount = max(0, total − creditApplied)
codPendingCourier      = Σ codPendingRows.amount  [= codInTransit (shipped)
                         + codDeliveredUncollected (delivered); aging 0-2/3-7/8-14/15+/unknown]
vendorPayableTotal     = Σ max(0, payable per vendor)  [not in contribution]
codShortfallTotal      = Σ order.codShortfall
```
Verified properties (tests + checker probes): refund payout is contribution-neutral; credit redemption creates no contribution; return credit capped at cash actually paid (shortfall/credit-paid cases); unpaid COD never in collected; single COD-pending definition reconciles finance ↔ remittance view even with missing shipment row.
Known limits: all-time only (no period), order total = items only (no shipping/GST/discount fields), purchase payments not in contribution (double-count risk if "Product cost" also logged as expense), `productCost` = last PO line incl. drafts, always `sample:true`, margin guard vs hard-coded 30% demo floor, no courier-fee/remittance/UTR reconciliation, credit never expires (`expiresAt` null, owner policy pending), whole-order returns only (no partial/item-level).

## 4. Staff ops / role matrix (server-enforced, `worker.js`)
Roles: `owner, manager, staff, warehouse, sales, support, marketer, viewer`.
- **Owner:** unrestricted incl. user management, snapshots, reset, export. Audit/ledger rewrite possible via whole-state PUT → audit not tamper-evident against owner credential.
- **Manager:** near-owner; protected collection = `staff` only (can edit prices/payments/expenses/credits/settings/PII, export full state).
- **Staff / Sales:** finance collections (expenses/payments/credits), settings, staff, products, automations, templates, flows, site content, vendors/POs, backup log, campaigns, content posts protected; field-level allowlists (`FIELD_ALLOW`) + order/payment move tables for low roles.
- **Support:** as staff/sales + orders/shipments/returns/ledger protected.
- **Warehouse:** as above + customers/leads/chats/reviews/issues protected; PII masked/scrubbed in GET payload; manual stock adjustment up to 100,000 units with self-authored note (dual control absent).
- **Marketer:** finance + orders/shipments/returns/ledger/vendors/POs protected, **but full customer/order PII in payload** (masking only warehouse/viewer) — excessive exposure.
- **Viewer:** read-only + PII masked; still sees order totals/creditApplied (revenue) though finance stripped.
Auth: PBKDF2 100k iterations (below current OWASP 600k guidance for PBKDF2-HMAC-SHA256), password ≥10 chars length-only, no MFA, no forced change for owner-created passwords, 7-day bearer token in `sessionStorage`, login throttle can be used to lock owner out, setup endpoint has no setup token (safe only while ≥1 user exists). Sessions revoked on logout/disable/role-change; hashed tokens; timing-equalised unknown-user login.

## 5. Security, integrations, performance, monitoring, backup, SEO, legal

### OWASP / threat model (code-level; no pen test)
Good: bound SQL parameters everywhere (dynamic identifiers only from internal constants), server re-pricing, hidden/no-photo products unorderable, qty caps, exact-origin CORS, security headers on API JSON (no-store/CSP/HSTS), body-size caps, generic 500s, events poison guards (type allowlist, purchase requires real order + dedupe, search-term PII filter), idempotency claim-before-create.
Threats & residual risk:
1. **Fake COD stock-lock** (public, no OTP): mitigated locally by per-phone cap (4th unverified COD/phone blocked in harness), 48h reservation TTL, Turnstile connect-ready — but Turnstile **not connected** until secret+widget deployed; IP rotation still possible. Severity: HIGH until Turnstile live.
2. **Whole-state tamper** by manager/owner (incl. audit/ledger/credit fabrication) — insider/credential-compromise blast radius = entire workspace. HIGH.
3. **PII over-exposure** to staff/sales/support/marketer via whole-state GET. MEDIUM-HIGH.
4. **Torn state / duplicate order** on mid-save failure — fixed locally (atomic batch + claim-unknown + reconcile), **unproven on real D1**. MEDIUM until staging proof.
5. **Session theft via XSS** (token in sessionStorage, 7-day, no idle timeout/MFA). MEDIUM.
6. **Admin bricking** at 6MB payload / D1 query limits (plan unknown). MEDIUM-HIGH for availability.
7. **Setup-window takeover** if users table ever emptied (no setup token). LOW probability, HIGH impact.
8. **Events endpoint starving write lock** (lane-backend P1-8; re-check status in current code before launch — not re-verified line-by-line here). MEDIUM.
9. **Catalogue exposes exact per-size stock ≤1000** — competitor-visible inventory. LOW.

### Integration register (honest statuses, `admin.js:2379–2463` + worker routes)
| Integration | Status | Evidence |
|---|---|---|
| Catalogue/storefront sync | Claimed Connected — live | Hardcoded row; live state UNVERIFIED here |
| Website orders sync | Claimed Connected — live | Same |
| Website leads sync | Claimed Connected — live | Same |
| Website analytics (server events) | Claimed Connected — live | Same |
| Payment gateway | **Not connected** | Prepaid 422 server-side; health `paymentGateway:"not_connected"` |
| WhatsApp Business | **Not connected** | Templates/flows are records only |
| Instagram / Facebook / Meta publishing | **Not connected** (3 rows, 1 real Meta integration) | Hardcoded rows |
| Courier / shipping | **Not connected** | Manual AWB/status only |
| GA4 / Search Console / Google Ads | **Not connected** | Hardcoded rows |
| Email | **Not connected** | Support email itself unconfirmed (client ask) |
| Provider webhooks | **Not connected / not built** | No webhook route, no outbox/DLQ tables in schema |
| Turnstile | Connect-ready, **not connected** until secret set | `worker.js:124–134`, health field |

### Performance — measured numbers only
Measured (lane-ui census + this assessment): `products.json` 1,001KB (~53KB gzip per lane-ui) fetched before render on home/shop/category/PDP; `categories.json` 28KB; 660 WebP images, median 43KB, p90 84KB (lane-ui); no `srcset`/width-height; render-blocking `api.js`+`store.js` in head, no defer; shop renders 48 cards initially. Admin: whole-workspace payload, 6MB save cap, GET caps events 5000/audit 3000.
**UNVERIFIED:** Lighthouse scores, LCP/CLS/INP, TTFB, API latency, D1 query counts on live plan, behaviour at 1k/10k orders. No performance claim may be made until measured on the deployed build.

### Monitoring / alerting — current + plan
Current: `/api/health` only; `console.error("api_error", path)`; priority list surfaces export-overdue/payment exceptions in-app. No external monitor/alert.
Plan (proposed, not implemented): uptime check on `/api/health` + storefront home (1–5 min) alerting founder phone; alert on health `db:false`, Turnstile/payment status change, snapshot age >48h, state payload >4MB (early warning under 6MB cap), 5xx rate, COD-unverified queue age; weekly digest of exceptions. Tool choice + accounts need founder approval (free tier first).

### Backup / DR — RPO/RTO + restore-test status
Implemented: owner-only snapshot create/list/download (keep latest 10, sha256, bytes, state_version), mandatory pre-reset snapshot, `scheduled()` daily snapshot **if cron configured (UNVERIFIED)**, manual export.
Not implemented/proven: restore endpoint (download only — restore procedure manual/undocumented), off-site copy (snapshots live in same D1), restore rehearsal (**never tested — status: NOT DONE**).
Therefore: **RPO = UNVERIFIED** (best case ~24h if cron runs; worst case = last manual snapshot/export, unknown). **RTO = UNVERIFIED** (no timed restore). Do not quote RPO/RTO to client until a restore drill on staging is timed.

### SEO
As §2 phase 13. Fix = pre-render product/category HTML (title/meta/OG=product photo/Product JSON-LD) + catalogue payload split. Until then product pages share generic title "Product — Vaanijyam, Jaipur" for non-JS crawlers and WhatsApp previews.

### Legal / commercial flags (flag only — no invented details, not legal advice)
- GSTIN / legal entity name: unconfirmed (client ask #3). No GST invoice generation in OS.
- Support email: published domain undeliverable per client-asks file; correct email unconfirmed.
- Delivery charge/timeline/COD zones unpublished → checkout total excludes delivery; consumer-law/pricing-transparency review needed once policy set.
- Exchange policy published as 7-day store-credit; credit validity/expiry unconfirmed (`expiresAt` null) — liability + consumer terms need owner decision.
- Privacy/terms pages exist; consent model for WhatsApp/marketing exists in records; no evidence of legal review, cookie/consent banner assessment, or DPDP review. Flag for qualified review before scale.
- Commercial: no client discussion/pricing/approach decided yet (per context); nothing in this assessment sets price or terms.

---

## 6. Launch gates A–H, risk register, must-fix, can-defer, controlled launch, incident process

### Gate table
| Gate | Scope | Verdict | Evidence |
|---|---|---|---|
| A | Storefront commerce (browse→COD order) | **FAIL** | Works in code, but no measurements, no delivery charge/timeline, fake-function PIN checker, 21 no-photo products listed, PDP/home phone fold defects. Client data missing. |
| B | Admin operations (daily staff use) | **FAIL** | Dashboard CSS fixed + class test PASS locally; but no COD desk, no bulk/pick/pack/print, assignment UI thin, no runbook, veto-fix independent sign-off absent, deployed build unverified. |
| C | Finance accuracy | **PASS (narrow)** | P0 formulas fixed, 86/86 core tests, checker probes neutral. Narrow = cash-contribution only; profit/COGS/GST absent and honestly labelled. Revenue labelling fixed locally (regression test), pending independent re-check. |
| D | Security & privacy | **FAIL** | Turnstile not connected, manager/owner tamper, PII over-exposure, auth hardening gaps, real-D1 atomicity unproven, plan unknown. |
| E | Integrations | **BLOCKED** | All external providers Not connected; payment/WhatsApp/courier need owner accounts + approvals. Honest labelling PASS, capability absent. |
| F | Performance / SEO / accessibility | **FAIL** | No measured Lighthouse/WCAG evidence; product SEO shell problem; 1MB catalogue payload. |
| G | Backup / monitoring / support | **FAIL** | Snapshots exist; restore never rehearsed, RPO/RTO unverified, no alerting, no runbooks. |
| H | Legal / client data / launch ops | **BLOCKED** | Client asks unanswered (measurements, delivery, email/GSTIN, Rhea stock, 21 photos); no client discussion; launch decisions pending founder. |

**Overall: NOT production-ready.** 1 narrow PASS, 5 FAIL, 2 BLOCKED.

### Launch-risk register (top risks)
| Risk | Impact | Likelihood driver | Mitigation owner |
|---|---|---|---|
| Fake COD orders lock stock | Lost sales, ops chaos | No Turnstile/OTP live | Founder (secret/widget) + builder |
| Deployed build ≠ fixed local build | Client sees old defects | No deploy evidence in sources | Founder haan + deploy + verify |
| Client data never arrives (measurements/delivery) | Conversion + trust damage | No client discussion yet | Founder/client |
| Whole-state save bricks at scale/plan limit | Admin unusable | 6MB cap, D1 plan unknown | Founder (plan confirm) + builder |
| Insider/compromised manager-owner account rewrites money/audit | Financial loss, no tamper evidence | Whole-state PUT design | Builder (append-only audit) |
| Data loss with untested restore | Business records gone | Same-D1 snapshots, no drill | Builder + founder |
| Sample + real data mixed at go-live | Wrong numbers/decisions | Purge step skipped | Runbook + owner checklist |
| Festival volume breaks manual ops | Bypass OS → records diverge | No bulk/COD desk | Builder (post-pilot) |

### Must-fix before launch (any client-facing go-live)
1. Independent checker sign-off on veto fix (revenue labelling + phone truncation) — builder screenshots alone do not close a VETO.
2. Deploy fixed build (founder haan) + live verification: dashboard renders, finance labels, health endpoint, owner login — own-eyes laptop + phone.
3. Confirm Cloudflare plan + state payload size; if Free plan, resolve D1 query-limit exposure before real orders.
4. Turnstile secret + widget live (health shows connected) **or** explicit founder-accepted COD-only pilot with per-phone cap + TTL + daily fake-order review; confirm cron trigger configured (TTL + daily snapshot actually fire).
5. Client asks answered or explicitly waived in writing by founder for pilot scope: delivery charge/timeline (or honest pilot wording), measurements, support email, Rhea stock artefact, 21 photos / hide no-photo products from grids.
6. Sample-data purge + first snapshot + export before first real order, per written first-run checklist; verify zero sample money after purge.
7. Restore drill on staging (snapshot → restore → verify counts/money) with timed RTO; document procedure.
8. Basic monitoring: uptime/health alert to founder phone; snapshot-age and payload-size checks.
9. Remove/replace fake-function PIN checker (real serviceability data or published policy line).
10. Manager restrictions + PII masking matrix at minimum for marketer/support before any non-owner staff login is issued.

### Can-defer (post-pilot, with honest labelling retained)
Bulk/pick/pack/print; COD confirmation desk (pilot: manual call log discipline); assignment UI/My Queue polish + escalation; day-close/handover; NDR war-room; remittance reconciliation import; festival mode; Copilot action drafts; true RFM/cohorts; demand-based reorder; pre-render SEO + payload split (defer only if pilot is WhatsApp-led and SEO not promised); payment gateway/WhatsApp/courier connections (each its own approval + webhook infra first); GST invoicing (needs GSTIN + CA-confirmed rates); WCAG formal audit (defer claim, not fixes).

### Controlled launch plan (proposed — needs founder haan at each gate)
- **Stage 0 (pre-pilot):** must-fix 1–8 closed with evidence; staging restore drill; runbook v1 written.
- **Stage 1 (pilot):** COD-only, owner + max 1–2 staff logins, capped catalogue (hide no-photo), daily owner review of orders/COD queue/finance labels, daily snapshot check, fake-order sweep. Success criteria defined before start (e.g. N real orders end-to-end without record divergence) — numbers to be set by founder, not invented here.
- **Stage 2 (expand):** add staff roles only after PII/manager fixes; connect courier or WhatsApp one at a time with webhook/outbox infra; re-audit finance after first remittance cycle.
- **Stage 3 (full):** payment gateway only with signed webhooks + reconciliation; SEO pre-render before any SEO promise; festival readiness (bulk + COD desk) before sale events.
- Rollback at each stage: snapshot restore procedure (Stage-0 drill), storefront static fallback + WhatsApp ordering, pause-ads/promotion flag manual.

### Incident process (proposed — none exists today)
1. Detect: health alert / owner report / priority-list exception. 2. Triage: money/stock/PII impact? If yes, freeze affected flow (messaging kill-switch exists; order intake pause procedure to be defined). 3. Contain: disable compromised login (revokes sessions), snapshot current state before any fix. 4. Recover: restore last good snapshot or compensating entries only — never edit history. 5. Communicate: founder first, client/customers only on founder-approved wording. 6. Post-incident: audit-log review, root cause + regression test, update runbook. Named roles (owner/manager/tech) to be assigned by founder.

---

## 7. Cannot-verify + confirmations needed
**Cannot verify from supplied sources/code:** live deployed build identity; live site rendering; real iPhone Safari; Cloudflare plan/limits/cron/Turnstile secret; owner-account claim state live; actual order volume/RTO/COD rates; client policies; legal compliance; performance metrics; restore success; staff readiness.
**Client confirmations needed:** garment measurements per product/size; delivery charge + timeline + COD zones/PINs; correct support email; GSTIN/legal entity; Rhea product real stock; 21 bathrobe/kids photos; store-credit validity period; exchange/return policy final wording.
**Founder confirmations needed:** deploy haan for fixed build; Cloudflare plan; Turnstile setup; cron trigger; pilot scope/caps/success criteria; staff login issuance + roles; monitoring tool/account; pricing/approach for client discussion; gate definitions A–H if mandate differs from §6 mapping.

## Coverage statement
Covered: supplied audit/verdict/client-ask files in full, current local code re-grep (finance, roles, integrations, routes, schema, SEO/robots/sitemap, demo flags), local test re-runs, veto-fix measurements. NOT covered: live site/API/D1, real devices, Cloudflare account, client/founder interviews, legal review, pen test, Lighthouse/WCAG tooling, deployed-build identity. No scores invented; PASS/FAIL/BLOCKED only where evidence cited.
