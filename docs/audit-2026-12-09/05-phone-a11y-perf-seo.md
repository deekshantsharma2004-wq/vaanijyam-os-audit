# Vaanijyam Deep Audit — Direction 5: Phone / Accessibility / Performance / SEO

Date: 2026-12-09 · Scope: `~/workspace/vaanijyam-build/copy/` — 16 storefront pages + `admin/` · READ-ONLY audit, no site files edited.

## Method (measured, not guessed)

- Headless Chromium (Playwright-bundled build) driven over CDP against a local static server. Every page rendered at **360×740, 393×852, 430×932** (mobile emulation, touch, DSF 2) + laptop spot-check **1366×768** (index/shop/product/admin). DOM measurements: document width/height, horizontal overflow, sticky/fixed elements, every visible interactive element's tap-target size, CTA Y-positions, image count/lazy/dimensions, resource count + transfer bytes, focusable count, unnamed controls, input labels/font-size, sub-12px text.
- 24 screenshots saved to `~/workspace/vaanijyam-research/audit-fix-screenshots/audit5/` (all 17 pages at 393, index/shop/product also at 360, 4 laptop). Key ones eyeballed: `index-html-393.png`, `shop-html-360.png`, `product-html-slug-maharaja-393.png`.
- Static analysis: all HTML heads (title/meta/OG/canonical), heading order, landmarks, aria usage, CSS tap-target/contrast values, file-size inventory of all 714 files, `products.json` field-by-field size breakdown, gzip sizes computed locally.
- Contrast ratios computed with the WCAG relative-luminance formula from the actual CSS hex values.
- **Limitations (honest):** (1) Google Fonts failed to load in the headless sandbox (`ERR_TUNNEL_CONNECTION_FAILED`), so screenshots/measurements used fallback serif/sans — text-wrap pixel values may shift slightly with real Playfair/Jost; layout structure, tap targets and fold positions are CSS-driven and hold. (2) Local server sends no gzip and no cache headers, so "transfer" bytes below are uncompressed; gzip equivalents are given where they matter. (3) iPhone Safari fold estimated as viewport height − ~110px browser chrome (393×852 → ~742px usable); real Safari check on founder's iPhone 15 still UNVERIFIED. (4) Admin measured only at the sign-in screen (post-login needs interaction); admin findings beyond that are CSS/static. (5) No live-site/Lighthouse run — this is the local copy only.

## Possible mistakes (listed before auditing, then checked)

1. Horizontal overflow at 360px from grids/nav/logo → **checked: none** (doc width = viewport on all 17 pages × 3 widths).
2. Sticky header / floating WhatsApp covering content or CTAs → **confirmed** for WhatsApp float (H6).
3. Key CTA below the Safari fold on home/product → **confirmed** (H5).
4. Tap targets under founder's 44px rule (footer, breadcrumbs, play buttons, filters) → **confirmed** (H7).
5. `noindex` left on money pages from demo phase → **confirmed, worst SEO finding** (H1).
6. Product/category content JS-only → crawlers/social scrapers see empty shell → **confirmed** (H2, H3).
7. 1MB `products.json` + 84 video posters making home/shop heavy on Indian mobile data → **confirmed** (H4).
8. Hidden-on-phone hero images still downloading → **confirmed** (M2).
9. Contrast failures in brass/muted palette → **mostly passes**; two real failures (M6).
10. Dialogs (drawer/search/quick-buy) without focus trap/return → **confirmed** (H8).
11. No skip link + hundreds of tab stops on shop → **confirmed** (H8).
12. Missing alt/labels/aria names → **checked: good** — zero unnamed controls, zero missing alts in rendered DOM.
13. CLS from images without width/height → **mitigated** by aspect-ratio containers everywhere (M4 note).
14. iOS input zoom (font <16px) → **checked: inputs are 16px**, no zoom.
15. `vh` hero jumping when Safari chrome collapses → plausible, `30vh/38vh` used, no `dvh/svh` on storefront (L3).

---

## HIGH

### H1. 13 of 16 storefront pages are `noindex` — shop, category, product, contact, policy, letters, size-guide cannot rank
Only `index.html`, `collections.html`, `story.html` are indexable. `shop.html:6`, `category.html:6`, `product.html:6`, `contact.html:6`, `policy.html:6`, `letters.html:6`, `size-guide.html:6` (+ account/cart/checkout/wishlist/privacy/terms, where noindex is defensible) all carry `<meta name="robots" content="noindex">`. If this copy goes live as-is, Google is told to drop every product and category page — the entire commercial surface. (Admin correctly has `noindex, nofollow`.)
**Fix:** before launch, remove noindex from shop/category/product/contact/policy/letters/size-guide; keep it only on account/cart/checkout/wishlist + admin. Add a launch checklist gate that greps for `noindex` and fails if found outside the allow-list.

### H2. Zero SEO/social infrastructure: no OG/Twitter tags, no canonical, no robots.txt, no sitemap.xml, no structured data, no favicon link
Verified by grep across all 17 HTML files: **0** occurrences of `og:`, `twitter:`, `canonical`, `application/ld+json`, `theme-color`, `rel="icon"`, `apple-touch-icon`. No `robots.txt`, `sitemap.xml`, or manifest in the tree (only `.nojekyll` + `favicon.ico` file, unreferenced — browsers may still fetch `/favicon.ico` by convention, but no apple-touch/theme). Consequences: WhatsApp/Instagram link shares (the main Indian discovery channel) render with no image/title card; no Product/Offer rich results (price/availability in Google); duplicate-URL variants (`?cat=`, `?slug=`, `?q=`) have no canonical to consolidate.
**Fix:** per-page OG set (title/description/image 1200×630/url/type; product pages `og:type=product` + price), canonical on every page (self-referencing; category/product canonical = clean slug URL), `robots.txt` (allow all, disallow `/admin/`, point to sitemap), generated `sitemap.xml` (16 pages + 8 categories + 154 products), JSON-LD `Product`+`Offer` on product, `ItemList`/`BreadcrumbList` on category, `Organization`/`LocalBusiness` (Jaipur address/phone/hours already in footer) on home/contact, favicon + apple-touch-icon + `theme-color:#5c1a24` links in every head.

### H3. Product/category/shop content exists only after JS + 1MB JSON fetch — crawlers and scrapers see an empty shell
`product.html` ships `<h1 id="product-name"></h1>` empty, title literally "Product — Vaanijyam, Jaipur", no meta description at all; name/price/photo/description are injected by `assets/js/product.js:129` after fetching `data/products.json`. Same pattern: `category.html` has **no meta description** and generic title "Shop — Vaanijyam, Jaipur" until `category.js:266` rewrites it; shop/home grids are empty divs in HTML. Google can render JS but with delay/budget limits across 154 product URLs sharing one template; WhatsApp/Facebook scrapers do not run JS at all, so every shared product link previews as blank/generic.
**Fix (in order of value):** (a) pre-render/static-generate one HTML file per product + category at build time from `products.json` (title, description, OG, JSON-LD, h1, price, first image in HTML; JS enhances) — this also fixes H1/H2 properly; (b) if that is too big now, at minimum server-side/edge-inject title+meta+OG from the slug. Do not rely on JS title rewrites for SEO.

### H4. Home page transfers 4.6MB / 98–99 resources; shop 2.4MB — motion-row posters + products.json
Measured at 393 (uncompressed local): **index 4,634KB, 98 resources**; shop 2,416KB/27; category(dresses) 1,344KB/17; collections 1,342KB/14; product 1,190KB/10; admin sign-in 1,120KB/5. Root causes:
- "Styled in Motion" renders **all 84 video products** as tiles (`index.html:286-303`); each `<video preload="none" poster=…>` still downloads its poster image immediately (posters have no lazy mechanism) — ~84 product photos ≈ 3.5MB of the home weight, for a horizontally-scrolling row where ~2 tiles are visible.
- `data/products.json` = **1,025,865 bytes** fetched on home/shop/category/product/collections **and admin sign-in** (before login). `infoSections` alone is 544,772 bytes (53%) — repeated DETAIL/CARE/SHIP text per product; `imageUrls` 85KB + `sourceUrl`/`fetchedDate`/`categoryIds` etc. are dead weight for the storefront. Gzip shrinks it to **50,092 bytes** (95% smaller — highly repetitive), so wire cost depends entirely on host compression, which is **not configured anywhere in this tree** (no `_headers`, no cache/compression config). Even gzipped, the phone must parse 1MB JSON + build DOM before products appear.
- Shop renders **all 154 cards at once** (`category.js:186`, no pagination/virtualisation): 141 images in DOM, document height **35,731px** at 393, **649 focusable elements**. Lazy loading is present (141/141 `loading="lazy"`) so initial image bytes are contained, but DOM/memory/scroll-jank and keyboard/screen-reader traversal are not.
**Fix:** cap motion row to 8–12 tiles (or lazy-mount posters via IntersectionObserver / replace poster with lazy `<img>` swapped on play); split data: `products-lite.json` (slug/name/price/first image/sizes/category ≈ <80KB raw) for listing/home, full detail fetched per product (or pre-rendered per H3); strip `imageUrls/sourceUrl/fetchedDate/unresolvedCategoryIds` from the shipped file; dedupe `infoSections` into shared templates referenced by key; paginate or "load more" shop at 24–48 cards; add `_headers`/host config: gzip+brotli, `Cache-Control: public, max-age=31536000, immutable` for hashed assets/images, short cache + revalidation for JSON; don't fetch products.json on admin sign-in screen.

### H5. No shoppable CTA in the first phone screen on home or product; product buy buttons start ~1.5 screens down
Measured CTA Y (top edge, px from page top) vs Safari usable fold (~630 @360, ~742 @393, ~822 @430):
- Home first Quick Buy: **916 / 1007 / 1073** (360/393/430) — hero mosaic has **no CTA button at all**, only photos + visually-hidden h1. First screen = announcement (55px) + header (65px) + hero (~516px @393) + section heading.
- Product Add to Cart: **1228 / 1277 / 1315**; Quick Buy 1294/1343/1381; WhatsApp order 1404/1453/1491. Gallery (aspect 2/3) + thumbs + name/price/desc/size/qty all precede buy actions; **no sticky buy bar**, so after scrolling to sizes the customer scrolls again to buy.
- Shop first Quick Buy 660/685/704 (visible @393/430, below fold @360 Safari); category(dresses) 537/561/580 — OK.
**Fix:** add a hero CTA ("Shop New Arrivals" / collection link) overlaid or directly under mosaic within first screen; product page: sticky bottom buy bar on ≤760px (price + Add to Cart/Quick Buy, `padding-bottom: env(safe-area-inset-bottom)`, body bottom padding so footer isn't covered) — and move name+price above gallery on phone or shrink gallery aspect on phone. Re-measure: buy CTA reachable without scroll at 360.

### H6. Floating WhatsApp button covers Quick Buy / content on phone
`.wa-float` fixed 54×54, right 16, bottom 16+safe-area, z-55 (`site.css:188`). Screenshot `shop-html-360.png`: it sits **on top of the right card's QUICK BUY bar**, hiding text and stealing the tap. Same on home (covers product photo corner) and product (covers gallery/thumb zone at some scroll positions). Toast (`category.css`/`product.css` `.toast`, bottom 24, z-50) also slides under it. No body bottom-padding compensation, so at max scroll it can cover footer-base content.
**Fix:** on ≤760px shrink to 48px and/or lift above card action zone, add `body{padding-bottom:84px}` compensation (or hide float on product/cart/checkout where a sticky buy bar / WhatsApp order button already exists — duplication), raise toast z-index above float or offset toast bottom to 84px. Verify at max-scroll on shop + product that nothing interactive is underneath.

### H7. Tap targets below founder's 44px rule are systematic (measured, 393px)
- Motion play buttons **34×34** ×84 (`site.css:127`) — home small-target count 97, mostly these.
- Product-name links on cards **26px tall** ×154 on shop (`category.js:175` card-body h3 a, no min-height/padding); shop small count **136 @393, 148 @430**.
- Breadcrumb links **20px tall** (`category.css:4`, `product.css:4`).
- Footer links **41px** (`site.css:175` min-height:40px) + footer phone links **22px** (`.footer-contact a{display:inline;padding:0}`, `site.css:180`).
- Logo link **38px tall**; at ≤400px header icon buttons shrink to **40px wide** (`site.css:220` `.icon-btn{width:40px}` — breaks the 44 rule exactly on small phones).
- Filter checkbox rows **36px** (`category.css:17` min-height:36px; checkbox itself 18×18).
- Inline text links (`.d-link`, search hints, crumbs) 19–24px — WCAG exempts inline-in-text links, but phone-number/CTA-style links (letters "Read on vaanijyam.in →" 23px, contact phone links) are standalone actions.
Passing: header icons 44×44 (≥401px), nav links 44, Quick Buy 46, wish-btn 44, size pills 48, qty 48, buy buttons 54, filters toggle 48, drawer links 44, social 44, WA float 54, admin controls 44 (sign-in measured 0 small).
**Fix:** `.play{width:44px;height:44px}`; card-name link `display:inline-flex;align-items:center;min-height:44px`; breadcrumb a `padding:12px 4px;display:inline-block`; footer a `min-height:44px` and footer-contact a `display:inline-flex;min-height:44px;align-items:center`; logo `min-height:44px;display:inline-flex;align-items:center`; remove the ≤400px icon shrink (keep 44, reduce logo letter-spacing instead); filter-opt `min-height:44px`.

### H8. Keyboard/screen-reader path: no skip link, dialogs without focus management, 649 tab stops on shop
- **No skip-to-content link on any page**; header+drawer+search precede `<main>` in DOM. Shop has **649 focusables**, home 239 — keyboard/SR users must tab through every card (photo link + wish + quick buy + name link = 4 stops/product).
- Drawer (`site.js:46-58`): opens without moving focus in, no trap, no focus return; sets `aria-hidden` on container that may contain focus. (Closed state is safe: `visibility:hidden` removes it from tab order.)
- Search overlay: `role="dialog"` but no `aria-modal`, no trap, no return focus (does autofocus input + Escape — good).
- Quick-buy size picker (`category.js:110-129`): `aria-modal="true"` declared but no trap and no focus return on close — focus is lost to `<body>`.
- Product tabs (`product.html:138-151`, `product.js:237-249`): `role=tab` + `aria-selected` set by JS, but no `aria-controls`/`aria-labelledby` pairing and no arrow-key navigation (all 6 tabs are tab stops).
Positives verified: `:focus-visible` 2px brass outline (`site.css:19`, 4.67:1 on white — passes non-text 3:1), zero unnamed controls in rendered DOM on all pages, all inputs labelled (checkout/contact/pincode/search), `aria-pressed` on wish/size, `role=status/alert` toasts/errors, Escape closes overlays, `prefers-reduced-motion` kills transitions.
**Fix:** add skip link as first body element (`href="#main"`, `id="main"` on main, visible on focus); implement one shared dialog helper (store trigger, focus first control, trap Tab, Escape, return focus, `inert` background) used by drawer/search/quick-buy; tabs: add ids + aria-controls/labelledby + roving tabindex with ←/→/Home/End; reduce card tab stops (make photo+name one link, keep wish + quick buy).

---

## MED

### M1. Announcement bar wraps to 2 lines (55px) at all phone widths, eating fold
"PREMIUM INDIAN ETHNIC WEAR · JAIPUR · COD AVAILABLE" at 12.5px/.14em spacing (`site.css:22`) wraps at 360/393/430 → 55px + 65px sticky header = **120px before any content**. Combined with logo tagline duplicating the same words at 8px.
**Fix:** shorten phone text ("Jaipur · COD Available") or reduce letter-spacing/font ≤760px to fit one line (~36px), reclaiming ~19px of fold on every page.

### M2. Hero downloads 273KB; 139KB of it is `display:none` on phone
5 hero images in HTML (`index.html:102-106`): 36+51+46+53+86KB. Phone CSS hides figures 4–5 (`site.css:207` `nth-child(n+4){display:none}`) but `<img>` still downloads — **139KB wasted on every phone home load**. Only first image has `fetchpriority="high"`; none has width/height or srcset; all brand/product images are 640px wide, so laptop hero column (~735px CSS) and product gallery (~600px CSS, DPR2 = 1200px) upscale → softness on retina laptop/iPhone product view (gallery 353px CSS ×3 DPR = 1059px needed vs 640 supplied).
**Fix:** `<picture>`/srcset with media queries so phone never fetches figures 4–5; generate 960/1280w variants for hero + product main image; add `width/height` (or aspect-ratio) + `decoding="async"`; preload only the LCP hero image.

### M3. Render-blocking fonts, missing preconnect, 6 weights
Every page: Google Fonts CSS (Playfair 500/600/700 + Jost 400/500/600, `display=swap` — good) as a blocking stylesheet in head; storefront preconnects only `fonts.googleapis.com`, **not `fonts.gstatic.com`** (admin does it correctly). No font preload, no self-hosting. Text paints in fallback then swaps (FOUT + possible wrap shift — announcement/logo are wrap-sensitive).
**Fix:** add `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>` to all 16 pages; audit actual weight usage and drop unused weights; consider self-hosting woff2 subsets with `font-display:swap` + preload of the two critical faces.

### M4. No responsive images anywhere (0 srcset/sizes/width/height in the whole tree)
681 images, 32.86MB total (products 660 files/32.0MB, brand 20/0.83MB); median product image 43KB, mean 49KB, 42 files >100KB, largest `abeer-3.webp` 255KB, then 169/169/167KB. Card slot on phone is ~176px CSS (≈352–528 device px) but always receives the 640px file. CLS risk is low despite missing dimensions because containers use aspect-ratio (card 3/4.35, category 2/3, gallery 2/3, tiles) — verified in CSS — but bandwidth and retina sharpness (M2) both lose.
**Fix:** generate 320/480/640/960w WebP variants + `srcset/sizes` in card/gallery/hero templates; recompress the >100KB tail (42 files); keep aspect-ratio containers.

### M5. Google Maps iframe in footer of every page (+ second map on contact)
Lazy-loaded with title (good a11y), but still a third-party embed that loads on scroll-to-footer on all 16 pages; contact loads two maps. No `sandbox`, referrer policy present.
**Fix:** replace footer map with a static image/link ("Open in Google Maps") or click-to-load facade; keep live embed only on contact.

### M6. Contrast: palette mostly passes; brass-on-ivory and input borders fail
Computed ratios: ink/white 17.00, muted/white 5.96, muted/ivory 5.26, maroon/white 12.90, white/maroon 12.90, announce 10.55, brass/white 4.67, white/brass button 4.67, footer text 11.92/9.37, brass-light/footer 6.68, error 8.02, WhatsApp button white/#1f7a3d 5.37 — all AA pass. Failures:
- **Brass #9a6b1f on ivory #f7f0e3 = 4.12:1** (needs 4.5) — eyebrows/labels on ivory sections (insta strip, letters `.by`, admin eyebrow on cream also 4.12).
- **Input/card borders #e3d7c3 on white = 1.42:1** (needs 3:1 for UI component boundaries, WCAG 1.4.11) — form fields are hard to perceive for low-vision users.
- White glyph on WA float green #1faa55 = 3.03:1 (icon-only; borderline, passes non-text 3:1 by 0.03).
- Collection-tile/motion captions are white text over photo+gradient — ratio depends on photo; gradient bottom rgba(43,10,15,.8) helps but top of caption zone over bright photos is unverified.
**Fix:** darken brass for text-on-ivory to #7d5516 (6.60 on white; ~5.8 on ivory) or use maroon for eyebrows on ivory; darken `--line` for form controls to ≥ #b8a888 (≈3:1) while keeping decorative lines light.

### M7. Heading order skips and duplicate/generic metadata
- h1→h3 skips: account/letters/privacy/terms (h1 then footer h3s), letters cards h3 under no h2 on letters.html, footer h3s everywhere after content h2s is fine but on h2-less pages it skips. Home: h2 sections then letter-card h3s — correct. Product: h1 (empty in HTML, H3) → h2 Select Size/Qty — correct once filled.
- `category.html` missing meta description; `product.html` missing meta description; descriptions on account/privacy/terms are stubs ("Privacy Policy — Vaanijyam."). Titles are unique per page (good) but shop/category/product titles don't reflect the actual category/product in static HTML.
- Alt text: present everywhere (0 missing in DOM) but value is just product name repeated for every photo of that product; `imageAlts` in data are raw filenames ("1000822281.png") and unused — do not wire those in as alt.
- Duplicate product descriptions in data: one boilerplate text ×44 products, another ×27, 11 products with no description, 21 with no images — thin/duplicate content if pre-rendered (H3) without cleanup.
**Fix:** footer headings → h2 visually-hidden or demote pattern consistently; add real descriptions; alt = "{name} — {category}, photo {n}"; dedupe/expand descriptions before pre-rendering.

### M8. Shop/home DOM scale hurts low-end phones beyond bytes
Shop: 154 cards, 35,731px tall, 649 focusables, filter re-render rebuilds all cards' innerHTML + rebinds listeners per keystroke (`category.js:182-204`, search input → renderGrid). Home: 84 motion tiles + 13 arrivals + 8 collections + 6 insta = 239 focusables, 8,765px tall @393.
**Fix:** pagination/load-more (H4), debounce search render, event delegation instead of per-card listeners.

---

## LOW

- **L1. Tiny text:** logo tagline 8px on phone (`site.css:203`), eyebrows 11.5px, announce 12.5px, card-meta 13px. Legible-ish as decoration, but tagline at 8px is below comfortable reading; consider dropping tagline on phone (also helps M1).
- **L2. Scripts at end of body without defer** — acceptable (not render-blocking in head), but inline home/collections scripts block footer parse; move to external deferred files for caching.
- **L3. Hero uses `30vh/38vh`** (`site.css:64,206`) not `svh/dvh` — Safari chrome collapse resizes hero mid-scroll; admin already uses `100dvh`. Switch hero rows to `svh`.
- **L4. Reduced motion** kills transitions/smooth-scroll but hover video autoplay (desktop) and card image zoom transitions are covered only via the global transition kill; ensure motion videos don't autoplay under reduced-motion.
- **L5. `viewport-fit=cover` + safe-area** used for WA float/footer-base (good); sticky header has no safe-area top padding (fine in portrait Safari, check landscape notch).
- **L6. Duplicate phone numbers in footer** (+91-7426877067 and +91-9829000000) — content accuracy, flagged for owner verification, not a code defect.
- **L7. Admin:** sign-in clean at all widths (0 small targets, no overflow, labelled inputs, 44px controls, focus outline); but 108KB unminified JS (admin.js 63.6KB + core.js 41.9KB) + 1MB products fetch before login (H4); tables `min-width:640px` inside overflow-x wrapper (acceptable pattern); post-login phone layout UNVERIFIED in this audit.

## What already passes (verified — keep)

- **No horizontal page overflow** on any of 17 pages at 360/393/430 or laptop; intentional scrollers (subcat strip, motion row, thumbs, size-guide table wrap) scroll internally.
- Sticky header 65px does not cover content (in-flow sticky, not fixed overlay); filters sticky `top:80px` on laptop clears header.
- Landmarks on every page (header/nav/main/footer), `lang="en"`, single h1 per page, breadcrumb aria-label + aria-current on product.
- All rendered images have alt; all inputs labelled; inputs 16px (no iOS zoom); autocomplete tokens on checkout/contact (name/tel/address-level/postal-code).
- Lazy loading on card/collection/insta/thumb/cart images and map iframes; `fetchpriority=high` on first hero image; video `preload="none"` + playsinline + muted.
- CSS/JS payloads themselves are lean: worst page CSS ≈20KB raw (~5.7KB gzip), shop JS ≈26KB raw. The weight problem is data + images, not code.
- Focus-visible outline, aria-pressed states, live regions for toast/errors, Escape handling, reduced-motion support.

## Measured summary table (393px unless noted)

| Page | Doc height | Small targets (<44px) | Images (loaded) | Resources | Transfer* | Focusables |
|---|---|---|---|---|---|---|
| index | 8,765 | 97 | 32 (13) + 84 posters | 98 | 4,634KB | 239 |
| shop | 35,731 | 136 | 141 (18) | 27 | 2,416KB | 649 |
| category?cat=dresses | 5,088 | 30 | 16 (8) | 17 | 1,344KB | 89 |
| collections | 2,906 | 14 | 8 (8) | 14 | 1,342KB | 33 |
| product?slug=maharaja | 3,067 | 15 | 2 (2) | 10 | 1,190KB | 40 |
| cart/checkout/account/wishlist | 1,650–2,058 | 13–14 | 0 | 5–6 | 23–28KB | 24–27 |
| contact/story/letters/policy/etc. | 1,714–3,656 | 15–19 | 0–1 | 5–6 | 23–104KB | 26–33 |
| admin (sign-in) | 852 | 0 | 0 | 5 | 1,120KB | 3 |

\*Uncompressed local transfer; products.json portion gzips 1,026KB→50KB if host compression is on (not configured in tree).

## Priority fix order

1. H1+H2+H3 together: pre-render product/category pages with real title/meta/OG/JSON-LD/canonical, remove noindex from money pages, add robots/sitemap — one build step fixes the whole SEO cluster.
2. H4: cap motion tiles, split/dedupe products.json, paginate shop, host compression+cache headers.
3. H5+H6: hero CTA, sticky product buy bar, WhatsApp float deconfliction.
4. H7: one CSS pass for tap targets (play/card-name/breadcrumb/footer/logo/filter/icon-shrink).
5. H8: skip link + shared dialog focus helper + tabs pattern.
6. M1–M8, then L1–L7. Re-run this measurement harness after fixes; founder iPhone Safari fold check remains the final gate.
