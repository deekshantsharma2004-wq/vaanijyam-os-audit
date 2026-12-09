# Cloudflare Configuration Summary (no secret values)

- Pages project: `vaanijyam` → https://vaanijyam.pages.dev/ (storefront + /admin/)
- Worker: `vaanijyam-api` → https://vaanijyam-api.vaanijyam.workers.dev (API, health at /api/health)
- D1 database: `vaanijyam-db` (bound to the Worker; schema in `backend/schema.sql`)
- Bindings: D1 database binding on the Worker. No KV/R2/Queues in use.
- Environment variable / secret NAMES only (values never in this repo): Worker secrets for session/auth signing and any provider keys are stored in Cloudflare encrypted secrets, not in code or config files in this pack.
- CORS: locked to vaanijyam.pages.dev + localhost dev.
- Deploy: Pages direct upload (batched, changed assets only); Worker uploaded via API. Deploy scripts are intentionally excluded from this pack (credential-handling code).
- Also live: GitHub Pages copy of storefront+admin (static, no backend) from repo `vaanijyam-os`.
