# Vaanijyam OS — Complete Department Map, Gap Specs & Placement Design

Date: 2026-12-09 · Research only, no code changed.
Founder intent (2026-12-09): cover **all** departments of this ethnic-wear D2C
business in one OS; features may be many, but management/placement must keep
work easy.

Extends, does not repeat: `VAANIJYAM_FEATURE_PROBLEM_MAP_2026-12-09.md`
(feature/problem map, Intelligence/Leads/Socials/CRM spec, 28-automation
catalogue, reviews/outreach/support/WhatsApp-flow spec, seed/test discipline,
sidebar grouping §8). That document answers *which features and why*. This one
answers *which departments exist, what is missing, and where everything lives
so a non-technical owner/staff member can find it in ≤2 taps*.

Current state verified by reading code (2026-12-09):
`~/workspace/vaanijyam-build/copy/admin/admin.js` `MODULES` = **19 modules in
7 groups** — Today (Action Centre, Tasks) · Sell (Orders, Returns & Exchange,
Leads, Inbox, Support) · Customers (Customers, Reviews & Feedback, Outreach) ·
Grow (Intelligence, Socials, Automations) · Stock & Catalogue (Inventory,
Products) · Money (Finance) · System (Integrations, Site Health, Settings).
`core.js` state arrays: products, ledger (stock), orders, customers, chats,
payments, returns, credits, expenses, tasks, audit, events, leads,
contentPosts, customerNotes, automations, automationRuns, reviews, feedback,
campaigns, issues, messageTemplates, flows, waitlist. Global search exists
(Ctrl/Cmd+K) but covers only orders/products/customers (`searchAll`). Audit
entries are written by nearly every mutator but only the last 15 show, inside
Action Centre. Integrations screen honestly lists 12 providers, 0 connected.
No staff/roles, shipments, vendors/purchase orders, site-pages, discounts,
invoices/GST, backup/export records exist in state.

Business facts assumed from brief (unchanged): Jaipur premium ethnic wear,
154 products ₹550–2,295, COD + store-credit exchange, WhatsApp/Instagram-led
selling. Vaanijyam's own traffic/conversion/RTO/repeat numbers are UNKNOWN and
none is claimed below. Vendor figures are marked **(vendor-reported)**.

Status key used in §1:
- **Built demo** = screen + seeded records + aggregators exist; data is demo,
  labelled, reconciles to records.
- **Connect-ready** = demo workflow exists and the real provider slot is named
  in Integrations with honest NOT CONNECTED state; real value needs connection.
- **Partial** = some records/screens exist, department not yet whole.
- **Roadmap** = not present; spec or decision needed first.
Priority: **P0** = next build round · **P1** = following round · **P2** = only
on real data/volume/spend.

---

## 0. The one-paragraph verdict

The OS already covers the *selling* departments well (orders, leads, inbox,
support, customers, reviews, outreach, intelligence, socials, automations,
inventory, products, finance-lite). What a whole-business OS still lacks is
the *operating* departments around selling: **Shipping/Fulfilment queue,
Staff & Roles, Site Content, Procurement/Vendors, Audit Log view, and
Backup/Export** — all six are demo-buildable now on seeded records (§2), and
together they take the OS from "shop dashboard" to "business operating
system" without any fake-live claim. Beyond those, **Finance must grow into
Accounting/Tax (GST invoices, settlement reconciliation)** and **Production/
Quality** exists only if Vaanijyam stitches/sources fabric itself — that is a
client question, not an assumption. Placement verdict: keep the existing
7 groups (they are good), add the six new modules *inside* existing groups so
the group count never grows, make Ctrl+K reach every module + every record
type, and let Action Centre remain the single cross-department priority list.
More departments must never mean more hunting.

Design law inherited (feature map §0, restated because it decides details):
every number reconciles to records; demo labelled, unconnected = NOT
CONNECTED; aggregate + consented behaviour data only; consent re-checked at
send time; deterministic seed. Added here: **one home per feature** (no
orphans, no duplicates under two names), **search is a first-class door**
(not a rescue), **badges only for reconciling action counts**.

---

## 1. Complete department map

Benchmark frame: a mature commerce admin (Shopify class) organises core
business — orders, products, customers, analytics, marketing, discounts —
plus sales channels/apps and settings, with role-based staff permissions and
Ctrl+K search across the admin [D1]. A full ERP (ERPNext class) adds
accounting, buying/procurement, stock/warehouses, manufacturing, quality,
projects, HR/payroll, support/CRM on one database so a sale updates stock and
accounts without re-keying [D2][D3]. Vaanijyam OS sits between: D2C-first like
the former, department-complete like the latter, sized for one Jaipur shop —
not a factory ERP and not a marketplace seller panel.

| # | Department | Purpose (one line) | Key features | Problems solved | Status in our OS | Priority |
|---|---|---|---|---|---|---|
| 1 | **Today / Command** (Action Centre + Tasks) | One screen: what needs a human today, across all departments | Cross-department action cards w/ counts→filtered lists, overdue/SLA/stale surfacing, tasks w/ due dates, recent audit strip | Owner opens 10 screens to find 3 urgent things; work dies in memory | **Built demo** (actionCounts covers orders/returns/stock/leads/issues/reviews/content/waitlist) | P0 extend (§3.3) |
| 2 | **Sales / Orders** | Order-to-cash record for every channel | Multi-channel orders (Website/WhatsApp/Instagram), COD verify gate, lifecycle transitions, timeline, store-credit application, payment exceptions | Orders in chats/notebooks; COD shipped unverified; no proof of what was promised | **Built demo**; payment gateway connect-ready (NOT CONNECTED) | P0 connect later |
| 3 | **Catalogue / Products** | Single product truth: name, price, sizes, photos, visibility | 154 real products, size-wise price, visibility toggle, price edit (audited), catalogue hygiene flags | Wrong/stale price or photo on site/social; hidden product still sold in chat | **Built demo**; storefront sync NOT CONNECTED | P1 sync |
| 4 | **Inventory / Warehouse** | Stock truth per product×size, never an editable number | Ledger-derived balances (on-hand/reserved/available), low/out alerts, stock-to-confirm anomalies, adjustments w/ reason, waitlist demand | Overselling a size that doesn't exist; "stock hai?" answered from memory | **Built demo** (single location). Multi-location/transfers/stock-count sessions: roadmap [D7] | P1 count session |
| 5 | **Fulfilment / Shipping** | Packed → dispatched → delivered, incl. failed delivery (NDR) and RTO | Pick/pack queue, shipment record + AWB, courier choice, tracking status, NDR action queue, RTO receipt, COD remittance watch | "Dispatched?" chaos; failed delivery silently becomes RTO (two-way freight); COD cash stuck untracked. Indian aggregators bundle multi-courier allocation, NDR dashboard, COD reconciliation, returns [D4] (vendor-reported feature set) | **Partial**: order statuses packed/shipped/delivered + COD-pending figure exist; no shipment records, no queue screen, courier NOT CONNECTED | **P0 gap (§2.2)** |
| 6 | **Returns / Exchange** | Exchange-first policy executed with proof | Return request, inspection decision + disposition, store-credit ledger w/ expiry, overdue-return alerts | Credit promised in chat, never recorded; returned piece restocked without inspection | **Built demo** | P1 reason analytics |
| 7 | **Finance / Accounting / Tax** | Money truth: collected vs promised vs owed; tax-ready records | Payments ledger, COD pending, refunds pending, expenses, store-credit issued/redeemed, contribution view; **missing:** GST invoice per order, tax split (CGST/SGST/IGST by place of supply), settlement reconciliation (gateway/courier), purchase bills/ITC, P&L, CA export pack | Sales ≠ cash ≠ profit; month-end CA scramble; GST filing from screenshots. E-commerce sellers generally must issue GST-compliant invoices and report outward supplies (GSTR-1) + summary liability (GSTR-3B); marketplace TCS/TDS rules differ from own-site D2C — exact position needs client CA confirmation, secondary sources conflict on rates/thresholds [D5] | **Partial** (finance-lite built demo; accounting/tax roadmap — known gap since 2026-12-07 research) | **P0 spec, P1 build** |
| 8 | **Marketing / Social / Ads / SEO** | Demand creation with attribution | Socials calendar + approval gate + performance, Outreach campaigns to consented segments, UTM discipline; **missing:** ad spend/ROAS, Search Console/SEO module, discounts/offers manager | Posting ad-hoc; boosted posts judged on likes; discount given in chat with no record/margin check. Shopify-class admins treat Discounts + Marketing as core sections [D1] | **Built demo** (Socials, Outreach); Ads/SEO connect-ready shells only; Offers roadmap | P1 offers, P2 ads |
| 9 | **CRM / Leads** | Who enquired, from where, who follows up, did it become money; who the customer is | Leads pipeline + source/first-last touch + follow-up tasks + scoring; Customer 360 timeline + computed segments + consent centre | Enquiries die in personal DMs; repeat buyer treated as stranger; source→revenue unprovable | **Built demo** | P0 connect capture |
| 10 | **Support / Inbox** | Every conversation + complaint has an owner and a deadline | Inbox chats w/ human-takeover guard, issues queue w/ category/SLA/resolution note, order/customer linking | Complaints buried in DMs; same question answered 50×; no SLA | **Built demo**; WhatsApp/Instagram inbox NOT CONNECTED | P0 connect |
| 11 | **Reviews / Feedback / UGC** | Social proof + fit intelligence from real buyers | Request queue (consented, delayed), moderation (no gating), fit feedback per product, UGC permission flag | No proof on product pages; size-chart never improves; photo reused without permission | **Built demo** | P1 send channel |
| 12 | **Analytics / Intelligence** | Are people coming, what do they view, where do they drop | Sessions/funnel, top viewed, zero-result searches, source/device, aggregate journeys, min-cell privacy | Fixes guessed; mobile drop-off invisible; demand that didn't convert hidden | **Built demo** (seeded events); GA4/Search Console NOT CONNECTED | P0 connect |
| 13 | **Automations** | The machine runs repeat work; owner can stop any part | Automation centre, trigger→condition→action, kill switch, would-send/demo queue, consent exclusions counted, WhatsApp templates/flows as data | Manual follow-ups forgotten; blast without opt-in; no record of what was sent | **Built demo**; sending connect-ready (BSP) | P0 connect |
| 14 | **Integrations** | Every external connection, its state, its next step | 12 providers w/ lifecycle stage, data flows, failure state, owner next step; webhook hub spec | Fake "connected" claims; nobody knows what breaks if a provider is off | **Built demo** (0/12 connected, honest) | P0 connect in order |
| 15 | **Staff / Roles / Permissions** | Right people see/do only their job; every action has a name | Staff list, roles (Owner/Manager/Sales/Support/Warehouse/Marketer/Viewer), permission matrix, invite/deactivate, last-active; server-side enforcement in real mode | Shared login = no accountability; ex-staff keeps access; warehouse sees margins, marketer edits prices. Role = collection of permissions; owner/admin assigns [D1]; least-privilege + deny-by-default is the security baseline [D6] | **Roadmap — absent** (single demo sign-in; audit has no actor) | **P0 gap (§2.1)** |
| 16 | **Settings / Security / Audit** | Store config + proof of who changed what | Store details, exchange policy; **missing:** full audit-log view w/ filters, security settings (2FA, sessions), policy version history | "Price kisne change kiya?" unanswerable; policy edited silently. Audit logs must be tamper-resistant, timestamped, reviewable [D6] | **Partial**: Settings built demo; audit written but only last-15 strip; security roadmap | **P0 gap (§2.5)** |
| 17 | **Site / Content / CMS** | Storefront pages/banners/menus managed without a developer | Page list (Home sections, Story, Size Guide, Policies, Contact), draft→approved→published states, banner/announcement, menu links, SEO title/meta per page | Every banner/policy change waits on developer; wrong email/policy stays live (already happened on old site). Commerce admins keep Content + Online Store (pages/menus/theme) as a section [D1] | **Roadmap — absent** (storefront is static copy; Settings holds only contact/policy summary) | **P0 gap (§2.3)** |
| 18 | **Procurement / Vendors** | Buying stock/fabric with a paper trail | Vendor list, purchase orders (product×size qty, cost, expected date), goods receipt → stock ledger, vendor payable watch, reorder suggestion from low-stock+waitlist | Stock arrives, nobody knows cost/due/which vendor; reorder by gut; margin unknown. PO flow: supplier+destination+lines w/ cost, incoming qty shown, receipt accepts/rejects into on-hand [D7]; ERP buying = request→PO→receipt→invoice→payment [D2] | **Roadmap — absent** (opening stock only; product cost missing blocks margin guard) | **P0 gap (§2.4)** |
| 19 | **Production / Quality** | If stitching/job-work happens in-house: lot-wise making + QC gates | Style/tech-pack-lite, fabric+trim issue, cutting/stitching/finishing stages, measurement + defect QC (fabric, inline, finishing, final), rework/reject log | Defect found by customer, not by QC; size variance across lots = returns. Apparel QC practice: pre-production (fabric/trim/pattern/sample), cutting, inline sewing, measurement, finishing, final inspection [D8] | **Roadmap — absent; relevance UNVERIFIED** (unknown whether Vaanijyam manufactures, job-works, or buys finished) | P2, client question first |
| 20 | **Legal / Compliance** | Policies, consent, tax and consumer obligations tracked, not remembered | Policy register (exchange/privacy/terms/shipping) w/ version+effective date, consent records, grievance contact, GST/registration checklist, DPDP notice status | Policy on site ≠ policy in practice; consent unprovable; filing dates missed | **Partial**: consent centre + policy summary exist; register/checklist roadmap. Not legal advice — CA/lawyer confirms | P1 register-lite |
| 21 | **Data / Backup / Export** | Business records survive device/browser/account loss; owner can take data out | Export pack (orders/customers/products/stock/finance CSV+JSON), backup status + last-backup date, restore/import with validation, data-retention/erasure log | Demo state lives in browser localStorage — clear cache = business gone; CA/auditor asks for data, screenshots sent. Backups count only when restore is tested [D6] | **Roadmap — absent** (Reset-data exists; no export) | **P0 gap (§2.6)** |
| 22 | **Offers / Pricing** (sub-department of Marketing+Finance) | Discounts/bundles with margin guard | Offer records (code/auto, segment, validity), basket thresholds, margin-floor block, redemption reconciliation | Chat discounts erase profit invisibly; fake-MRP risk | **Roadmap — absent** | P1 |

Deliberately **not** departments for Vaanijyam now: HR/payroll (ERPNext keeps
it a separate app [D2]; a small shop uses CA/payroll tool — OS needs only
Staff & Roles), POS/counter billing (no evidence of walk-in retail; add only
if storefront shop exists), marketplace seller panels (Amazon/Meesho class —
only if client sells there; then it is an Integration + settlement feed, not a
new OS), multi-warehouse/3PL (single Jaipur location assumed), loyalty points
(gated on real repeat data, feature map §4), manufacturing ERP (see #19).

---

## 2. Gap list + demo-buildable specs

Gaps, in build order: **(a)** Staff & Roles, **(b)** Shipping/Fulfilment queue,
**(c)** Site Content manager-lite, **(d)** Procurement-lite, **(e)** Audit Log
view, **(f)** Backup/Export. Then spec-first gaps: Finance→Accounting/Tax,
Offers, Legal register-lite, Production/Quality (client question first).

Common conventions (match existing `core.js`, feature map §2): pure
aggregators `(state, opts) → result`, deterministic seed (mulberry32, fixed
`today`, no `Date.now()`/`Math.random()`), every mutator audit-logged, new
arrays join `validateState` + unique-ID + foreign-key checks + `seq`
counters, demo banner on every new screen, **no fake-live anything** — no
fake AWB from a courier, no fake invite email sent, no fake publish to the
storefront, no fake backup taken. Where a demo action simulates a real-world
step, the button says so ("Mark dispatched (demo — no courier connected)").

### 2.1 Staff & Roles view — `staff`, `roles` (System group)

**Question:** Who can see/do what, and whose name is on each action?

```
staffMember = { id, name, email?, phone?, roleKey, status,   // active | invited-demo | deactivated
  addedDate, lastActiveDate?, demo:true }
role = { key, label, permissions: [permissionKey...] }       // fixed catalogue in core, not free text
permission keys (examples): orders.view, orders.transition, returns.decide,
  stock.adjust, products.price, finance.view, finance.expense,
  customers.export, marketing.send-approve, settings.edit, staff.manage,
  integrations.manage, audit.view
```
- Seed roles: Owner (all), Manager (all except staff.manage/integrations),
  Sales (orders/leads/inbox), Support (inbox/issues/reviews), Warehouse
  (orders pack/ship, stock adjust, returns inspect), Marketer (socials/
  outreach/intelligence, no finance), Viewer (read-only).
- Screens: staff table (name, role, status, last active), role cards with
  permission matrix (✓/— grid), "View as role (demo preview)" that filters
  the sidebar to that role's modules — preview only, banner: "Preview only —
  real enforcement happens on the server when accounts connect."
- Rules: last Owner cannot be deactivated/demoted; deactivated staff keep
  their audit history; role change + invite + deactivate are audit-logged.
  Invite in demo creates `invited-demo` record, sends nothing, says so.
- Actor stamping: add `actor` to audit entries going forward (demo actor =
  signed-in name / selected preview staff); old entries show "— (before
  staff records)". This is what makes §2.5 meaningful.
- Aggregators: `staffSummary(state)`, `rolePermissions(roleKey)`,
  `modulesForRole(roleKey)` (drives preview + future real filtering).
- Tests: permission matrix covers every module exactly once as view-gated;
  last-owner guard rejects; deactivated member excluded from assignee lists;
  preview module list = role's view permissions; validateState FK staff.roleKey.

### 2.2 Shipping / Fulfilment queue — `shipments` (Sell group)

**Question:** What must be packed, what is on the road, what failed delivery,
where is the COD cash?

```
shipment = { id, orderId, status,        // to-pack | packed | dispatched-demo |
             // in-transit | out-for-delivery | delivered | ndr | rto-initiated | rto-received
  courier,           // 'Demo courier — not connected' until real aggregator
  awb?,              // demo AWB clearly prefixed DEMO- ; real AWB only from provider
  packedDate?, dispatchedDate?, deliveredDate?, ndrReason?, ndrAttempts,
  codAmount, codRemittedDate?, demo:true }
```
- Queue tabs: To pack (confirmed orders w/o shipment) · Packed · In transit ·
  NDR — action needed · RTO · COD cash pending. Each row: order, customer,
  city/pincode, items, COD/prepaid, age in status. Row → order detail.
- Transitions validated in core (`transitionShipment`): cannot dispatch
  before packed; COD order cannot dispatch before COD-verified (existing
  order guard stays the source of truth — shipment mirrors, never overrides,
  order status; order transition and shipment transition happen in one core
  call so they cannot diverge).
- NDR flow (demo): record reason (not-available / wrong-address /
  phone-unreachable / refused), attempt count, next action (reattempt /
  address fix via Support issue / RTO). This mirrors aggregator NDR
  dashboards [D4] without claiming a courier connection.
- COD remittance watch: delivered COD shipments with `codRemittedDate=null`
  aged > X days surface in Action Centre + Finance (extends existing
  `codPendingCourier` from a figure to a list that reconciles to it).
- Seed: derive shipments from existing seeded orders by status (packed/
  shipped/delivered orders get matching shipment records; 2 NDR, 1 RTO, COD
  pending spread). No parallel fake counts — queue counts = shipment records.
- Aggregators: `shipmentQueue(state, tab)`, `ndrQueue(state)`,
  `codRemittancePending(state)`, `fulfilmentSummary(state)` (avg days
  confirmed→dispatched, dispatched→delivered, NDR rate, RTO rate — demo
  labelled, never quoted as performance).
- Tests: every packed/shipped/delivered order has exactly one shipment;
  Σ COD-pending shipments = finance `codPendingCourier`; illegal transitions
  rejected; NDR/RTO counts reconcile; DEMO- AWB prefix enforced in demo mode.

### 2.3 Site Content manager-lite — `sitePages`, `siteBanners` (Grow group, label "Site Content")

**Question:** What does the website say, who approved it, when did it change?

```
sitePage = { id, slug, title, kind,        // home-section | story | size-guide |
             // policy | contact | faq | announcement
  status,            // draft | in-review | approved | published-demo | archived
  bodySummary, seoTitle?, seoDescription?, updatedDate, updatedBy?, approvedBy?, demo:true }
siteBanner = { id, text, linkTarget?, startsDate?, endsDate?, status, demo:true }
```
- List mirrors the real storefront pages (Home hero/announcement, Our Story,
  Size Guide, Exchange Policy, Privacy, Terms, Contact) seeded from current
  copy summaries — **not** a page builder, no theme editing, no fake publish:
  "published-demo" banner states storefront sync is NOT CONNECTED and the
  live site does not change until the store backend connects (same honesty
  as Socials scheduling).
- Approval gate like Socials: published-demo requires approved first;
  policy pages additionally require owner role (preview-enforced in demo).
- Hygiene checks computed: page missing SEO title, policy page not reviewed
  in >180 days, banner expired but still active, contact email empty
  (already a known gap in Settings) → Action Centre card.
- Aggregators: `contentSummary(state)`, `stalePages(state)`,
  `transitionSitePage(...)` (approval gate).
- Tests: publish-before-approve rejected; hygiene counts reconcile to page
  records; expired banner excluded from active count.

### 2.4 Procurement-lite — `vendors`, `purchaseOrders` (Stock & Catalogue group, label "Purchases")

**Question:** What stock is coming, from whom, at what cost, what do we owe?

```
vendor = { id, name, city?, phone?, paymentTerms?, demo:true }
purchaseOrder = { id, vendorId, status,   // draft | ordered | partially-received |
                  // received | cancelled
  orderedDate, expectedDate?, lines: [{productId, size, qty, unitCost}],
  receivedLines: [{productId, size, qty, date}], amountPaid, demo:true }
```
- Flow follows the standard PO pattern [D7]: draft → ordered (incoming qty
  visible in Inventory as "incoming", never as available) → receive
  (accept/reject per line; accepted qty writes a `receiving` stock-ledger
  entry referencing the PO — stock truth stays ledger-derived) → payable
  watch (PO total − amountPaid, aged).
- Product cost finally exists: `unitCost` on PO lines feeds margin guard +
  Finance contribution (feature map §5 #22) — until real costs are entered,
  demo costs are labelled demo and margin figures carry the demo banner.
- Reorder suggestion block (computed, not auto-order): low/out sizes +
  waitlist demand + incoming qty → suggested PO lines for owner to approve.
  No auto-send to vendor; "Send PO" in demo = mark ordered + printable view.
- Seed: 3 demo vendors, 4 POs (1 draft, 1 ordered/incoming, 1 partially
  received, 1 received+part-paid) referencing real catalogue products/sizes;
  received lines already reflected via ledger entries so balances reconcile.
- Aggregators: `purchaseSummary(state)`, `incomingBySize(state)`,
  `vendorPayables(state)`, `reorderSuggestions(state)`, `receivePurchase(...)`.
- Tests: received qty = Σ receiving ledger entries ref PO; incoming never
  counted as available; payable = total − paid per vendor; over-receipt
  rejected; cancelled PO contributes no incoming.

### 2.5 Audit Log view — no new state (System group, label "Audit Log")

**Question:** Who changed what, when — price, stock, settings, consent, money?

- Full-page view over existing `state.audit`: filter by area (orders/stock/
  price/settings/consent/finance/staff/automations), actor (§2.1), date
  range, free-text ref search (order/product/customer ID); newest first,
  paged; row click → linked record where resolvable.
- Honest limits stated in UI: demo audit lives in browser storage and is
  editable by anyone with device access — real mode needs server-side,
  append-only, tamper-resistant logs with retention [D6]. Never present demo
  audit as forensic proof.
- Aggregators: `auditQuery(state, filters)`, `auditSummary(state)`
  (entries by area/actor, last settings/price change).
- Tests: filter counts sum to total; every mutator in core writes exactly
  one audit entry (grep-level test list); actor present on new entries.

### 2.6 Backup / Export — `backupLog` (System group, inside Settings or own item "Data & Backup")

**Question:** If this browser/device/account dies, does the business survive?
Can the owner/CA take the data out?

- Export pack (real, works in demo): one-click download of JSON full state +
  CSVs (orders, customers, products+stock, payments, returns/credits,
  expenses, leads) generated from records at click time; file named with
  date; export event audit-logged. CSV generation is a pure function
  (`exportCsv(state, kind)`) — testable, no fake data.
- Import/restore (demo-safe): file picker → `validateState` → preview counts
  (orders/customers/products, date) → confirm → replace. Invalid file
  rejected with errors listed, current data untouched. This is the restore
  test [D6] made visible: "Last export", "Last restore test" dates shown.
- Backup status card: where data lives today (this browser — demo), what
  real mode requires (server DB + automated offsite backups + tested
  restore), NOT CONNECTED labelling until then. No fake "Backup completed ✓"
  for a download the owner may not have saved — wording: "Export file
  generated — save it somewhere safe."
- Privacy guard: customer export requires Owner/Manager permission (§2.1
  preview) and shows a PII warning; export excludes nothing silently —
  fields listed before download.
- Tests: CSV row counts = record counts; JSON round-trip
  export→validate→import deep-equals; tampered import rejected; export
  audit entry written.

### 2.7 Spec-first gaps (not demo-build yet)

- **Accounting/Tax:** needs client facts first — GSTIN/registration status,
  invoice series, place-of-supply handling, CA's export format, whether
  marketplace sales exist (TCS/TDS [D5]). Build order: GST invoice record per
  order (number, tax split, HSN) → settlement reconciliation (gateway +
  courier COD) → purchase bills from §2.4 → CA pack export. Never compute tax
  from assumed rates.
- **Offers:** needs margin floor + real product costs (§2.4) first; then
  offer records with approval + redemption reconciliation.
- **Legal register-lite:** policy versions + compliance checklist dates;
  content from client CA/lawyer, OS only tracks status/dates.
- **Production/Quality:** one client question decides everything — *buy
  finished, job-work stitching, or in-house?* If job-work/in-house, spec a
  lot tracker (fabric issue → cutting → stitching → finishing → QC
  checkpoints [D8] → stock receipt) reusing PO/ledger patterns. If bought
  finished, department collapses into Procurement + incoming QC checklist
  on receipt. Do not build factory screens on a guess.

---

## 3. Placement / IA design — many features, easy work

Principle: **departments are the map, groups are the signposts, search is the
shortcut, Action Centre is the to-do list.** IA = organisation + labelling +
navigation + search working as one system; labels must be descriptive and
mutually exclusive so users never hesitate between two plausible homes [D9].
Shopify-class proof that this scales: core sections in sidebar, settings at
the bottom, Ctrl+K search from every page, permissions hiding what a role
cannot use [D1].

### 3.1 Sidebar: keep 7 groups, absorb new modules inside them

Group count stays **7** (≤7 rule). New modules join existing groups; no group
exceeds 6 items; order inside a group = daily-use frequency.

```
TODAY
  Action Centre        (pinned, always first, badge = total action count)
  Tasks                (badge = open/overdue)
SELL
  Orders               (badge = new + to-pack)
  Shipping             NEW §2.2 (badge = to-pack + NDR)
  Returns & Exchange   (badge = pending inspection)
  Leads                (badge = stale + follow-ups due)
  Inbox                (badge = unread)
  Support              (badge = SLA-breached)
CUSTOMERS
  Customers            (360 + segments + consent)
  Reviews & Feedback   (badge = to moderate)
  Outreach             (campaigns)
GROW
  Intelligence
  Socials              (badge = content gap)
  Site Content         NEW §2.3 (badge = stale/hygiene issues)
  Automations          (kill-switch state visible in-module)
STOCK & CATALOGUE
  Inventory            (badge = out/low)
  Products
  Purchases            NEW §2.4 (badge = overdue incoming / payable due)
MONEY
  Finance              (badge = payment exceptions)
  (later: Invoices & Tax joins here — no new group)
SYSTEM
  Integrations         (badge = connected count, e.g. 0/12)
  Staff & Roles        NEW §2.1
  Audit Log            NEW §2.5
  Data & Backup        NEW §2.6 (badge = days since last export > 30)
  Site Health
  Settings
```
25 modules, 7 groups. Rules that keep it easy as it grows:
- **One home rule:** every feature lives in exactly one module; cross-links
  point to the home, never duplicate the screen (WhatsApp flows inside
  Automations, waitlist inside Inventory, consent inside Customers/Leads —
  as already built).
- **Join-or-don't-ship rule:** a new feature joins an existing group/module
  or it doesn't ship; an 8th group needs founder approval.
- **Badge rule:** badges only for action counts that reconcile to a filtered
  list (click badge → exact records). No vanity badges, no red dots without
  a list behind them.
- **Collapsible groups:** desktop — groups collapsible, state remembered,
  active group auto-expands; collapsed sidebar (icons only) already exists.
  Phone — drawer shows all groups expanded but compact (see §3.4); collapsing
  on phone hides things from the least technical user, so don't.
- **Role filtering:** sidebar shows only modules the signed-in role can view
  (§2.1); hidden ≠ deleted — search also respects role. Fewer items per
  person is the real clutter cure, not fewer departments.
- Labels in plain owner language (Shipping, Purchases, Site Content, Data &
  Backup), never ERP jargon (no "Fulfilment Ops", "Procure-to-Pay", "CMS").

### 3.2 Global search (Ctrl+K): every module + every record type

Today: Ctrl/Cmd+K exists, searches orders/products/customers only. Extend
`searchAll` to a typed index — same pure-function pattern, results grouped
by type, max 6 per group + "showing X of Y":

| Result group | Matches on | Lands on |
|---|---|---|
| Modules & actions | module label + synonyms ("dispatch"→Shipping, "supplier"→Purchases, "backup"→Data & Backup, "who changed price"→Audit Log) | module screen |
| Orders | ID, customer name/phone, product name, status | order expanded |
| Shipments | AWB (incl. DEMO-), order ID, NDR reason | Shipping queue tab |
| Customers | name, phone, city, handle | Customer 360 |
| Leads | name, phone, handle, source, product interest | lead in pipeline |
| Products | name, category, size | product row |
| Returns / Credits | return ID, order ID, credit ID | return expanded |
| Support issues | title, category, order/customer | issue row |
| Reviews | product, customer, rating text | review row |
| Content posts / Site pages | caption/title, slug, platform | post/page row |
| Vendors / Purchase orders | vendor name, PO ID, product | PO row |
| Staff | name, role | staff row |
| Automations / Templates | name, trigger | automation row |
| Tasks | title | task row |

Rules: keyboard ↑/↓ + Enter + Esc; recent searches + "jump to" module list on
empty query (command-palette behaviour); phone numbers matched on last-10
digits (existing `phoneHit` pattern); role-filtered; zero-result state
suggests nearest module ("No records match — try Orders or Customers").
Tests: each record type findable by ID; synonym map covers every module;
counts reconcile; role preview hides forbidden groups.

### 3.3 Action Centre: cross-department priorities, one ranked list

Keep cards, add a **ranked priority list** beneath them — the single answer
to "sabse pehle kya karu?" Ranking rule (transparent, shown in UI):
1. **Money at risk:** payment exceptions, COD remittance overdue, payable due.
2. **Customer waiting:** SLA-breached issues, unread inbox >1 day, stale leads.
3. **Order stuck:** new orders unconfirmed, to-pack ageing, NDR awaiting action.
4. **Stock risk:** out/low sizes with waitlist demand, overdue incoming PO.
5. **Hygiene:** reviews to moderate, content gap, stale site page, export overdue.

Each row: what, how many/which record, age, one-tap → exact filtered list.
Counts come from `actionCounts` extended with shipping/purchases/content/
backup keys; card count = destination list length (existing H3 discipline).
Nothing enters Action Centre without an owner-action; pure information
(sessions, revenue) stays in Intelligence/Finance.

### 3.4 Phone drawer: ≤2 taps to anything

- Tap 1: menu button (always visible, thumb zone) → drawer. Tap 2: module.
  That is the whole budget — so drawer must show **all 25 modules without
  scrolling more than one screenful**: compact rows (44px min tap target),
  group labels small, badges inline, search field pinned at drawer top
  (tap search → type → result = also 2 taps + typing).
- Order groups by daily frequency on phone (Today, Sell, Customers first;
  System last) — same order as desktop, no re-learning.
- Bottom quick bar (phone only, 4 items): Action Centre · Orders · Inbox ·
  Search. These four cover most daily work in 1 tap; everything else ≤2.
- Active module highlighted in drawer; drawer closes on selection; focus
  trap + Esc already implemented — keep.
- Verify at 360/393/430px: drawer fully usable, no horizontal scroll, last
  System item reachable, tap targets ≥44px, Safari bottom bar clearance.

### 3.5 Consistent patterns (so 25 modules feel like one system)

Every module screen follows the same skeleton — learn once, use everywhere:
1. Page head: title + one-line purpose + demo/NOT CONNECTED banner if any.
2. KPI/stat row (computed, click-through) → filter chips/tabs → table/card
   list (paged 25) → row expands or opens detail → actions with core-validated
   transitions → toast + audit entry.
3. Empty state says what to do next, never blank; error state hides counts
   rather than showing false zero (existing pattern — keep).
4. Same words everywhere: status labels, money format (₹ en-IN), dates,
   "Demo data — not connected" wording identical across modules.
5. Cross-links both ways: order↔shipment↔return↔issue↔customer↔lead↔post;
   every ID on screen is a door to its home record.
6. Destructive/irreversible actions (deactivate staff, cancel PO, restore
   backup, opt-out) confirm with consequence stated; everything else is
   undoable or transition-guarded.

### 3.6 No-orphan checklist (run before any module ships)

Module in sidebar group ✓ · reachable via Ctrl+K by label + synonym ✓ ·
records searchable by ID ✓ · action counts (if any) in Action Centre +
badge reconciling to list ✓ · audit entries for mutators ✓ · demo/connect
labelling ✓ · role permissions defined ✓ · phone ≤2 taps verified ✓ ·
export includes its records (§2.6) ✓ · empty/error states ✓.

---

## 4. Roadmap — now / next / later

### Now (next build round — demo-complete, no connections needed)
Six gap modules §2.1–2.6 (Staff & Roles, Shipping queue, Site Content-lite,
Purchases-lite, Audit Log view, Data & Backup) + Ctrl+K full index (§3.2) +
Action Centre ranked list (§3.3) + phone quick bar (§3.4).
*Why:* these complete the department map, remove the scariest demo risks
(no backup, no accountability, no dispatch queue), and prove placement at
25 modules while it is still cheap to move things.

### Next (connection + money-protection round)
In dependency order: store backend (catalogue/order sync — unlocks Site
Content publishing + real orders) → WhatsApp BSP (COD confirm, shipping
updates, inbox, review asks) → courier aggregator (real AWB/NDR/remittance
into §2.2) → payment gateway (settlement reconciliation) → GA4 + Search
Console (Intelligence real) → Meta Business Suite rhythm → GST invoice +
CA pack spec/build with client CA (§2.7) → Offers with margin guard once
real costs exist. Staff enforcement moves server-side with real accounts
(2FA for Owner/Manager).
*Why:* connections replace demo feeds one by one behind unchanged screens;
money-protection (RTO, COD cash, tax) before growth features.

### Later (scale round — only on real data/volume)
Ads + Conversions API/ROAS · referral/loyalty/creator programme · demand
forecasting + dead-stock automation · multi-location inventory/transfers/
stock-count sessions · Production/Quality lot tracker *if* client confirms
job-work/in-house · marketplace channel *if* client sells there · HR/payroll
stays external. *Why:* each needs volume, history or spend that doesn't
exist yet; building on demo data produces theatre (feature map §8).

**Client decisions needed (unverified, do not assume):** manufacturing model
(buy finished / job-work / in-house); GST registration + CA details; staff
list + who holds which role; courier/BSP/gateway provider choices + budgets;
support email confirmation; whether walk-in/POS or marketplace sales exist;
real product costs for margin guard.

---

## Sources

Accessed 2026-12-09. Secondary summaries labelled; vendor figures in text
marked (vendor-reported). Feature-map sources [S1]–[S18] remain in force and
are not repeated.

- [D1] Shopify Help Center — Navigating the Shopify admin (core sections,
  Ctrl+K search, role-based staff permissions):
  https://help.shopify.com/en/manual/shopify-admin/shopify-admin-overview?page=12
- [D2] ERPNext module map (accounting, buying, selling, stock, manufacturing,
  quality, CRM, support; HR separate app) — Frappe/ERPNext official page:
  https://frappe.io/erpnext?source=website_footer
- [D3] ERPNext modules overview (secondary): https://en.wikipedia.org/wiki/ERPNext
- [D4] Indian shipping aggregator feature set — multi-courier, NDR dashboard,
  COD remittance/reconciliation, RTO, returns (vendor/secondary, feature
  claims vendor-reported): https://www.customfit.ai/blog/shopify-cro/shopify-shipping-apps-india
  and https://cognitoitconsultancy.com/shiprocket-vs-delhivery/
- [D5] GST e-commerce seller obligations — invoice, GSTR-1/GSTR-3B, TCS/TDS
  (secondary legal/tax summaries, **not tax advice**; rates/thresholds
  conflict across sources — client CA must confirm):
  https://taxguru.in/goods-and-service-tax/seller-registered-e-commerce-platform.html
  and https://www.aiaccountant.com/blog/ecommerce-accounting-india-guide
- [D6] Security baseline — least privilege/deny-by-default, tamper-resistant
  audit logging, backups only count when restore tested (OWASP-derived
  secondary summaries): https://www.oligo.security/academy/owasp-top-10-cheat-sheet-of-cheat-sheets
  and https://allinonelms.com/blog/lms-security-checklist
- [D7] Shopify inventory/procurement practice — purchase orders, suppliers,
  incoming vs available, receiving, transfers, stock counts (Shopify blog +
  secondary guides): https://www.shopify.com/blog/built-in-inventory-management
  and https://seller.tips/shopify/stocky-replacement/
- [D8] Apparel QC checkpoints — pre-production, fabric, cutting, inline
  sewing, measurement, finishing, final inspection (practitioner guides):
  https://www.jaceapparel.com/quality-control-in-the-apparel-factory/
- [D9] Information architecture — organisation/labelling/navigation/search
  as one system, descriptive mutually-exclusive labels (secondary summary
  of NN/g + Rosenfeld/Morville/Arango):
  https://github.com/bihanikeshav/fixmyslop/blob/HEAD/docs/design-research/information-architecture.md
- Internal: `VAANIJYAM_FEATURE_PROBLEM_MAP_2026-12-09.md`,
  `~/workspace/vaanijyam-build/copy/admin/admin.js` (MODULES nav, search,
  drawer), `core.js` (state arrays, actionCounts, audit, searchAll).

**Honest limits:** department relevance for Production/Quality, POS and
marketplaces is unverified pending client answers; GST/tax and legal content
is a tracking spec, not advice; all demo volumes/metrics in specs are design
parameters, never Vaanijyam performance.
