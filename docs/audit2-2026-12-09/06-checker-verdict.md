# Vaanijyam Audit Round 2 — Independent Checker Verdict (2026-12-09)

Checker did not build the fixes. Method: read 01–05; re-ran tests myself;
own adversarial local harness PoCs (in-memory D1 pattern, no live writes);
live GET/curl only (no live orders/leads/account creation, owner not claimed
or disturbed); headless Chromium tap-tests on local serve of deployed code
with all workers.dev calls stubbed, screenshots in `screenshots-checker/`
(24 PNG, laptop 1440 + phone 393, own-eyes viewed shop-phone, admin-phone,
drawer, finance, cart, quick-buy, home-phone). Real iPhone Safari UNVERIFIED.
Logged-in live admin UNVERIFIED (owner unclaimed).

## VERDICT: VETO — do not hand to client / do not call audit2 "fixed" yet

Most HIGH fixes are real (see table). Veto is for 4 items: one live blocker
and three claimed-fixed items that my PoCs show are incomplete. All are
fixable in code except the owner claim (founder step).

## Blocking defects (exact)

### V1 · HIGH/BLOCKER · Live owner account still unclaimed
Live `GET /api/auth/status` → `{"ok":true,"setupRequired":true}` at checker
time (~15:40 IST). Health no longer leaks it and setup is rate-limited
(verified live + code), but the first internet visitor to complete setup
still becomes owner. Fix report states this honestly. Required: founder
claims owner himself before admin URL is shared anywhere. Checker did not
claim/disturb it.

### V2 · HIGH · "Remove sample data" leaves sample purchases/vendors + sample money
Seed purchase orders carry **no `demo:true`** (4/4 non-demo in seed), so
`Core.purgeDemo` keeps all 4 sample POs (PO-101…104) and, via reference
closure, all 3 "Sample Vendor (demo)" vendors. PoC on seed state:
after purge orders/customers/events/staff = 0, but purchaseOrders = 4,
vendors = 3 sample, `financeSummary.vendorPayableTotal = ₹3,523`,
purchasePaymentsTotal ₹895 — sample money survives the go-live reset and
sits in Finance/Purchases totals. The fixer's purge test never asserted
PO/vendor sample removal. Required: stamp seed POs `demo:true` (and audit
every seed collection for missing demo flags), add purge test asserting
zero demo/sample residue in **every** collection + finance payables = 0 on
pure-seed purge. Note: live DB already seeded — code fix must also handle
existing unflagged sample POs in live D1 (migration/purge rule), not just
fresh seeds.

### V3 · HIGH · Viewer/warehouse PII masking still leaks names + free-text PII
Original HIGH-3 fix masks order fields, but my PoC (real-shaped order +
lead created locally, then viewer/warehouse GET, whole-payload scan):
customer name, lead name, delivery address inside lead message, and a
spaced phone (`98123 45678`) all present in viewer AND warehouse payloads.
Causes: `filterStateForRole` does not mask `customers.name/city`,
`leads.name`; `maskText` only strips email + unspaced 10-digit phones, so
addresses/names/spaced numbers in chats/notes/lead messages pass through.
Required: mask/strip names+city for warehouse/viewer (or drop those
collections), strengthen free-text masking (spaced/dashed phones), and add
a regression test scanning the **entire** filtered payload for seeded
name/address/phone patterns — the harness test only checked orders/chats
for `+91-\d{10}`.

### V4 · HIGH · Staff raw-PUT tamper still allows COD-diversion edits (HIGH-2 only partial)
Re-ran original exploit locally as `staff`: changing a real order's
`customerPhone` → 200 persisted; `deliveryAddress` → 200; customer phone →
200; appending a fake ledger `sale` entry → 200; deleting tasks /
customerNotes / waitlist records → 200. Warehouse appending
`adjustment_in qty 50` ledger → 200. Fixed parts verified: lead deletion
403, site-page rename 403, forged audit actor restamped to session user +
server `state_saved` entry, manager order-delete 403, manager audit
rewrite 403, support order tamper 403, marketer campaign delete 403.
But the original scenario — compromised/disgruntled staff silently
redirecting COD delivery — still works because orders/customers/ledger
remain writable by staff/sales/warehouse via whole-state PUT. Fix report
wording ("role-protected collections, deletion guard") is literally true
but does not close HIGH-2. Required: protect orders/customers/ledger from
raw field edits by low roles (per-action endpoints, or server-side diff
allowlist: status transitions only, no phone/address/name/total edits, no
raw ledger appends except via validated transitions), extend deletion
guard to all collections, regression-test the exact PoC above.

## Non-blocking defects

- MED · `validateState` still accepts shipment `delivered` while order is
  `new` (PoC ok:true) — fix report claims shipment/order inconsistency
  rejection; other fabrications now correctly rejected (fake ₹9,99,999
  payment, ledger sale 99,999 negative stock, duplicate approved return,
  duplicate customer phone, negative size price, credit mismatch, order
  total mismatch — all rejected in my PoC).
- MED · Pages response headers still absent live (no HSTS/X-Frame-Options/
  CSP header; meta CSP only, which cannot set frame-ancestors; asset
  `Cache-Control: public, max-age=0`). Fix report discloses this honestly
  as NOT FIXED — agreed, needs deploy-route change. Worker API headers
  verified live: CSP/HSTS/nosniff/no-store/X-Frame-Options present.
- LOW · Admin copy residue: several notes still say "until the owner
  resets demo data" (admin.js sampleNote strings) while UI is renamed
  "Remove sample data" — confusing, fix wording.
- LOW · Integrations nav badge still hardcoded `4/15` (disclosed in fix
  report; agreed low).
- LOW/UNVERIFIED · Cart page showed "We could not confirm the latest
  prices just now" in my stubbed-catalogue harness despite matching
  product/size; could be stub artefact — recheck on live catalogue before
  treating as defect. Not counted against verdict.

## HIGH findings re-test table (all reports)

| Finding | Checker result |
|---|---|
| Storefront H1 canonical/OG/sitemap/robots | FIXED live: canonical/OG = vaanijyam.pages.dev clean URLs; sitemap 172 URLs all pages.dev, 0 `.html`; robots 200 |
| Storefront H2 soft-404 | FIXED live: unknown page + missing asset → 404 |
| Storefront H3 checkout total | FIXED wording live: "Items total" + "Delivery: Confirmed on WhatsApp or phone"; delivery policy itself still owner-pending (honest) |
| Admin H1 role UI/export/import | FIXED: viewer nav 9 modules, no backup/export; staff 11; owner 25 + 15 export buttons + import; `staff` role defined; search role-scoped in code |
| Admin H2 demo reset | **PARTIAL → V2** (typed RESET, dirty-block, real/settings/price preserved verified; sample POs/vendors/money remain) |
| Admin H3 preview attribution | FIXED: preview read-only banner, nav narrowed, zero PUTs during preview in tap test; no setActor/save in preview path |
| Backend HIGH-1 setup window | **OPEN → V1** (mitigations verified, claim pending) |
| Backend HIGH-2 whole-state PUT/audit forge | **PARTIAL → V4** (deletion/audit-restamp fixed; order/customer/ledger tamper remains) |
| Backend HIGH-3 viewer PII via orders | **PARTIAL → V3** (order fields masked; names/free-text leak) |
| Backend HIGH-4 oversell/atomicity | FIXED PoC: stock-3 size, first full-qty order 201, second 422 available 0; reservation at creation; CAS/write-lock/idempotency-claim in code + harness |
| Backend HIGH-5 analytics deletion on save | FIXED PoC: events 2307 → +1 → stale admin PUT 200 → 2308 preserved |
| Data H1 owner/recovery | OPEN → V1; account lifecycle endpoints exist in code/harness (disable revokes session verified in harness re-run) |
| Data H2 sync loss | FIXED as far as tested (CAS 409 stale PUT, events preserved, seq merge) |
| Data H3 demo-reset opposite | PARTIAL → V2 (no longer opposite; residue remains) |
| Data H4 RTO double-dip | FIXED PoC: receive_rto → order cancelled; deliver + collect_cod both rejected with shipment reason |
| Data H5 Rhea orderable | FIXED: live catalogue Rhea all sizes stock null + needsConfirmation true; local bulk order qty 100 → 422 WhatsApp wording; PDP shows "(confirm on WhatsApp)" + CONFIRM ON WHATSAPP, not orderable |
| Data H6 authorisation/validateState | PARTIAL → V4 + MED above (fabrications mostly rejected) |
| Data H7 credit-on-cancel | FIXED PoC: redeem ₹100 (995→895), cancel → balance back to 995; refund-record path in core tests |

## Regression evidence (checker-run)
- `node copy/admin/core.test.js` → **All 70 checks passed**.
- `node backend/local_harness.mjs` → **42 pass, 0 fail**.
- Live GET: home/shop/admin/checkout/robots/sitemap 200; unknown/missing
  404; unauth `/api/admin/state` + `/api/admin/export` 401; health 200
  without setupRequired; catalogue 154 products, Rhea flagged; CORS evil
  origin not reflected (ACAO stays pages.dev); `/shop.html` 308 → `/shop`
  (internal links now clean).
- Tap tests (local, stubbed API): search mithas → 1 product, sort
  price-asc, size filter → 80 products, Quick Buy dialog → size → added
  to bag toast, cart 1 item ₹2,295, checkout invalid submit → inline
  error, no order API call, no navigation; admin owner 25 modules,
  orders/finance/backup/staff/intelligence render non-blank, Ctrl+K opens
  search, phone 393 zero overflow storefront+admin, sync pill "Saved"
  visible on phone, drawer opens with search + modules + Remove sample
  data, shop phone search+sort toolbar visible (own-eyes screenshot).
- Fake-claim hunt: no free-shipping/bestseller/24-7/worldwide/discount
  claims in storefront HTML or admin.js; sample badges present on finance
  rows; counts on Action Centre reconcile with seed (new 4, to-pack 2,
  payment exceptions 2, returns 1, NDR 1).
- NOT-FIXED list honesty: fix report's not-fixed/partial list matches
  checker findings except V2/V3/V4 above, which were claimed fixed but
  are incomplete. Delivery policy, domain, connections, CAPTCHA, backup,
  per-action API, iPhone Safari all honestly disclosed.

## Required to lift veto
1. Founder claims live owner account (V1) — before sharing admin URL.
2. Purge removes sample POs/vendors/money incl. already-seeded live DB;
   full-collection purge regression test (V2).
3. Viewer/warehouse payload contains no customer/lead names, addresses,
   or phone variants anywhere; whole-payload scan test (V3).
4. Low-role raw PUT cannot edit order/customer contact fields or append
   raw ledger entries; deletion guard all collections; PoC regression
   test (V4).
Then re-check those four only; everything else above stands as verified.
Coverage limit: real iPhone Safari, logged-in live admin, and live write
paths were not tested (by instruction / unclaimed owner).


---

## Re-check of veto fixes V2/V3/V4 + MED (2026-12-09, checker, narrow)

Method: read fix addendum; own local PoCs (core + in-memory-D1 worker
harness, fresh PII identity/patterns, no live writes); re-ran core.test.js
and local_harness.mjs myself; live GET only. No edits/deploy by checker.

### RE-CHECK VERDICT: VETO (narrow — one residual V3 leak only)

V2, V4 and MED are fixed and verified. V3 is fixed for structured fields,
lead message, chats, notes, task titles and names/addresses, but one
free-text phone pattern still leaks to viewer AND warehouse, so the V3
"no leak anywhere in payload" criterion is not met. V1 (owner unclaimed,
live `setupRequired:true` at re-check) remains a founder step, noted
separately and NOT counted as a code veto.

### Blocking residual

- **V3-residual · HIGH (narrow) · Phone followed by another number in
  free text (audit detail) is not masked.** PoC: real order + lead for a
  fresh identity, owner-saved audit detail
  `"<Name> +91-<10-digit> <house-no> <street> <PIN>"`; viewer and
  warehouse whole-payload scans both contain the full `+91-…` phone and
  the PIN (`state.audit[].detail` → `"[masked] +91-7654321098 [masked]
  302017"`; name/address were masked). Root cause in `maskText`
  (worker.js): the digit-run regex `\+?\d[\d\s().-]{8,}\d` greedily
  absorbs the following house number/PIN, the merged digits are no
  longer 10/11/12 long, so the whole match is returned unmasked.
  Isolated variants confirmed: `+91-7654321098` alone → masked;
  `+91-7654321098 77 …`, `7654321098 302017`, `0 76543 21098 302017`
  → all leak; comma-separated → masked. PINs are also not in
  `collectPiiStrings`, so a known customer's PIN in free text survives.
  Required: bound the phone match so it cannot absorb following
  numbers (and/or scrub known customer/lead phones + PINs as literal
  PII strings), add regression with phone+house-number and phone+PIN
  in audit/task free text scanned across the whole viewer+warehouse
  payload. Small, contained fix; then re-check V3 only.

### Verified fixed (checker PoCs, 51 pass / 2 fail — both fails = above)

- **V2 PASS**: pure-seed purge and legacy-unflagged purge (demo stripped
  from all seed POs/vendors) → zero demo/sample residue in every
  collection incl. ledger/audit, purchaseOrders/vendors empty,
  `vendorPayableTotal` ₹0 and `purchasePaymentsTotal` ₹0, 154 products +
  opening ledger preserved, purged state validates. Mixed state: real
  PO/vendor/customer preserved, samples gone.
- **V3 (except residual) PASS**: viewer + warehouse payloads contain no
  customer/lead name (full or parts), address, city, spaced/dashed/
  grouped/`0`-prefixed phone in structured fields, lead message, order
  note, or task title. Warehouse masked save with tampered
  phone/address/name → restored server-side, PII intact in owner view,
  tamper never persisted.
- **V4 PASS**: staff tamper suite all 403 — order phone/address/name/
  total/items-qty, customer phone/name/address, fake ledger sale, staff
  adjustment_in, deletion of task/customerNote/waitlist/lead/shipment/
  vendor/purchaseOrder, status jump new→delivered, COD-collected while
  new, PO amountPaid, new fake delivered order; warehouse raw
  adjustment_in 50 (no reason/audit) and reasoned adjustment_out 99999
  beyond available both 403; owner view confirms nothing persisted.
  Legitimate staff confirm→pack→ship (+sale ledger) and warehouse
  reasoned adjustment_in qty 1 with audit entry both accepted, PII
  intact after warehouse masked save.
- **MED PASS**: validateState rejects shipment delivered+order new,
  to-pack+new, packed+confirmed, in-transit+packed, delivered+shipped,
  rto-received+shipped, codAmount mismatch, COD remitted-not-collected,
  collected-not-delivered, paid-on-COD, delivered-without-date; seed
  baseline validates.
- **Regression (checker-run)**: `node copy/admin/core.test.js` → all 72
  checks passed; `node backend/local_harness.mjs` → 66 pass, 0 fail.
- **Live GET only**: health 200 `db:true` (no setupRequired leak), home
  200, admin 200, unauthenticated `/api/admin/state` 401, catalogue 154
  products, `/api/auth/status` → `setupRequired:true` (V1 founder step,
  owner NOT claimed/disturbed by checker; no live writes made).

### Non-blocking note

- Warehouse manual `adjustment_in`/`receiving` with reason + audit entry
  is qty-unbounded in code (only outgoing types are bounded by
  available/quarantine stock). Audited and role-appropriate (stock
  counts are the warehouse job), so not a veto item; owner may cap it
  later. Coverage limit unchanged: real iPhone Safari and logged-in
  live admin not tested (owner unclaimed).


---

## Final V3-only re-check (2026-12-09, checker)

Method: read re-check section above + V3-residual addendum in
`05-fix-report.md`; read `maskText`/`collectPiiStrings`/`scrubPii`/
`filterStateForRole` in `backend/worker.js`; own local PoC (in-memory D1,
fresh identity not used by the fixer — different name/phone/PIN/street,
no live writes); re-ran core tests + harness myself; live GET only.
No edits/deploy/live writes by checker (this verdict append excepted).

### FINAL VERDICT: PASS (code) — V1 owner claim remains a separate founder step

The V3-residual leak is fixed. V2/V4 spot-checks still pass. Live
`setupRequired:true` at final check means the owner account is still
unclaimed — that is V1, a founder step, NOT counted against this code
verdict, and the admin URL must still not be shared until he claims it.
Checker did not claim/disturb it and does not claim owner status.

### Evidence (checker-run)

- **Own PoC, 16 pass / 0 fail**: fresh real order + lead, owner-planted
  free text in audit detail + task titles + issue title:
  `"<Name> +91-<phone> 77 <street> <PIN>"` (house number differing from
  stored address), `"+91-<phone> 77 <street>"`, `"7654321098 302017"`,
  `"0 76543 21098 302017"`, known phone alone, unknown phone alone,
  unknown `+91-7654321098 302017`, known PIN alone, plus extras (spaced
  known phone+PIN, comma-separated phone/PIN, parenthesised/dashed
  phone+house, unknown PIN alone). Viewer AND warehouse whole-payload
  scans: no name (full or parts), phone (full or 5-digit fragment),
  unknown phone, known/unknown PIN, street or stored address anywhere.
  Masked audit detail example: `"[masked] [masked] 77 [masked] [masked]"`
  — bare house number remains, street/name/phone/PIN do not; a house
  number alone is not identifying.
- **Warehouse masked save**: accepted (200); owner view afterwards has
  customer name/phone/address/PIN and original audit details intact.
  Warehouse tamper of masked phone/address/name never persisted
  (restored server-side, tampered values absent in owner view).
- **V2/V4 spot-checks**: staff order-phone tamper → 403; reset purge →
  sample purchaseOrders/vendors 0, real order kept, no demo orders.
  Full V2/V4 suites also pass inside the harness re-run below.
- **Regression (checker-run)**: `node copy/admin/core.test.js` → all 72
  checks passed; `node backend/local_harness.mjs` → 72 pass, 0 fail
  (incl. v3-residual, veto V2/V3/V4 cases).
- **Live GET only**: health 200 `db:true` (no setupRequired leak), home
  200, admin 200, unauthenticated `/api/admin/state` 401, catalogue 200
  with 154 products, `/api/auth/status` → `setupRequired:true`
  (reported, owner NOT claimed/disturbed; no live writes made).

Coverage limit unchanged: real iPhone Safari and logged-in live admin
not tested (owner unclaimed). Earlier non-blocking items (Pages
response headers, delivery policy, domain, connections, CAPTCHA,
backup, per-action API) stand as disclosed in the fix report and are
outside this V3-only re-check.
