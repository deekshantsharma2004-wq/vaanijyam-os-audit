# Vaanijyam OS — Audit Pack

Complete business operating system for Vaanijyam (premium Indian ethnic wear, Jaipur): storefront + 26-module Admin OS (incl. AI Copilot) + Cloudflare Worker/D1 backend. Live: https://vaanijyam.pages.dev/ · Admin: https://vaanijyam.pages.dev/admin/

Start here: [00_AIM_GOAL_AND_OPERATIONS.md](00_AIM_GOAL_AND_OPERATIONS.md) · Audit prompt: [CHATGPT_AUDIT_PROMPT.md](CHATGPT_AUDIT_PROMPT.md) · Cloudflare: [CLOUDFLARE_CONFIGURATION.md](CLOUDFLARE_CONFIGURATION.md)

## Contents
- `storefront/` — 16 pages, CSS/JS, catalogue data (154 products; 660 product photos excluded as bulk)
- `admin/` — Admin OS UI + shared business logic (`core.js`) + tests
- `backend/` — Worker API (`worker.js`), D1 schema (40 tables), API contract, tests/harness
- `docs/` — audit reports (2 deep-audit rounds), self-audit, feature/department maps, checker verdicts
- `screenshots/` — storefront, admin modules (laptop), admin phone, design demo options A–J

No secrets, tokens, passwords or customer PII in this repo. Public for external audit; will be made private afterwards.

## Storefront
![Home laptop](screenshots/storefront/store-home-laptop1440.png)
![Home phone](screenshots/storefront/store-home-phone393.png)
![Shop phone](screenshots/storefront/store-shop-phone393.png)
![Checkout phone](screenshots/storefront/store-checkout-phone393.png)

## Admin — Action Centre
![Action Centre laptop](screenshots/admin-modules/laptop-action.png)
![Action Centre phone](screenshots/admin/admin-action-phone393.png)
![Orders laptop](screenshots/admin-modules/laptop-orders.png)
![Finance laptop](screenshots/admin-modules/laptop-finance.png)
![Intelligence phone](screenshots/admin/admin-intelligence-phone393.png)

## Design demo options (founder pick pending)
![Demo A phone](screenshots/design-demos/demo-A-phone.png)
![Demo A laptop](screenshots/design-demos/demo-A-laptop.png)
![Demo B phone](screenshots/design-demos/demo-B-phone.png)
![Demo G phone](screenshots/design-demos/demo-G-phone.png)

Note: admin module screenshots predate the AI Copilot module (added 2026-12-09 evening); Copilot code is in admin/core.js + backend/worker.js, screenshot pending. Backend local_harness.mjs paths reference the original build layout.
