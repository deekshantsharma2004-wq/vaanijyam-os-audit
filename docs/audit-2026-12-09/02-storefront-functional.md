# Vaanijyam Deep Audit — Direction 2: Storefront Functional Correctness

Date: 2026-12-09 · Scope: `~/workspace/vaanijyam-build/copy/` (16 HTML pages, `data/products.json`, `data/categories.json`) · READ-ONLY audit, no site files edited.
Rules applied: real data only, no invented claims/email, DEMO honesty, professional English.

## Possible-mistakes list (written before testing)

1. Search substring-only: multi-word, synonyms ("kids"), hyphen/space variants may return 0 or partial results.
2. Filters may use base price only, ignoring price-by-size; size filter may include out-of-stock sizes.
3. Quick Buy picker may show base price while charging a higher size price; repeat adds may exceed stock.
4. PDP qty cap may be per-add only, bypassed by adding twice or by cart "+" beyond stock.
5. Cart/checkout may trust localStorage blindly: corrupt JSON, wrong types, negative/huge qty, stale prices.
6. One corrupt wishlist entry may break the whole listing grid.
7. Checkout guards may accept invalid phone/PIN, ₹0 orders, or die silently leaving a native form submit (personal data in URL).
8. Category counts on collections page may disagree with category grids; zero-photo products may also be category-less and unreachable.
9. Unknown category/product URLs may render invented titles instead of a not-found state.
10. Dead links/buttons, placeholder phone numbers, unverified claims (free shipping/worldwide/secure payment) contradicting DEMO honesty.
11. Filter/sort state may be lost on back/forward because only `q` is in the URL.
12. Badge counts may disagree between pages because each JS file counts the cart differently.

## Method

- Served `copy/` over local HTTP; drove headless Chromium (Playwright-core from `~/workspace/tools/pw`, Chromium 1255) at 1280×900 and 393×800.
- External requests (fonts, Maps, social, wa.me) and image/media/font loads were route-aborted for determinism; therefore external-link liveness and image rendering were verified by file existence + data checks, not by loading them. Console/page errors below exclude those deliberate aborts.
- Exercised: all 16 pages load; search (13 queries); size/price/combined filters; all 4 sorts; Quick Buy (picker, single-size, all-out-of-stock, Esc, repeat-to-cap); PDP (gallery thumbs, sizes, price-by-size, qty cap/floor, add-without-size, pincode ×5, tabs, WhatsApp href, unknown/no slug, zero-photo, all-out-of-stock); cart add/inc/dec/remove/empty; wishlist toggle/remove/PDP sync; checkout empty/invalid/valid COD+prepaid/back-forward; corrupt localStorage matrix (9 cart variants × 5 pages, 5 wishlist variants × 3 pages); drawer/search overlay; index/collections/letters/contact specifics; internal-link crawl of rendered DOM.
- Data audit in Python against both JSON files (counts, duplicates, price/stock anomalies, image-file existence).
- Note: a first long test run was interrupted by a runtime restart and its `/tmp` output lost; the full suite was re-run in faster chunks and every result below is from the completed re-runs.

## Verdict

Core shopping flow works and counts are exact, but the storefront is **not safe to show as-is**: an unverified placeholder-looking phone number is on every page, corrupt localStorage can blank the shop/PDP and turn checkout into a native GET form leaking personal data into the URL, stock caps are bypassable, and 21 products are unreachable by category. 4 HIGH, 11 MED, 10 LOW.

---

## HIGH

### H1. Unverified phone number `+91-9829000000` on all 16 pages
- Evidence: 17 occurrences (footer of every page, e.g. `index.html:432`, `cart.html:166`; twice on `contact.html:125,189`). It appears nowhere in `data/products.json`/`categories.json`; the only verified number in data and brief is `+91-7426877067`. The `…00000` pattern reads as a placeholder.
- Repro: open any page footer → "Store open Mon–Sun, 9am–9pm / +91-9829000000" with `tel:+919829000000`.
- Fix: remove it everywhere, or replace only after client verification in writing. Do not ship a guessed number (real-data rule).

### H2. Corrupt cart localStorage blanks shop/PDP; checkout dies and leaks form data into the URL
- Evidence (seeded `vaanijyam_cart`, then loaded page):
  - `"{}"` or `"\"hello\""` → shop renders **0 cards**, PDP name blank; pageerror `readCart(...).reduce is not a function` (`assets/js/category.js:68-69`, `assets/js/product.js:73-75` — `JSON.parse(...) || []` does not guarantee an array, and `paintCartCount()` runs first in `init()`, killing the whole page script).
  - `"[null]"` → shop/PDP same crash (`Cannot read properties of null (reading 'qty')`); checkout script dies at `assets/js/checkout.js:22` (`reading 'price'`), leaving the form visible with ₹0 total. Submitting then performs a **native GET submit**: URL becomes `checkout.html?name=TestUser&phone=9876543210&address=1Street&city=Jaipur&state=&pincode=302018&payment=cod` — personal data in URL/history/logs.
  - Invalid JSON (`{oops`) is handled correctly everywhere (empty cart, 154 cards).
- Fix: one shared sanitizer used by site/category/product/cart/checkout: parse → require array → keep only items with string `slug`, finite `price >= 0`, integer `qty` clamped 1–10; drop the rest and rewrite storage. Add `method="post"` + `onsubmit="return false"` guard (or `action="javascript:void(0)"` equivalent) so a dead script can never GET-submit personal data.

### H3. Stock cap is bypassable — cart can exceed real stock
- Evidence: Anika Kurta Set stock is 3 per size. PDP qty stepper correctly caps at 3, but Add-to-Cart twice → cart qty **6**. Cart page "+" on a qty-3 Anika line → qty **7**, subtotal ₹6,965. Quick Buy repeat also only caps at 10.
- Cause: `assets/js/cart.js:35-41` (`add`) and `cart.js:79` (inc) clamp only to 10, never to size stock; cart items don't carry stock.
- Fix: store `stock` on the cart item at add time (from PDP/Quick Buy size data) and clamp every add/inc to `min(10, stock)`; toast "Only 3 available in this size" when clamped instead of "added to your bag" (see L8).

### H4. 21 zero-photo products are also category-less and unreachable by browsing; unknown categories render invented titles
- Evidence: the 21 zero-photo products (8 bathrobes, 13 kids styles) have `category: null, categories: []`; they appear only in Shop-all (154), search ("bathrobe" → 8) and direct PDP links — no nav, category, collections tile or subcat strip reaches them. `data/categories.json` itself lists them under `unresolvedCategories` with `name: null` ("Name not invented" — correct). But `category.html?cat=bathrobes` / `?cat=kids` / `?cat=nope` renders an invented humanized title ("Bathrobes — Vaanijyam, Jaipur", "0 products") instead of not-found (`assets/js/category.js:263-265`).
- Fix: get the real category names from the client/live API before creating tiles (do not invent "Bathrobes/Kids" as official categories); until then keep them honestly in Shop-all only. For any unknown `cat` slug, render a proper "Category not found — browse all products" state, not a fabricated title.

---

## MED

### M1. Quick Buy picker hides price-by-size; cards show base price with no "from"
- Repro: Shop → Quick Buy "Aarna Dupatta Suit" → picker header says "₹1,195 — choose a size", size pills show no prices; choosing 4XL (48) adds **₹1,295** to cart. 17 products have higher 4XL+ prices (₹100 more). PDP does update price on size select (₹1,195 → ₹1,295 ✓).
- Cause: `assets/js/category.js:112-116` prints only `money(p.price)`.
- Fix: price on each size pill when it differs (e.g. "4XL (48) · ₹1,295"); card/PDP initial price as "From ₹1,195" for those 17.

### M2. Price filter and price sort use base price only
- Evidence: "Under ₹1,000" (100 products) includes Garnet Co-ords (base ₹999, 4XL+ ₹1,099) and 12 other 7XL styles whose large sizes cost ≥₹1,000; combined 7XL+Under-₹1,000 returns 13 products, most of which cannot actually be bought in 7XL under ₹1,000.
- Cause: `assets/js/category.js:148,151-152` test `p.price` only.
- Fix: band-test against size prices (match if any in-stock size price is in band), or label the filter "By starting price".

### M3. Size filter and card size lists include out-of-stock sizes
- Evidence: size filter M (38) → 104 products but only 103 have M in stock (Megh is 0 in every size yet listed, Quick Buy only toasts "out of stock"); 4XL (48) → 20 vs 19 in stock (Aarzoo 4XL/5XL stock 0, correctly disabled in picker/PDP ✓). Cards print all sizes unmarked (`category.js:166-167`).
- Fix: filter on in-stock sizes (or add "include out of stock" only if intended); mark Megh-type cards "Out of stock" and disable their Quick Buy.

### M4. Checkout validation is weak and inconsistent with PDP
- Evidence: phone `1234567890` + PIN `000000` → demo order accepted (PDP pincode check correctly rejects `000000`/`012345`). Phone `09876543210` (common Indian format) rejected; `+91 98765 43210` accepted. State field never validated. A qty-0 cart line produces a **₹0 demo order**; negative/qty-999 lines produce ₹2,985 / ₹9,94,005 totals (see M6).
- Cause: `assets/js/checkout.js:40-42` (`phone.length !== 10`, `/^\d{6}$/`).
- Fix: shared validators — mobile `/^[6-9]\d{9}$/` after stripping `+91`/`0` prefixes, PIN `/^[1-9]\d{5}$/` (same as PDP); revalidate cart lines (qty ≥ 1, total > 0) before enabling submit.

### M5. One corrupt wishlist entry breaks the whole shop grid
- Evidence: `vaanijyam_wishlist = "[null]"` → shop grid replaced by "Products could not be loaded. Please order on WhatsApp…" (false message; data loaded fine), wishlist page crashes (`reading 'image'`). Stale wishlist entries (deleted slug, old price ₹1) render forever with a dead PDP link; wishlist price is never revalidated against data.
- Cause: `assets/js/category.js:88-89` (`readWish`/`inWish` assume object items; throw is swallowed by the fetch `.catch` at `category.js:274-278`), `wishlist.html:164-173` inline script.
- Fix: same sanitizer as H2 for wishlist; on wishlist page, re-resolve slug/price/image from `products.json` and drop unknown slugs.

### M6. Cart badge/total disagree across pages for malformed items
- Evidence: qty `-3`/price `-995` → badge **-3** on shop/PDP but **1** on cart/checkout/index, line total shown as +₹2,985; qty `"2"` (string) → badge **"02"** on shop/PDP (string concat); qty `0` → badge 1, total ₹0, checkout enabled; item without slug → cart page empty but checkout charges ₹200 and badge shows 2.
- Cause: four different counters — `site.js:17-20`, `category.js:69`, `product.js:75`, `cart.js:18`, `checkout.js:24` — each coercing differently.
- Fix: single shared cart module + sanitizer (H2); delete per-file counters.

### M7. Unverified claims contradict DEMO honesty
- Evidence: PDP trust line "Free Shipping · 7-Days easy return and exchange · We ship Worldwide · Cash on Delivery available" (`product.html:124`); home/collections "COD available, plus secure online payment" and "We Ship Worldwide" (`index.html:184-186`, `collections.html:111-113`) — while checkout says shipping is "confirmed before dispatch" and no payment is taken. PDP tabs reproduce live `infoSections` verbatim: "Secure online payments via Razorpay", "Order tracking available via SMS/Email", "Delivery to all major cities across India", "All products are 100% authentic and original", "Gift wrapping service available on request", HELP says click "Buy Now" (button is "Quick Buy"). Email addresses in that data (`info@…`/`ninfo@…`, 308 occurrences each in JSON) are correctly stripped at render (`product.js:56`) — no email reaches the page ✓.
- Fix: verify each claim with the client or remove/qualify for the demo ("On the live store…"). Fix "7-Days" grammar. Align HELP tab button names with the actual UI.

### M8. Contact form: phone field is collected but never sent; empty form opens WhatsApp
- Evidence: filled name+phone+message → WhatsApp text contains name and message, **phone omitted**. Empty submit opens WhatsApp with "Hello Vaanijyam, I have a Custom Order query."
- Cause: `contact.html:140-142` inline handler never reads `f.phone`, no validation.
- Fix: include phone in the message (or remove the field); require at least a message before opening WhatsApp.

### M9. Filter/sort state lost on back/forward
- Evidence: `shop.html?q=dress` + price filter → open product → Back: search text restored (from URL) but price checkbox unchecked and results unfiltered. Size/price/sort are never written to the URL (`category.js:253-254,279-282`).
- Fix: sync state to URL via `history.replaceState` (`?q=&size=&price=&sort=`) and restore on load/`popstate`.

### M10. Search gaps
- Evidence: "kids" → 0 (13 kids products exist, category-less per H4); "co ord" → 31 vs "co-ord" → 35; search matches only name/category/slug substring (`category.js:144-146`) — no description/fabric terms, no multi-token AND.
- Fix: tokenized search over name+category+description; add honest synonyms only from real data (e.g. size labels "5-6 years" already searchable via size filter, not search).

### M11. "Admin OS" linked from drawer + footer of every customer page
- Evidence: `admin/index.html` linked twice per page × 16 pages. Acceptable only while this is a founder-only demo; on any public deploy it advertises the admin surface.
- Fix: remove from storefront chrome before public deploy (keep direct URL for founder review).

---

## LOW

- **L1. Size-filter order scrambled** after 7XL: `1-2 year, 10-11 years, 108*108, 11-12 years, 2-3 years…` (`category.js:209-212` sort only knows XS–7XL). Fix explicit order list incl. kids/bedsheet sizes.
- **L2. Category order inconsistent**: shop subcat strip and collections grid order Bedsheets before Plus Size; nav and home tiles order Plus Size before Bedsheets. Counts themselves are exact (below).
- **L3. Home "Quick Buy" is not Quick Buy**: New Arrivals cards' Quick Buy is an `<a>` to the PDP (`index.html:251`), unlike shop Quick Buy which adds to bag. Rename to "View" or implement add.
- **L4. Letters links all identical**: 6 letter cards → same `https://www.vaanijyam.in/blog` (no per-letter URL/anchor); home "Read More" ×6 → `letters.html` top. Acceptable if blog has no deep links, but label honestly.
- **L5. Dead code**: `.nav-toggle`/`#mainnav` handlers in `category.js:250`, `product.js:253` match nothing in any page (drawer in `site.js` is the real nav and works). `category.html` with no `cat` duplicates Shop-all under title "Shop".
- **L6. Megh (all out of stock) PDP**: Add/Quick Buy correctly disabled, but qty stepper and "Order on WhatsApp" remain enabled with a normal order message (`product.js:118-125,183-184`). Disable or change WhatsApp text to an enquiry.
- **L7. Toast lies at cap**: repeat Quick Buy at qty 10 still toasts "added to your bag" when nothing was added (`category.js:105`, `cart.js:38`).
- **L8. Checkout empty state** still shows Order Summary aside ("Your bag is empty · Total ₹0") beside the empty message. Hide aside when empty. (Empty guard itself works: form hidden ✓.)
- **L9. Size guide omits kids (1-2…11-12 years) and bedsheet (108*108) sizes** that filters/PDP sell. Add rows or a note.
- **L10. Data anomalies (source data, not UI)**: Rhea Handblock stock `101110` per size; Little Cars total stock 1100; duplicate product name "Tarang" ×2 (slugs `tarang`, `tarang-2`, both Bedsheets ₹995 — cards indistinguishable); 11 products with empty description (PDP desc blank, DETAIL tab still renders); `mrp`/`sku` null for all 154; 84 products have `videoUrl` used only in home "Styled in Motion", never on PDP.

---

## What passed (evidence)

| Area | Result |
|---|---|
| All 16 pages | Load with no page errors / no local 4xx (external aborted by design); titles/H1 present (PDP H1 fills after data load) |
| Shop grid | 154 cards, "154 products", exactly 21 "Photo unavailable" placeholders, no broken-image icons |
| Search | lehariya 16 · co-ord 35 · dress 16 · bedsheet 21 · bathrobe 8 · plus size 19 · dupatta suit 44 · MAHARAJA 1 · padded "  dress  " 16 · nonsense 0 with Clear-filters recovery |
| Size filters | S 89 · M 104 · 7XL 15 · 108*108 21 · 5-6 years 13 · 1-2 year 6 (all match data; in-stock caveat M3) |
| Price filters | Under ₹1,000: 100 · ₹1,000–1,499: 41 · ₹1,500–1,999: 10 · ₹2,000+: 3 (sums to 154) |
| Combined filters + clear | 7XL+Under-₹1,000 → 13; Clear restores 154 |
| Sort | price-asc ₹550→₹2,295 monotonic; price-desc reverse; name A–Z verified; featured = data order (bedsheets first — consider curating) |
| Categories | co-ord 34 · two-piece 11 · dupatta 44 · dresses 16 · lehariya 16 · plus-size 19 · bedsheets 21 · tyohaar 15 — each equals `categories.json` productCount and collections tile "N styles" |
| Quick Buy | Multi-size picker opens, Esc closes; Aarzoo 4XL/5XL disabled "(out of stock)"; single-size Maharaja adds directly; Megh all-out toasts, adds nothing; badge updates |
| PDP | Gallery 6 thumbs switch main image; price-by-size ₹1,195→₹1,295; add-without-size blocked with toast; qty cap = stock (Anika 3) and floor 1, buttons disable; WhatsApp href carries name/price/size/qty and updates live; pincode valid/invalid honest (no invented date/serviceability); tabs switch; unknown/no slug → honest not-found + WhatsApp; zero-photo PDP placeholder + breadcrumb without fake category; single-size auto-selected |
| Cart | Render/subtotal math exact (₹1,295×2+₹650=₹3,240); inc cap 10, dec floor 1, remove, empty state + summary hide; zero-photo line placeholder |
| Wishlist | Toggle from card + PDP, persists, remove works, PDP button state syncs ("Saved to Wishlist") |
| Checkout | Empty → form hidden, empty message; invalid → error shown, no order; valid COD/prepaid → DEMO reference, "no payment taken / no real order" honesty, cart cleared; back/forward after order → empty checkout (no duplicate order) |
| Corrupt storage (handled cases) | Invalid JSON cart/wishlist → treated empty everywhere; XSS payloads in cart/wishlist names render escaped, `window.__xss` never fired |
| Shell | Drawer open/Esc-close, search overlay submits to `shop.html?q=bathrobe` → 8; mobile (393px) filters panel hidden until toggle, `aria-expanded` updates |
| Home/collections | New Arrivals 13 (= `isNewArrival` count), 8 collection tiles, Styled in Motion 84 videos (= `videoUrl` count, preload=none), Instagram strip 6 |
| Links | Rendered-DOM crawl: every internal href target file exists; all 154 product slugs linked from shop; no `href="#"`/empty hrefs. External/social/blog/maps links not fetched (aborted) — liveness UNVERIFIED |
| Account page | Honest demo copy, no fake sign-in form |

## Data integrity (`data/products.json` + `categories.json`)

- 154 products, 0 duplicate slugs, 0 duplicate IDs, 0 missing name/price; price range ₹550–₹2,295; 17 products price-by-size (priceMax = base+₹100, consistent).
- 660 image references, all unique, **all files exist** on disk; 21 products with zero images (H4).
- Every product has sizes; exactly 1 all-out-of-stock (Megh); 7 zero-stock size rows total; `totalStock` = sum of size stock for all 154; `sizesAvailable` consistent for all 154.
- Category membership: 133 products in ≥1 named category (43 in two, e.g. Plus Size overlap — grids count them in each, matching declared counts); 21 in none (H4). All `productIds` in categories resolve.
- `infoSections` on all 154 (DETAIL/CARE/SHIP/INFO/HELP; WHY US? on 16 Lehariya-range products, fallback text otherwise); contains unverified emails — stripped at render ✓, other claims per M7.
- Anomalies: L10 (Rhea stock 101110, Tarang duplicate name, 11 empty descriptions, mrp/sku all null).

## Fix order (prescription)

1. H1 remove placeholder phone; M11 plan Admin-link removal before public deploy.
2. H2+M5+M6 one shared cart/wishlist sanitizer + checkout form GET-leak guard.
3. H3 stock-aware cart clamp + honest toasts (L7).
4. H4 client-confirmed category names for the 21; unknown-cat not-found state.
5. M1/M2/M3 price-by-size honesty in picker, cards, filters; out-of-stock marking.
6. M4/M8/M9/M10 validation, contact phone, URL state, search tokens.
7. M7 claim verification pass with client; LOW polish.
