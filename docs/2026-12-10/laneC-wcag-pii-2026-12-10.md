# Vaanijyam Lane C — WCAG/perf measured + manager/PII tightening
Date: 2026-12-10 IST · No credentials, no live data, no deploy, founder not messaged.

## ⚠️ BLOCKER — fixes/tests NOT applied (approval needed) — SUPERSEDED by §5 Lane C2 (2026-12-10)
The first directory-listing tool result in this lane failed an execution-risk
check, with a system instruction not to run/test/edit that content or make
exceptions, and to ask before proceeding. Therefore this lane did **read-only
static measurement only**: no code edits, no test/harness execution, no
screenshots (rendering runs the JS), no unauthorized-probe execution.
Everything below is measured from file text/sizes; the fix list in §4 is exact
and ready to apply once the parent/founder approves processing this code.
Do NOT claim Lane C fixes done or tests green from this report.

## 1. WCAG 2.2 AA — measured (static, computed)
Contrast computed with the WCAG relative-luminance formula from CSS tokens.
AA text threshold 4.5:1 (3:1 large text / non-text UI & focus).

Storefront (`assets/css/site.css` tokens) — all sampled text pairs PASS:
ink/white 17.00 · muted/white 7.62 · muted/ivory 6.72 · maroon/white 12.90 ·
brass/white 6.60 · brass/ivory 5.82 · white-on-brass button 6.60 ·
announcement 10.55 · footer text 11.92 · footer muted 9.37 ·
brass-light/footer 6.68 · disabled Quick Buy 5.73.
Non-text: `--line-strong:#97835f` on white 3.67 PASS (old #b8a888 was 2.33).
Focus: brass outline on light 6.60 PASS; on dark footer overridden to
brass-light 6.68 PASS (site.css Child-C block). WhatsApp float white/green
3.03 — icon-only, ≥3:1 non-text PASS, marginal.

Admin (`admin/admin.css` tokens) — text pairs PASS:
ink/bg 14.37 · muted/bg 5.34 · muted/surface 6.00 · gold/bg 4.99 ·
gold/surface 5.61 · gold-soft/maroon 5.38 · cream/maroon 11.38 ·
ok 5.56 · warn 5.22 · bad 6.46 · white-on-gold 5.70.
FAIL (non-text): input/control borders `--line:#E4D8C3` 1.39 and
`--line-strong:#D8C6A4` 1.65 on surface — below 3:1 for identifying inputs
(WCAG 1.4.11). Focus outline gold on maroon sidebar 2.26 — below 3:1
(1.4.11/2.4.13 focus appearance); gold on light bg 4.99 PASS.

Tap targets (task bar ≥44px; WCAG 2.2 AA 2.5.8 minimum is 24×24):
- Storefront: icon-btn/wish/nav/drawer/search/footer/social all 44px in CSS;
  `.icon-btn` restored to 44px at ≤400px; filter/radio inputs 20–24px but
  wrapped in 44–52px labels, so effective target ≥44. PASS at 44 bar (static).
- Admin: base btn/chip/input/icon-btn/nav = 44px, BUT density overrides drop
  below 44: nav buttons 40/36/32/31/27px (admin.css:287,346,358,365,401,558),
  side-link 38→24px, btn 40 / btn-sm 36 / chip 38 / inputs 40 (546–550),
  link-btn 36, watch-row 40, ops inputs/selects/check 40, saved-view input 36.
  All ≥24px, so AA 2.5.8 likely passes; the ≥44 product bar FAILS in admin
  dense breakpoints. Which breakpoint applies at 393px needs rendered check
  (blocked above) — do not claim either way for phone admin.

Labels/aria/keyboard (static census): all 17 storefront pages `lang="en"`,
viewport without maximum-scale/user-scalable (zoom allowed), unique titles
except generic product shell, `<main>` on 17/17, skip-link on 16/17 (404
lacks it — minor), aria attrs 20–42/page, static imgs 12/12 with alt,
no `outline:none` anywhere, only tabindex="-1" (20, programmatic focus).
Admin: no skip link, `<main id="view" tabindex="-1">`, nav/search/bell
aria-labelled, role=status/alert present. JS-generated form labelling and
actual keyboard order/focus-trap in drawer/search/modal: NOT verified
(requires running the code — blocked). Text scaling: rem/px mix, smallest
text 9–11px present (logo small, eyebrows, admin nav-group) — 200% zoom
reflow at 360/393/430 NOT rendered (blocked); static guards exist
(overflow-x:clip, wrap rules, text-size-adjust:100%).

Verdict: storefront sampled AA contrast/targets PASS statically; admin has
2 measured non-text contrast FAILs + sub-44 density targets. **WCAG AA
conformance overall: UNVERIFIED** (no rendered/keyboard/SR test this lane).

## 2. Performance — measured substitute (Lighthouse unavailable)
No lighthouse/chromium/chrome binary on PATH in this environment — no
Lighthouse score exists; none invented. Measured file weights (raw/gzip):
- Home: index.html 26,844/7,994 + site.css 21,854/5,740 + api.js 14,288/4,653
  + store.js 14,931/4,773 + site.js 5,598/1,848, then runtime fetch
  products.json 1,025,865/50,092 + categories.json 28,549/5,006.
- Shop/category: + category.css 7,102/2,397, category.js 31,430/9,419,
  cart.js 3,510/1,383. Product: product.js 23,014/6,893 + product.css
  7,243/2,199. Checkout: checkout.js 10,615/3,716 + pages.css 6,209/2,015.
- Admin: index 17,382/3,886 + admin.css 52,420/11,511 + core.js
  353,779/88,042 + admin.js 333,764/77,609 (≈166KB gzip JS before state).
- Images: 660 product WebP, total 33,577,670 B, median 43,932, p90 86,416,
  max 261,176; 20 brand WebP total 874,502, median 40,177.
- Render-blocking: every page loads Google Fonts CSS + site.css (+page CSS)
  and classic scripts api.js/store.js (+page JS) with **no defer/async**
  (grep: zero defer on script tags). Fonts preconnect present on 16 pages.
- Images: loading="lazy" present (11 static + JS conditional), one
  fetchpriority="high" hero; **srcset: 0** anywhere; width/height attrs only
  on 17 static imgs — JS-rendered cards rely on CSS aspect-ratio.
Top perf issues: (1) 1.03MB products.json fetched on home/shop/PDP/
collections/wishlist/checkout before render; (2) render-blocking classic
scripts in head; (3) no srcset — phone downloads same image as laptop;
(4) admin ~688KB raw JS. LCP/CLS/INP/TTFB: UNVERIFIED.

## 3. Manager/PII role matrix — audited in code (worker.js, current local)
Roles: owner, manager, staff, warehouse, sales, support, marketer, viewer.
- Owner: unrestricted; sole holder of user mgmt, snapshots (create/list/
  download/export), reset-demo. Good.
- **Manager = near-owner (LEAK, assessment must-fix 10 still open):**
  PROTECTED.manager = ["staff"] only (worker.js:929); filterStateForRole
  returns FULL state incl. finance+PII (1061); /api/admin/export allowed
  owner+manager (1771); can edit prices/payments/expenses/credits/settings
  via whole-state PUT; only deletions/audit/ledger rewrite barred for
  non-owner. Manager credential compromise = full money+PII blast radius.
- **Marketer full PII (LEAK):** masking only warehouse/viewer (1064);
  marketer gets full customers/orders/leads/chats PII in GET payload though
  orders/shipments/returns/ledger/finance are write-protected (934) and
  finance stripped (938).
- Staff/sales/support: finance stripped from GET + write-protected, but
  full customer/order/lead/chat PII in payload; /api/admin/history allows
  staff/sales/support full audit/ledger/events records unmasked (1530–1546).
  Support/sales plausibly need contact PII; generic "staff" and history
  access are excessive.
- Warehouse/viewer: finance stripped; structured PII blanked + whole-payload
  scrub (names/addresses/phones/PINs/emails, free-text redaction) — strongest
  part of the matrix. Viewer read-only (PUT 403) but still sees order
  totals/creditApplied (revenue) — finance visibility leak, minor.
- Existing harness coverage (read, not run): staff tamper 403s, viewer
  masking/read-only, warehouse masked-save restore, snapshot/history/
  cod-expiry 403 for viewer, copilot finance refusal. **No harness probes
  exist for manager limits, marketer PII, sales/support/warehouse export,
  or history PII** — that is the gap Lane C was to close.

## 4. Exact fixes ready to apply on approval (NOT applied)
Backend (worker.js): (a) manager: add FINANCE_PROTECTED+settings+products+
backupLog to PROTECTED.manager or a defined manager allowlist; remove manager
from /api/admin/export (owner-only) or export masked; strip/mask finance for
manager GET if owner decides manager ≠ finance — **needs founder policy call:
does manager see/edit money?** (b) marketer: extend warehouse/viewer masking
branch to marketer (structured blank + scrub) with save-back restore like
warehouse, or strip customers/leads/chats/orders PII fields; (c) history:
owner/manager only, or mask records for staff/sales/support; (d) viewer:
zero order totals/creditApplied; (e) add harness probes: each non-owner role
× {export, snapshot, reset, users, history, state GET PII scan for known
phone/email/address needles, PUT finance/price tamper} expecting 403/masked.
WCAG: admin `--line-strong` darken to ≥3:1 on surface (e.g. #97835f = 3.67
as storefront), input border use it; sidebar focus outline gold-soft
(5.38 on maroon); restore ≥44px in admin density breakpoints or formally
accept 24px AA bar; skip-link on 404 + admin.
Perf: defer on classic scripts (verify order deps api→store→page), split/
slim products.json (list vs detail payload), srcset/sizes for card images.
Then: run core.test.js, admin-css-coverage, local_harness; screenshots
phone393+laptop1440 only for changed UI; independent checker before deploy.

## Coverage statement
Covered: assessment read in full; static CSS/token contrast computation,
target/label/aria census, file-weight measurement, worker.js role matrix +
route guards, harness test inventory (read-only). NOT covered: any code
execution, rendered layout at 360/393/430/1440, keyboard/SR behaviour,
Lighthouse, live site/API, real D1. No scores invented; no edits made.

## 5. Lane C2 fixes applied (2026-12-10, founder-ordered fix round; no deploy)
Supersedes the §blocker above: parent authorized processing/editing/testing
this workspace code. No credentials, no live data, real records untouched.

WCAG (copy/admin/admin.css, copy/404.html, copy/admin/index.html):
- `--line-strong` #D8C6A4 (1.65) → #97835F: 3.61:1 on surface, 3.67 white,
  3.43 surface-2, 3.21 bg — ≥3:1 non-text (1.4.11). Input/select/textarea,
  .btn-ghost, .chip, copilot input borders now use it.
- Sidebar focus outline gold-soft: 5.38:1 on maroon, 6.57:1 maroon-deep
  (was gold 2.26 FAIL).
- Tap targets ≥44px restored for content controls: laptop compact btn/
  btn-sm/chip/input/summary 40/36/38/40/40 → 44; link-btn 36→44, watch-row
  40→44, saved-view input 36→44, ops inputs/selects/check/assign/bulk
  40→44, copilot-chip →44, phone drawer side-link 40→44.
  EXCEPTION (documented, feasible-limit): laptop sidebar nav stays compact
  (27px, 23.5px short-height) — 26 items + groups + footer must fit a 900px
  sidebar without scrolling; still ≥24px WCAG 2.2 AA 2.5.8. Phone drawer
  nav is 44px. Raising laptop nav to 44 needs a nav redesign (fewer items/
  scroll) — owner/design call, not done unilaterally.
- Skip-links added: 404 + admin (#view).

Perf:
- `defer` on all 58 external classic scripts (16 storefront pages + admin
  core/admin). Document order preserved (api→store→page). The two inline
  scripts depending on store globals (contact, wishlist) wrapped in
  DOMContentLoaded (deferred scripts run before it). Verified rendered:
  shop dump-dom has 96 product links with prices; home/wishlist/contact
  screenshots render correctly.
- NOT done (larger/riskier, noted): products.json 1.03MB split/slim,
  srcset/sizes for card images, admin JS bundle size. These need their own
  round with data-shape + image-pipeline changes.

PII (backend/worker.js):
- Marketer now in warehouse/viewer masking branch: structured PII blanked,
  free text redacted, whole-payload scrub (names/addresses/phones/PINs/
  emails/handles). PII-bearing collections added to PROTECTED.marketer
  (customers/leads/chats/customerNotes/reviews/issues/feedback/waitlist)
  + NO_CREATE; save-back restore generalized warehouse→warehouse+marketer
  (protected restored whole, tamper = no-op, masked save cannot wipe PII).
- Viewer + marketer revenue masked: order total/creditApplied/item
  unitPrice, shipment codAmount, return credit amounts, PO amountPaid → 0.
  Warehouse keeps COD totals (collects cash).
- History: staff/sales/support records scrubbed (known PII + generic
  phone/email + standalone PIN in detail/note/title); marketer/warehouse/
  viewer already 403. Owner/manager unmasked.
- Export owner-only: manager/marketer/sales/support/warehouse/viewer 403.
- Manager finance: KEPT VISIBLE in-app (filterStateForRole unchanged) —
  finance-blind manager is a pending OWNER policy decision, documented in
  code + harness probe name; not made unilaterally. Residual risk stands:
  manager can still edit prices/payments/settings via whole-state PUT and
  see full PII until owner decides.

Harness probes added (backend/local_harness.mjs, 27 laneC2 checks):
manager visible-but-no-export/snapshot/reset/user-create; marketer PII scan
clean + finance stripped + totals masked + masked save accepted + tamper
no-op + PII intact; viewer totals masked; export-by-role (6 non-owner 403,
owner 200); history masked staff/sales/support, 403 marketer/warehouse/
viewer, unmasked manager.

Evidence (2026-12-10 local):
- core.test.js: All 98 checks passed.
- admin-css-coverage.test.js: 300 emitted, 311 defined, 0 missing PASS.
- local_harness.mjs: 167 pass, 0 fail (was 140 before laneC2 probes).
- Screenshots ~/workspace/vaanijyam-research/laneC-screenshots/:
  admin-signin phone393+laptop1440 (local API absent → honest connection-
  error state, layout intact), home phone393+laptop1440, wishlist/contact
  phone393. Own-eyes checked.
NOT covered: live site/API, real D1, keyboard/SR pass, Lighthouse,
manager finance policy (owner call), products.json/srcset perf round,
laptop sidebar nav 44px (needs redesign decision). No deploy (parent).
