# Vaanijyam Admin copy-density — Independent Checker Verdict

Date: 2026-12-09 · Method: local serve of `~/workspace/vaanijyam-build/copy/`, headless Chromium,
API intercepted with local seed state (`Core.seedState(products)`), fake local checker session.
No founder credentials, zero live reads/writes. Real iPhone Safari = UNVERIFIED.
Tests: `node core.test.js` → **All 72 checks passed.**

## VERDICT: VETO (narrow — 3 opening-screen paragraph walls remain)

Action Centre + all 25 subtitles PASS. Veto only until the top-of-module notes below are
shortened to one-liners (honesty wording preserved). No other blocker.

## What passes (own-eyes + measured)
- Action Centre phone 393: subtitle "What needs doing now. Includes sample records." (46 chars,
  1 line); first number card top y=185/852; 7 Needs-action cards visible in first screen.
  `admin-action-phone393.png`
- Action Centre laptop 1440: same subtitle; first card y=207/900; numbers first. `admin-action-laptop1440.png`
- All 25 module subtitles 24–76 chars, page-head height 67px laptop (one line each).
  Screenshots: `admin-<module>-laptop1440.png` ×25, phone ×7. Measurements: `measurements.json`.
- Honesty intact: "Includes sample records." in subtitles (sampleMixNote, admin.js:180-184);
  Sample badges on rows (seen Finance VN-1005/VN-1018); "Channels not connected yet" (Inbox);
  sampleNote one-liners in Intelligence/Leads/Socials/Automations/Reviews/Outreach/Shipping/
  Purchases/Staff; Not-connected statuses in Integrations; topbar "Live workspace · sample
  records flagged"; sign-in demo-note (index.html:59).
- Storefront key pages (home/shop/cart/checkout/contact/collections, phone+laptop home/shop):
  no paragraph walls. Checkout COD note (202 chars) is necessary honesty, keep. Story-page
  paragraphs are intentional editorial copy, below the fold.

## Veto fixes (exact, copy-only)
1. Integrations (admin.js:2164-2165): 346-char paragraph under header, 169px tall on phone,
   before any card. Replace with: "4 live: catalogue, orders, leads, events. External providers not connected."
2. Site Content (admin.js:2344-2345): 287-char note, 194px on phone, before numbers.
   Replace with: "Page/banner publishing not connected — approvals here are demo records. Sample items badged “Sample”."
3. Data & Backup (admin.js:2660-2662): 187-char note, 146px on phone, before numbers.
   Replace with: "Data lives on the server + this device. Offsite backups not connected — save exports safely."
   (Privacy warning below Export stays — safety copy, below numbers.)

## Same-sweep (non-blocking, do with above)
- Settings note (admin.js:2211, 182 chars) → "Internal only — does not publish to storefront. Exchange window feeds Returns."
- Audit Log note (admin.js:2620-2621, 160 chars) → "Operational record, not forensic proof."
- Customers segment line (admin.js:1238, 221 chars, below cards) → "Segments computed live. 15 of 22 have marketing consent; 7 withdrew it." (keep computed counts)
- Sign-in demo-note (index.html:59) → "Live workspace · sample records badged “Sample”. External providers not connected yet."

## Keep as-is (honesty, below numbers)
Finance contribution-incomplete note, Intelligence privacy list, Automations consent lines,
lead/social record detail lines — below the numbers, not opening walls.
