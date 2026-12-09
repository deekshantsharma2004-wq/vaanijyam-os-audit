# Vaanijyam Independent Checker + Devil's Advocate — Verdict

Date: 2026-12-09 · Checker did not build this; builder claims were re-verified, not trusted.
Scope checked: `~/workspace/vaanijyam-build/copy/` (16 storefront pages + `admin/`), served locally, headless Chromium (Playwright), laptop 1440×1000 + phone 393×852, overflow at 360/393/430.
Screenshots: `~/workspace/vaanijyam-research/audit-fix-screenshots/checker/` (23 PNGs, own-eyes viewed).

## VERDICT: SIGN-OFF-WITH-FIXES (founder demo review) — VETO for public/client launch until MED-1…MED-4 + launch gates below are closed

The fix rounds are substantially real: money/stock logic, corrupt-state guards, drawer, charts-from-records, SEO basics, sticky PDP bar and hero links all verified working by my own probes. No HIGH defect found. Remaining defects are one contradictory fact on every page (store hours), the Admin OS link still on customer surfaces, filter-back behaviour, a 360px overflow, and product-SEO that is still JS-only. Those block a public launch, not a founder demo review.

## Evidence — what I ran myself

### Admin core
- `node admin/core.test.js` → **42/42 PASS** (my run, exit 0).
- Adversarial probes (mine): prepaid zero-stock (Megh M 38) rejected with no order/payment/finance change; prepaid qty 9999 rejected; negative/zero/float/NaN/string qty rejected; hidden product cannot be ordered; store-credit partial redeem ₹100 of ₹995 → balance ₹895, finance liability drops to ₹895, over-redeem ₹10,000 blocked; payment-exception count = destination list length (2); sales series total = non-cancelled order total; channel counts and status counts sum to order records; `validateState` rejects null/number/string/array/{}/wrong-type/deleted-products variants. All PASS.
- Finance reconciles: collected ₹13,530 = gateway ₹9,945 + COD ₹3,585; contribution ₹9,840 = 13,530 − 1,900 expenses − 795 refunds pending − 995 credit outstanding; labelled "CONTRIBUTION (NOT PROFIT)" with missing-cost warning. Honest.
- Action Centre: pipeline 4+2+2+2+6+2 = 18 orders; Payment-exceptions card opens Finance listing exactly VN-1005 + VN-1018; New-orders card opens Orders filtered to exactly 4.
- COD flow tap-tested end-to-end on VN-1013: Confirm → Pack → Verify COD → Ship → Deliver → Collect COD, correct toasts, final state Delivered · Collected.
- Inventory: stock health 2 out + 0 low + 152 healthy = 154; pagination Page 1 of 7 → Next → Page 2 of 7 works.
- Integrations: "0 of 9 connected", every card Not connected / Last sync Never. No fake-connected claim.
- Corrupt admin localStorage → reset notice shown, fresh seed, no fake zeros.
- Phone drawer: closed off-canvas (right edge −16), opens to 320px with scrim + `aria-expanded=true`, Esc closes, nav click closes and navigates. PASS.

### Storefront
- Hero: 5 mosaic tiles are real category links; "Shop New Arrivals" CTA visible above fold on laptop (bottom 979/1000) and phone (top 637/852), lands on shop.
- Search: `kids` → 13 products; `co-ord` → 35; `co ord` → 35 (normalisation fixed).
- Quick Buy: per-size price shown (Samaira 4XL/5XL/6XL · ₹1,295 vs From ₹1,195); choosing 4XL puts ₹1,295 line in cart. PDP price updates S ₹1,195 → 4XL ₹1,295.
- Stock cap: adding Samaira 4XL (stock 10) 14× stops at qty 10 with "Only 10 available in this size — your bag already has 10".
- PDP phone: sticky buy bar present (name, price, ADD TO CART / OUT OF STOCK), 73px, pinned to bottom.
- Checkout: invalid phone/PIN blocked with clear error, no navigation; valid details place demo order with DEMO reference and honest no-payment copy; corrupt cart → empty state, submit does not leak form data into URL (URL stays `checkout.html`).
- Corrupt cart/wishlist localStorage: shop, PDP, cart, checkout, home all render (no blank pages).
- Unknown category → "Category not found" page, no invented title. Contact empty submit → inline "Please write a message before sending", no WhatsApp popup.
- Overflow: 393 and 430 clean on all 17 pages; 360 has one defect (MED-4).
- Console/page errors: none from site code on any page; only failed request was Google Fonts, which my harness blocked as external.
- Tap targets: 0 visible targets under 44px height on phone home/shop/PDP.
- Grep: only phone anywhere is the verified +91-7426877067 (placeholder 9829000000 gone); zero email addresses (none invented); no free-shipping/worldwide/Razorpay/gift-wrap/bestseller claims on surfaces (only inside the product.js claim-stripper regex); no Hinglish on surfaces; DEMO labelling honest on checkout/account/terms/privacy/admin; `noindex` only on cart/checkout/account/wishlist/admin; title+description+canonical present on all pages; robots.txt disallows /admin/, sitemap present.

### Visual (own-eyes, 23 screenshots)
Premium feel is real: real campaign/product photography, maroon/ivory/brass system now consistent across home, shop, PDP, cart, checkout and admin. No AI-look gradients/stock. Admin sidebar/charts look like a serious product, not a template. Photo crops clean; baked hero text fits on phone. Remaining visual defects listed below.

## Defects — fix round list (severity · reproduction · location)

### MED-1 · Contradictory store hours on every page
Footer says "10:00 AM – 6:00 PM" (all 16 pages, e.g. `index.html:428`) and the same footer/drawer says "Store open Mon–Sun, 9am–9pm" (`index.html:92,197,454`; 36 occurrences). One of these is unverified. Fix: confirm real hours with client, keep one value everywhere.

### MED-2 · "Admin OS" link in footer of all 16 customer pages
`footer-admin` link e.g. `index.html:446`. Fine for founder demo, must be removed before any client/public deploy (keep direct /admin URL). Also demo copy on account/terms/privacy/checkout must be replaced or those pages removed at launch — do not fake-live.

### MED-3 · Shop filter Back button leaves the shop instead of un-filtering
Repro: shop.html → tick size S (36) (URL `?size=S+(36)`, 89 products) → browser Back → lands on previous page (checkout in my test), not unfiltered shop. Cause: `history.replaceState` at `assets/js/category.js:217`. Fix: `pushState` on filter/sort/search change (debounced for search typing), keep popstate restore (forward already works).

### MED-4 · Horizontal overflow at 360px on shop
`documentElement.scrollWidth` 367 > 360 on shop.html only. Culprit: `.subcat-strip` (`assets/css/category.css:9`) — the scrollable category strip leaks 7px into page width. Fix: `max-width:100%`/`overflow-x:auto` containment on strip parent or `overflow-x:hidden` guard on the section; re-measure 360.

### MED-5 (launch gate) · Product SEO still JS-only + generic canonical
`product.html:8` canonical is the same `…/product.html` for every product; sitemap.xml has 18 URLs and zero product URLs; product content exists only after JS + products.json fetch. Crawlers/social scrapers see an empty shell. Fix before public launch: pre-render per-product/category HTML (title/meta/OG/JSON-LD/price/first image) or edge-inject from slug; add products to sitemap. Acceptable for demo.

### LOW-1 · PDP Quick Buy looks enabled on all-out-of-stock product
Megh (every size 0 stock): ADD TO CART is dimmed but QUICK BUY is solid maroon although disabled in code (`assets/js/product.js:248`). Fix: disabled styling for `#quick-buy:disabled` matching add-to-cart. Toast also overlaps description text (transient).

### LOW-2 · WhatsApp float overlaps product-card size text on phone shop
Right-column card "Sizes L – 3XL" is covered by the float at 393px (phone-shop.png). Fix: bottom padding on grid / hide float on shop, or shrink.

### LOW-3 · Finance COD-pending ignores store credit applied
`admin/core.js:908` sums `o.total`; if credit was applied to a shipped/delivered COD order, "COD pending with courier" overstates by the credit amount (collect path at core.js:431 correctly uses due). Fix: `o.total - (o.creditApplied||0)`.

### LOW-4 · Absurd stock data: Rhea Handblock Dupatta Suit stock 101,110 per size
`data/products.json` (rhea-handblock-dupatta-suit, all 6 sizes). Admin inventory will show a six-figure available count — fake-looking metric. Fix: confirm real stock with client/source, correct or cap display; do not invent.

### LOW-5 · Hero tile duplication / asset mismatch
Tile 4 uses `hero-carousel-4-dupatta-suits.webp` labelled "Shop Plus Size" (baked image text does say Plus Size, filename only) and tiles 1+5 both go to tyohaar-festive-wear (`index.html:119-123`). Phone shows only 3 tiles. Acceptable, tidy when client assets confirm.

### LOW-6 · Casing: "Pending Cod", toast "Verify Cod done"
Status label function title-cases COD wrongly (admin orders/finance). Fix label map for COD.

### LOW-7 · Cart trusts localStorage price/stock
Sanitizer caps qty but price/stock come from stored cart; a tampered cart changes checkout total (demo-only impact; my seeded out-of-stock Megh line also checked out). Fix at real-backend stage: re-resolve price/stock from catalogue at cart/checkout render.

### LOW-8 · "Low stock" naming mismatch
Action Centre "LOW STOCK 2 — size at 2 or less" (includes 0) vs Inventory chart "Low (1–2) 0 / Out of stock 2". Same records, confusing labels. Fix: rename card to "Out / low stock" or align bands.

## Claims check vs builder report
56/56+22/22 storefront suites: not re-run (suite files not in copy/); behaviour spot-verified above instead. Admin 42/42: confirmed. Drawer phone: confirmed. Charts from records: confirmed by reconciliation. H1–H3 logic: confirmed by probes. Unverified phone/claims removed: confirmed by grep. SEO added: partially (MED-5). Sticky PDP bar: confirmed. Hero links: confirmed.

## Sign-off conditions
- Founder demo review: **signed off with fixes** MED-1, MED-3, MED-4, LOW-1…LOW-8 in next fix round.
- Client/public launch: **vetoed** until MED-1 (hours confirmed), MED-2 (Admin OS + demo pages removed/replaced), MED-5 (product SEO), LOW-4 (stock data) are closed and re-checked, plus real iPhone Safari check (headless Chromium only here — Safari fold/toolbar UNVERIFIED).
