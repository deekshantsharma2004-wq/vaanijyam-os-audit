# Vaanijyam Backend — live architecture (2026-12-09; reliability round 2026-12-10)

- Storefront + Admin OS: https://vaanijyam.pages.dev/ · /admin/ (Cloudflare Pages)
- API: https://vaanijyam-api.vaanijyam.workers.dev (Cloudflare Worker `vaanijyam-api`)
- Database: Cloudflare D1 `vaanijyam-db` (39 tables: products/variants/stock_ledger,
  orders/order_items, customers, leads, conversations/messages, returns, store_credit,
  finance_entries, tasks, automations/runs, analytics_events, audit_log, users/sessions,
  reviews/feedback, support_issues, social_posts, campaigns, purchases/vendors,
  shipments, staff, site content, settings, idempotency_keys, login_attempts)
- Business logic: admin `core.js` injected into the Worker at deploy time — server and
  admin UI run identical rules (stock ledger, order state machine, COD gate, credit).
- Auth: first-run owner setup in admin UI (no default password), PBKDF2-SHA256 600k,
  hashed session tokens (7-day), login rate-limit, roles owner/manager/staff/warehouse/
  sales/support/marketer/viewer enforced server-side (viewer read-only; staff-level
  cannot change finance/settings/staff collections).
- Storefront: real COD orders (server re-validates price/stock, idempotency key),
  lead capture, analytics events. Online payment NOT connected — prepaid honestly
  rejected until founder connects a gateway.
- Admin: all 25 modules read/write D1 via state sync with optimistic-concurrency
  version (409 on stale), demo seed records flagged `demo:true`, reset (owner, type RESET) removes sample records and preserves
  real records/settings/price edits/ledger/audit. Integrations honest 0/12 until founder connects providers.
- Deploy: `~/workspace/.venv-cf/bin/python backend/deploy_backend.py` (Worker+D1, one
  bunch) and `cf_pages_deploy.py` (Pages). Tests: `backend/local_harness.mjs` (72),
  `backend/api.test.mjs` (live), `copy/admin/core.test.js` (72).
- Known limits: shop/PDP refresh price/stock from /api/catalogue (static fallback; server re-validates at order); needs-confirmation stock (>1000 artefact) is not orderable online; admin state
  sync is whole-workspace with version guard (not per-record OT); events ~1s D1 latency;
  real iPhone Safari check pending; test orders VN-1035..1037 + leads are marked
  "API Test — delete" for owner cleanup after first login.

- Audit round 2 (2026-12-09): health no longer advertises setupRequired; setup rate-limited;
  account lifecycle (disable/revoke/reset/change-password); admin PUT cannot delete fresh
  events, server stamps audit actor; export returns full state (owner/manager).
- Reliability (2026-12-10, Lane 3): cron trigger set+verified by deploy_backend.py
  (hourly scheduled(): COD expiry + daily snapshot, newest 10 in D1; wrangler.toml
  mirrors config — never wrangler-deploy raw worker.js); offsite copy via owner-only
  GET /api/admin/snapshot/:id|latest/export (sha256-verified file download);
  Turnstile connect-ready end-to-end (GET /api/config site key, storefront widget,
  health/config not_connected|partially_configured|connected; NOT connected yet);
  API_CONTRACT.md synced to all worker routes; runbook:
  ~/workspace/vaanijyam-research/RUNBOOK_2026-12-10.md. Deploy pending coordinator.
