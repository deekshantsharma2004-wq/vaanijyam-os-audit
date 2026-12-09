# Vaanijyam Admin — Direction 3 Audit: Admin UX, Sidebar Redesign, Charts & Premium Upgrade

**Date:** 2026-12-09 · **Mode:** READ-ONLY audit + implementable design spec (no site files edited)
**Scope:** `~/workspace/vaanijyam-build/copy/admin/` — `index.html` (67 lines), `admin.css` (168), `admin.js` (1041), `core.js` (1020)
**Evidence:** local serve + headless Chromium screenshots, laptop 1440×900 and phone 393×852, all 12 modules + sign-in (26 PNGs) in `~/workspace/vaanijyam-research/audit-fix-screenshots/audit3/`; DOM measurements per module; seed-state aggregates computed by running `core.js` in Node against `data/products.json`. Note: Google Fonts failed to load in the headless environment (`ERR_TUNNEL_CONNECTION_FAILED`), so screenshots show fallback serif/sans — layout measurements are unaffected, type rendering on a real device will differ slightly.

---

## 0. Possible-mistakes list (written before the audit, checked during it)

1. **Claiming "no sidebar"** when one may exist on laptop — checked: a real sidebar exists ≥821px; the failure is specifically the phone collapse. Spec must fix the phone, not rebuild the laptop shell blindly.
2. **Fake chart data** — every chart below is aggregated from `state` records with a named source field; no invented series, no "growth %" without a prior-period denominator.
3. **Charting a number that is not meaningful** — e.g. total stock units in seed = 618,880 available (catalogue stock artefact); charting that would be dishonest-looking. Stock health is charted as product/size buckets instead.
4. **Donut/pie for things that are not parts of a whole** (collected vs pending vs refunds vs credit are not a partition) — use bars there; donut only where shares truly sum to a total.
5. **Date bugs** — bucketing by `Date.now()` would make the demo (anchored at `state.today = 2026-12-08`) show empty recent days. All series anchor to `state.today` and bucket on the ISO date string.
6. **Drawer that traps or leaks focus**, background scroll bleed, or drawer staying open after navigation — specified explicitly (Esc, scrim, focus return, scroll lock, close-on-nav).
7. **Hover-only chart values** (dead on phone) — every value also in axis/legend/`<title>` + a data-table fallback.
8. **Premium = more decoration** — premium here = hierarchy, density discipline, tabular numbers, consistent tokens; the maroon/cream/gold identity stays.
9. **Breaking core logic for visuals** — chart aggregation is additive pure functions in `core.js` + tests; no state-machine or ledger change.
10. **Badge inflation** — badges only for actionable counts, capped `99+`, one alert colour reserved for overdue/exception.

---

## 1. Current state — the honest picture

**Laptop already has a proper sidebar** (`index.html:33-44`, `admin.css:66-80`): 248px fixed maroon column, brand block, 12 module buttons with count badges, storefront/sign-out footer, sticky full-height. Measured at 1440: sidebar 248×900, all 12 nav items visible, topbar 72px, zero horizontal overflow, zero sub-44px targets in every module. That part is sound and should be *upgraded*, not replaced.

**Phone is where it breaks** (`admin.css:145-163`, `@media max-width:820px`): the sidebar becomes a full-width top block (measured 393×174px) with the nav as a horizontal scroll strip — only **2–3 of 12 modules visible**, nav scroll width 1268px inside a 365px viewport, no scroll affordance, active item can be off-screen (Finance screenshot: nav strip starts mid-list at "Inventory"). Below it a second heavy topbar (124px) with DEMO badge + Reset + full-width search. **Combined chrome ≈ 298px of an 852px screen (35%) before any content.** This is exactly the founder's complaint and it is the P0 of this audit.

Other measured facts (seed state): 154 products, 18 orders, 12 payments, 875 ledger entries, 12 customers, 2 returns, 8 chats. Inventory view height 10,584px laptop / 16,112px phone; Products 13,767 / 18,060px (all 154 rows rendered, no pagination). Phone tables (`min-width:640px`) horizontally scroll inside their wrap in Inventory, Finance (both tables), Returns, Customers, Products. No charts anywhere; Finance is 8 equal-weight stat cards; Action Centre is 8 equal cards + audit list.

**What is already good (keep):** count badges computed from `Core.actionCounts` (never stored), `aria-current="page"` on active nav, 44px targets everywhere (measured 0 violations), focus-visible gold outline, honest DEMO labelling, empty states per module, search across orders/products/customers, contribution-incomplete honesty note in Finance, lifecycle honesty in Integrations.

---

## 2. Findings — severity table

| # | Severity | Finding | Evidence |
|---|----------|---------|----------|
| F1 | **P0** | Phone nav = horizontal scroll strip; 9–10 of 12 modules hidden, no affordance, active item off-screen | `admin.css:153-154`; measured navVis 2–3/12, scrollW 1268 vs clientW 365 |
| F2 | **P0** | Phone chrome ≈298px (174 sidebar-block + 124 topbar) before content; search + Reset + DEMO all compete above the fold | measured phone-393 all modules |
| F3 | P1 | No charts / trend visibility anywhere; owner cannot see sales direction, pipeline shape, collection mix, stock health at a glance | `viewAction/viewFinance/viewInventory` — cards + tables only |
| F4 | P1 | Inventory & Products render all 154 rows; 10.5k–18k px scroll, no pagination, no sticky table header, no row density control | measured viewH; `viewInventory/viewProducts` map full array |
| F5 | P1 | Phone tables force horizontal scroll (640px min-width) for Inventory/Finance/Returns/Customers/Products | `admin.css:124`; measured tableWrapOverflow on phone |
| F6 | P1 | Finance: 8 identical cards, no hierarchy — "Total collected" and "Contribution" (the two decision numbers) look same as "Store credit issued" | `viewFinance` cards array; phone screenshot |
| F7 | P1 | Action Centre: 8 equal cards, overlapping meanings (Pending approvals = Returns pending + Payment exceptions, shown as three separate cards); no trend, no pipeline | `viewAction`; `core.js:651` definition |
| F8 | P1 | Nav has no grouping and no icons — 12 flat text rows; scanning cost high; "Integrations/Site Health/Settings" (system) mixed with daily ops | `MODULES` admin.js:21-25 |
| F9 | P2 | No sidebar collapse on laptop; 248px always, even on 1024px-wide windows where content tables need width | `admin.css:67` fixed flex-basis |
| F10 | P2 | "Reset demo data" is a topbar primary-adjacent button on every screen — destructive-adjacent action given permanent prime space; belongs in drawer footer/Settings | `index.html:56` |
| F11 | P2 | Page-head eyebrow repeats "DEMO · VAANIJYAM ADMIN OS" + long explanatory paragraph on every module — pushes content down, reads as documentation not dashboard | `pageHead()` admin.js:179 |
| F12 | P2 | Stat numbers in Playfair serif — elegant but poor tabular alignment/comparison; premium SaaS dashboards use tabular sans for numbers | `admin.css:104` `.stat-num` |
| F13 | P2 | Gold `#9A6B1F` small labels on cream = 4.37:1 contrast (below AA 4.5 for small text); muted `#7A6A63` = 4.55:1 borderline | computed WCAG ratios |
| F14 | P2 | Integrations: 9 cards × 9 lifecycle pills = heavy repetition; status could be one summary strip + compact rows | `viewIntegrations` |
| F15 | P2 | Orders: "Create demo order" form sits above the order list permanently — creation UI outweighs the daily task (processing existing orders) | `viewOrders` order of sections |
| F16 | P2 | Inbox phone: conversation list and pane stack full-length; reply box far below fold after selecting a chat | `admin.css:160` single column; viewH 1917 phone |
| F17 | P3 | 13 inline `style=` attributes in admin.js; lifecycle colours hard-coded hex outside tokens (`admin.css:166-168`) | grep |
| F18 | P3 | No keyboard shortcut for search (⌘K pattern), no module title in topbar (context lost when scrolled) | shell markup |

---

## 3. Benchmark principles applied (Linear / Stripe / Shopify admin — principles only, nothing copied)

1. **Persistent left nav, grouped by job** (Shopify: Orders/Products/Customers…; Linear: workspace → teams → views). Group labels + icons cut scan time; daily ops above system items.
2. **Phone = drawer, not squeezed desktop** (Shopify mobile admin): slim topbar (menu, title, search icon), full nav in a slide-over; content gets the screen.
3. **Numbers first, explanation second** (Stripe): big tabular figure, small label, delta/context line — not paragraph-first pages.
4. **Charts answer one decision each** (Stripe Sigma / Shopify analytics): trend = "are we growing?", pipeline = "where is work stuck?", collection mix = "where is cash stuck?", stock health = "what will run out?".
5. **Density with air**: 40–44px rows, 8pt spacing grid, hairline borders, one shadow level — premium comes from consistency, not ornament.
6. **Status colour is semantic and scarce**: green/amber/red only for state; brand colour for identity/active; everything else neutral.

---

## 4. SPEC A — Sidebar & shell (complete, implementable)

### 4.1 Breakpoints & layout modes

| Viewport | Mode | Sidebar | Topbar |
|---|---|---|---|
| ≥1024px | Fixed sidebar | 256px, sticky, full height; collapsible to 72px icon rail (toggle in sidebar footer, persisted) | 60px, search centred-left, DEMO badge, user name |
| 768–1023px | Icon rail | 72px fixed rail, icons + badges, labels as tooltip/`aria-label`; expand button opens overlay drawer (same as phone) | 60px |
| ≤767px | Drawer | Off-canvas left, `width:min(84vw,320px)`, scrim; closed by default | 56px slim: hamburger (44px), "Vaanijyam" wordmark + current module, DEMO badge, search icon toggling a search row below topbar |

Replace the single `@media (max-width:820px)` block with these three. Content max-width stays 1280px; view padding 24px laptop / 16px phone.

### 4.2 Nav structure (grouped, with icons)

```
OVERVIEW
  ◉ Action Centre        [badge: pendingApprovals]
SELL
  ▤ Orders               [badge: newOrders]
  ↩ Returns              [badge: returnsPending; red if overdueReturns>0]
  ☺ Customers
  ✉ Inbox & Socials      [badge: unreadChats]
CATALOGUE
  ▦ Inventory            [badge: lowStock]
  ◈ Products
MONEY
  ₹ Finance              [badge: paymentExceptions, red]
SYSTEM
  ✓ Tasks                [badge: open tasks — new count, see §6.6]
  ⚡ Integrations
  ♥ Site Health
  ⚙ Settings
— footer: View storefront · Reset demo data · Signed in as {name} · Sign out
```

Icons: inline SVG, 20×20, `stroke:currentColor`, stroke-width 1.8, round caps — one `<svg><use>` sprite defined once in `index.html`, referenced per nav item. No emoji, no icon font, no external asset. `MODULES` in admin.js becomes `[key, label, group, iconId]`; `renderNav()` emits group headings (`<p class="nav-group">`, `aria-hidden` decorative + `role="group" aria-label` on the section) — headings hidden in rail mode.

### 4.3 States & badges

- **Item:** min-height 44px (drawer/rail tap target), 40px allowed only ≥1024px full sidebar; padding 10px 12px; radius 10px; icon 20px + 10px gap; label 15px/500.
- **Hover:** `rgba(247,240,227,.10)` background (existing).
- **Active:** cream pill `#F7F0E3`, maroon text 600, **plus** 3px gold bar at left edge (visible even in rail mode), `aria-current="page"` (already present — keep).
- **Focus-visible:** 2px gold-soft outline offset 2px (existing global rule covers it).
- **Badge:** pill, min-width 24px, 12px/600 tabular; neutral = gold bg/white text (existing, 4.67:1 ✓); **alert** = `#9B2226` bg for Finance paymentExceptions and Returns when overdue>0; hidden when 0 (existing); cap display at `99+`. In rail mode badge becomes a dot with count in `aria-label` ("Orders, 4 new").
- **Group heading:** 11px uppercase, letter-spacing .18em, gold-soft at 70% opacity, margin 18px 12px 6px.

### 4.4 Drawer behaviour (phone + tablet overlay)

- Toggle button `#nav-toggle` in topbar: `aria-expanded`, `aria-controls="sidebar"`, 44×44px, hamburger SVG.
- Open: sidebar `transform:translateX(0)` (220ms ease-out), scrim `rgba(43,18,22,.48)` fades in, `body{overflow:hidden}` scroll lock, focus moves to drawer close button; `Esc` closes; scrim tap closes; **selecting a module closes** (in `go()`); focus returns to toggle on close. Respect `prefers-reduced-motion`: no slide, instant show/hide.
- Closed drawer: `visibility:hidden` after transition (so its links leave tab order) — or `inert` attribute toggled in JS; use both belt-and-braces (`inert` + class).
- Safe-area: drawer padding-top `max(16px, env(safe-area-inset-top))`; footer padding-bottom `env(safe-area-inset-bottom)`.
- Swipe-to-close: optional P2, not required for v1 (avoid gesture conflicts with horizontal table scroll).

### 4.5 Laptop collapse

- Footer toggle "Collapse" (chevron icon) switches `.app.sidebar-collapsed`: width 72px, labels/group headings `display:none`, brand becomes "V" monogram, badges → dots. Persist in `localStorage` key `vaanijyam_admin_os_ui` (`{collapsed:true}`) — separate from demo state key so Reset doesn't wipe UI prefs. Transition width 180ms; content reflows (flex already handles it).

### 4.6 Topbar slimming

- Phone: hamburger + module title (updates in `render()`) + DEMO badge + search icon. Search input becomes a collapsible row under topbar (full width, autofocus on open, Esc closes). "Reset demo data" and "Signed in as" move into drawer footer (F2, F10 fixed). Laptop topbar keeps search inline, drops Reset to sidebar footer, keeps DEMO + user.
- Page-head: drop the repeated eyebrow; keep H2 + one-line sub only where it adds information (Action/Finance/Integrations), remove elsewhere (F11).

---

## 5. SPEC B — Premium visual tokens

Identity stays maroon/cream/gold; refinement is hierarchy + discipline.

```css
:root{
  /* brand (unchanged hues, tightened roles) */
  --maroon:#5C1A24; --maroon-deep:#42121A;
  --gold:#856017;            /* darkened from #9A6B1F → ≥4.5:1 on cream for small labels (F13) */
  --gold-soft:#C9A24B;       /* decorative / on-maroon only (5.38:1 ✓) */
  /* surfaces */
  --bg:#F6EFE3; --surface:#FFFDF8; --surface-2:#FBF7EE;
  --ink:#2B1B1E; --muted:#6E5F58;   /* darkened slightly from #7A6A63 */
  --line:#E4D8C3; --line-strong:#D8C6A4;
  /* semantic (unchanged, verified ≥5.2:1 on their bg) */
  --ok:#1E6B3A; --ok-bg:#E4F0E6; --warn:#8A5A00; --warn-bg:#FBF0D3;
  --bad:#9B2226; --bad-bg:#F9E3E3;
  /* type */
  --serif:"Playfair Display",Georgia,serif;   /* brand + page titles ONLY */
  --sans:"Jost","Segoe UI",system-ui,sans-serif;
  /* numbers: font-variant-numeric:tabular-nums everywhere money/counts appear */
  /* spacing: 4/8/12/16/20/24/32 scale; card padding 20px; section gap 24px */
  --radius:14px; --radius-sm:10px;
  --shadow-card:0 1px 2px rgba(66,18,26,.05),0 4px 16px rgba(66,18,26,.05);
  --shadow-pop:0 12px 32px rgba(66,18,26,.16);  /* drawer, search results, toast */
}
```

Type scale: page title 28px serif 600 · section title 17px sans 600 maroon · stat number **30px sans 600 tabular** (replaces serif 2.1rem, F12) · stat label 11px uppercase .14em gold · body 15–16px · small 13.5px muted. Sidebar: gradient maroon→deep (existing) + 1px gold hairline right edge `box-shadow: inset -1px 0 rgba(201,162,75,.35)`. Cards: 1px line border + `--shadow-card`, hover on clickable cards: border gold-soft + translateY(-1px) (reduced-motion safe). Tables: sticky `thead` (`position:sticky;top:60px` under topbar), row padding 12px 14px, numeric columns right-aligned tabular, zebra none (hairlines only). Buttons/chips/badges keep current shapes (they measure well).

Module-level premium fixes bundled with tokens: Finance hero row (Total collected + Contribution as two large cards, remaining six as compact strip — F6); Action Centre cards grouped "Needs action" (new/pack/exceptions/overdue) vs "Watch" (low stock/unread), Pending approvals card removed as duplicate sum (F7); Orders create-form collapses behind "＋ New order" button, list first (F15); Integrations summary strip "0 of 9 connected" + compact rows, lifecycle pills only inside expanded detail (F14); Inventory/Products pagination 25/page + sticky header + result count (F4); phone tables → card rows for Customers/Returns/Finance payments (label:value pairs), Inventory/Products keep scroll table but with sticky first column (F5); Inbox phone: selecting a chat scrolls pane into view / shows pane as overlay sheet with back button (F16).

---

## 6. SPEC C — Charts (zero external deps, inline SVG, computed from records)

### 6.0 Rendering approach (shared)

- **Aggregation in `core.js`** as new pure exported functions (unit-tested in `core.test.js`), UI only draws. This keeps the "computed, never stored" rule and makes numbers testable.
- **Drawing helpers in `admin.js`**: `svgBars(series, opts)`, `svgHBars(rows, opts)`, `svgDonut(parts, opts)` returning SVG strings. `viewBox` based, `width:100%;height:auto`, max-height ~220px. Bars: maroon fill, gold for secondary series, semantic colours only for status. Rounded bar tops (rx=3). Gridlines: 3 horizontal hairlines `--line`, y-axis labels 11px muted tabular, ₹ compact format (`₹1.2k` via `Intl.NumberFormat('en-IN',{notation:'compact'})`).
- **Accessibility:** wrapper `role="img"` + `aria-label` summarising the series ("Sales last 14 days: total ₹20,410 across 16 orders, highest ₹3,785 on 1 Dec"); each bar `<title>` with exact value; `<details><summary>Data table</summary>` under each chart with the same numbers in a table (also the no-hover phone path).
- **Empty/degenerate states:** all-zero series → `.empty` box "No sales recorded in the last 14 days yet." (never an empty axis); single data point still renders; `max=0` guard in helpers; negative values (contribution) drawn below baseline in `--bad`.
- **Date rule:** anchor end = `state.today`; bucket key = `String(dateStr).slice(0,10)`; fill missing days with 0 so gaps are honest.

### 6.1 Action Centre — Sales trend (primary chart)

- **Chart:** vertical bars, last 14 days, order value per day; thin gold tick/line for order count optional P2.
- **Source:** `state.orders` where `status !== 'cancelled'`, sum `total` by `createdAt` day. New core fn `salesSeries(state, days)` → `[{date, value, orders}]`.
- **Seed check (verified):** 28 Nov–8 Dec values ₹995, 995, 1,990, 3,785, 1,895, 1,245, 3,585, 2,190, 1,985, 795, 950 = ₹20,410 across 16 non-cancelled orders (11 days present, 14-day window zero-fills 25–27 Nov). Caption under chart: "Order value, cancelled excluded · demo data".
- **Decision it serves:** is demand rising/falling; which days/channels to push.

### 6.2 Action Centre + Orders — Order pipeline

- **Chart:** horizontal bars in lifecycle order New → Confirmed → Packed → Shipped → Delivered, Cancelled separate in muted/red at bottom.
- **Source:** count `state.orders` by `status`. Core fn `orderStatusCounts(state)`. Seed: new 4, confirmed 2, packed 2, shipped 2, delivered 6, cancelled 2 (sums to 18 ✓).
- **Interaction:** clicking a bar applies that status filter and goes to Orders (reuse existing `data-action-card` mechanism).
- **Decision:** where work is stuck (e.g. packed-not-shipped pile-up).

### 6.3 Finance — Payment collection

- **Chart 1:** stacked vertical bars by day (14d): Prepaid collected (`payments` method=Prepaid,status=paid) maroon + COD collected (method=COD,status=collected) gold, by `payments[].at`. Core fn `collectionSeries(state, days)`. Seed totals must reconcile: gateway ₹9,945 + COD ₹3,585 = collectedTotal ₹13,530 ✓ (matches `financeSummary`).
- **Chart 2:** horizontal "money position" bars — Collected ₹13,530 · COD pending with courier ₹2,545 · Refunds pending ₹795 · Store credit issued ₹995 · Expenses ₹1,900 — straight from `financeSummary(state)` fields; **not** a donut (not parts of a whole, mistake #4). Contribution shown as hero number with existing incomplete-cost warning, never as profit.
- **Optional donut:** gateway vs COD share of collectedTotal only (73.5% / 26.5% seed) — P2, only if space.
- **Decision:** cash actually in hand vs stuck with courier / owed back.

### 6.4 Inventory — Stock health

- **Chart:** horizontal stacked single bar or 3 bucket bars by **product minimum-size available**: Out (min ≤0) red · Low (1–2) amber · Healthy (≥3) green; counts of products. Core fn `stockHealth(state)` using existing `balances()`. Seed: out 2, low 0, healthy 152 (of 154) — reconciles with `actionCounts.lowStock = 2` (out ⊆ low definition ≤2; label clearly).
- **Also:** top-8 lowest products list (name, worst size, available) linking to expanded inventory row. **Never chart total units** (618,880 seed artefact, mistake #3).
- **Decision:** what to reorder / what is unsellable today.

### 6.5 Orders — Channel mix; Customers — Top customers (P2)

- Channel: h-bars count+value by `orders[].channel` (seed Website 8, WhatsApp 6, Instagram 4). Core fn `channelCounts(state)`.
- Top customers: h-bars of `totalSpent` (paid/collected orders only — reuse existing definition admin.js:470) top 5. No new core fn needed; compute in view from existing helper.

### 6.6 Small visibility wins (no chart needed)

- Tasks badge = open task count (compute in `navCount` from `state.tasks`, or add to `actionCounts` — prefer core for testability).
- Returns: age buckets text strip (pending ≤2d / overdue >2d) from `returns[].requestedAt` vs `state.today` — seed 0 / 1.
- Site Health: replace orders-by-status badges with the §6.2 pipeline chart (reuse), add visible/hidden donut (154/0 seed → shows "all visible" empty-state text instead of a full circle).

---

## 7. Exact implementation change list (for the builder)

**`index.html`** — add SVG icon sprite (`<svg hidden><symbol id="i-action">…` ×12 + menu/close/chevron/search); topbar gains `#nav-toggle` (phone/tablet), `#topbar-title`, `#search-toggle`; move `#reset-demo` + `#who` into sidebar footer; add `#scrim` div; sidebar gets `id="sidebar"`.
**`admin.css`** — token updates (§5); replace `@media(max-width:820px)` block with 1024/768/767 modes (§4.1); drawer/scrim/rail/collapsed classes; nav-group, badge-alert, chart (`.chart-card`, `.chart-grid`), sticky thead, pagination, phone card-rows; remove hard-coded lifecycle hex → tokens; kill inline-style equivalents as classes.
**`admin.js`** — `MODULES` gains group+icon; `renderNav()` grouped + alert badges + 99+ cap; drawer open/close + Esc/scrim/focus-return + close in `go()`; collapse toggle + `vaanijyam_admin_os_ui` persistence; topbar title update in `render()`; search toggle phone; chart helpers `svgBars/svgHBars/svgDonut` + `chartCard(title, svg, tableRows, caption)`; wire charts into `viewAction` (trend + pipeline), `viewFinance` (collection + money position + hero cards), `viewInventory` (stock health + lowest list + pagination), `viewOrders` (pipeline/channel, collapsible create form), `viewHealth` (reuse pipeline); remove 13 inline styles.
**`core.js`** — additive only: `salesSeries`, `collectionSeries`, `orderStatusCounts`, `channelCounts`, `stockHealth`, open-tasks count in `actionCounts`. No state-shape change, no migration (old localStorage state keeps working).
**`core.test.js`** — tests: series zero-fill + cancelled exclusion; collection sums = `financeSummary` totals; status counts sum = orders length; stockHealth buckets sum = products length; empty-state inputs (no orders/payments) return zeroed series, not throw.

**Acceptance checks before "done":** screenshots 360/393/430/768/1024/1440 own-eyes; drawer open/close/Esc/focus-return verified; nav all 12 reachable on phone without horizontal scroll; phone chrome ≤64px closed; no horizontal page overflow any module; tap targets ≥44px phone; chart totals triple-matched against `financeSummary`/`actionCounts`/raw counts on seed; empty-state chart test (reset + delete orders path or unit test); reduced-motion respected; existing core tests still pass.

---

## 8. Priority order for implementation

1. **P0 shell:** phone drawer + slim topbar + grouped icon nav (F1, F2, F8, F10) — this is the founder-visible fix.
2. **P1 charts:** Action trend+pipeline, Finance collection+position, Inventory stock health (F3, F6, F7) with core aggregators + tests.
3. **P1 lists:** pagination + sticky headers + phone card-rows (F4, F5).
4. **P2 polish:** tokens/type/contrast (F12, F13), collapse rail (F9), Orders form collapse (F15), Integrations compaction (F14), Inbox sheet (F16), ⌘K search (F18).

*Screenshots: `~/workspace/vaanijyam-research/audit-fix-screenshots/audit3/` — `laptop-1440-{module}.png`, `phone-393-{module}.png`, plus `*-00-signin.png` (26 files). No site files were modified by this audit.*
