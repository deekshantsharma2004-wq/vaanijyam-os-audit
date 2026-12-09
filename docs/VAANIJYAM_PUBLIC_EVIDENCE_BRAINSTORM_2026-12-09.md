# Vaanijyam — Public-Evidence Research + Brainstorm

Date: 2026-12-09 · Method: web search + public page fetch + public DNS lookup only.
**No code edited. Nobody contacted — no test email/message/call sent.**
Founder direction applied: V3 repo dependency skipped; client-confirm items
extracted from Vaanijyam's own website/socials/public web instead.

Grounding: OS = 19 modules today → 25 planned
(`VAANIJYAM_DEPARTMENT_MAP_2026-12-09.md`, 7 groups); catalogue facts from
`VAANIJYAM_COPY_TEAM_A_CATALOGUE.md` (154 products, 660 local photos).

---

## 1. Support email — evidence and recommendation

### What they publish (fetched 2026-12-09)

| Variant | Where | Prominence |
|---|---|---|
| `info@vaanijiyam.in` (extra "i") | Footer "Customer Service → Email" on effectively every page; Contact page address block (twice on that page) | **Most frequent** — site-wide footer |
| `contact@vaanijiyam.in` (extra "i") | Exchange & Return Policy (request process + closing line), Privacy Policy (opt-out ×2 + questions), Terms of Use (IP complaints + Contact Information) | **Most authoritative placement** — the address customers are told to use for returns/opt-out |
| Any `@vaanijyam.in` address (correct domain spelling) | **Nowhere found** on site pages fetched or in search results | Zero published occurrences |

Sources: https://www.vaanijyam.in/pages/contact-us ·
https://www.vaanijyam.in/pages/exchange-and-return-policy ·
https://www.vaanijyam.in/pages/privacy-policy ·
https://www.vaanijyam.in/pages/terms-of-use (all crawled 2026-12-09)

### DNS/MX existence check (2026-12-09, `dig`, existence only — no mail sent)

| Domain | Result |
|---|---|
| `vaanijyam.in` (site domain) | Exists. NS `ns35/ns36.domaincontrol.com` (GoDaddy). **MX present:** `0 smtp.secureserver.net`, `10 mailstore1.secureserver.net`. SPF TXT present (`v=spf1 include:secureserver.net -all`). → Mail infrastructure is set up on the correctly-spelled domain. |
| `vaanijiyam.in` (extra "i", as printed in both emails) | **NXDOMAIN** — the domain does not exist. No NS, no MX, no TXT. → Mail sent to `info@`/`contact@vaanijiyam.in` **cannot be delivered**, full stop. |
| `vaanijyam.com` | Exists (GoDaddy NS), no MX found. Terms page oddly names the website "www.vaanijiyam.com" — a third spelling, also with no MX. |

### Recommendation (evidence-based)

1. **Never publish the extra-"i" addresses.** They are provably undeliverable
   (NXDOMAIN). Copying them onto our customer surface would knowingly send
   customers' return/opt-out mail into a void — worse than showing no email.
2. **Do not silently "correct" to `info@vaanijyam.in` either.** MX/SPF prove
   the domain can receive mail; they do **not** prove an `info@` or `contact@`
   mailbox exists or is monitored. Publishing a guessed mailbox risks the
   same silent-loss failure, just better disguised.
3. **Customer surface now: omit email; lead with phone/WhatsApp
   +91-7426877067** (published consistently everywhere, see §4) + contact
   form. In admin Settings, store email as *empty with a visible
   "not confirmed — published address is undeliverable" flag* (Site Content
   hygiene check in department map §2.3 already covers "contact email empty").
4. **One-line client confirm item** (for whenever contact happens):
   "Your site prints info@/contact@vaanijiyam.in (extra i) — that domain
   doesn't exist, so customer mail bounces. Which mailbox on vaanijyam.in
   should we publish?" If they confirm a mailbox, publish that exact one.
   If they have none, creating `contact@vaanijyam.in` on their existing
   GoDaddy mail setup is a 10-minute fix on their side.

Verdict in one line: **omit-if-contradictory wins** — the only published
addresses are provably broken, and the plausible correction is unproven.

---

## 2. The 21 zero-photo products — public evidence

Known internal fact (catalogue copy audit): 21 products have zero local
photos — 8 bathrobes (₹650: Nazakat, Noor, Shahi, Sukoon, Shayari, Gulzaar,
Blue, Yellow Cyprus) + 13 kids (₹550–595: Safari Tales, Dino trail/Pop/
Splash, Sunny safari, Candy Owl, Woodland Owl, Little Explorer/Elle/Cars/
Giraffe/Salior/Roar). Their 45 gallery images sit on Vaanijyam's **disabled
Cloudinary account** (`dxm7iaui6`, HTTP 401 direct / 502 via site proxy) —
i.e. **broken on vaanijyam.in itself**, not just missing from our copy.
They also have `category: null` in the copied data.

Public-web check (2026-12-09):
- `site:vaanijyam.in bathrobe` → **no results**. `site:vaanijyam.in robe /
  bath / towel / "kids wear"` → **no results**. `site:vaanijyam.in kids` →
  only a founder-story blog post mentioning her kids, no kids catalogue.
- Product-name search ("Nazakat Bathrobe" / "Noor Bathrobe" + Vaanijyam) →
  **no Vaanijyam result**; only unrelated brands.
- Instagram @vaanijyam posts surfaced in search (suit sets, co-ords, lehriya
  collections, exhibition poster) → **no bathrobe/kids product post found**.
  (Search-index coverage of Instagram is partial — absence here is "no
  evidence found", not proof none exists.)
- No marketplace listing for Vaanijyam bathrobes/kids found. (A Myntra
  seller named "VAANIJYAM" exists for a ₹4,999 kurta set — **unverified
  whether same business**; do not assume, do not use its assets/policy.)

**Conclusion:** No public photo or category evidence exists to recover these
21 products from the open web. The only real fixes are client-side:
(a) re-enable the Cloudinary account → originals return automatically, or
(b) client supplies the photo files. Until then: keep "Photo unavailable"
honesty, never substitute stock/AI/other-brand photos, and consider hiding
the 21 from the shop grid (they cannot convert without photos and they
dilute trust) while keeping them in admin Products with a "photo missing"
flag + waitlist capture. That hide/show call is a founder/client decision,
flagged here, not taken.

---

## 3. Refund policy — which version wins

Fetched https://www.vaanijyam.in/pages/exchange-and-return-policy
(2026-12-09). Short excerpts:

- REFUND POLICY §1: *"We issue a store credit for the full amount against
  all returns."* Store credit valid 1 year; first exchange free; ₹199 fee
  on subsequent exchanges / credit-note orders; shipping & gift services
  non-refundable.
- CANCELLATION POLICY §1: *"We accept cancellations against full refund or
  store credit as long as the order has not been shipped."*
- EXCHANGE: non-sale items within 7 days of delivery; free reverse pickup;
  request via email (broken address, §1) or phone/WhatsApp; 10–15 days to
  complete. Sale items: <15% off = size exchange + ₹199 restocking fee;
  >15% off = no return/exchange, "All sales are final."
- MISSING/DAMAGE: claim within 2 days, with photos.

Terms of Use (https://www.vaanijyam.in/pages/terms-of-use, last revision
10 Sep 2025) adds the apparent contradiction:
- Returns only if damaged/defective, intimated within 48 hours; then
  *"replace the product(s) or offer You a full refund via Your initial
  method of payment (for COD payments, the refund will be issued in the
  form of a store credit)."*
- Seller-cancelled / pricing-error orders: fully refunded to original
  payment method.

**Reading:** These are reconcilable, not truly contradictory, once scoped:
**change-of-mind/size returns → store credit** (the prominent, dedicated
Refund Policy, first line, unambiguous); **damaged/defective/wrong item →
replacement or full refund to original method** (COD → store credit);
**pre-dispatch cancellation → full refund or store credit**. The Terms page
is narrower (damage-only returns) than the Policy page (7-day exchanges) —
the Policy page is the customer-facing promise and the more generous one.

**Recommendation for our surface + OS:**
- Publish the Policy-page version as primary (store credit for returns,
  7-day window, free first exchange/reverse pickup, ₹199 subsequent fee,
  1-year credit validity) **plus** one explicit carve-out line for
  damaged/defective/wrong items (replacement or refund to original payment
  method; COD as store credit) and pre-dispatch cancellation refund. That
  matches both their pages without inventing terms.
- Never headline "full refund" for ordinary returns — it contradicts their
  most prominent wording and creates chargeback/complaint exposure.
- OS Returns module already models store-credit ledger + expiry; add a
  `resolutionType` distinction (credit / original-method refund /
  replacement) so damage cases don't get forced into credit. (Brainstorm
  P0 below.)
- Flag for client confirm: sale-item rules and the 2-day damage window are
  strict; confirm they still want them before we republish verbatim.

---

## 4. Other published facts (all fetched 2026-12-09)

- **Address:** Vaanijyam, 30-A, Vishvesharia Nagar, Gopalpura Bypass,
  Jaipur, Rajasthan 302018 (Contact page + map embed). Store Locator link
  exists in footer.
- **Phone/WhatsApp:** +91-7426877067 — consistent across contact, policy,
  terms, footer, and a May 2025 exhibition poster. **But** structured data
  on every page also carries `+91-9829000000`, which has the shape of a
  placeholder/template number — do not publish it; flag as a data-quality
  defect on their site.
- **Hours conflict:** Contact page + schema: Mon–Sun 9am–9pm. Footer
  Customer Service: 10:00 AM–6:00 PM. Publish neither as "support hours"
  until reconciled; safest surface wording = phone/WhatsApp number with no
  hours claim, or 10–6 labelled customer service (the narrower, footer one).
- **Socials (from site footer):** Instagram @vaanijyam (~12K followers per
  search index), Facebook page, YouTube @thevaanijyam, Pinterest. Search
  summaries describe bio as premium pure-cotton clothing, Jaipur, pan-India
  delivery, account "managed by @madhuntmedia" (agency-managed socials —
  relevant to OS Socials approval workflow: who approves, owner or agency?).
- **Shipping claims:** Product pages: "FREE SHIPPING", "7-DAYS easy return
  and exchange", "We ship WORLDWIDE". No delivery-days promise, COD terms,
  or shipping-charge table found on fetched pages; Terms only say delivery
  charges *may* apply and timelines aren't guaranteed. Worldwide vs
  pan-India (bio) is another unreconciled claim — don't republish
  "worldwide" without client confirm.
- **Legal entity:** Terms name "Vaanijyam Retail Private Limited"
  (Companies Act, 1956 wording — template-like). **No GSTIN found** on any
  fetched page or in search results. No CIN either. GST/invoice work stays
  blocked on client facts (department map §2.7) — nothing to extract here.
- **Price range schema** ₹500–₹10,000 vs actual catalogue ₹550–2,295 —
  schema is template residue, ignore.
- **Wholesale:** Footer "Wholesale Enquiry" (WhatsApp link) + contact-form
  query types include Wholesale/Partnership/Custom Order → B2B enquiry
  channel exists publicly; OS Leads should have a wholesale lead type.
- **Exhibition/offline:** May 2025 Instagram poster: first exhibition,
  Jagatpura Jaipur, "manufacturers of premium cotton wear", exhibition
  prices below online. Suggests (not proves) manufacturing/job-work +
  occasional offline selling — keeps Production/Quality and POS as
  client questions, exactly as department map left them.

---

## 5. Brainstorm — missing features, glitches, day-to-day operational risks

Grounded in: 19 built demo modules → 25 planned (department map §2–3),
demo/localStorage reality, COD + store-credit model, WhatsApp/Instagram-led
selling, agency-managed socials, broken-email/disabled-Cloudinary evidence
above. P0 = fix/spec before real data or next build round; P1 = following
round; P2 = on volume/evidence.

### P0 — money, data-loss, accountability, customer-harm

1. **Resolution-type split in Returns** (credit vs original-method refund
   vs replacement) per §3 — forcing damage refunds into store credit
   contradicts their own Terms and invites disputes. Prevention: core
   transition guard by return reason; Finance reconciles each type separately.
2. **Broken-contact detector:** Site Health check that flags published
   email/phone/hours inconsistencies (extra-i email, placeholder schema
   phone, 9–9 vs 10–6) — this exact failure class already happened live.
   Prevention: single Settings source of truth; storefront reads from it;
   any page hard-coding contact details fails the hygiene check.
3. **Photo-asset health monitor:** periodic check that product image URLs
   resolve (the Cloudinary-disablement silently broke 21 products on their
   own site). OS: catalogue hygiene flag "image unreachable", Action Centre
   card, auto-hide-from-shop suggestion. Prevention: own the asset store;
   never depend on a single third-party account nobody monitors.
4. **Backup/Export before any real record** (dept map §2.6): demo state in
   browser storage; clear-cache = business gone. Add export + restore-test
   + "days since export" badge. Staff misuse angle: Reset-data button needs
   owner-only + typed confirm + pre-reset auto-export.
5. **Staff & Roles + actor-stamped audit** (dept map §2.1/§2.5): shared
   login = price/stock/credit changes with no name. Misuse scenarios:
   staff issuing store credit to friends, editing prices, exporting
   customer list, deleting issues. Prevention: least-privilege roles,
   credit issuance above ₹X needs Manager approval, customer export
   owner/manager-only + audit-logged, deactivation on exit same day.
6. **COD/RTO discipline:** unverified COD dispatch = two-way freight loss.
   OS guards exist (COD-verify gate); add: COD order value cap for
   first-time customers, address/phone quality check (pincode-serviceable,
   10-digit), NDR same-day action queue (dept map §2.2), RTO reason
   analytics, repeat-RTO phone flag (careful: flag for verification, never
   auto-blacklist — shared/family numbers exist).
7. **Stock truth vs chat selling:** Instagram/WhatsApp orders taken outside
   OS → oversell a size. Prevention: reserve-on-confirm in OS as the only
   confirmation path; "stock hai?" answered from Inventory screen, not
   memory; daily 2-minute low-stock glance in Action Centre; stock-count
   session (P1) to catch drift; adjustments always with reason + actor.
8. **Consent at send time** (already design law): opt-out via broken email
   (§1) means their current opt-out path is dead — OS must offer WhatsApp
   STOP/opt-out capture and honour it across Outreach/Automations/Reviews.
   Prevention: consent re-check in core before any send queue builds;
   excluded-count shown, never silently dropped.
9. **Sync conflicts when real backend lands:** storefront price/stock vs OS
   edits racing; two staff editing same order. Prevention: single-writer
   rule per entity (OS owns price/stock; storefront owns checkout),
   version/updated-at on records, conflict = surface to human, never
   last-write-wins silently on money fields.
10. **Training/adoption failure:** 25 modules can overwhelm non-technical
    staff → work goes back to notebooks/WhatsApp and OS becomes fiction.
    Prevention: role-filtered sidebar (each person sees only their job),
    Action Centre as the one daily screen, Hindi-plain labels where owner
    language helps, 15-minute role-wise onboarding checklist inside OS,
    "demo data" banner discipline so staff never mistake seed for real.

### P1 — next round

11. **Shipping queue + COD remittance ageing** (dept map §2.2) — delivered
    COD cash stuck with courier is invisible money loss.
12. **GST invoice + CA pack** once GSTIN/entity confirmed (§4: not public).
13. **Offers with margin guard** — chat discounts currently unrecorded;
    needs product cost from Purchases (dept map §2.4) first.
14. **Wholesale lead type + price-list view** (§4 evidence) — separate
    pipeline stage set, MOQ field, no retail-credit mixing.
15. **Agency-approval workflow in Socials** — socials appear agency-managed
    (@madhuntmedia); OS needs "agency drafts → owner approves" states and
    asset ownership (who holds Instagram/YouTube/Pinterest logins if agency
    changes — account-recovery risk; owner must hold primary credentials).
16. **Size/fit feedback loop** — returns reason + fit notes per product
    feeding size-guide edits (Site Content); lehriya/cotton shrinkage notes.
17. **Duplicate-customer merge** — same person via WhatsApp + website +
    Instagram handle = three records, split credit/history. Merge tool with
    audit + credit-balance carry-over check.
18. **Credit-note fraud controls:** credit codes single-use, tied to
    customer phone, expiry enforced in core, balance never editable —
    ledger only (already design law; add redemption-at-checkout guard).
19. **Festive/season surge mode:** sale-policy rules (§3) as OS settings
    (discount threshold, restocking fee) instead of hard-coded text, so
    EOSS doesn't need a developer; banner expiry auto-off.
20. **Grievance/escalation register:** complaint → owner-visible SLA breach
    list; consumer-forum risk starts with unanswered complaints (their
    broken email makes this likelier, not less).

### P2 — on volume/evidence

21. Ads/ROAS + Search Console module; referral/loyalty after repeat data.
22. Production/QC lot tracker **iff** manufacturing confirmed (§4 hint only).
23. POS/exhibition mode **iff** offline selling recurs (exhibition price
    list, offline stock decrement, UPI/cash reconciliation).
24. Marketplace channel (Myntra seller identity unverified — confirm first;
    then settlement/returns feed, not a second OS).
25. Multi-location stock, demand forecasting, dead-stock automation.
26. Customer-facing order-tracking page + WhatsApp status templates
    (needs BSP + courier connection first).

### Possible glitches to test explicitly (Devil's Advocate list)

- Credit applied + COD + partial return arithmetic (credit issued on
  credit-paid order; ₹199 fee interaction).
- Exchange where replacement size is out of stock mid-flow → credit fallback.
- Return window edge: day-7 boundary, delivery-date source of truth.
- Two staff transitioning same order simultaneously (demo: two tabs,
  localStorage overwrite — last tab wins silently; warn on stale state).
- Seed/demo data leaking into exports or customer surface (banner + export
  watermark + demo flag per record).
- Phone-number identity collisions (family sharing one WhatsApp number).
- Image CDN failure rendering shop grid broken (placeholder + hide rule).
- Automation double-send on retry; kill-switch actually stopping queued sends.
- Search (Ctrl+K) leaking records a role shouldn't see (role-filter search).
- Timezone/date-boundary bugs in SLA/expiry (IST everywhere, tested).

---

## Sources (accessed 2026-12-09)

- https://www.vaanijyam.in/pages/contact-us
- https://www.vaanijyam.in/pages/exchange-and-return-policy
- https://www.vaanijyam.in/pages/privacy-policy
- https://www.vaanijyam.in/pages/terms-of-use
- Product pages via search index (free-shipping/worldwide claims), e.g.
  https://www.vaanijyam.in/products/6a74d62a7564b0496668ff72
- Instagram @vaanijyam posts via search index, e.g.
  https://www.instagram.com/p/DJdg3W9TGmk/ (exhibition poster, May 2025)
- DNS: `dig` MX/NS/TXT/SOA for vaanijyam.in, vaanijiyam.in, vaanijyam.com,
  vaanijiyam.com — 2026-12-09 (existence only, no mail sent)
- Internal: `VAANIJYAM_DEPARTMENT_MAP_2026-12-09.md`,
  `VAANIJYAM_COPY_TEAM_A_CATALOGUE.md`

**Honest limits:** Instagram/Facebook coverage is search-index-deep, not a
full account audit; mailbox existence on vaanijyam.in cannot be proven
without contacting them (not done, per instructions); Myntra "VAANIJYAM"
seller identity unverified; GSTIN not publicly found ≠ not registered.
