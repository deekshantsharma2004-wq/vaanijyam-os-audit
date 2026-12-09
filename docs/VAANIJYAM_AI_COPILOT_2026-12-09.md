# Vaanijyam AI Copilot — research + build (2026-12-09)

## Research: how real commerce copilots work
Benchmark: Shopify Sidekick (Help Center + Shopify blog, checked 2026-12-09).
Principles adopted:
- Lives inside admin, grounded in store's own data; answers in plain language.
- Same permissions as logged-in user — never expands access.
- Never changes store without approval (our Copilot is read-only in v1).
- Proactive pulse/summary + suggested questions; evidence behind insights.
Failure mode that matters most: hallucinated figures. Defence: deterministic
computation from records; LLM (when connected) may only phrase computed
results, never produce numbers.

## Where/how used in this D2C ethnic-wear business
Owner morning summary; staff "kitne pack karne hain"; marketer lead sources;
warehouse low stock; manager payment exceptions/COD pending; returns pending;
top products; website views/funnel. English + simple Hinglish questions.

## Logic / workflow
Question → intent parse (keywords, EN+Hinglish) → role gate (modulesForRole)
→ compute from D1 records via shared core logic → answer + source + period +
evidence buttons opening exact modules. Unknown/PII/finance-for-wrong-role
→ honest refusal. Sample records labelled in answer. Audit stores intent +
role + time only, never question text (may contain PII).

## Technical
- Engine: Core.copilotAnswer in admin/core.js, injected into Worker at deploy
  (identical logic UI fallback + server).
- API: POST /api/copilot, auth required, 60/hr rate limit, 300-char cap.
- UI: AI Copilot module (Today group), suggested-question chips, chat log,
  evidence buttons, offline fallback to same engine.
- LLM: connect-ready only, honest "not connected" state in UI; core answers
  work without LLM. No fake AI claims, no per-question cost today.
- Free route: Cloudflare Worker + D1 existing free tier; LLM later needs
  provider key + cost ceiling + approval before any action-taking.

## Limits
Keyword intent (not free-form reasoning); read-only (no actions yet);
comparisons limited to period totals; real iPhone check pending.
