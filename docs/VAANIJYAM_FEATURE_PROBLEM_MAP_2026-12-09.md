# Vaanijyam Admin OS — Feature / Problem Map + Expansion Spec

Date: 2026-12-09 · Research only, no code changed.
Founder intent (2026-12-09): which features to add, which business problems they
solve, socials fully managed, lead source attribution, full CRM customer
history/profile, and an intelligence system — website behaviour (what customers
view, top views, journeys), privacy-respecting. Intent over literal words.

Context used, not repeated: `VAANIJYAM_V3_WORKING_MODEL_2026-12-08.md` (one
canonical backend, event-driven, Customer 360, integration lifecycle, no fake
metrics, same phone ≠ same customer, consent re-checked at send time) and
`VAANIJYAM_ADMIN_PANEL_DEEP_RESEARCH_2026-12-07.md` (module specs §3.1–3.13,
37 problems, 42 controls, cross-module guards, known gaps: custom orders /
wholesale / GST not specified). Existing demo: `~/workspace/vaanijyam-build/copy/admin/`
(`core.js` pure aggregators + deterministic `seedState(products)`, fixed demo
`today`, orders seeded through real `createOrder`/`transitionOrder`, order
`channel` already exists: Website / WhatsApp / Instagram, honest NOT CONNECTED
integrations). This report extends that system; it does not redesign it.

Business facts assumed from brief: Jaipur premium ethnic wear, 154 products
₹550–2,295, COD + store-credit exchange, WhatsApp/Instagram-led selling.
Anything about Vaanijyam's own traffic, conversion, RTO or repeat rate is
UNKNOWN — no such number is claimed anywhere below. Vendor figures are marked
**(vendor-reported)** and are never Vaanijyam's numbers.

---

## 0. The one-paragraph verdict

The current Admin OS runs the shop *after* an order exists. The four additions
in this round cover everything *before and around* the order: **Intelligence**
(are people coming, what do they look at, where do they drop), **Leads**
(who asked, from where, who followed up, did it become an order), **Socials**
(what content goes out, when, approved by whom, what did it bring), and
**CRM 360** (everything known about one customer on one timeline, with
computed segments). Together they close the loop the V3 model demands:
content → visit → lead → order → customer → repeat, with every count
reconciling to records and every unconnected integration labelled, never faked.
All four are demo-buildable now on seeded records; none needs a live
connection to prove the workflow. Real connections (GA4, Search Console, Meta,
WhatsApp API) slot in later behind the same screens.

Design law for this round (inherited, restated because it decides details):
1. Every number clicks through / reconciles to underlying records. No typed totals.
2. Demo data is labelled demo; unconnected = "NOT CONNECTED — demo records".
3. Aggregate + consented only for behaviour data. No individual surveillance,
   no session replay, no fingerprinting (see §2.1 privacy design).
4. Consent is a field with source + date, re-checked before any marketing send.
5. Deterministic seed: same seed → same numbers, every load, every test run.

---

## 1. Feature / problem map

Priority key: **P0** = this round's four builds · **P1** = next round ·
**P2** = after real data/connections exist. "Demo now" = buildable on seeded
records in the current static admin; "Needs connection" = real value only
when the named system is actually connected (demo shell still possible).

| # | Feature | Business problem it solves | How real systems do it | Demo now vs needs connection | Priority |
|---|---|---|---|---|---|
| 1 | **Intelligence: sessions + funnel** (sessions → product view → cart → checkout → purchase) | Owner cannot tell whether low sales = low traffic, weak product pages, or checkout friction; fixes get guessed | Shopify "Conversion rate breakdown": 4 session steps, each rate = step sessions ÷ total sessions, open vs closed funnel [S1]. GA4 purchase journey uses recommended events `view_item → add_to_cart → begin_checkout → purchase` [S2] | Demo now (seeded event ledger). Real: GA4 + server events | **P0** |
| 2 | **Top viewed products / categories + view→cart rate per product** | Bestseller-by-sales hides demand that didn't convert (wrong price/size/photo); stock and photo effort go to the wrong products | GA4 Ecommerce purchases report: items viewed / added to cart / purchased + item revenue per product [S2] | Demo now. Real: GA4 `view_item` with item_id | **P0** |
| 3 | **Onsite search terms incl. zero-result searches** | Customers ask for things the catalogue naming doesn't match ("anarkali", "7xl kurti"); zero-result = lost sale + free catalogue-gap list | GA4 `search` event / site-search reporting; Search Console queries for Google-side demand [S3] | Demo now. Real: site search event + Search Console | **P0** |
| 4 | **Traffic sources + conversion by source** | Instagram effort vs Google vs WhatsApp cannot be compared; money/time goes to the loudest channel, not the converting one | Shopify sessions by referrer; GA4 session source/medium + key events; UTM discipline (source/medium/campaign/content, lowercase taxonomy) [S4] | Demo now. Real: UTMs on every link + GA4 | **P0** |
| 5 | **Device split (mobile/desktop) + funnel by device** | 90%-mobile audience judged on a laptop-built site; a mobile-only drop-off stays invisible | GA4 device category dimension; Search Console Devices tab [S3] | Demo now. Real: GA4 | **P0** |
| 6 | **Aggregate journeys (top paths)** | Owner doesn't know the real route (Reel → product → WhatsApp vs Google → category → cart), so pages get built for an imagined route | GA4 path exploration / purchase journey; Shopify open funnel (enter at any step) [S1][S2] | Demo now, aggregate paths only. Real: GA4 path exploration | **P0** |
| 7 | **Leads module with source attribution** | Enquiries live in personal WhatsApp/DMs; nobody knows which source produced orders, leads die un-followed, staff change = memory loss | WhatsApp CRM tools (Interakt/WATI/AiSensy class) auto-capture Click-to-WhatsApp + website leads tagged with source/campaign and sync to CRM [S5][S6]; UTM first-touch + last-touch stored on the lead record [S4] | Demo now (manual/demo lead records). Real: WhatsApp API/BSP + Meta lead ads + UTM capture | **P0** |
| 8 | **Lead pipeline + follow-up tasks + stale-lead alerts** | "I'll reply later" with no queue = silent revenue leak; no first-response discipline | CRM pipeline statuses + activity/task per lead; WhatsApp tools assign chats to agents with history attached [S5] | Demo now, reuses existing Tasks | **P0** |
| 9 | **Lead → customer → order linking** | Marketing claims credit, sales claims credit, nobody can prove source→revenue | Lead record carries first/last touch; conversion stamps customer + order IDs; source report = leads, converted, revenue by source [S4] | Demo now. Real: same, fed by capture | **P0** |
| 10 | **Socials: content calendar + draft/review/approved/scheduled states** | Posting is ad-hoc from a phone; no approval, wrong price/photo risk, festive dates missed, no record of what was posted | Meta Business Suite Planner: calendar of scheduled/published/drafted posts, stories, reels across FB+IG; schedule with "Active times" suggestion [S7] | Demo now (states + calendar, NO fake publishing). Real: Business Suite manually first; Graph API later (permissions §2.3) | **P0** |
| 11 | **Social performance per post + post→lead/order attribution** | "Reels chal rahe hain" with no link to enquiries/orders; content effort unjudged | Business Suite Insights: views, follows, content results split organic/ads, follower/non-follower [S7]; attribution via `utm_content=<post-id>` on links [S4] | Demo now (demo metrics on published demo records). Real: Meta insights API / manual entry from Business Suite | **P0** |
| 12 | **Customer 360 timeline** | Repeat buyer treated as stranger; size re-asked; complaint handler can't see returns/credit/chat together | V3 Customer 360 (identity, orders, payments, conversations, sizes, returns, consent, CLV); CRM timeline pattern generally | Demo now — pure aggregator over existing records | **P0** |
| 13 | **Computed segments: repeat / high-value / at-risk / lapsed / credit-holder** | Same discount/message to everyone; best customers drift away unnoticed; win-back is guesswork | RFM (recency/frequency/monetary) scoring → Champions/Loyal/At-risk/Lost style segments; quintiles at scale, fixed thresholds when most buy once [S8] | Demo now (rule-based, thresholds in §2.4) | **P0** |
| 14 | **Consent centre (WhatsApp/marketing opt-in, source, date, withdrawal)** | Marketing blast without opt-in = DPDP + WhatsApp policy risk; consent buried in chats is unprovable | DPDP: consent free/specific/informed/unambiguous, withdrawable as easily as given; marketing tracking needs consent ground [S9]. WhatsApp broadcasts only to opted-in, approved templates [S5] | Demo now (fields + guards). Real: capture at checkout/lead form | **P0** (inside CRM/Leads) |
| 15 | COD confirmation queue (WhatsApp confirm before dispatch) | Fake/impulse COD orders ship, bounce as RTO, two-way freight + blocked stock | Indian D2C practice: WhatsApp utility message Confirm / Change address / Cancel + prepaid nudge; unconfirmed held/cancelled by rule; outcome logged by pincode/source [S10]. RTO-reduction % claims are **(vendor-reported)** [S11] | Demo shell now; real needs WhatsApp API/BSP | P1 |
| 16 | Abandoned cart/checkout recovery queue (consented only) | High-intent visitors leave; no recovery except memory | Shopify abandoned checkout automations; WhatsApp recovery via BSPs, 1 reminder within the hour + at most one more, opt-in only [S10]; recovery-rate claims **(vendor-reported)** [S11] | Demo shell now; real needs checkout capture + WhatsApp API | P1 |
| 17 | Back-in-stock waitlist per product×size | "7XL kab aayega" enquiries evaporate; demand signal for reordering lost | Shopify/Klaviyo-class notify-me lists tied to variant stock | Demo now (lead subtype) | P1 |
| 18 | Return-reason + size-fit analytics | Same size/fit returns repeat; size chart never improves | Returns tools tag reason codes; ethnic COD return/RTO rates in prior research (vendor/industry figures, labelled there) | Demo now (reason field + aggregator) | P1 |
| 19 | Reviews / UGC collection + moderation | No social proof on product pages; reviews scattered on Google/IG | Post-delivery review request (consented), moderation queue, publish only real reviews | Demo now; real needs send channel | P1 |
| 20 | Ad spend + ROAS by campaign | Boosted posts judged on likes; spend never reconciled to orders | Meta Ads Manager + Conversions API server events with `event_id` dedup vs Pixel [S12] | Needs connection (Ads + CAPI). Demo shell only | P2 |
| 21 | SEO / Search Console module (queries, CTR, position, index health) | Google demand invisible; title/meta fixes unprioritised | Search Console Performance: clicks/impressions/CTR/position by query/page/device, 16-month retention, anonymised rare queries [S3] | Needs connection (property verification). Demo shell only | P2 |
| 22 | Broadcast campaigns to opted-in segments | Festive offer sent by personal-phone forward, no segment, no result record | BSP broadcast with approved templates to opted-in lists; segment from CRM [S5] | Needs WhatsApp API. Demo shell only | P2 |
| 23 | Demand signal: views + waitlist + sales → reorder suggestion | Reorder by gut; viewed-but-out-of-stock demand ignored | Inventory tools combine sales velocity + stock; adding view/waitlist demand is the D2C extension | Demo now once #2/#17 exist; trust only with real data | P2 |
| 24 | Custom orders / wholesale / GST billing | Known unspecified gap from 2026-12-07 research §3.14 — still not specified; do not assume | — | Spec first, then demo | P1 (spec) |

What is deliberately **not** recommended: session replay / heatmap recording of
individuals, fingerprinting, buying follower/engagement data, AI auto-replies
sending without human approval, loyalty points before repeat data exists
(prior research §3.11 already gates this), and any "AI insights" panel that
narrates numbers it cannot reconcile to records.

---
## 2. Concrete spec for the four builds

Common conventions for all four (match existing `core.js`):
- New state arrays: `events`, `leads`, `contentPosts`, `customerNotes`
  (notes may already exist inside customers — if so, extend, don't duplicate).
  Add each to `validateState` array list + unique-ID checks + `nextIds` counters
  (`event`, `lead`, `post`, `note`).
- All aggregators are pure functions `(state, opts) → result`, no mutation,
  exported for Node tests, same style as `salesSeries` / `financeSummary`.
- Every screen shows period + "Demo data — not connected" banner until the
  real source is connected; every total reconciles to records (tests §3).
- Dates are `YYYY-MM-DD` strings against fixed demo `state.today`; no
  `Date.now()` / `Math.random()` anywhere in seed or aggregators.
- Money stays integer rupees as in current core (paise rule applies when real
  payments connect — prior research §3.13).

### 2.1 (a) Intelligence / Analytics module

**Question it answers:** Are people coming? From where? What do they look at?
Where do they drop? What do they search for and not find?

**Event ledger (single source).** One append-only `state.events` list; every
chart is an aggregation of it — never a separately seeded total.

```
event = {
  id, date,                 // YYYY-MM-DD (demo granularity; real = timestamp)
  sessionId,                // demo pseudonymous 'S-0001'; real = GA4 session, never shown per-person
  type,                     // session_start | view_item_list | view_item | search |
                            // add_to_cart | begin_checkout | purchase |
                            // whatsapp_click | instagram_click
  productId?, category?,    // for view_item / add_to_cart / purchase items
  searchTerm?, results?,    // for search; results=0 marks zero-result
  source, medium,           // instagram/social, google/organic, whatsapp/referral,
                            // direct/none, google/cpc (future), referral/*
  campaign?,                // utm_campaign when present
  device,                   // mobile | desktop | tablet
  orderId?                  // purchase only; must reference a real seeded order
}
```

Event names deliberately mirror GA4 recommended ecommerce events
(`view_item`, `add_to_cart`, `begin_checkout`, `purchase`, plus `search`) so
the real GA4 implementation is a rename-free mapping [S2]. `whatsapp_click` /
`instagram_click` are custom events — for a WhatsApp-led shop they are the
honest "conversion" for visitors who buy in chat, and must be reported
separately from `purchase`, never merged into it.

**Screens / blocks (one module, period selector 7 / 28 days):**
1. KPI row: sessions, product views, add-to-cart sessions, checkout sessions,
   purchases, session conversion % — each with previous-period delta.
2. Funnel (Shopify-style, session-based [S1]): Sessions → Viewed product →
   Added to cart → Reached checkout → Purchased; count + % of sessions +
   step-to-step drop. Note in UI footnote: GA4's own journey reports count
   users, not sessions [S2] — numbers will differ slightly when GA4 connects;
   that is expected, not an error.
3. Top products table: views, unique sessions viewing, add-to-carts,
   view→cart %, purchases, revenue (from linked orders). Sortable; row click
   → product in Products module. Same table rolled up by category.
4. Search terms table: term, searches, zero-result count, click-through to
   product where seeded. Zero-result terms highlighted — this is a catalogue
   to-do list, not a vanity metric.
5. Sources table: source/medium, sessions, product views, whatsapp_clicks,
   purchases, conversion %, revenue. This is "conversion by source".
6. Device split: sessions + conversion by device (donut or bars, existing
   chart style).
7. Top journeys: aggregate path patterns with counts, e.g.
   `Instagram → Product → WhatsApp click` (n sessions),
   `Google → Category → Product → Cart → Checkout → Purchase`.
   Paths are counted patterns, minimum cell size applies (below). No
   per-person journey viewer in real mode; in demo, example sessions may be
   shown only if labelled "demo session".
8. Daily sessions + purchases trend (reuse series pattern).

**Privacy design (aggregate + consented only) — non-negotiable:**
- No names, phones, emails, IPs, device fingerprints, or precise location in
  the event ledger. Session IDs are random pseudonyms, rotated, never joined
  to a customer record in analytics views. (Order linkage exists only as
  `orderId` on purchase for reconciliation; analytics UI never displays who.)
- Minimum cell size: any breakdown cell with < 5 sessions is shown as "<5"
  or suppressed (journeys, search terms, source×device crosses). Prevents
  re-identification in a low-traffic shop — this matters more, not less, at
  Vaanijyam's likely volume.
- Consent before tracking: analytics/marketing tags fire only after opt-in.
  DPDP consent must be free, specific, informed, unambiguous, by clear
  affirmative action, withdrawable as easily as given; strictly aggregated,
  non-linkable analytics sits outside personal-data scope, but cookie/device
  IDs that can link to a person are personal data [S9]. (Secondary-source
  summary, not legal advice — client CA/lawyer confirms before go-live;
  DPDP Rules obligations phase in to 13 May 2027 per [S9].)
- No session replay, no keystroke/mouse recording, no cross-site tracking.
- Retention: raw events 14 months max (matches GA4's max standard retention
  setting guidance [S2]-adjacent practice), aggregates thereafter; erasure
  request deletes lead/customer records and any join keys.
- Children: no behavioural monitoring / targeted ads directed at under-18s
  (DPDP §9(3) per [S9]) — simply never build age-targeted tracking.

**Real-data connection path (in order):**
1. UTM discipline first (free, no tool): every Instagram bio/story link,
   WhatsApp catalogue link, Google Business Profile link gets
   `utm_source/medium/campaign/content` from a fixed lowercase taxonomy [S4].
   Without this, source reports are fiction.
2. GA4 property + consent banner; implement `view_item`, `add_to_cart`,
   `begin_checkout`, `purchase` (with `transaction_id` = order ID, value,
   currency INR, items), `search`, `whatsapp_click` [S2]. Set data retention
   to 14 months.
3. Search Console property verification → queries/impressions/CTR/position
   [S3]; link to GA4.
4. Server events later, only if ads run: Meta Pixel + Conversions API with
   shared `event_id` (= order ID) for deduplication within Meta's 48-hour
   window [S12]; hashed customer parameters only, consent-gated.
5. Admin module then reads GA4/Search Console exports (API or scheduled
   export) into the same aggregator shapes; banner flips from
   "Demo data — not connected" to source + last-synced time. Until then the
   Integrations screen keeps GA4/Search Console as NOT CONNECTED with the
   exact owner steps listed.

### 2.2 (b) Leads module

**Question it answers:** Who enquired, from where, about what, who is
following up, and did it become money?

**Lead record:**
```
lead = {
  id, createdDate, name?, phone?, instagramHandle?,
  source,            // instagram | whatsapp | google | website | referral | walk-in | other
  medium?, campaign?, content?,   // utm_* when known; content = post id for social
  firstTouch: {source, medium, campaign, date},   // never overwritten
  lastTouch:  {source, medium, campaign, date},   // updated on new touch
  productId?, sizeInterest?, message?,            // what they asked about
  status,            // new | contacted | qualified | follow-up | converted | lost
  lostReason?,       // price | size-unavailable | no-reply | bought-elsewhere | other
  owner?,            // staff name/role responsible
  nextFollowUpDate?, firstResponseDate?,
  customerId?, orderId?,        // set on conversion; the proof link
  consent: {whatsapp: bool, marketing: bool, source, date}
}
```
First-touch vs last-touch both stored, neither overwrites the other [S4];
reporting defaults to first-touch for "what creates demand" and shows
last-touch alongside — pick one model, document it, don't switch monthly [S4].

**Pipeline + rules:**
- Statuses as above; transitions validated in core (`transitionLead`),
  `lost` requires a reason, `converted` requires `customerId` (+ `orderId`
  when an order exists). No silent status jumps; audit-logged like orders.
- Creating/advancing a lead with `nextFollowUpDate` auto-creates a linked
  Task (`leadId` on task); completing the task prompts lead update. Overdue
  follow-ups + `new` leads older than 1 day surface in Action Centre counts
  (extend `actionCounts`).
- Duplicate warning, never auto-merge: same phone or handle as an existing
  lead/customer shows "possible duplicate — review" (V3 rule: same phone ≠
  same customer; ambiguous merge needs human review).
- First-response SLA display: median hours `createdDate → firstResponseDate`
  by source (demo granularity: days; real: timestamps from WhatsApp API).
- Source report block: per source — leads, contacted %, converted %,
  orders, revenue (from linked orders only), median first response.
  Revenue-by-source must reconcile: sum over sources = sum of converted
  leads' linked order totals (test §3).

**Capture paths (real, later):** Click-to-WhatsApp ads and website
chat/forms auto-create source-tagged leads in WhatsApp CRM tools [S5][S6];
until a BSP (Interakt/WATI/AiSensy class — platform fees **(vendor-reported)**
roughly ₹2,000–5,000/month plus Meta conversation charges [S6]) is connected,
leads are entered manually / demo-seeded and the module says so. Instagram DM
leads stay manual until Meta messaging permissions + App Review exist (§2.3).

### 2.3 (c) Socials management

**Question it answers:** What is going out, when, on which platform, approved
by whom, featuring which real product — and what did it bring back?

**Content record:**
```
post = {
  id, platform,        // instagram | facebook
  format,              // reel | post | carousel | story
  status,              // idea | draft | in-review | approved | scheduled | published | archived
  caption, hashtags?, productId?,        // real product only; price pulled from catalogue, never typed
  assetNote,           // which real photo/video file; no AI/stock product imagery (standing rule)
  scheduledDate?, publishedDate?,
  owner?, approvedBy?, approvalDate?,
  metrics?: {views, reach, likes, comments, saves, shares, profileTaps, linkClicks},
  metricsSource        // 'demo' now; later 'meta-insights' | 'manual-entry' + date
}
```

**Rules that keep it honest:**
- **No fake publishing.** "Schedule" in demo sets status `scheduled` with a
  banner: "NOT CONNECTED to Meta — this does not publish anything." A post
  can reach `published` in demo only as a seeded historical record or via
  explicit "Mark as published manually (posted outside this system)" with
  date — the UI wording must make the manual nature obvious.
- Approval gate: `scheduled` requires `approved` first (V3: publish only
  after product truth + rights + correct account + approval verified).
  Caption price, if present, is rendered from the catalogue product, so a
  price change can't leave a stale price in a scheduled caption.
- Calendar view: week/month grid + list; filter platform/format/status;
  gaps (no content scheduled next 7 days) flagged in Action Centre.
- Performance block (published records only): per-post metrics + derived
  engagement rate `(likes+comments+saves+shares)/reach`, saves rate (the
  ethnic-wear intent signal), link clicks; roll-up by format and by product.
  Demo metrics are seeded on the post record and labelled demo — never
  presented as live Instagram numbers.
- Attribution: every post's link carries `utm_content=<post-id>`; leads with
  matching `content` and orders via those leads roll up as
  "leads/orders attributed to this post" [S4]. This is the bridge from
  Socials → Leads → revenue, and it must reconcile (test §3).

**Real connection path (in order):**
1. **Meta Business Suite manually (free, first):** Planner calendar,
   scheduling FB+IG posts/stories/reels, unified Inbox, Insights (28-day
   overview, content results) [S7]. Admin OS remains the planning/approval/
   attribution layer; Business Suite is the publishing layer. Record
   published URL + metrics back into the post record (manual entry,
   `metricsSource: 'manual-entry'`).
2. **Graph API later, only if volume justifies:** Instagram professional
   account connected to a Facebook Page; permissions include
   `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`,
   `pages_manage_posts` (FB), `instagram_manage_messages` for DMs (Advanced
   Access / App Review) [S13]. Media must be at public HTTPS URLs for API
   publishing [S13]. Until App Review + business verification are done, the
   Integrations screen shows Meta as NOT CONNECTED with these exact steps —
   never a fake "Connect" success.

### 2.4 (d) CRM deepening — Customer 360 + computed segments

**Customer 360 (one screen per customer, all computed):**
- Header: name, phone, Instagram handle, city (if known), customer since,
  consent badges (WhatsApp / marketing, with source+date), store-credit
  balance (existing `customerCreditBalance`), open orders/returns count.
- Money truth: orders count, net collected (payments captured/collected
  minus refunds — never COD promised, per prior research §3.12), AOV,
  last order date, return count/rate.
- Fit record: sizes bought per category (from order items) — the
  repeat-buyer size history prior research §3.9 requires; preferences/notes
  dated + attributed.
- **Timeline** (`customerTimeline(state, customerId)`): merged, date-sorted
  entries from orders (placed/status changes), payments, returns, store
  credit issued/redeemed, chats, leads (incl. original source), notes,
  tasks. Each entry links to its record. Nothing on the timeline is typed
  twice; it is a view over existing ledgers.
- Actions: add note, create order for customer, create follow-up task,
  record consent change (with source), anonymise on documented request
  (never hard-delete a customer with orders — prior research §3.9).

**Computed segments (rules, not hand-tags).** RFM is the proven frame —
recency/frequency/monetary → named segments [S8] — but quintile scoring on a
small base is unstable (when most customers bought once, frequency quintiles
collapse [S8]); so demo/small-base uses fixed thresholds, switching to
quintiles only when ≥ 100 buying customers exist. Thresholds are constants in
core, shown in the UI ("High-value = net collected ≥ ₹3,000"), never hidden:

| Segment | Rule (computed from orders/payments, relative to `today`) |
|---|---|
| New | exactly 1 order, ≤ 30 days ago |
| Repeat | ≥ 2 orders (any date) |
| High-value | net collected ≥ ₹3,000 (≈ top basket for ₹550–2,295 range; revisit with real data) |
| Champion | Repeat + High-value + last order ≤ 90 days |
| At-risk | (Repeat or High-value) and last order 91–180 days ago |
| Lapsed | last order > 180 days ago |
| Credit holder | store-credit balance > 0 |
| Return-prone | ≥ 2 returns or return rate ≥ 50% with ≥ 2 orders (handle with care; internal only) |
| COD-only / Prepaid | payment-method history split (for COD-confirmation targeting later) |

Segment screen: count + revenue share per segment, click → customer list;
counts must partition correctly where rules are exclusive (New/Repeat;
Champion ⊂ Repeat∩High-value) — tests §3. Segment membership is always
derived at read time; storing a segment label on the customer is banned
(it would go stale silently).

**Consent centre** lives here and on Leads: `consent {whatsapp, marketing,
source, date, withdrawnDate?}`; any future broadcast/campaign feature must
filter `marketing = true` and re-check at send time (V3 rule). Withdrawal
is one tap in admin and stops queued sends (automation contract, V3).

---
## 3. Demo seed design — deterministic, reconciling

Goal: charts look alive *and* every number can be traced to records a checker
can count. The existing seed already does this for orders (built through
`createOrder`/`transitionOrder`, fixed `today`, `demo:true` flags). Extend the
same discipline; do not add a parallel fake-numbers layer.

### 3.1 Principles
1. **One seeded PRNG, fixed seed.** Implement a tiny deterministic generator
   (e.g. mulberry32 with a hard-coded seed constant) inside `core.js` seed
   path only. No `Math.random()`, no `Date.now()`. Same catalogue in → byte-
   identical state out (test asserts deep-equal of two `seedState` runs).
2. **Records first, aggregates never seeded.** Sessions/events, leads, posts,
   notes are generated as records; every KPI is computed by aggregators.
   If a chart and a table disagree, that is a bug the tests must catch.
3. **Cross-module reconciliation by construction.** Generated entities link
   to each other at seed time (below), so Intelligence purchases = website
   orders, converted leads = real customers/orders, post-attributed leads
   exist in Leads, segment counts partition the customer base.
4. **Plausible, labelled, modest.** Demo volumes should look like a small
   Jaipur D2C shop, not a unicorn: e.g. 28 days, ~900–1,400 sessions,
   conversion 1.5–3%, mobile ~85%. These are *demo parameters*, displayed
   under the demo banner, never quoted as Vaanijyam performance.
5. **Real catalogue only.** Events/leads/posts reference actual seeded
   products/categories (154-product catalogue passed into `seedState`), so
   top-viewed tables show real product names/prices/photos.

### 3.2 Seed recipe (builder implements in this order)
1. **Customers + orders first** (existing path, widened): ~24 demo customers,
   ~48 orders over the last 60 days (so Repeat/High-value/At-risk segments
   are non-empty), channels mixed Website/WhatsApp/Instagram, COD+prepaid,
   a few returns/store credits as today. Keep existing edge-case orders
   (overdue return, payment exception) intact.
2. **Events (28 days):** for each *website* order in window, create one
   converting session: `session_start → view_item_list? → view_item(product)
   → add_to_cart → begin_checkout → purchase(orderId)`, source/device drawn
   from weighted tables. Then generate non-converting sessions to reach the
   target session count, each session walking a funnel prefix with
   step-survival probabilities (view ~55%, cart ~9%, checkout ~4.5% of
   sessions — tune so totals land plausible), some ending in
   `whatsapp_click` / `instagram_click` instead of purchase, some containing
   a `search` event (term drawn from a fixed list incl. 3–4 zero-result
   terms like a size/style the catalogue lacks). Product picks weighted by a
   fixed popularity curve over catalogue order so "top viewed" is stable.
   Funnel monotonicity per session is guaranteed by construction: a session
   only emits step *n+1* if it emitted step *n* (open-funnel exceptions, if
   wanted, must be explicit and counted — simpler: none in demo).
3. **Leads (~36):** sources weighted Instagram > WhatsApp > Google > Website
   > Referral; statuses spread across pipeline; ~10 converted, each linked
   to an existing customer and, where the channel matches, an existing order;
   follow-up dates straddling `today` so Action Centre shows overdue + due;
   consent flags mixed (some marketing=false — outreach demos must exclude
   them visibly). A few leads carry `content = <post-id>` (step 4).
4. **Content posts (~18):** past 28 days published (with demo metrics),
   next 14 days draft/in-review/approved/scheduled; formats weighted
   Reel > Post > Carousel > Story; each linked to a real product;
   `linkClicks` ≥ number of leads attributed to that post (reconciliation).
5. **Notes/timeline filler:** 1–2 dated notes on some customers; chats
   already seeded — ensure chat customers overlap order customers so
   timelines merge meaningfully.

### 3.3 Aggregator functions to add (pure, exported, tested)
Intelligence: `eventSessions(state, days)`, `funnelSummary(state, days)`,
`topViewedProducts(state, days, limit)`, `categoryViews(state, days)`,
`searchTerms(state, days)`, `sourceSummary(state, days)`,
`deviceSummary(state, days)`, `topJourneys(state, days, limit)` (with
min-cell suppression), `dailySessions(state, days)`.
Leads: `leadPipelineCounts(state)`, `leadSourceSummary(state)`,
`staleLeads(state)`, `leadFollowUpsDue(state)`, `transitionLead(...)`,
`convertLead(...)`.
Socials: `contentCalendar(state, from, to)`, `postPerformance(state)`,
`postAttribution(state, postId)`, `transitionPost(...)` (approval gate).
CRM: `customerTimeline(state, customerId)`, `customerSegments(state)`
(returns per-customer segment list + counts), `segmentSummary(state)`,
`consentSummary(state)`.
Cross-cutting: extend `actionCounts` (stale leads, overdue follow-ups,
content gap), extend `validateState` (new arrays, ID uniqueness, foreign
keys: event.productId/orderId, lead.customerId/orderId/productId,
post.productId, purchase events ↔ website orders).

### 3.4 Tests the builder must add (core.test.js style)
- Determinism: two `seedState(catalogue)` runs deep-equal.
- Funnel monotonicity: sessions ≥ viewed ≥ cart ≥ checkout ≥ purchased;
  purchased sessions == website orders in window; purchase `orderId`s unique
  and resolve.
- Source table sums: Σ source sessions = total sessions; Σ source revenue =
  Σ linked order totals; device split sums to total sessions.
- Top-viewed: Σ product views = total `view_item` events; category roll-up
  equals product roll-up.
- Search: zero-result count matches events with `results=0`.
- Journeys: every returned path count ≥ min-cell (5) or suppressed marker.
- Leads: pipeline counts sum to total leads; converted leads all have
  customerId; source revenue reconciles; `transitionLead` rejects
  lost-without-reason and converted-without-customer; duplicate detection
  flags same phone, does not merge.
- Socials: `transitionPost` rejects scheduled-before-approved; published
  demo metrics only on published posts; post-attributed leads ≤ linkClicks;
  Σ post-attributed converted revenue ≤ total lead revenue.
- CRM: timeline entries sorted, every entry's record exists; segment counts:
  New + Repeat = buying customers; Champion ⊆ Repeat ∩ High-value;
  Credit-holder count matches `customerCreditBalance > 0`; no customer
  record stores a segment label.
- Consent: outreach-eligible helper excludes marketing=false and withdrawn.
- `validateState(seedState(...))` returns no errors; tampered copies
  (broken FK, duplicate ID) are caught.

---

## 4. Prioritised next-add list (beyond this round)

Ordered by (revenue protected/created) ÷ (effort + connection dependency).
Full catalogue with triggers/consent/providers is §5; this is the short list.

1. **COD confirmation queue** — biggest RTO lever for a COD-heavy ethnic
   shop; demo shell now, WhatsApp API to go real (§5 #1, §6.5).
2. **Abandoned cart/checkout recovery queue** — consented WhatsApp reminder,
   max two touches (§5 #3).
3. **Support/issues queue** linked to order/customer — complaints stop
   living in personal chats (§6.4).
4. **Reviews & feedback** — post-delivery ask, moderation, publish real
   reviews only; feeds product pages + social proof (§6.2).
5. **Back-in-stock waitlist** (product×size) — captures 7XL-type demand,
   doubles as reorder signal (§5 #16).
6. **Return-reason + size-fit analytics** — fix size chart from evidence.
7. **Custom / wholesale / GST spec** — known gap since 2026-12-07 §3.14;
   spec before any build.
8. **Search Console + GA4 connection** — flips Intelligence from demo to
   real; needs owner account steps, not code first (§2.1 path).
9. **Meta Business Suite operating rhythm** — calendar in OS, publish in
   Suite, metrics back-filled; API only if volume justifies (§2.3).
10. **Ad spend/ROAS + Conversions API** — only when paid ads actually run.
11. **Referral + loyalty** — only after repeat-purchase data is real
    (prior research gate); designing points on demo data is theatre.
12. **Demand/dead-stock intelligence** — views + waitlist + sales velocity;
    trustworthy only on real event data (§5 #21–22).

---
## 5. Full automation / intelligence catalogue (Expansion 2)

Founder clarification 2026-12-09: his examples were examples. This is the
whole-business catalogue for an ethnic-wear D2C OS. Pattern behind all of
them is the standard trigger → condition → action workflow (Shopify Flow's
model: event trigger, rule check, action [S14]); the OS's job is to own the
records, consent, approval and results even when a provider sends the message.

Consent key: **Txn** = transactional, part of fulfilling the customer's own
order/enquiry (still disclose in notice); **Opt-in** = marketing consent
required, checked at send time, withdrawal stops queued sends; **Internal**
= staff-facing, no customer consent issue. Effort/Impact: L/M/H.
"Demo" = buildable now on seeded records with no fake sending (queue/draft/
would-send log); "Connect" = real sending/action needs the named connection.

| # | Automation / intelligence | Problem solved | Trigger | Consent | Connect-ready provider | Effort / Impact | Demo vs connect |
|---|---|---|---|---|---|---|---|
| 1 | COD verification (confirm / change address / cancel + prepaid nudge) | Fake/impulse COD ships and bounces as RTO; two-way freight | COD order placed | Txn | WhatsApp API via BSP (Interakt/WATI/AiSensy class) [S10] | M / H | Demo queue now; Connect to send |
| 2 | Order + shipping updates (confirmed, dispatched, out-for-delivery, delivered) | "Where is my order" calls; COD customer not home | Order status change / courier webhook | Txn | WhatsApp API/BSP; courier aggregator webhook | M / H | Demo log now; Connect |
| 3 | Abandoned cart/checkout recovery (≤2 touches) | High-intent visitors leave silently | Checkout started, no order in X min | Opt-in | BSP WhatsApp / Shopify Messaging class [S14] | M / H | Demo queue; Connect |
| 4 | Browse abandonment (viewed product, no cart) — gentle, capped | Demand seen in Intelligence never followed up | view_item, no add_to_cart, known+consented contact only | Opt-in | BSP / email tool | M / M | Demo only until identity+consent real |
| 5 | Review request (delivery + 7–10 days for apparel [S15]) | No social proof; reviews asked too early get shipping rants | Delivered + delay | Opt-in (WhatsApp) | BSP; review apps (Judge.me class) | L / H | Demo module §6.2; Connect to send |
| 6 | Feedback / NPS check before review ask | Unhappy customer goes straight to public 1-star; root cause invisible | Delivered + 2–3 days | Opt-in | BSP / form | L / M | Demo; Connect. Never gate: unhappy path must not block public review [S15] |
| 7 | Win-back (at-risk/lapsed segment) | Best customers drift; blanket discounts waste margin | Segment entry (At-risk/Lapsed §2.4) | Opt-in | BSP broadcast to segment | L / H | Demo campaign §6.3; Connect |
| 8 | Repeat-purchase / festive campaign (Diwali, wedding season, new drop to Champions first) | Festive stock bought blind, announced late, to everyone equally | Calendar date / new collection live | Opt-in | BSP broadcast; Meta Suite posts | L / H | Demo; Connect |
| 9 | Size/fit help flow (size chart, "between sizes?" guidance, past-size recall) | Size is top apparel return driver; repeat buyer re-asked size | Product view / chat keyword / pre-dispatch check | Txn in chat; Opt-in if proactive | WhatsApp flow (BSP); size-fit tools later | M / H | Demo flow spec §6.5; Connect |
| 10 | Exchange assistance (reason → size availability → store-credit ledger) | Exchange handled in chat chaos; credit promised, not recorded | Return/exchange request | Txn | Internal OS + WhatsApp updates | M / H | Demo now (extends Returns) |
| 11 | Complaint triage (categorise, SLA, escalate, link order) | Complaints buried in DMs; no owner, no deadline | New support issue / negative feedback | Txn | Internal OS; Meta inbox later | L / H | Demo now §6.4 |
| 12 | Stock alerts: low-stock internal + back-in-stock waitlist notify | Selling what you can't ship; "kab aayega" demand lost | Variant stock crosses threshold / restock | Internal / Opt-in | OS + BSP; Flow-style inventory trigger [S14] | L / H | Demo now; Connect notify |
| 13 | Price-drop alert (wishlisted/viewed product price falls) | Price-sensitive visitor never learns | Price edit on product with waitlist/viewers | Opt-in | BSP/email | L / M | Demo; Connect. Only real price drops, no fake MRP |
| 14 | Referral (give/get, tracked code/link per customer) | Word-of-mouth untracked, unrewarded | Delivered + happy feedback | Opt-in | OS codes; referral apps later | M / M | Demo design; launch after repeat data real |
| 15 | UGC collection (photo/video ask + rights permission + moderation) | No real-customer content for Reels/product pages | Delivered + positive feedback | Opt-in + explicit reuse permission | WhatsApp ask; OS moderation queue | L / H | Demo §6.2; Connect ask |
| 16 | WhatsApp flows: catalogue browse, order status self-serve, FAQ, size help | Staff answer same 10 questions all day; after-hours silence | Customer messages keyword/menu | Txn (customer-initiated, 24h window rules) | WhatsApp API/BSP flow builder [S5] | M / H | Demo flow definitions §6.5; Connect |
| 17 | AI-drafted replies + human takeover | Slow first response loses leads; full-auto AI sends wrong price/policy | New chat/lead message | Txn | BSP AI add-ons **(vendor-reported)** [S5]; OS draft queue | M / H | Demo draft/approve UI; Connect. Human approves every send until proven; takeover stops AI (V3) |
| 18 | Lead scoring (source, product interest, response speed, repeat enquiry) | Staff chase cold leads, hot lead waits | Lead created/updated | Internal | OS rules; CRM scoring class | L / M | Demo now (transparent rules, score shown with reasons) |
| 19 | Churn / at-risk detection | Revenue leak noticed months late | Daily segment recompute (§2.4) | Internal; Opt-in to act | OS | L / H | Demo now |
| 20 | Demand forecasting basics (sales velocity + views + waitlist by size) | Reorder by gut; festive stock-outs / dead stock | Weekly recompute | Internal | OS; forecasting apps later | M / M | Demo math now; trust only on real data |
| 21 | Dead-stock mover (ageing stock → bundle/offer/content suggestion) | Capital stuck in slow sizes/colours | Stock age + low view/sale velocity | Internal; Opt-in to promote | OS + Socials/Offers | L / M | Demo now |
| 22 | Margin guard (offer/discount below floor blocked; contribution view) | Discounts given in chat erase profit; sales ≠ profit (V3) | Offer create / price edit / manual discount | Internal | OS finance (needs product cost data) | M / H | Demo guard now; real when costs entered |
| 23 | Customer outreach (segment campaign builder with would-send preview) | Festive/new-drop message sent by personal forward, no record/result | Manual campaign create | Opt-in, re-checked at send | BSP broadcast | M / H | Demo §6.3; Connect |
| 24 | Issue resolution loop (support SLA breach → owner escalation → resolution note → feedback) | Same complaint repeats; no learning | Issue age > SLA | Txn | OS | L / M | Demo now §6.4 |
| 25 | Payment-exception + settlement watch (paid-but-no-order, COD remittance overdue) | Money cut, no order = blocker class (prior research); COD cash stuck with courier | Payment/order mismatch; remittance age | Internal | Gateway/courier APIs later | M / H | Demo alerts now (extends Finance) |
| 26 | Catalogue hygiene (missing photo/size/price, zero-result search terms → task) | Broken listings silently kill conversion | Daily scan + search-term report | Internal | OS; Flow-style hide sold-out [S14] | L / M | Demo now |
| 27 | VIP/Champion early access (new drop preview to segment) | Best customers treated same as strangers | New collection + segment | Opt-in | BSP / Meta close-friends style manual | L / M | Demo; Connect |
| 28 | Birthday/anniversary greeting (only if customer shared date willingly) | Missed personal touch | Date match | Opt-in | BSP template | L / L | Demo; Connect. Never collect DOB just for this |

Explicitly **not** in catalogue: auto-blast to non-opted-in numbers,
scraped/bought contact lists, fake urgency/scarcity messages, review gating
(steering unhappy customers away from public reviews [S15]), AI sending
without human approval, discount-to-everyone win-back.

---
## 6. Build spec — highest-value demo modules (Expansion 2)

Same conventions as §2 (pure aggregators, deterministic seed, demo banner,
no fake sending/publishing anywhere). New state arrays: `automations`,
`automationRuns`, `reviews`, `campaigns`, `issues`, `messageTemplates`,
`waitlist`. All join `validateState` + `nextIds` + audit log.

### 6.1 Automations centre
One screen listing every automation from §5 that exists in the OS, so the
owner sees the whole machine and can stop any part of it.

```
automation = { id, key, name, description, trigger, conditionSummary,
  channel,            // whatsapp | internal | email | none-demo
  consentRequired,    // txn | opt-in | internal
  status,             // on | off | paused-by-kill-switch
  provider,           // 'demo — not connected' | named provider when connected
  lastRunDate?, }
automationRun = { id, automationId, date, triggerRef,   // order/lead/customer id
  audienceCount, eligibleCount, excludedNoConsent,
  action,             // queued-demo | task-created | alert | would-send
  result }            // from records: e.g. confirmed/cancelled/no-reply counts
```
- Toggle on/off per automation (audit-logged, owner role only in real mode).
- **Kill switch:** one "Pause all customer messaging" control; when active,
  every customer-facing automation shows `paused-by-kill-switch`, queued
  demo sends are cancelled, internal alerts keep running. Opt-out/withdrawal
  likewise cancels that customer's queued items (V3 automation contract).
- Results come from records, not provider claims: e.g. COD verification run
  shows eligible COD orders, excluded (no consent), confirmed/cancelled/
  no-reply from order states. In demo, runs are seeded + generated by
  "Run now (demo)" which evaluates eligibility against current records and
  writes a run log — it sends nothing and says so.
- Each automation row: trigger in plain English, last run, last result,
  provider/connection state, link to its queue (Leads/Issues/Campaigns).
- Guard: an automation whose provider is NOT CONNECTED can be "on" only in
  demo-queue mode; UI badge "Demo queue — nothing is sent" is permanent
  until connection verified (integration lifecycle, V3).

### 6.2 Reviews & Feedback
```
review = { id, customerId, orderId, productId, rating (1–5), text?,
  photoNote?, sizeBought?, fitFeedback?,   // runs-small / true-to-size / runs-large
  status,            // requested | received | approved | published | rejected | responded
  requestedDate?, receivedDate?, publishedDate?, responseText?,
  source,            // whatsapp | website | google-manual | instagram-manual
  ugcPermission }    // explicit bool for photo reuse; default false
feedback = { id, customerId, orderId, score (NPS 0–10 or 1–5), comment?,
  date, issueId? }   // low score auto-creates support issue (§6.4)
```
- Request queue: delivered orders past delay (apparel 7–10 days [S15]),
  consented only, one request + one reminder max, then stop [S15].
- Moderation queue: approve/reject with reason; **no gating** — negative
  reviews publish too, with a public response field [S15]. Rejection only
  for abuse/spam/fake, logged.
- Fit feedback aggregator per product: % runs-small/true/large from real
  reviews → product-page fit note + size-chart fix task. This is the
  cheapest returns-reduction intelligence in the OS.
- Product rating summary computed from published reviews only; zero reviews
  shows "No reviews yet", never a seeded star rating on a live surface.
  Demo reviews are labelled demo and excluded from any storefront claim.
- UGC: photo reviews with `ugcPermission=true` flow to Socials as content
  candidates; without permission they never appear in marketing.

### 6.3 Outreach / campaigns (CRM segments)
```
campaign = { id, name, segmentKey, channel, templateId, status,
  // draft | in-review | approved | scheduled-demo | sent-demo-log | cancelled
  scheduledDate?, createdBy, approvedBy?,
  audienceSnapshot: { eligible, excludedNoConsent, excludedWithdrawn },
  results?: { queued, deliveredDemo, replies, leadsCreated, ordersAttributed, revenueAttributed } }
```
- Builder: pick segment (§2.4) → audience preview with consent exclusions
  shown as numbers → pick approved template (§6.5) → approval gate →
  schedule (demo). Would-send list is inspectable before approval.
- Frequency cap guard: customer in >2 campaigns in 30 days is excluded with
  reason shown. Champions get early-access variant, At-risk gets win-back —
  same campaign tool, segment decides message.
- Results reconcile: orders attributed via lead/order `campaign` field;
  revenue = Σ linked orders. Demo results seeded on past campaigns only.
- No fake sending: status wording is `scheduled-demo` / demo log; real send
  requires BSP connection + template approval + consent re-check at send.

### 6.4 Support / issues queue
```
issue = { id, createdDate, customerId?, orderId?, leadId?, channel,
  category,   // size-fit | delivery | quality | payment | exchange | complaint | other
  priority,   // normal | high (payment/complaint/overdue SLA)
  status,     // open | waiting-customer | waiting-internal | resolved | closed
  owner?, slaDueDate, resolutionNote?, resolvedDate?,
  linkedReturnId?, linkedTaskId? }
```
- Every issue links to customer/order where known; Customer 360 timeline
  (§2.4) shows issues; order screen shows open issues badge.
- SLA: first response 1 business day, resolution target by category;
  breach → Action Centre + priority bump (automation #24).
- Low feedback (§6.2) and complaint-category chats create issues
  automatically (demo: seeded + manual create; real: inbox integration).
- Resolution requires a note; reopening a closed issue is allowed and
  counted (repeat-issue rate per category = product/process intelligence).

### 6.5 WhatsApp flows — connect-ready, templates + consent/opt-out demo logic
Flow definitions stored as data, executable later by a BSP; in demo they
render as readable flow cards + a simulator that walks a sample conversation
without sending anything.

```
messageTemplate = { id, name, category,   // utility | marketing | authentication
  body, variables: [], language, status,  // draft | in-review | approved-demo | approved-meta
  consentRequired }
flow = { id, name, trigger, steps: [{type: message|buttons|collect|handoff|create-lead|create-issue, ref}] }
```
Core flows to define: (1) COD confirmation with Confirm/Change/Cancel
buttons; (2) order-status self-serve; (3) size help (chart + past-size
recall + human handoff); (4) exchange assistance; (5) back-in-stock notify;
(6) review/feedback ask; (7) opt-out handling — "STOP" (and Hindi variants)
sets marketing=false + withdrawnDate, cancels queued campaign items, sends
one confirmation (demo-logged). Consent capture points defined: checkout
checkbox (unticked), lead form, WhatsApp keyword opt-in — each writes
`consent {source, date}` (§2.4).
Rules baked in: customer-initiated chat = 24-hour service window; outside
it, only approved templates; marketing templates only to opted-in [S5][S10];
human takeover stops AI/flow sending for that chat (existing Inbox takeover
already models this); every flow has a human-handoff step — no dead-end bots.
Provider note: BSP platform fees **(vendor-reported)** ~₹2,000–5,000/month
plus Meta per-conversation charges [S6]; provider choice is a client
decision, OS stays provider-neutral.

### 6.6 Seed + tests for §6 modules
Seed: ~10 automations (mix on/off, one kill-switch demo state off), runs
reconciling to orders/leads; ~16 reviews (ratings spread, 2 negative with
responses, fit feedback on 3+ products), ~10 feedback (2 low → issues);
3 campaigns (1 past with results, 1 approved, 1 draft) with consent
exclusions non-zero; ~10 issues across categories/statuses, 2 SLA-breached;
6 templates + 7 flows as data; waitlist ~14 entries (product×size, incl.
plus sizes). Tests: kill switch pauses all customer-facing automations and
cancels queued; campaign audience = segment ∩ consent, exclusions counted;
review summary from published only; low feedback creates issue; opt-out
excludes customer from next campaign audience; automation run eligible +
excluded = audience; issue SLA breach surfaces in `actionCounts`;
`validateState` FK checks for all new arrays; determinism deep-equal.

---
## 7. Crazy ideas — bold but real (feasibility-labelled)

Rule: an idea may enter the UI only with its feasibility label attached.
Nothing here is promised to the client; demo screens must not imply these
work today.

| Idea | What it would do | Feasibility | Honest limits / evidence |
|---|---|---|---|
| AI size advisor (measurements + past purchases/returns → size suggestion with confidence) | Attacks size returns, the top apparel return cause | **Real, later** — needs per-product garment measurements + return-reason data first | Size advice from purchase/return data is the best-evidenced AI returns lever; measured gains single-digit in controlled tests, vendor claims larger and self-selected [S16]. Start rule-based (fit feedback §6.2), ML later |
| Virtual try-on (customer photo → garment preview) | Visual confidence, shareable content | **Pilot-only, not a fit tool** | Current try-on shows a "well-fitted" garment regardless of body/garment size; it does not show fit [S16][S17]. Draped/embroidered ethnic wear is a hard case. If piloted: labelled "preview only, not size guidance", photo consent + deletion, never on product page as proof |
| Live shopping (Instagram Live + pinned links + DM/WhatsApp ordering; OS live-order desk) | Festive drop selling with real-time size/stock answers | **Real now, manual** | India: no in-app checkout; product tags in Lives ended 2023 — pin link, take orders in DM/WhatsApp [S18]. OS value = live session record, product queue, stock truth, lead capture with `campaign=live-<date>` attribution |
| Voice-note ordering (customer sends Hindi voice note → transcribed → draft order/lead → human confirms) | Removes typing barrier for non-English-first buyers | **Real, assisted** | Speech-to-text for Hinglish is imperfect; design = draft + human confirm, never auto-order. Consent + audio retention policy needed |
| WhatsApp catalogue + in-chat payment link checkout | Buy without leaving chat | **Real via BSP/payment link** | Needs WhatsApp API/BSP + gateway; catalogue must sync from OS product truth, one-list rule |
| Festive "complete the look" bundles from real stock | Basket growth without blanket discount | **Real now (demo)** | Only in-stock pairings; margin guard (§5 #22) checks bundle economics |
| Creator/affiliate mini-programme (tracked links, commission ledger) | Jaipur micro-creators as attributed channel | **Real, later** | Needs attribution (§2.2) + payout discipline + disclosure rules; commission only on collected, non-returned orders |
| Store-credit wallet with expiry reminders | Exchange credit actually gets spent; repeat purchase | **Real now (demo)** | Expiry terms must match stated policy; reminder = opt-in marketing |
| "Size twin" reviews (reviews filtered to buyers of your size) | Fit confidence from similar buyers | **Real once reviews exist** | Needs review volume per product×size; show counts, suppress tiny cells |
| Demand heatmap by city/pincode (orders + leads + RTO) | Courier choice, festive targeting, COD risk by area | **Real once order volume exists** | Aggregate only, min-cell suppression; never individual location tracking |
| AI catalogue assistant (draft descriptions/fit notes from product facts, human approves) | 154 products get consistent copy/SEO fields | **Real now, draft-only** | Facts from catalogue only; no invented fabric/craft claims; approval gate |
| Price-elasticity experiments (small, honest A/B on offers) | Learn what discount actually moves conversion | **Later** | Needs traffic volume Vaanijyam may not have; underpowered tests = false confidence. Basket-threshold offers first (prior research §3.11) |

---

## 8. Roadmap — now / next / later, and sidebar grouping

### Now (this build round — demo-complete, no connections needed)
Intelligence (§2.1) · Leads (§2.2) · Socials (§2.3) · CRM 360 + segments
(§2.4) · Automations centre (§6.1) · Reviews & Feedback (§6.2) · Outreach
campaigns (§6.3) · Support/issues (§6.4) · WhatsApp flow/template definitions
(§6.5). *Why:* together they make the OS demonstrable as a whole business —
demand → lead → order → customer → repeat → content — with every number
reconciling and nothing fake-live. This is the client-demo and
operating-rhythm foundation; connections then replace demo feeds one by one.

### Next (connection + money-protection round)
UTM discipline + GA4 + Search Console (Intelligence goes real) · Meta
Business Suite rhythm (Socials goes real, manual publish) · WhatsApp BSP
decision → COD confirmation, shipping updates, cart recovery, review asks go
live in that order · back-in-stock notify · return-reason analytics ·
custom/wholesale/GST spec. *Why:* these protect cash (RTO, recovery) and
replace the most important demo data with truth, in dependency order —
consent capture and templates must exist before any sending automation.

### Later (scale round — only on real data)
Ads + Conversions API/ROAS · referral/loyalty · creator programme · demand
forecasting + dead-stock automation · AI size advisor (rule-based first) ·
live-shopping desk · voice-note ordering assist · virtual try-on pilot
(labelled preview-only). *Why:* each needs volume, data history, or spend
that doesn't exist yet; building them on demo data produces theatre, and
several (loyalty, forecasting) actively mislead without real repeat data.

### Sidebar grouping (no bloat)
Current modules plus this round would be ~20 flat items — too many. Group
by job, keep Action Centre pinned on top, collapse groups on phone:

- **Today:** Action Centre · Tasks
- **Sell:** Orders · Returns & Exchange · Leads · Inbox · Support/Issues
- **Customers:** Customers (360 + segments) · Reviews & Feedback · Outreach
- **Grow:** Intelligence · Socials · Automations
- **Stock & Catalogue:** Inventory · Products
- **Money:** Finance
- **System:** Integrations · Site Health · Settings

Rules: max ~6 groups, max ~5 items per group; new feature joins a group or
it doesn't ship; badges only for action counts that reconcile (stale leads,
SLA breaches, overdue returns); demo/NOT CONNECTED state visible in-module,
not as sidebar clutter. WhatsApp flows/templates live inside Automations
(not a separate top item); waitlist lives inside Inventory/Products.

---

## Sources

Accessed 2026-12-09 unless noted. Secondary summaries are labelled as such;
vendor figures in the text are marked (vendor-reported).

- [S1] Shopify Help Center — Behavior reports (conversion rate breakdown,
  session funnel): https://help.shopify.com/en/manual/reports-and-analytics/shopify-reports/report-types/default-reports/behaviour-reports?FG_ID=kl_financeads
- [S2] GA4 ecommerce events/journeys — secondary guides checked against
  Google docs: https://www.e-commpartners.com/ga4-reports-events-online-stores/
  and https://www.owox.com/blog/articles/ecommerce-google-analytics4
- [S3] Google Search Console Performance report (official):
  https://support.google.com/webmasters/answer/7576553/
- [S4] UTM / first-touch vs last-touch lead attribution — practitioner
  guides: https://www.bedjango.com/capture-utm-parameters-save-with-every-lead.html
  and https://www.exaclose.com/crm/lead-source-tracking/
- [S5] WhatsApp CRM / BSP practice (Interakt/WATI/AiSensy class, CTWA lead
  capture) — vendor/agency pages: https://www.cogineo.com/services/whatsapp-crm
  and https://www.klyphe.com/blog/best-whatsapp-marketing-tools
- [S6] WhatsApp marketing India, BSP pricing ranges (vendor-reported):
  https://varnandigital.com/whatsapp-marketing-indian-startups-2026/
- [S7] Meta Business Suite Planner/Inbox/Insights — secondary guides checked
  against Meta Business Help Center: https://feedback-studios.com/guides/meta-business-suite/
  and https://www.surendarkumar.com/blog/meta-business-suite-for-beginners
- [S8] RFM segmentation (quintiles, small-base threshold caution):
  https://www.emailoptimize.com/blog/rfm-segmentation and
  https://docs.tapcub.com/en/analytics/business/rfm
- [S9] DPDP Act consent/tracking — secondary legal summaries, not legal
  advice: https://suhasbhairav.com/india/regulation/dpdp-marketing-cookies-consent
  and https://www.tagdrishti.com/blog/dpdp-2023-compliance-india
- [S10] Indian D2C COD confirmation / cart recovery flows — practitioner
  guide: https://silvanelabs.com/guides/ai-for-d2c-brands-india
- [S11] WhatsApp recovery/RTO percentage claims (vendor-reported):
  https://wa.expert/pages/ecommerce and
  https://cognitoitconsultancy.com/shopify-whatsapp-india-d2c/
- [S12] Meta Pixel + Conversions API deduplication (event_id, 48h) —
  secondary guides citing Meta for Developers:
  https://growthbees.in/blog/meta-pixel-conversions-api-explained/
- [S13] Instagram Graph API publishing permissions/App Review — secondary
  summaries of Meta developer docs:
  https://github.com/CrisPEngine/crisp-content-engine/blob/main/META_GRAPH_API_REQUIREMENTS_2026.md
- [S14] Shopify Flow trigger→condition→action automations:
  https://www.shopify.com/enterprise/blog/ecommerce-automation-software-shopify-flow
- [S15] Review-request timing/gating rules — practitioner guides:
  https://newtheory.marketing/blog/product-reviews-strategy and
  https://www.growave.io/blog/how-to-request-a-review-from-a-customer
- [S16] Fashion AI / virtual try-on evidence limits — research summary:
  https://ateliq.co/blog/fashion-ai-what-universities-and-research-labs-say/
  and https://www.syslabs.in/ai-insights/ai-driven-returns-reduction-in-ecommerce-fit-tools-virtual-try-on-and-what-the-numbers-really-show
- [S17] Virtual try-on vs size recommendation distinction:
  https://producttryon.com/blog/virtual-try-on-vs-size-recommendation
- [S18] Social/live commerce in India (no in-app checkout, Live tags ended):
  https://growwwtech.com/blog/the-rise-of-social-commerce-shopping-where-you-scroll
- Internal: `VAANIJYAM_V3_WORKING_MODEL_2026-12-08.md`,
  `VAANIJYAM_ADMIN_PANEL_DEEP_RESEARCH_2026-12-07.md`,
  `~/workspace/vaanijyam-build/copy/admin/core.js` (seed/aggregator patterns).

**Unverified / client decisions needed:** Vaanijyam's actual traffic,
conversion, channel split, COD share, RTO/return rates, repeat rate;
WhatsApp number + Instagram professional/Meta Business ownership; BSP choice
and budget; product cost data for margin guard; DPDP notice/consent wording
(CA/lawyer); review incentive policy; segment thresholds once real order
data exists. No number in this report should be quoted as Vaanijyam's
performance.
