# Vaanijyam Backend — live architecture (2026-12-09)

- Storefront + Admin OS: https://vaanijyam.pages.dev/ · /admin/ (Cloudflare Pages)
- API: https://vaanijyam-api.vaanijyam.workers.dev (Cloudflare Worker `vaanijyam-api`)
- Database: Cloudflare D1 `vaanijyam-db` (40 tables: products/variants/stock_ledger,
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
- Admin: all 26 modules read/write D1 via state sync with optimistic-concurrency
  version (409 on stale), demo seed records flagged `demo:true`, reset (owner, type RESET) removes sample records and preserves
  real records/settings/price edits/ledger/audit. Integrations: 4/15 first-party connected, external providers not connected.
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
