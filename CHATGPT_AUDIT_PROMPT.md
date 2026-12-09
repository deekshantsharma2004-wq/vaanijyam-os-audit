# ChatGPT Audit Prompt — Vaanijyam OS

You now have the real code. Do a complete, detailed technical audit of this repository. Be brutal and specific; do not praise generically. Distinguish Verified (seen in code/screenshots) vs Reported (docs claim) vs Recommended.

Audit every direction:
1. Storefront (`storefront/`): conversion, placements, product presentation, size/fit help, trust, checkout, SEO, performance, mobile, accessibility.
2. Admin UI/UX (`admin/`, `screenshots/`): hierarchy, density, navigation, module-specific layouts vs copied card layout, mobile vs laptop, design language consistency. Founder complaint: cards too big, paragraph walls, not premium/compact. Design demo options are in `screenshots/design-demos/`.
3. Backend (`backend/worker.js`, `backend/schema.sql`, `backend/API_CONTRACT.md`): data model, state machines, stock ledger/reservation atomicity and oversell under concurrency, whole-workspace sync conflict risk, idempotency, roles/permissions/PII masking, session/auth security, rate limits, error handling, D1 scalability.
4. Business logic (`admin/core.js` + tests): order lifecycle, COD verification gate, store credit exactly-once + liability, returns inspection, finance definitions (revenue vs cash vs profit-incomplete), priority ranking, lead scoring, segments, automations, analytics funnel, AI Copilot correctness (never invent figures, evidence, role masking).
5. Integrations: payment/WhatsApp/Meta/courier/GA4/email are connect-ready only — audit contracts, webhook/idempotency/consent design and correct connection order.
6. Operations: owner/staff daily workflow, COD/RTO discipline, festival load, error prevention, training.
7. Extra features that make operating easier, prioritised impact vs effort, with fake-functionality risk flagged.

Deliver: P0/P1/P2 findings with file-level evidence, prioritised fix list (now/next/later), phased redesign plan, and exact acceptance criteria. Preserve working backend/auth/logic; never invent metrics.
