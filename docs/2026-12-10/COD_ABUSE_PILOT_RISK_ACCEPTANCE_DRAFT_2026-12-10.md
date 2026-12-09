# COD Abuse — Pilot Risk Acceptance (DRAFT, unsigned)

Date: 2026-12-10 · Status: **DRAFT for founder decision — NOT signed, NOT accepted.**
Prepared by Lane C (P0-6). This document does not accept any risk on the
founder's behalf. Pilot launch with Turnstile `not_connected` should not be
treated as risk-accepted until the founder signs (or records an explicit
"haan" against this exact text) or Turnstile is connected.

## What is NOT connected

- Cloudflare Turnstile is **connect-ready but not connected**
  (`/api/health` + `/api/config` honestly report `not_connected` until both
  `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set; site key first —
  see RUNBOOK_2026-12-10.md). No bot challenge runs on order/lead submit today.
- Payment gateway, WhatsApp, courier: also `not_connected` (separate items).

## Controls that ARE in place today (code-verified, local harness)

- Per-IP order limit 30/hour; per-phone order limit 5/hour (phone stored only
  as a hash in the rate-limit table); lead limits 30/hour/IP, 10/hour/phone.
- Max **3 active unverified COD reservations per phone**; further orders from
  that number are refused with a WhatsApp-confirm message.
- Unverified COD reservations expire after **48h** (`reservationExpiresAt`),
  releasing stock exactly once (hourly sweep + opportunistic sweeps).
- Idempotency-Key required on orders; replay cannot duplicate an order.
- Server re-prices from DB, validates stock, refuses photography-pending
  styles and prepaid (gateway not connected) honestly with 422.
- When Turnstile secret IS set: missing/bad token → 422, siteverify
  unreachable → fail-closed 422, good token → order proceeds (mock-verified
  in harness, Lane C checks). Enforcement needs no code change, only keys.

## Residual risk being accepted if pilot runs without Turnstile

1. **Distributed fake COD orders**: per-IP/per-phone limits slow a single
   actor, but many IPs/numbers can still place fake orders, each locking
   stock for up to 48h and creating manual confirmation work. No CAPTCHA
   friction exists to raise bot cost.
2. **Stock lockout**: a coordinated burst could reserve popular sizes,
   making real customers see out-of-stock until expiry/confirmation clears.
3. **Operational load**: every fake order needs human verification effort;
   at pilot volume this is a time cost, not a money-loss-per-order cost
   (COD, nothing ships before confirmation — confirm this operating rule
   stays true during pilot).
4. **Lead spam** similarly bounded only by rate limits.

## Pilot guardrails proposed (founder to confirm)

- Pilot scope: limited traffic/promotion until Turnstile connected; no paid
  ads driving cold traffic to COD checkout before then.
- Daily check of unverified COD queue + `cod_unverified_expiring` monitoring
  alert; cancel obvious fakes same day to release stock early.
- Kill-switch trigger: if fake/unverified orders exceed ___ per day or
  ___% of orders (founder fills), pause online COD or connect Turnstile
  before continuing.
- Connect Turnstile (free Cloudflare widget: create site, set
  `TURNSTILE_SITE_KEY` first, then `TURNSTILE_SECRET_KEY` secret, verify
  `/api/config` = `connected` and a real checkout passes) by date: ______.

## Decision

- [ ] Accept pilot risk as above until ______ (date / order count).
- [ ] Do not launch COD pilot until Turnstile is connected.
- [ ] Accept with changes noted here: ______________________

Founder signature / recorded haan: ______________________  Date: __________
