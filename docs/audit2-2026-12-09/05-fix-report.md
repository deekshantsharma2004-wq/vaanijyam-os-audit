# Vaanijyam Audit Round 2 — Fix Report (2026-12-09)

Integrator/fixer+deployer round. Deployed live: Worker `vaanijyam-api` then Pages
`vaanijyam` (production deployment c4427b13.vaanijyam.pages.dev; two extra Pages
redeploys in the same round for header/meta-CSP and Rhea wording fixes).
Coverage statement: everything below marked FIXED was code-fixed and covered by
the test/live evidence listed; NOT covered / not claimed: real iPhone Safari,
logged-in live admin (owner still unclaimed — see blocker), live write tests
(no test orders/leads were created on live D1 in this round).

## URGENT FOUNDER STEP (blocker)
- Live owner account is STILL UNCLAIMED (`/api/auth/status` → `setupRequired:true`
  at final check 2026-12-09 ~15:38 IST). First person to complete setup becomes
  owner. Mitigations shipped: health no longer advertises it, setup rate-limited
  (10/hour/IP), password ≥10. No setup token was set (founder does not have one)
  and no owner account was created by the agent. Founder must claim it himself.

## Storefront (01)
- HIGH canonical/OG/sitemap/robots → FIXED: all point to current deployed host
  `https://vaanijyam.pages.dev` with clean URLs (old vaanijyam.in blog links kept
  only where they are the real external blog). Domain decision still pending —
  repoint when founder/client decides launch domain.
- HIGH soft-404 → FIXED: branded `404.html`; live unknown page and missing asset
  return 404 (verified).
- HIGH checkout total → FIXED: "Items total" + "Delivery: Confirmed on WhatsApp
  or phone" + note that delivery charge/timeline are not included and are
  confirmed before dispatch. Delivery policy itself NOT FIXED — needs owner.
- MED price/stock static → FIXED: shop/category and PDP refresh price/stock from
  `/api/catalogue` (static fallback); cart refresh also pulls stock and drops
  needs-confirmation lines. Rhea (stock artefact 101110) shows
  needs-confirmation/WhatsApp, not orderable (verified in live catalogue:
  stock null, needsConfirmation true, all sizes).
- MED JS-only SEO / no JSON-LD → PARTIAL: Product JSON-LD injected on PDP;
  canonical/meta updated to clean host. Pre-render/edge SEO NOT FIXED (defer to
  domain decision).
- MED performance → PARTIAL: shop grid render cap 48 + Show more; API catalogue
  cached 60s. Responsive images/srcset and products.json slimming NOT FIXED
  (no image variants exist; risky without asset pipeline).
- MED analytics privacy → FIXED: privacy page discloses analytics events,
  session id + 30-min rotation, source/medium/device, search coarsening
  (≤3 plain words, digits/email dropped client+server), retention honestly
  stated as still being confirmed by the store (not invented).
- MED phone search/sort hidden → FIXED: sticky phone toolbar with search+sort
  visible (own-eyes screenshot shop-phone393).
- MED .html 308 links → FIXED: internal links clean/extensionless.
- MED no delivery/returns specifics/account/tracking → NOT FIXED: needs
  owner-confirmed policy; nothing invented.
- LOWs: tap-target padding on prose links, subcat fade, checkout idempotency
  fingerprint now includes phone, lead idempotency key support, literal NUL in
  store.js replaced with `\u0000`, announcement smaller on phone → FIXED.
  Hero tile mapping/spellings → NOT FIXED (client creative, needs owner).
  Home-card wishlist/from-price → NOT FIXED this round (safe deferral).

## Admin (02)
- HIGH role UI filtering → FIXED: sidebar/search/modules filtered by real login
  role intersected with preview; `staff` role defined in core; export gated
  owner/manager, import owner-only; finance stripped server-side for other roles
  (no misleading zeros); Site Content actor = real session role.
- HIGH demo reset wording → FIXED: reset truly purges samples via
  `Core.purgeDemo`, preserving real records/settings/price edits/reservations/
  ledger/audit (reference closure); UI relabelled "Remove sample data", typed
  RESET confirm, blocked while sync dirty.
- HIGH view-as preview → FIXED: read-only, mutators disabled, never persists
  attribution/audit actor.
- MED exact-list counts → FIXED: Action cards land on exact filtered lists
  (unread inbox, open tasks, leads needing action, open support, reviews to
  moderate, purchases action/payable/overdue); nav click resets stale filters.
- MED sync status/retry/toast → FIXED: sync pill visible on phone, retry
  backoff 5s→60s, toast says "Syncing…" until server ack, 409 offers download
  of unsaved local copy.
- MED settings fake effect → FIXED: banner states WhatsApp/address/hours/email
  are internal, do not publish automatically.
- MED sample labelling → FIXED (gaps found): socials performance Sample badge,
  customer/product dropdown sample + awaiting-photo labels, seed audit demo-flagged.
- MED consent/destructive confirms → FIXED: marketing vs WhatsApp consent
  separated; cancel order, COD collect (amount+shortfall reason), refund record,
  stock adjustment reason required.
- MED Ctrl+K coverage → FIXED: search covers campaigns/chats/feedback/payments/
  expenses/audit, opens + highlights target row.
- MED pagination → PARTIAL: orders + leads paginated (25/page); other long
  lists not paginated this round.
- MED sidebar sizing → FIXED: nav targets ≥36px laptop.
- MED empty states → FIXED for published reviews/team; others partial.
- MED inbox send wording → FIXED: "Save reply (not sent — channel not connected)".
- MED finance/purchases coherence → FIXED: vendor payables (received value),
  purchase payments, COD shortfall, refunds pending count/ageing in Finance.
- MED audit taxonomy → FIXED: payments/returns areas split, zero-count hidden.
- MED integrations hardcoded → PARTIAL: status wording honest; nav badge count
  still static (noted, low risk).
- MED import preview → FIXED: counts, sample-record warning, export-first,
  owner-only, blocked while dirty.
- Login account management UI → FIXED: owner loads accounts, disable/enable,
  sign-out-everywhere, reset password; own change-password form.
- LOW awaiting-photo in order dropdown → FIXED (labelled); task overdue/
  assignee → FIXED display; waitlist UI, banner approval gate → NOT FIXED.

## Backend/security (03)
- HIGH setup window → PARTIAL (by design): health no longer advertises,
  rate-limited; full closure needs founder to claim owner (blocker above).
- HIGH whole-state PUT → FIXED as far as architecture allows: role-protected
  collections, deletion guard for non-owners, audit/ledger prefix preservation,
  server restamps appended audit actor from session + appends own state_saved
  audit, seq never goes backwards, validateState enforced. Per-action API
  rewrite NOT FIXED (architecture decision for founder).
- HIGH PII masking bypass → FIXED: warehouse/viewer masking covers customers,
  leads, orders (name/phone/address/city/pin/note), chats, notes, issues,
  returns; masked PUT restores server PII instead of wiping.
- HIGH oversell → FIXED: stock reserved at order creation (ledger reservation),
  write lock + version CAS, idempotency claimed atomically before creation.
- HIGH admin save deleting events → FIXED: server events always preserved on PUT
  (regression test).
- MED account lifecycle → FIXED: list/disable/enable/revoke/reset/set-role
  (owner-only, cannot disable self/last owner), change-password revokes other
  sessions, disabled users cannot log in, sessions checked for disabled/expiry.
- MED public order/lead abuse → PARTIAL: rate limits, atomic idempotency,
  existing customer not overwritten by unauthenticated order, phone validation.
  CAPTCHA/Turnstile/OTP NOT FIXED (needs founder connection/keys).
- MED login throttle → FIXED: per IP-or-email since last success, 15-min window.
- MED token/PII storage + headers → FIXED/PARTIAL: workspace PII no longer
  cached in localStorage, cleared on logout; Worker sends CSP/HSTS/frame/
  nosniff/no-store. Pages `_headers` and `_worker.js` are NOT applied by this
  direct-upload deploy route (verified live; both attempted and removed), so
  storefront CSP/referrer shipped as meta tags; HSTS/frame/cache headers on
  Pages remain NOT FIXED until deploy route changes (wrangler/git) — asset
  cache headers therefore also not live.
- MED analytics poisoning/growth → PARTIAL: allowlists, clamps, coarsened
  search, retention cleanup of rate-limit/login/session rows; event volume
  still unbounded by design (owner retention decision pending).
- MED non-transactional saves/body cap → FIXED: write lock, CAS, per-endpoint
  body caps, non-object JSON rejected.
- MED backup/export theatre → PARTIAL: export returns full server state
  (owner/manager) with audit; offsite backup / D1 Time Travel verification
  NOT FIXED (needs founder account decision).
- LOW localhost CORS removed, password policy ≥10, error logs no raw message,
  catalogue anomaly stock hidden + 60s cache → FIXED. Exact normal stock counts
  still exposed (needed for storefront sync) — noted.

## Data/ops (04)
- HIGH unclaimed owner/no recovery → PARTIAL: recovery via owner reset-password/
  disable now exists once claimed; claim itself is founder step (blocker).
- HIGH sync data loss → FIXED: atomic CAS, write lock, events preserved,
  seq/idempotency races closed.
- HIGH demo-reset opposite → FIXED (see Admin).
- HIGH RTO double-dip → FIXED: RTO terminal (order cancelled), deliver/COD
  collect blocked for ndr/rto/cancelled shipments, prepaid RTO → refund pending
  for cash captured, store credit restored, NDR capped at 3 attempts.
- HIGH Rhea orderable → FIXED: needs-confirmation blocked in core, API,
  catalogue, shop, PDP, cart; client stock data itself unchanged (owner to
  confirm real stock).
- HIGH authorisation/validateState → FIXED: protected collections + deletion
  guard; validateState rejects fabricated payments, negative stock (ledger
  replay), duplicate approved returns, duplicate customer phone, total
  mismatch, credit imbalance, shipment/order inconsistency.
- HIGH credit/refund math → FIXED: credit restored on cancel/RTO, prepaid
  cancel refund = cash captured, `recordRefund` closes refund-pending.
- MED reserve-at-create, COD shortfall path, vendor payables from received
  value, purchase payment only on received/partial + payment records,
  duplicate-line over-receipt guard, rejected qty settles lines, refunds
  ageing display, lead conversion linkage/duplicate guard, consent seams
  (replyChat + automation eligibility), add_to_cart (already central, verified),
  order_placed productId, search results count, medium, session rotation,
  CSV formula-injection guard → FIXED.
- MED analytics funnel wiring → PARTIAL (events above; WhatsApp-click event
  not added). Scale ceiling, backup discipline → NOT FIXED (founder decisions).
- LOW credit expiry, COD verification evidence, issue SLA, seed inconsistencies,
  margin/reorder sample-grade, staff≠login users, onboarding, docs drift →
  PARTIAL: README updated (PBKDF2 600k, reset semantics, test counts);
  rest need owner policy/data.

## Files changed (main)
- copy/admin/core.js, core.test.js, admin.js, admin.css, admin/index.html
- backend/worker.js, schema.sql, local_harness.mjs, README.md
- copy/*.html (host/clean URLs/meta CSP), checkout.html, privacy.html,
  shop.html, category.html, 404.html (new), sitemap.xml, robots.txt
- copy/assets/js/api.js, store.js, category.js, product.js, checkout.js, site.js
- copy/assets/css/category.css, site.css

## Test evidence
- `node copy/admin/core.test.js` → All 70 checks passed (was 66; +4 audit2 regressions).
- `node backend/local_harness.mjs` → 42 pass, 0 fail (was 30).
- `node --check` on all changed JS → ok.
- No live write tests; no test orders/leads created on live D1 this round
  (pre-existing marked test records from earlier rounds untouched).

## Deploy verification (live, 2026-12-09 ~15:38 IST)
- GET /api/health 200, no setupRequired field. /api/auth/status setupRequired:true (preserved).
- Home /shop /admin/ /checkout /privacy /product?slug=rhea… → 200.
- Unknown page and missing asset → 404 with branded page.
- Unauthenticated /api/admin/state → 401.
- Catalogue 154 products; Rhea needsConfirmation:true, stock:null all sizes.
- Checkout shows "Items total"; privacy shows "Website Analytics";
  canonical https://vaanijyam.pages.dev/shop.

## Screenshots
`~/workspace/vaanijyam-research/audit2-2026-12-09/screenshots-fix/` — 14 PNGs,
laptop 1440 + phone 393: home, shop, product-rhea, checkout, 404,
admin-login-local, admin-action-centre-seed. Method honesty: headless Chromium
could not reach the live host through the egress proxy, so screenshots are the
identical deployed code served locally; admin module shot uses API interception
with local seed state (live owner unclaimed, account must not be created).
Own-eyes checked: shop-phone393 (search/sort toolbar visible), product-rhea-
phone393 (blocked, WhatsApp wording since fixed+redeployed), admin seed laptop,
checkout phone. Real iPhone Safari UNVERIFIED.

## Needs founder/client/domain/connection (not fixed)
1. Founder claims owner account (urgent blocker) + decides setup-token policy.
2. Delivery charge/timeline/policy; returns specifics beyond current 7-day
   store-credit line; Rhea real stock; 21 awaiting-photo product photos.
3. Launch domain decision (canonical currently vaanijyam.pages.dev).
4. Payment gateway / WhatsApp / Instagram / courier connections; CAPTCHA keys.
5. Offsite backup + retention periods (analytics/PII); Pages deploy route
   change for real response headers/cache; per-action API rewrite decision.
6. Real iPhone Safari check by founder.

## Veto-fix addendum (2026-12-09, checker V2/V3/V4 + MED)

Deployed live: Worker `vaanijyam-api` (bundle with updated core) + Pages
production deployment `278fd6da.vaanijyam.pages.dev`, one bunch via existing
helpers. Coverage: local core + harness regressions below and live GET
verification; NOT covered: real iPhone Safari, logged-in live admin (owner
still unclaimed, `setupRequired:true` preserved — V1 remains founder step),
live write tests (none created on live D1 in this round).

- V2 sample purge → FIXED: seed purchase orders PO-101…104 now carry
  `demo:true`; `purgeDemo` also recognises legacy already-seeded sample
  POs/vendors strictly by seed id + sample-vendor + `sampleCost` lines, so
  an unflagged live seed still purges completely while real records are
  preserved (reference closure unchanged). Live D1 checked read-first via
  D1 query API: users 0, only the 3 sample vendors and 4 sample POs exist
  in purchases/vendors and all already carry `demo:true` (column + JSON),
  so no live row update or deletion was needed; orders 36 (34 demo + 2
  pre-existing real/test). Regression: full-collection purge test on pure
  seed and legacy-unflagged seed — zero sample/demo residue in every
  collection, finance vendorPayableTotal and purchasePaymentsTotal both
  ₹0 (was ₹3,523 / ₹895), products/opening ledger preserved, purged state
  validates. Harness reset also asserts sample POs/vendors gone, real
  orders/customer kept.
- V3 viewer/warehouse PII → FIXED: customer/lead names and city blanked;
  lead message, chat text, customer notes, issue text, order/return notes,
  review/feedback text redacted outright for warehouse/viewer; remaining
  payload scrubbed whole-payload for known customer/lead names (full +
  parts), addresses, emails and handles (identifier-boundary matching so
  record ids are not mangled), plus phone masking for plain/+91/91/0,
  spaced (98123 45678), dashed and grouped formats; staff/vendor contact
  details masked; audit scrubbed with server-side prefix restore on
  warehouse save so masked saves never wipe PII. Regression: real-shaped
  order + lead (name, address in message, spaced phone, PIN) scanned
  across the entire viewer AND warehouse payload — zero leaks; warehouse
  masked save verified not to wipe order PII.
- V4 staff raw-PUT tamper → FIXED: server-side diff authorisation for
  staff/sales/support/warehouse/marketer — protected fields on existing
  records immutable (order customerName/customerPhone/delivery
  address/city/PIN/items/total, customer name/phone/address, lead phone,
  PO amountPaid/lines, etc.), deletions barred in every collection,
  order/payment/PO transitions restricted to the core state machine,
  timeline/chat/receiving history append-only, new records never
  demo-flagged and restricted by role (new orders must be new-status,
  catalogue-priced, stock-reserved), and every ledger append must match a
  validated transition in the same save (reservation/sale/release/return
  restock-quarantine/RTO restock/PO receiving) or a warehouse manual
  stock adjustment with reason note + matching audit entry bounded by
  available/quarantine stock. Regression: checker PoC suite (order phone/
  address/name, customer phone/name, fake ledger sale, task/customerNote/
  waitlist/lead deletion, warehouse raw adjustment_in 50) all 403 and
  never persisted; legitimate staff confirm→pack→verify/ship with sale
  ledger, add-task, and warehouse reasoned adjustment all accepted.
  Note: warehouse tampering with masked/protected fields is restored
  server-side (no-op) rather than 403, because its GET payload is masked;
  the tampered value never persists either way.
- MED validateState cross-record → FIXED: full shipment↔order status
  matrix (to-pack=confirmed, packed=packed, dispatched/in-transit/
  out-for-delivery/NDR/RTO-initiated=shipped, delivered=delivered,
  RTO-received/cancelled=cancelled), new order cannot have a shipment,
  shipment codAmount must equal order COD due, dispatched/delivered
  dates required, COD remitted only when collected, COD collected only
  when delivered, paid only for prepaid. Regression test covers 9 bad
  combinations incl. shipment delivered + order new.

Test evidence: `node copy/admin/core.test.js` → all 72 checks passed
(was 70); `node backend/local_harness.mjs` → 66 pass, 0 fail (was 42);
`node --check` worker + core ok.
Live verification: health 200 db:true; `/api/auth/status`
`setupRequired:true` (preserved, no owner created); home/shop/admin 200;
unauthenticated `/api/admin/state` 401; catalogue 154 products; live
`/admin/core.js` contains the legacy-purge rule and 4 demo-flagged seed
POs. No test artefacts left on live D1 by this round.
Still open (unchanged): V1 founder must claim owner before sharing admin
URL; Pages response headers, delivery policy, domain, connections,
CAPTCHA, backup, per-action API, real iPhone Safari as listed above.

## V3-residual addendum (2026-12-09, checker re-check narrow veto)

Deployed live: Worker `vaanijyam-api` + Pages production deployment
`cf5b54a3.vaanijyam.pages.dev`, one bunch via existing helpers
(`backend/deploy_backend.py`, `cf_pages_deploy.py`; Pages assets
unchanged, 0 missing). Coverage: local core + harness regressions and
live GET verification; NOT covered: real iPhone Safari, logged-in live
admin (owner still unclaimed, `setupRequired:true` preserved — V1
remains founder step), live write tests (none created on live D1).

- Root cause: `maskText`'s greedy digit-run regex absorbed the house
  number/PIN after a phone, the merged digits failed the 10-digit
  test, and the whole match leaked; PINs/phones were not literal PII
  needles in `collectPiiStrings`.
- Fix (`backend/worker.js` only; core unchanged): phone match bounded
  to optional +91/91/0 prefix + exactly 10 core digits (separators
  allowed between digits, match stops at the 10th digit, digit
  boundaries kept so ids/AWBs are not eaten), plus an immediately
  following 6-digit PIN is consumed with the phone even if unknown.
  `collectPiiStrings` now includes known phones (stored form + bare
  core, customers/leads/orders/staff/vendors), customer/order PINs,
  and address fragments (comma parts, house-number-stripped street)
  so "77 Rose Lane" cannot leak when the stored address is
  "12 Rose Lane". `scrubPii` removes known phone/PIN digit sequences
  literally (separator variants, optional prefix, no digit-boundary
  requirement, bounded to exactly those digits) before the generic
  pass. Audit detail, task/issue titles and ledger notes additionally
  mask any standalone 6-digit PIN-like number, known or not.
  Warehouse save-back now also restores the ledger prefix server-side
  (like audit), so stronger scrubbing cannot break a legitimate
  masked save or rewrite history.
- Non-blocking note closed safely: warehouse manual stock adjustment
  qty is now bounded server-side at 100000, mirroring core
  `adjustStock`'s own cap exactly — no legitimate UI flow can exceed
  it, so nothing breaks; raw-PUT `adjustment_in`/`receiving` above
  the cap is rejected.
- Regression (harness): owner-saved audit detail + task titles +
  issue title carrying known phone+house+PIN (checker PoC shape),
  known phone+PIN, unknown +91 phone+PIN, 0-prefixed grouped
  phone+PIN, unknown phone+house number, and known PIN alone —
  viewer AND warehouse whole-payload scans clean (no phone, PIN,
  name or street fragment); warehouse masked save accepted with
  owner audit/PII intact; warehouse `adjustment_in` qty 100001
  rejected 403.

Test evidence: `node copy/admin/core.test.js` → all 72 checks passed;
`node backend/local_harness.mjs` → 72 pass, 0 fail (was 66);
`node --check` worker + core ok.
Live verification: health 200; home 200; admin 200; unauthenticated
`/api/admin/state` 401; catalogue 154 products; `/api/auth/status`
`setupRequired:true` (preserved, no owner created, no test artefacts
on live D1).
Still open (unchanged): V1 founder must claim owner before sharing
admin URL; Pages response headers, delivery policy, domain,
connections, CAPTCHA, backup, per-action API, real iPhone Safari.
