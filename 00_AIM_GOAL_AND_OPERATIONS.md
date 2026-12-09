# Vaanijyam OS — Aim, Goal and Operations

## Aim
Build a complete business operating system for Vaanijyam, a premium Indian ethnic-wear brand from Jaipur (vaanijyam.in), so the owner can run the whole business from one system: storefront, orders, inventory, customers/CRM, leads, inbox/support, socials, automations, intelligence, finance, staff and system administration. No client discussion or pricing has happened yet; the system is being built and audited first, then presented.

## What exists (live)
- Storefront: https://vaanijyam.pages.dev/ — faithful improved copy of vaanijyam.in, 154 real products, real prices (₹550–₹2,295), 8 collections, 16 pages, search/filters/Quick Buy/wishlist/cart, COD checkout creating real orders, contact form creating real leads, server-side analytics events.
- Admin OS: https://vaanijyam.pages.dev/admin/ — 26 modules in department groups (Action Centre, Tasks, Orders, Shipping, Returns, Leads, Inbox, Support, Customers/CRM 360, Reviews, Outreach, Intelligence, Socials, Automations, Site Content, Inventory, Products, Purchases, Finance, Integrations, Staff & Roles, Audit Log, Data & Backup, Site Health, Settings), plus AI Copilot (deterministic query engine over real records; LLM layer connect-ready).
- Backend: Cloudflare Pages + Worker API + D1 database (~40 tables). Real auth (owner account created, hashed passwords, sessions, 8 roles enforced server-side, PII masking), server price/stock re-validation, stock reservation, idempotency, rate limits, audit log. Business logic shared between admin UI and server.
- Sample/demo records are seeded, badged "Sample", removable via owner reset that preserves real records.

## Not connected yet (honest UI states, no fake functionality)
Payment gateway (prepaid honestly rejected, COD works), WhatsApp Business, Instagram/Meta publishing, courier, GA4/Search Console, Google Ads, email. Automations run rules + would-send log only.

## Known gaps / risks
- Admin UI too big/heavy; compact redesign pending founder pick from design demos in `screenshots/design-demos/`.
- Whole-workspace sync with version guard — concurrency/conflict risk under review.
- Repeated HIGH defects found after builds (fixed each round; process under audit).
- Real iPhone Safari full check pending; delivery policy, one product's stock artefact, correct support email need client confirmation.
- 21 bathrobe/kids products have no usable photos (broken on client's own site), hidden from listings; no fake photos. Product photos (660) are not in this repo (bulk); catalogue data is in `storefront/data/`.

## Operations
- Owner's daily flow: Action Centre priorities → confirm/pack orders → inbox/support → inventory → finance → evening review.
- This repo is a public audit pack for external technical audit. It contains no secrets, tokens, passwords or customer PII. It will be made private after the audit.
