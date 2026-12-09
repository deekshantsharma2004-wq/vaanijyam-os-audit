# Vaanijyam OS — Current Authoritative Status (2026-12-10)

**Status date:** 2026-12-10 (IST) · **Lane:** Docs/Design A/F/G — Phase 1 Evidence & Audit Closure ONLY
(founder correction 2026-12-10 02:19 IST: no code modification, no deploy;
history preserved; pack files unmodified by this lane, research folder only)
**Baseline (parent-supplied):** commit `c207a35`, Pages deployment `4c3f3f9e`
(`4c3f3f9e.vaanijyam.pages.dev`). This lane did not run git and did not
independently re-verify the commit hash; the deployment facts below are taken
from `RELEASE_EVIDENCE_2026-12-10.md` in the audit pack.
**Gates preserved: 1 PASS / 5 FAIL / 2 BLOCKED — NOT production-handover ready.**
**This document authorises nothing.** No deploy, push, client contact, or
founder message was made by this lane. Historical reports are linked, not
rewritten; where they conflict with this document on chronology/status, this
document and the pack release evidence win, and the older text stands as a
record of what was true when written.

> **Correction history (2026-12-10, per independent checker narrow VETO,
> `POSTDEPLOY_PHASE1_CHECKER_2026-12-10.md` §1):** as originally written,
> §2 stated an unqualified "local harness 301/0" and §3.1 listed "save-back
> accepted for the other 7 roles" as verified. The checker re-ran the harness
> twice back-to-back on identical code and got **299 pass / 2 fail, then
> 301 pass / 0 fail** — the suite is flaky, neither number is "the baseline",
> and the two failures (`P0 manager save-back accepted`, `veto B1 manager
> unchanged capped masked save-back accepted`, both `403 Your role cannot
> delete customers records.`) expose a real defect, now **finding H**
> (PII `maskText` phone-regex corrupting random hex record IDs, §3.1/§4/§5/§9
> below), not a test artifact. §2 and §3.1 are corrected in place below; the
> original claims are preserved in this note so the correction is auditable.
> Gates are unchanged (1 PASS / 5 FAIL / 2 BLOCKED); no code was modified,
> nothing deployed/pushed, founder not messaged by this correction.

## 1. How to read this document

| Label | Meaning |
|---|---|
| **Verified** | Evidence on disk from execution (test run, drill, live read-only smoke) with scope stated. |
| **Partially verified** | Proven in a narrower scope than the claim (local mock, staging, synthetic, small volume). The unproven remainder is named. |
| **Blocked** | Cannot proceed/assess without an external input (client data, provider account, founder decision). |
| **Founder-dependent** | A decision/approval only the founder can give; nothing here assumes it. |
| **Reported** | Stated in a source, not re-verified by this lane. |

No approval, credential, live integration, or client agreement is invented
anywhere below. "Not connected" means exactly that.

## 2. What is deployed (verified, read-only smoke)

- Storefront + admin: `https://vaanijyam.pages.dev/` and `/admin/`;
  Worker `vaanijyam-api`; D1 `vaanijyam-db` (names per runbook/release evidence).
- 2026-12-10 ~01:03 IST: deployment `375d2a36` (atomicity/lock/manager
  restriction/rate-limit/CORS fixes), pack commit `a2d3c3e`.
- 2026-12-10 ~02:02 IST: P0-delta deployment `4c3f3f9e` (719 assets,
  3 uploaded); Worker bundle 529,250 bytes; D1 migration added
  `analytics_events.dedup_key`; schema 61 statements; cron `0 * * * *`
  read-back verified; deploy health OK.
- Live smoke after `4c3f3f9e` (read/unauthenticated only, no test data):
  health 200 `ok:true db:true`, integrations `not_connected`; home 200;
  admin 200; unauthenticated `/api/admin/state` 401; unauthenticated
  `/api/copilot` 401; payment webhook 503 `integration_not_connected`.
- Independent checker on the P0 delta: first fresh checker BLOCKED by an
  execution-risk notice (stopped, not bypassed); second fresh checker PASS —
  core 108/108, local harness 301/0 **in that single run**, deploy tests 3/3,
  CSS coverage 0 missing, adversarial probe 9/9, pack copies identical,
  secrets scan clean (scope: local mock + pack; not a live-data or pen test).
  **Corrected (checker narrow VETO §1):** that 301/0 was a single-run sample
  of a flaky suite — the Phase 1 checker re-ran identical code twice and got
  299/2 then 301/0 (core 108/108 and deploy 3/3 reproduced exactly). No
  "full suite green" / harness-baseline claim stands; see finding H (§3.1).
- Honesty note carried from release evidence: the Pages deploy script has no
  `--help` mode; invoking it with `--help` performed the intended one-bunch
  deploy, which was then smoke-verified. Recorded here so the chronology is
  not later misread as a planned dry-run.

## 3. Verified / partially verified / blocked / founder-dependent

### 3.1 Verified (within stated scope)

- **Catalogue/storefront exists:** 154 products, 660 product photos,
  16–17 pages (sources differ by counting the 404 page; gap master says
  16 pages, readiness assessment lists 17 HTML files incl. 404).
- **Admin OS:** 26 modules incl. deterministic Copilot; 8 roles
  (owner/manager/staff/sales/support/warehouse/marketer/viewer).
- **Role matrix (local harness, now deployed in `4c3f3f9e`):** finance
  stripped for every non-owner; PII masked for manager/warehouse/marketer/
  viewer; monitoring owner+manager; history owner/manager/staff/sales/support
  (masked except owner); export owner-only; viewer read-only; unknown roles
  denied; manager cannot delete business records; finance + staff collections
  server-restored on save. **Save-back is NOT verified for all 7 non-viewer
  roles (corrected per checker narrow VETO §1; originally claimed here as
  "save-back accepted for the other 7 roles"):** unchanged manager save-back
  **intermittently fails** with `403 Your role cannot delete customers
  records.` (harness 299/2 in one run, 301/0 in the next, identical code),
  and warehouse is exposed by the same mechanism — see finding H next.
- **Finding H — PII masking corrupts random hex record IDs (real defect,
  open; checker §1, inspection + regex simulation, corrupted ID itself not
  captured):** customer IDs are random hex (`uid("CUST-")`, worker.js:62–65,
  981). Manager GET payloads are whole-payload PII-scrubbed
  (`filterStateForRole` worker.js:1469–1477 → `scrubPii` 1395 → generic
  phone regex in `maskText` 1291), and that regex matches any 10 consecutive
  digits starting 6–9, including inside a hex ID — simulation of the exact
  regex: `CUST-9f8123456789abcdef0123` → `CUST-9f[masked]abcdef0123`;
  ~1.00% of random customer IDs (1,994/200,000 simulated). The masked ID no
  longer matches the server record, ID-keyed restore cannot recover it, and
  the deletion guard (worker.js:2237–2250) reads it as a deleted customer →
  403 on an unchanged manager save-back. Warehouse is exposed the same way
  via unprotected collections (e.g. orders); staff/sales/support are not
  (PII-visible, no scrub). This is a production-relevant manager/warehouse
  save defect, not a test artifact, and it is why the harness is flaky
  (299/2 vs 301/0 on identical code). Phase 2 fix direction (founder-gated,
  not implemented): never scrub `id`/`*Id` fields (or add alphanumeric
  boundaries to the phone regex) + regression test with a crafted
  phone-like ID.
- **Append-only history (local harness):** audit/ledger/backupLog divergent
  rewrite 403 for every role incl. owner; restoring an older export retains
  current history; demo-flag flips on existing records never take effect;
  events dedup via unique `dedup_key` (session|type|clientSeq).
- **Finance honesty (Gate C, narrow PASS):** cash-contribution formulas in
  readiness assessment §3; refund-neutral, credit-redemption-neutral, credit
  capped at cash paid, unpaid COD never counted as collected, single
  COD-pending definition, `profit: null`, `complete: false`. Narrow = no
  COGS/profit/period/GST model exists, and the UI says so.
- **Real-D1 atomicity (staging, synthetic):** mid-batch failure rolled back
  with no partial writes; retry committed atomically; stale-version CAS and
  wrong lock-token batches rejected; version/nonce reconcile distinguishes
  rollback from commit (`P0_LANE_B_STAGING_2026-12-10.md`, 21/21 final run).
- **Restore legs (staging, synthetic):** DB-layer fresh-DB restore 35.76 s at
  1,595 rows (`STAGING_RESTORE_2026-12-10.md`); Worker-bound restore via
  `PUT /api/admin/state` 17.83 s machine time at 2.6 KB snapshot with
  simulated offsite copy (`P0_LANE_B_STAGING_2026-12-10.md`). Exact
  prove/exclude boundary: `DR_DRILL_PLAN_2026-12-10.md`.
- **Scale wall (local benchmark, synthetic):** whole-state admin PUT
  hard-fails 413 at ≈2,163 orders under stated assumptions (200 at 2,000 /
  5.56 MB; 413 at 2,200 / 6.10 MB vs 6 MB cap) — `BENCHMARK_SCALE_2026-12-10.md`.
- **COD abuse controls in code (local harness):** 30/hr/IP, 5/hr/phone,
  max 3 active unverified COD/phone, 48 h reservation TTL, idempotency keys,
  server re-pricing, prepaid refused 422 while no gateway is connected.

### 3.2 Partially verified (remainder named)

- **Manager UI mirroring:** manager safe-default is in UI (`core.js` ROLE_DEFS
  + export gate) and server remains authority; masked manager screens were
  not visually verified on a real device, and the underlying policy (should
  manager see finance/PII at all?) is still a founder decision (§3.4).
- **Backup/DR:** staging legs proven above; **not** proven: human retrieval
  of the founder-held offsite copy, decrypt under real conditions, Worker
  redeploy/rebind inside a timed end-to-end drill, volume-realistic
  Worker-bound restore (~0.78 MB real state vs 2.6 KB drill snapshot),
  owner/staff re-creation time with real people. RPO today = age of last
  offsite export; runbook weekly minimum ⇒ worst case ~7 days until cadence
  is decided and actually run.
- **Monitoring:** `/api/health` (503 + `degraded` on DB failure),
  `/api/admin/monitoring` thresholds, structured PII-free logs, and
  connect-ready `ALERT_WEBHOOK_URL` exist; **no external receiver is
  connected**, so no human is alerted today.
- **Turnstile:** connect-ready (server verify + widget code, fail-closed when
  secret set, mock-verified); **not connected** — health/config honestly
  report `not_connected`. Order matters: site key first, secret second
  (runbook §3); secret-first breaks checkout.
- **Performance/SEO/a11y:** measured payloads only (products.json ~1,001 KB;
  admin GET 4.71 MB at 1k synthetic orders). No Lighthouse, no WCAG
  conformance test, no real-iPhone Safari check in evidence. Product pages
  share a generic title/meta/OG for non-JS crawlers. **Do not claim AA or
  any performance score.**
- **Assignment/SLA, COD desk, bulk fulfilment:** core functions/tests exist
  for assignment/SLA; UI wiring is thin; no COD confirmation desk, no
  bulk/pick/pack/label/invoice print path.
- **Master spec traceability:** original master `.docx` is in ChatGPT Library,
  not accessible here; canonical `VAANIJYAM_MASTER.md` was created from
  existing docs. Master-only requirements are untraced until founder
  supplies the spec. No original access is claimed.

### 3.3 Blocked (external input required)

- **Integrations (Gate E BLOCKED):** payment gateway, WhatsApp Business,
  courier, Meta/Instagram/Facebook, GA4, Search Console, Google Ads, email,
  provider webhooks — all **not connected**; no webhook route/outbox/DLQ yet.
  Prepaid is refused server-side; COD-only is the honest current capability.
- **Client data (Gate H BLOCKED):** garment measurements (154 products have
  size codes only), delivery charge/timeline/COD zones, PIN serviceability
  (checker is format-only today), correct support email, GSTIN/legal entity,
  Rhea stock artefact, photos for 21/154 no-photo products (listed but
  unorderable), store-credit validity period, final exchange wording.
  No client discussion has happened yet (per sources); pricing/approach
  undecided. Nothing here sets price or terms.
- **Cloudflare plan limits:** plan (Free vs Paid) and therefore D1
  per-invocation query-limit exposure at large diffs — unverified in sources.
- **Legal/commercial:** policy/privacy/terms pages exist; no legal/DPDP
  review evidence; GST invoicing absent. Flag only, not legal advice.

### 3.4 Founder-dependent (decisions only the founder can make)

See §7 blocked/founder list. Headlines: manager finance/PII policy; Turnstile
connect vs signed COD-abuse pilot risk acceptance (draft exists, **unsigned**);
offsite cadence (= RPO) and holding the encrypted copy; monitoring receiver
tool/account; pilot scope/caps/success criteria; staff login issuance;
client approach/pricing; repo made private after audit; any future deploy haan.

## 4. Readiness matrix (gates A–H, preserved)

Gate definitions are the readiness assessor's mapping (mandate definitions
were not in supplied files); evidence per gate stands either way. Verdicts are
**preserved at 1 PASS / 5 FAIL / 2 BLOCKED** — post-assessment deployments
(`375d2a36`, `4c3f3f9e`) and staging drills narrowed several FAIL reasons but
no gate is re-scored PASS by this lane; re-scoring needs a fresh checker
against gate criteria, not a docs lane.

| Gate | Scope | Verdict | What changed since assessment | Still failing/blocking |
|---|---|---|---|---|
| A | Storefront commerce | **FAIL** | P0 delta deployed + smoke 200s | No measurements, no delivery charge/timeline, format-only PIN checker, 21 no-photo products listed, phone fold defects unverified on real iPhone |
| B | Admin operations | **FAIL** | Role matrix + append-only history deployed; checker PASS on delta (local scope), later narrowed by checker VETO §1 | **Finding H: unchanged manager save-back intermittently 403 (maskText ID corruption; warehouse same mechanism); harness flaky 299/2 vs 301/0, no green-baseline claim**; no COD desk, no bulk/pick/pack/print, assignment UI thin, manager policy undecided, real-device visual unverified |
| C | Finance accuracy | **PASS (narrow)** | Unchanged | Cash-contribution only; profit/COGS/GST absent and labelled |
| D | Security & privacy | **FAIL** | Real-D1 atomicity proven on staging; PII masking widened; unknown roles denied | **Finding H: PII `maskText` phone regex also matches inside random hex IDs (~1.00% of customer IDs simulated), corrupting them on manager/warehouse GET → save-back 403**; Turnstile not connected, no MFA, PBKDF2 100k, session token in sessionStorage, plan limits unknown, no pen test |
| E | Integrations | **BLOCKED** | Honest `not_connected` labelling re-verified live | Every external provider unconnected; needs owner accounts + approvals |
| F | Performance / SEO / a11y | **FAIL** | Scale wall measured precisely (≈2,163) | No Lighthouse/WCAG evidence, product-SEO shell, ~1 MB catalogue payload, whole-state sync |
| G | Backup / monitoring / support | **FAIL** | DB-layer + Worker-bound staging restore proven; runbook exists; monitoring endpoint + thresholds exist | Human offsite leg untested, RPO up to ~7 days, no alert receiver connected, no client RTO quotable |
| H | Legal / client data / launch ops | **BLOCKED** | Client-ask list consolidated | All client data outstanding; no client discussion; launch decisions pending |

**Overall: NOT production-ready for full client handover / real volume.**
A controlled COD-only low-volume pilot is a founder decision gated on §5 P0
items, not a conclusion of this document.

## 5. P0 / P1 acceptance checklist

Acceptance = evidence named in the right column exists and a fresh independent
checker (not the builder) signs that scope. Builder screenshots alone never
close an item.

### P0 — before any client-facing pilot/handover claim

- [ ] **Finding H fixed and regression-proven:** PII scrub never corrupts
      `id`/`*Id` fields (or phone regex gains alphanumeric boundaries);
      crafted phone-like-ID regression test + unchanged manager and warehouse
      save-back accepted deterministically; harness no longer flaky
      (repeated runs, not a single 301/0 sample) with fresh checker sign-off.
      Until then manager/warehouse save-back is intermittently 403 (§3.1).
- [ ] Turnstile connected (health/config `connected`, tokenless order 422,
      real checkout passes) **or** founder-signed COD-abuse risk acceptance
      against the exact draft text + pilot guardrails filled (kill-switch
      numbers, connect-by date). Draft today: unsigned.
- [ ] Client data received or explicitly waived in writing for pilot scope:
      delivery charge/timeline or honest pilot wording, measurements,
      support email, 21 photos or no-photo products hidden from grids,
      PIN checker made real or replaced with published policy line.
- [ ] Human offsite DR drill executed per `DR_DRILL_PLAN_2026-12-10.md`
      (founder-held copy retrieved + decrypted + restored to staging +
      validated, timed end-to-end). Until then no RTO/RPO is quoted to client.
- [ ] Offsite cadence decided and first copies actually stored encrypted
      (cadence decision *is* the RPO); retention 7 daily + 4 weekly per runbook.
- [ ] Monitoring receiver connected (uptime on health + home; alert webhook
      or equivalent) and a test alert received by a human.
- [ ] Manager finance/PII policy decided by founder; if relaxed, server +
      contract + UI changed together and re-checked.
- [ ] Sample-data purge + first snapshot + offsite export before first real
      order; zero sample money verified after purge; test-data hygiene closed.
- [ ] Real-iPhone Safari check (storefront checkout + admin) own-eyes,
      laptop + phone, recorded.
- [ ] Cloudflare plan confirmed; if Free, D1 query-limit exposure at current
      payload assessed in writing.
- [ ] Cron confirmed firing in production (scheduled snapshot appears;
      COD expiry runs) — read-back verified at deploy; next-day appearance
      still to be observed.

### P1 — before scale / staff expansion / integration promises

- [ ] Phase-0 scale items (events/audit/ledger SQL-slice loads, events
      retention + dedup index use, stock-balances table, indexed COD-expiry)
      per `PHASE1_SCALABILITY_DESIGN_2026-12-10.md`; re-benchmarked.
- [ ] Phase-1 order-level APIs live before ~2,000 orders (hard wall ≈2,163);
      acceptance numbers in the design doc met at 10k synthetic.
- [ ] Volume-realistic Worker-bound restore (~0.8 MB padded synthetic) timed.
- [ ] Auth hardening decision: PBKDF2 iterations, MFA/idle timeout, forced
      password change — or explicit accepted-risk record.
- [ ] Assignment/My Queue UI workflow + COD confirmation desk, or pilot
      manual discipline documented and staffed.
- [ ] Product SEO pre-render + catalogue payload split before any SEO promise.
- [ ] Integrations one at a time (payment → courier → WhatsApp per gap
      master order; Turnstile is P0 above), each with webhook/outbox,
      sandbox→live tests, reconciliation — never fake-live.
- [ ] Cloudflare connector doc filled from proven staging operations
      (100-variable cap, multi-statement schema, unique staging names).
- [ ] Skills/governance: 217 custom skills inventoried, zero proven-on-
      Vaanijyam (gap master); gaps COD/NDR/GST/courier/WhatsApp/CF/E2E/WCAG
      closed by pilot proof, not by inventory.

## 6. Deploy / rollback plan (next change — STOP before deployment)

This lane stops before deployment. The plan below is for the parent/founder
to execute only on explicit founder haan, single deployer, one bunch.

**Pre-deploy:** founder haan naming the exact delta; fresh checker PASS on
that delta (execution-risk notice = stop, never bypass); owner snapshot +
offsite export + sha256 verify; harness/core/deploy tests green on repeated
runs (single 301/0 is not proof while finding H flakiness is open); current
health/config values noted; rollback target named (previous Pages deployment
+ previous Worker version) before starting.

**Deploy order:** backend via `backend/deploy_backend.py` (`--dry-run` first;
never raw `wrangler deploy` of `worker.js` — core marker un-injected), then
Pages, or as the delta requires; additive API changes only so Worker and
Pages can roll back independently. Any step failure = stop, report exact
error, no retry loops. Turnstile keys, if ever set, follow runbook §3 order
(site key → verify `partially_configured` → secret → verify `connected`).

**Post-deploy verify (read-only, no live test orders):** health 200
`ok/db` + integration statuses unchanged-or-intended; config matches health;
home/admin 200; unauthenticated state/copilot 401; catalogue count; owner
login/load own-eyes laptop + phone; snapshot list; next-day scheduled
snapshot if cron touched. Record deployment id + commit + smoke in release
evidence same turn.

**Rollback:** Pages → previous deployment rollback/redeploy; Worker →
dashboard Deployments rollback or redeploy previous known-good via
`deploy_backend.py`; re-check bindings/cron/vars after (Turnstile var/secret
and `ALERT_WEBHOOK_URL` are preserved across deploys per runbook — if health
flips status unexpectedly, treat as incident). Schema DDL is additive
`IF NOT EXISTS`; no down-migration for current schema. Data rollback is
snapshot restore (runbook §2.3) with its named limits — events not rolled
back, users/sessions/snapshots not in snapshot, post-snapshot records
reconciled manually. Never edit history to "fix" data; compensating entries
or restore only.

## 7. Blocked / founder list (single consolidated ask list)

1. **Manager policy:** should manager see finance/PII? (Default today: no.)
2. **Turnstile vs risk acceptance:** connect keys, or sign the COD-abuse
   draft with kill-switch numbers + connect-by date.
3. **Offsite backup:** cadence (daily vs weekly = RPO), where the encrypted
   copy lives, who holds the passphrase/key, and a date for the human drill.
4. **Monitoring receiver:** tool/account choice (free tier first) + who
   receives alerts.
5. **Client approach:** when/how client is approached; pricing/terms;
   obtaining measurements, delivery policy, email, GSTIN, Rhea stock,
   21 photos, credit-validity and exchange wording.
6. **Pilot scope:** catalogue cap, staff logins/roles, success criteria,
   promotion limits until Turnstile/integrations exist.
7. **Cloudflare plan** confirmation; spend approval if a paid plan is needed
   (none assumed here).
8. **Master spec:** supply original `.docx` if traceability to it is required.
9. **Repo privacy:** make audit pack private after external audit completes.
10. **Design pick / real-iPhone check** scheduling; any future deploy haan.

## 8. Source map (historical reports — linked, not rewritten)

Authoritative now: this file + pack `docs/2026-12-10/RELEASE_EVIDENCE_2026-12-10.md`
(deployment chronology) + `DR_DRILL_PLAN_2026-12-10.md` +
`PHASE1_SCALABILITY_DESIGN_2026-12-10.md` (this lane).

| Source | What it still governs | Superseded where |
|---|---|---|
| `GAP_ANALYSIS_MASTER_2026-12-10.md` (+ gap-lane1/2/3) | Gap/priority/governance inventory | Chronology reconciled inside it; deploy status now §2 here |
| `PRODUCTION_READINESS_ASSESSMENT_2026-12-10.md` | Gate evidence, finance formulas, role/threat analysis | "Fixed build undeployed / restore never rehearsed / no runbook" — overtaken by `375d2a36`/`4c3f3f9e`, staging drills, runbook; gates preserved, not re-scored |
| `RELEASE_EVIDENCE_2026-12-10.md` (research copy) | `375d2a36` evidence, P0 Lane A local scope | Pack copy additionally records `4c3f3f9e`; research copy's "NOT live yet" Lane A text is historical |
| `RUNBOOK_2026-12-10.md` | Ops procedures, failure modes, deploy/rollback | §2.3/§7 "real-D1 drill pending" — DB-layer + Worker-bound staging drills now done; human offsite leg still pending |
| `BENCHMARK_SCALE_2026-12-10.md` | Wall ≈2,163, payloads, Phase 0–3 thresholds | Nothing; local-mock scope stands |
| `STAGING_RESTORE_2026-12-10.md` | DB-layer restore proof + limits | "Worker-bound restore not proven" — since proven at small volume in Lane B |
| `P0_LANE_B_STAGING_2026-12-10.md` | Real-D1 atomicity + Worker-bound restore proof | Nothing; simulated-offsite boundary stands |
| `COD_ABUSE_PILOT_RISK_ACCEPTANCE_DRAFT_2026-12-10.md` | Draft decision text | Unsigned; not acceptance |
| Checker verdicts (`CHECKER_*`, `P0_CLOSURE_*`) | Scoped PASS/BLOCKED records | Each covers only its named delta/scope |
| `POSTDEPLOY_PHASE1_CHECKER_2026-12-10.md` | Narrow VETO §1: harness flaky 299/2 vs 301/0, finding H maskText ID corruption; B/C/D/E/DR/scalability/gates verified | Supersedes this file's original §2 unqualified 301/0 and §3.1 save-back claim (see correction history at top) and the lane report's "pre-existing/outside B–E" classification |

## 9. Exact next priorities + Phase 2 plan (audit output, nothing authorised)

**Next priorities in order** (each needs its named gate; none is approved by
this document):
1. **Finding H fix (Phase 2, founder-gated code):** stop `maskText` PII
   scrub corrupting random hex IDs — never scrub `id`/`*Id` fields (or add
   alphanumeric boundaries to the phone regex) — plus crafted phone-like-ID
   regression test and deterministic unchanged manager/warehouse save-back;
   re-run harness repeatedly to prove flakiness (299/2 vs 301/0) is gone,
   fresh checker sign-off. Evidence: §3.1 finding H / checker §1.
2. Founder decisions §7 items 1–4 (manager policy, Turnstile vs signed risk
   acceptance, offsite cadence/holder, monitoring receiver) — cheapest
   unblockers, no code needed to decide.
3. Human offsite DR drill Variant A (`DR_DRILL_PLAN_2026-12-10.md` §4) once
   a real encrypted offsite copy exists; Variant B before any handover claim.
4. Client-data acquisition or written pilot-scope waivers (§5 P0), incl.
   hiding/replacing the format-only PIN checker and no-photo products.
5. Real-iPhone check + cron next-day observation + Cloudflare plan
   confirmation (evidence gaps, not features).
6. Scale Stage 0, then Stage 1 order-level APIs before ~2,000 orders
   (`PHASE1_SCALABILITY_DESIGN_2026-12-10.md`); pilot volume capped with the
   ≈2,163 wall in view until Stage 1 acceptance passes.
7. Fresh checker re-score of gates A–H against evidence then existing —
   only that may move 1 PASS / 5 FAIL / 2 BLOCKED.

**Phase 2 plan (post-Phase-1-audit, founder-gated):** **finding H first**
(never scrub `id`/`*Id` fields, or alphanumeric boundaries on the `maskText`
phone regex; crafted phone-like-ID regression test; deterministic unchanged
manager/warehouse save-back; repeated harness runs proving 299/2-vs-301/0
flakiness gone) → Stage 0/1 scale work →
integrations one at a time on domain endpoints (payment → courier →
WhatsApp; each webhook/outbox + sandbox→live + reconciliation) → Stage 2
paginated reads (~5k orders) → Stage 3 retire full-state sync + snapshot
redesign (~10k / >25 MB) with DR drill on the new format → controlled pilot
expansion only after P0 checklist (§5) closes with checker sign-off.
Outdated/conflicting docs are identified in §8; originals preserved unedited.

## Coverage statement

Covered: the seven named sources + pack release evidence/README + COD draft,
read in full; status reconciled across them. NOT covered: live site/API/D1
re-check by this lane, git history, code re-audit, real devices, Cloudflare
account/plan, client/founder interviews, legal review. No gate re-scored, no
approval assumed, nothing deployed/pushed/messaged.
