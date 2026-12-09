# Vaanijyam OS — Audit Pack

Complete business operating system for Vaanijyam (premium Indian ethnic wear, Jaipur): storefront + 26-module Admin OS (incl. AI Copilot) + Cloudflare Worker/D1 backend. Live: https://vaanijyam.pages.dev/ · Admin: https://vaanijyam.pages.dev/admin/

Start here: [VAANIJYAM_MASTER.md](VAANIJYAM_MASTER.md) · [00_AIM_GOAL_AND_OPERATIONS.md](00_AIM_GOAL_AND_OPERATIONS.md) · Audit prompt: [CHATGPT_AUDIT_PROMPT.md](CHATGPT_AUDIT_PROMPT.md) · Cloudflare: [CLOUDFLARE_CONFIGURATION.md](CLOUDFLARE_CONFIGURATION.md)

## 2026-12-10 update
- Regression-fix delta deployed 2026-12-10 ~04:00 IST: Pages production deployment `b40d0478.vaanijyam.pages.dev`, Worker `vaanijyam-api` bundle 582094 bytes, schema 61 statements, cron verified, health ok/db. Independent Checker D PASS harness 413/0 x2, core 112 (`docs/2026-12-10/REGRESSION_CHECKER_D_2026-12-10.md`). Demo admin (sample data, no login): https://vaanijyam-demo-admin.pages.dev/ deployment `48270b59`. Gates still 1 PASS / 5 FAIL / 2 BLOCKED — not handover-ready.
- P0 closure delta deployed 2026-12-10 ~02:02 IST: Pages production deployment `4c3f3f9e.vaanijyam.pages.dev`, Worker `vaanijyam-api` bundle 529250 bytes, D1 migration added `analytics_events.dedup_key`, schema 61 statements, cron verified. Fresh independent checker PASS core 108/108 harness 301/0 probe 9/9 (`docs/2026-12-10/CHECKER_FRESH2_P0_DELTA_2026-12-10.md`; first fresh checker BLOCKED by execution-risk notice, not bypassed). Live smoke: health 200 ok/db, home/admin 200, unauth state/copilot 401, payment webhook 503 not_connected.
- Atomicity/lock/manager-restriction/rate-limit/CORS fixes deployed live (Worker `vaanijyam-api` + Pages production deployment `375d2a36.vaanijyam.pages.dev`, 2026-12-10 ~01:03 IST).
- Fresh independent checker PASS (local-mock scope): core 107/107, harness 217/0, adversarial probe 21/21 — see `docs/2026-12-10/CHECKER_FRESH_2026-12-10.md`.
- Live smoke after deploy: health ok/db true, home 200, admin 200, unauthenticated admin state + copilot 401, payment webhook 503 `integration_not_connected`, integrations `not_connected`. No live test data created.
- Release evidence + P0 closure: `docs/2026-12-10/RELEASE_EVIDENCE_2026-12-10.md`; P0 lane B staging `docs/2026-12-10/P0_LANE_B_STAGING_2026-12-10.md`, lane C monitoring/Turnstile/scale `docs/2026-12-10/laneC-p0-monitoring-turnstile-scale_2026-12-10.md`, checker verdict + re-run PASS `docs/2026-12-10/P0_CLOSURE_CHECKER_VERDICT_2026-12-10.md` / `docs/2026-12-10/P0_CLOSURE_CHECKER_RERUN_VERDICT_2026-12-10.md`, COD abuse pilot risk-acceptance draft `docs/2026-12-10/COD_ABUSE_PILOT_RISK_ACCEPTANCE_DRAFT_2026-12-10.md`.
- Open items remain in `docs/2026-12-10/GAP_ANALYSIS_MASTER_2026-12-10.md` (scale wall, restore legs, integrations, real-iPhone check, manager policy decision). This pack does not claim production handover readiness.

## Contents
- `storefront/` — 16 pages, CSS/JS, brand assets, catalogue data (154 products; 660 product photos excluded as bulk)
- `admin/` — Admin OS UI + shared business logic (`core.js`) + tests
- `backend/` — Worker API (`worker.js`), D1 schema, API contract, tests/harness, restore drill, deploy script, wrangler config
- `docs/` — audit reports (2 deep-audit rounds), self-audit, feature/department maps, checker verdicts; `docs/2026-12-10/` — fresh checker, gap analysis + gap lanes, benchmark/scale, staging restore, runbook, production-readiness assessment, lanes A–C
- `screenshots/` — storefront, admin modules (laptop), admin phone, design demo options A–J

No real secrets, tokens or customer PII in this repo (test/harness files contain only mock local-test literals; store contact details are the public storefront ones). Public for external audit; will be made private afterwards.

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
