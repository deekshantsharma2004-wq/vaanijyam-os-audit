# Vaanijyam Storefront Audit 2 — 2026-12-09

Read-only. No edits, no deploy, no live orders/leads. All API POSTs in browser
tests were intercepted and blocked (payloads inspected, nothing sent); live
checks were GET/curl only. No valid checkout/contact submit was made.

## Method
- Prior audits read first (`audit-2026-12-09/01,02,05,06`,
  `client-ready-screenshots/CHECKER_VERDICT_2026-12-09.md`, backend checker
  screenshots). Already-fixed items re-verified, not re-reported as new.
- Live vs code: md5 of index/shop/product/checkout HTML, api/category/checkout
  JS, site.css, products.json, sitemap, robots on
  https://vaanijyam.pages.dev/ are **byte-identical** to
  `~/workspace/vaanijyam-build/copy/`. Headless Chromium (playwright-core)
  could not tunnel to live through the sandbox proxy, so measurements ran on a
  local serve of that identical code; live-only facts (headers, redirects,
  soft-404, catalogue) via curl GET. Google Fonts/Maps/S3 video blocked in
  harness — screenshots show fallback serif, live type will differ slightly.
- Measured: 16 pages × 360/393/430 (48 loads), laptop 1440, screenshots in
  `screenshots-storefront/` (18 PNG, own-eyes viewed home/shop/PDP/checkout).
- Real iPhone Safari: **UNVERIFIED** (headless Chromium only; Safari toolbar
  fold, `svh`, safe-area behaviour not proven on device).
- Benchmark principles (top D2C ethnic-wear, principles only): one visual
  system home→checkout; price+size+buy reachable in first phone screen;
  landed cost known before order commit; search/sort visible on listing;
  server truth for price/stock everywhere; crawlable product pages.

## Possible mistakes considered first
Calling faithful-copy identity a flaw; inventing claims to fill trust gaps;
trusting builder/checker "fixed" without re-measuring; treating local serve as
live without hash proof; creating live analytics/order records while testing
(prevented by POST interception); judging Safari from Chromium.

## Verdict
Premium shell is real and prior fix rounds hold (see Verified OK). Remaining
risk is concentrated in **launch truth**: canonical/sitemap point at the old
live domain, unknown URLs soft-404 as the homepage, checkout "Total" excludes
unknown delivery cost, and listing/PDP price+stock are static while the server
charges its own DB. Counts: **HIGH 3 · MED 7 · LOW 8**.

## HIGH

### H1. Canonical/OG/sitemap/robots point to www.vaanijyam.in — which still serves the OLD site
Evidence: every page canonical e.g. `contact.html:8`
`https://www.vaanijyam.in/contact.html`; `sitemap.xml` 172 URLs all on
www.vaanijyam.in incl. 154 product URLs; `robots.txt` sitemap line same host.
Live GET: `https://www.vaanijyam.in/` = 200, 6,030 B (old site) vs pages.dev
26,647 B; `https://www.vaanijyam.in/shop.html` and
`/product.html?slug=mithas` = **404**. So the deployed storefront tells
crawlers/sharers its real home is a different site where its own URLs don't
exist; OG images resolve on the old host too.
Fix: decide launch host. If vaanijyam.in: point DNS/Pages custom domain first,
then keep canonicals. If pages.dev stays public: rewrite canonical/OG/
sitemap/robots/JSON-LD host to the serving host. Never ship sitemap URLs that
404. Re-verify all 172 sitemap URLs return 200 on the canonical host.

### H2. Soft-404: unknown URLs and missing assets return 200 + homepage HTML
Evidence: live GET `https://vaanijyam.pages.dev/nonexistent-xyz` → 200,
26,647 B, md5 identical to index.html; missing image
`/assets/products/nope.webp` → 200 `text/html`. Crawlers index junk URLs as
homepage duplicates; broken assets are masked (img error handler hides them,
`site.js` broken-photo guard), so missing photos fail silently.
Fix: add a real `404.html` (branded, links to shop/WhatsApp) and ensure Pages
serves it with 404 status for unknown paths; missing assets must 404. Test:
unknown page, unknown asset, typo product slug path.

### H3. Checkout "Total" is not the landed cost — delivery charge/timeline unknown at commit
Evidence: measured checkout (filled bag): "Total ₹750 … Delivery details are
shared on request via WhatsApp or phone" + Place Order (`checkout.html:120,150`;
summary has no delivery line). PDP pincode check likewise only "noted"
(`product.js` pincode handler). Customer commits to a COD order without
knowing delivery fee or ETA — the exact point top D2C stores state both.
This is a client-input blocker, not a code bug, but it is live now.
Fix: get delivery charge rule + timeline from owner; show Subtotal / Delivery
/ Total lines before Place Order (even "Delivery: confirmed on WhatsApp
before dispatch — no charge added without your confirmation" only if owner
agrees that policy). Until then relabel "Total" → "Items total" so the number
does not claim to be final.

## MED

### M1. Listing/PDP/home price + stock are static; server DB is charging truth
Evidence: shop/category/PDP/home/wishlist render from `data/products.json`
(1,002 KB) only (`category.js` init fetch, `product.js` init fetch,
`index.html` inline loader). Only cart/checkout refresh price from
`GET /api/catalogue` (`store.js refreshCartPrices`); stock is never refreshed.
Live comparison today: 154/154 slugs match, base prices match, but **29 size
entries differ** between static file and server catalogue (price/stock), and
Rhea Handblock stock is 101,110/size in both (prior LOW-4, still present —
now also in the live DB, so admin/order stock logic inherits it).
Fix: render listing/PDP price+stock from `/api/catalogue` (static file as
fallback with honest note, as cart does), or regenerate products.json from DB
on every admin change. Confirm/correct Rhea stock with owner; do not cap
silently. Re-run static-vs-server diff in CI/deploy check.

### M2. Product/category SEO still JS-only (sitemap part fixed)
Evidence: sitemap now has 154 product URLs (prior MED-5 partly fixed), but
`product.html` shell has generic title/description and canonical
`…/product.html` until JS rewrites them (`product.js setMeta`); no Product
JSON-LD anywhere (only Organization/WebSite on index); category canonical is
generic until JS. Non-JS crawlers/social scrapers see an empty shell for every
product — shared product links preview generically.
Fix: pre-render or edge-inject per-product title/meta/OG/JSON-LD
(Product+Offer price/availability) + first image; same for categories.
Acceptable to defer only while H1 host decision is pending — do both together.

### M3. Performance: full-catalogue DOM + JSON on every listing, no responsive images, no asset caching
Evidence (measured 393, local identical code): shop renders **133 cards** at
once, ~1,898 KB encoded resources incl. products.json 1,002 KB raw (54 KB
gzip live — parse cost remains on low-end phones); card images are 640px
WebP (avg 49 KB, max 255 KB) shown at ~170px, zero `srcset` in shop/PDP JS;
`api.js`+`store.js` are render-blocking in `<head>` on all 16 pages (no
defer); live headers: `Cache-Control: public, max-age=0, must-revalidate`
for HTML, CSS **and** images — every repeat visit revalidates 100+ assets.
No `_headers` file in copy/.
Fix: paginate/virtualise shop (e.g. 24 + Load more), generate 320/640w
variants with srcset, slim products.json (drop infoSections/sourceUrl/
imageUrls from listing payload or split detail file), add `_headers`:
immutable long-cache for `/assets/*`, short cache for HTML/JSON; defer
non-critical JS where order allows.

### M4. Analytics tracking not disclosed in privacy page; PII stripping incomplete
Evidence: `api.js` stores a persistent `vaanijyam_session_id` in localStorage
(cross-visit identifier), sends page/product/category/search/add_to_cart/
checkout_start/order_placed/lead_submit with source+device. `privacy.html`
mentions only bag/wishlist on-device — no analytics, session id, or search
queries. `cleanQuery` drops queries with `@` or 7+ digit runs, but a name/
address typed into search is sent verbatim. Event firing itself verified
correct (blocked payloads): page_view every page, product_view+category,
category_view, search (deduped), add_to_cart once via store, checkout_start
only with non-empty bag, order_placed/lead_submit only after success (code).
Note checkout_start flushed before page_view in captured order (immediate vs
250 ms batch) — server timestamps can invert funnel order.
Fix: disclose analytics + session id + retention in privacy page (owner/legal
confirm); strip search query to a coarse form or drop free-text queries;
add client event timestamp/sequence so funnel order is reconstructable.

### M5. Phone shop: search + sort hidden inside "Filters"
Evidence: measured 393 — `#cat-search` has 0×0 rect until Filters opened
(`shop.html:121-139` search/sort inside `#filters-panel`, hidden ≤760px in
category.css). Header search overlay exists, but in-listing search/sort —
benchmark-standard visible controls — need an extra tap and are labelled as
filters. Sort discoverability suffers most.
Fix: sticky toolbar row on phone: Search field + Sort select visible;
Filters button only for size/price. Keep aria-expanded/controls.

### M6. Internal `.html` links 308-redirect on live host
Evidence: live GET `/shop.html` → 308 → `/shop`; `/product.html?slug=mithas`
→ 308 → `/product?slug=mithas`. Every internal navigation pays a redirect
hop; canonical/sitemap use `.html` form while server prefers extensionless.
Fix: pick one URL form; make internal links, canonical, sitemap, OG all use
the form the host serves with 200.

### M7. No delivery/returns specifics, account, or order tracking — trust surface thin vs benchmark
Evidence: policy = 7-day exchange/store credit only; no delivery timeline,
damage/defective or pre-dispatch cancellation wording (noted as omission in
prior checker, still absent); account page = "sign-in coming soon"
(`account.html` lede); no order-status route (WhatsApp only). Copy is honest
— nothing invented — but conversion trust lags D2C benchmark.
Fix: owner-confirmed policy additions only; do not invent. Add order-status
via order-id+phone lookup when backend allows; remove/keep account icon per
owner call (currently lands on apology page).

## LOW

- L1. Tap targets 39–40px: inline prose links on contact/story/policy/
  privacy/terms/size-guide (measured 1–3 per page at 360/393/430, e.g.
  phone link 118×39). All primary controls ≥44px. Fix: `p .d-link` padding
  to reach 44px hit height without shifting layout (negative-margin trick
  already used in site.css prose).
- L2. PDP first phone screen: gallery+thumbs+name fill fold; price sits
  behind sticky buy bar (screenshot pdp-phone393). Sticky bar itself correct
  (73px, name+price+Add, safe-area padding, footer clears it: footer bottom
  760/852 at max scroll). Fix: shrink gallery to 58svh on phone so name+price
  clear the bar.
- L3. Subcat strip label cut at edge ("Dress…") with no scroll affordance
  fade (shop-phone393). Fix: right-edge fade mask.
- L4. Home cards lack wishlist heart and "From" pricing (17 products have
  size price > base; home shows base only, `index.html` cardHTML) and show
  raw category "Tyohaar-Festive wear" (prior D6 still present on home).
  Fix: reuse shop card component/data shaping on home.
- L5. Hero tiles 1+5 both → tyohaar-festive-wear; baked spellings
  "Lehriya"/"Tyohar:" vs nav "Lehariya"/"Tyohaar" (client creative, prior
  D5 — confirm mapping with owner, do not edit artwork unilaterally).
- L6. Checkout idempotency fingerprint = cart only (not customer): same tab,
  same cart, different person/address reuses key (`checkout.js`
  idempotencyKeyFor) — server may return first order. Contact lead has no
  idempotency (timeout-retry can duplicate). Fix: include phone in
  fingerprint; add lead idempotency key.
- L7. `store.js` contains a literal NUL byte as key separator
  (`slug + "\0" + size`) — file reads as binary to grep/tooling. Works in
  browsers; replace with `"\u0000"` escape for maintainability.
- L8. Announcement/logo duplication: "Premium Indian Ethnic Wear" in
  announce bar + logo subline + footer brand (element-necessity). Minor;
  shorten announce to COD/store info on phone.

## Verified OK (re-measured, prior fixes hold)
- Overflow: **0** on all 16 pages at 360, 393, 430 (prior MED-4 fixed).
- Filter Back: size S (36) → 81 products, Back → unfiltered 133 (prior
  MED-3 fixed, pushState+popstate).
- Search: mithas→1, nonsense→honest empty state + WhatsApp help, URL sync;
  sort price-asc first = Peachy dress ₹750; Quick Buy dialog with per-size
  prices, add→toast→cart line with productId+stock; wishlist toggle persists.
- Checkout invalid submit: inline error, no navigation, no PII in URL;
  empty cart/checkout states clean; unknown product/category honest
  not-found (no invented title).
- Copy honesty: only phone +91-7426877067 anywhere; zero published email;
  no free-shipping/worldwide/discount/bestseller/review/GSTIN claims;
  store vs customer-service hours labelled separately everywhere (prior
  MED-1 fixed); no Admin link on customer pages (prior MED-2 fixed);
  COD-only + online-payment-not-available stated plainly.
- A11y: skip link first tab stop, visible 2px focus outline, drawer/search/
  Quick Buy focus trap+return+Esc (code), labels on all form fields,
  aria-pressed wishlist/size, role=status toasts/result count, contrast
  brass/white 6.6:1, muted 7.62:1, announce 10.55:1, footer brass-light
  6.68:1 — all pass AA. Reduced-motion honoured.
- Visual: maroon/ivory/brass + Playfair/Jost consistent home→checkout
  (prior two-design-languages fixed); real photography, clean crops, hero
  CTA above fold phone (bottom 684/852) and laptop (979/1000); WhatsApp
  float hidden on PDP/checkout/listing-phone (prior LOW-2 fixed).
- Analytics events fire once, correct types/fields, no name/phone/address in
  event payloads (captured blocked payloads inspected); order/lead events
  only after server success in code; analytics failure never blocks UI.
- SEO basics: title+description+canonical+OG/Twitter on all 16 pages,
  noindex only cart/checkout/account/wishlist, robots disallows /admin/,
  sitemap present with product URLs, favicon linked, one h1 per page.
- Live: storefront + API catalogue GET 200; catalogue 154 products matches
  static slugs; security headers referrer-policy + nosniff present
  (no CSP/HSTS seen — note for launch hardening).

## Launch gate summary (storefront only)
Blockers: H1 host/canonical decision, H2 real 404, H3 delivery cost/timeline
or honest relabel, M1 price/stock single-source, Rhea stock confirmation,
21 product photos (known), real iPhone Safari check. M2–M7 before or soon
after public launch; none block a labelled client demo.
