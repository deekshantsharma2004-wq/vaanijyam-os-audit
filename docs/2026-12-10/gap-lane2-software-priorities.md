# Vaanijyam Gap Analysis — Lane 2: Software / Adversarial / Priorities

Date: 2026-12-10 IST · Assessment only. Read-only. No code executed by this lane,
no production touched, no deploy, no spend, no credentials/secrets accessed,
no founder/client message.

## 0. Method, 5-pack, evidence discipline

- **Context:** reconcile DEEP_AUDIT (2026-12-09), PRODUCTION_READINESS,
  BENCHMARK_SCALE, STAGING_RESTORE, CHECKER_REAUDIT (veto), plus the intervening
  FINAL_CHECKER_DEPLOY, CHECKER_LOGIC_GATES (+R1/R2 addendum), laneA/B/C reports,
  RUNBOOK, and code structure (`backend/`: worker.js, schema.sql, local_harness.mjs,
  restore_drill.mjs, api.test.mjs, deploy_backend.py, API_CONTRACT.md;
  `copy/`: 17 storefront HTML pages, admin/{core,admin}.js+css+tests, data/products.json).
- **Orchestration:** this lane prioritises; it does not build/deploy. Single deployer
  (parent) remains. Checker ≠ builder for every sign-off below.
- **Evaluation:** every claim carries a status. **Lane-reported** = a prior lane/checker
  reported running it; this lane read the report only and did **not** re-run it.
  **UNVERIFIED** = no evidence in sources. **BLOCKED** = cannot proceed without a
  named approval/decision/access. No score invented; no PASS upgraded.
- **Guardrails:** no prod/secrets/live test data; assessment-only per supplementary
  Enterprise Execution Quality & Skill Directive (audit before execution, skill-first
  actual only — no skill is claimed as used by this lane, research standard,
  engineering depth, independent QA, evidence statuses, agency delivery).
  An execution-risk notice on the first workspace listing also barred running/
  copying/git-processing that content in this session; plain text reading only.
- **Human oversight / founder gates:** deploy, Turnstile keys, manager-money policy,
  offsite cadence, monitoring receiver/tool, Cloudflare plan, client data/policy,
  pilot scope — all founder/owner decisions, none taken here.

## 1. Reconciled state (the one-paragraph truth)

Deep-audit P0s were largely fixed locally and one round was checker-PASSed **and
deployed** (FINAL_CHECKER_DEPLOY: core 98/98, harness 127/0, live health/home/admin
200, unauth 401, deployed admin.js/core.js hashes = local, cron `0 * * * *` verified).
**After that**, Lane A/B/C + R1/R2 fixes landed locally (core 107/107, harness 194/0,
css-coverage 300/311/0 — lane-reported), benchmark proved the ~2,163-order admin-save
wall, and staging restore proved the real-D1 database layer. The final
CHECKER_REAUDIT then **VETO/BLOCKED deploy + GitHub pack** because its session hit an
execution-risk notice and could not re-run tests/probes/scan or deploy/push.
Therefore: **local ≠ live for the latest fixes; latest fixes have builder/lane
evidence and a logic-gates checker PASS for the pre-R1/R2 state, but no final
independent sign-off, no deploy evidence, and no pack update.** Production readiness
remains: 1 narrow PASS (finance), 5 FAIL, 2 BLOCKED gates — materially stronger
inside the FAILs, not production-ready for full handover/real volume. A controlled
COD-only low-volume pilot is the only defensible launch shape, after §6 Stage 0.

## 2. P0–P3 register

Priority = consequence × imminence. P0 blocks deploy/pilot/handover or has a hard
deadline; P1 before staff/scale; P2 quality/algorithm depth; P3 polish.

### P0 — blockers / hard deadlines

| ID | Gap | Evidence status | Unblock |
|---|---|---|---|
| P0-1 | **Checker veto superseded**: fresh checker PASS, deployed Pages 375d2a36 (~01:03 IST), pack commit a2d3c3e (RELEASE_EVIDENCE_2026-12-10.md). Residual: P0-closure Lane A delta local pending parent deploy/push + re-verify | Baseline CLOSED; delta OPEN | Parent single deploy/push, then live smoke re-check |
| P0-2 | **Deployed baseline = 375d2a36 / commit a2d3c3e** (R1/R2 + Lane A/B/C live, smoke recorded). Residual delta: P0-closure Lane A local only | RELEASE_EVIDENCE_2026-12-10.md | Parent single deploy/push of delta + live smoke re-check |
| P0-3 | **Fake-COD stock-lock**: Turnstile connect-ready, not connected; per-phone cap + 48h TTL + cron mitigate only | Lane-reported; health `not_connected` | Founder/owner keys per runbook §3 (site-key var first, secret second) **or** written founder-accepted COD-only pilot risk + daily fake-order sweep |
| P0-4 | **Client data missing**: garment measurements (154), delivery charge/timeline/COD zones, PIN checker checks nothing, support email/GSTIN, 21 no-photo products listed, credit validity | UNVERIFIED/absent in code | Client asks answered or founder written pilot waiver; hide no-photo from grids; remove/replace PIN checker |
| P0-5 | **Whole-state sync wall**: admin PUT 413 at ≈2,163 orders (200@2,000 / 413@2,200 measured locally); GET 4.71MB@1k; monitoring thresholds trip ~530–730 orders | Lane-reported local benchmark; real-D1 UNVERIFIED | Benchmark Phase 0 now (events/audit/ledger SQL-slice, retention, balances table, indexed expiry), Phase 1 domain writes before ~2,000 orders |
| P0-6 | **Manager safe default enforced + matrix-tested** (finance stripped, PII masked, export/snapshot/reset/user-create/deletions 403, UI mirrors server; all-8-role harness matrix). Staff/sales/support still see operational PII in state GET by design | Founder policy decision pending (manager finance/PII) | Founder decides; relaxing = server+contract+UI together |
| P0-7 | **Backup RPO**: in-D1 snapshots don't survive D1/account loss; offsite weekly ⇒ worst-case RPO ~7 days; Worker-bound restore + offsite decrypt + owner re-setup unproven | DB-layer restore lane-reported proven (35.76s fresh-DB machine RTO, synthetic); rest UNVERIFIED | Founder decides offsite cadence (that decision *is* RPO); staging-Worker restore drill timed end-to-end |
| P0-8 | **Monitoring not connected**: thresholds/endpoint/logging built lane-reported; alert receiver unset, no external uptime/error tracking | `not_connected` honestly reported | Founder picks receiver/tool (free tier first); alert on health 503, snapshot age, payload size |
| P0-9 | **Cloudflare plan / real-D1 limits unknown**: query-per-invocation, batch size, CPU/memory under large diffs | UNVERIFIED | Confirm plan; staging load/atomicity proof on real D1 before volume |
| P0-10 | **Go-live hygiene**: sample purge + first snapshot/offsite export + zero-sample-money verify before first real order; real iPhone Safari check | Not evidenced as done | Written first-run checklist executed by owner; own-eyes phone+laptop |

### P1 — before adding staff / scale / promises

- **Append-only server audit**: audit/ledger/backupLog rewrite now 403 for every role incl. owner (P0-closure Lane A, harness-tested); appended audit entries still client-authored but actor/date server-restamped + server `state_saved` row. Structural per-record API remains the scale fix.
- **Auth hardening**: 7-day sessionStorage bearer, no MFA/idle timeout, PBKDF2 100k
  (< OWASP 600k guidance), length-only passwords, no forced change, login-throttle
  owner-lockout DoS, setup endpoint has no setup token (safe only while ≥1 user exists),
  schema drift (`users.disabled` via ALTER, not in schema.sql).
- **Events path**: append-only ingest still under global write lock + parse-all-purchases
  dedupe scan; no retention/pruning (events ≈48% of full-state bytes). Indexed dedupe DONE locally (unique dedup_key, P0-closure Lane A); off-lock + rollup/retention remain (benchmark Phase 0).
- **Catalogue/stock reads**: ledger replay per catalogue request; exact per-size stock
  ≤1000 competitor-visible; materialised `stock_balances` (Phase 0).
- **Real courier AWB may fail validateState** (benchmark side-observation: AWB must be
  `DEMO-`-prefixed) — verify/fix before any courier connection; same class: audit ids
  positional, ledger load has no `ORDER BY` yet reconstruction assumes insertion order,
  non-owner history full-loads state for PII scrub (negates pagination).
- **Warehouse stock mint**: manual adjustment up to 100,000 units, self-authored note,
  no dual control/approval threshold.
- **Demo-flag flip**: CLOSED locally (P0-closure Lane A) — flips on existing records 403 for every role, harness-tested; pending parent deploy.
- **Finance depth**: cash-contribution only; no period parameter, COGS/profit, GST/tax/
  discount/shipping fields, courier-fee/remittance/UTR reconciliation, credit expiry.
  Honest labelling (`profit:null, complete:false`) must stay until model exists.
- **SEO/perf**: 133 product URLs serve one JS shell (generic title/OG for non-JS
  crawlers/WhatsApp previews); products.json ~1MB before render; no srcset; admin JS
  ~688KB raw. Defer shipped lane-reported; pre-render + payload split still open.
  Lighthouse/WCAG rendered/SR conformance UNVERIFIED — do not claim AA or scores.
- **Integrations**: payment/WhatsApp/courier/Meta/GA4/GSC/Ads/email all not connected;
  webhook route correctly 503s, contract/decision layer lane-reported tested, but no
  outbox/DLQ/provider tables or state-driven status page. Connect one at a time,
  webhook infra first, each its own founder approval.
- **Ops workflow proof**: COD desk/My Queue/day-close/pick/Copilot drafts exist
  lane-reported with screenshots; daily staff workflow, escalation ladder, festival
  load, and assignment UI depth are not proven in real use.

### P2 — algorithm / product depth (calibrate on real data, never invent)

Priority scoring (₹×age×SLA, not rank+count), lead-score calibration vs outcomes,
true RFM/cohorts/LTV, ordered funnel + attribution + event-id idempotency, demand/
lead-time reorder (vs fixed par 5), COD/RTO risk score, cash-flow forecast, margin
guard on landed cost (vs sample cost + 30% demo floor), anomaly detection, vendor
scorecard, credit-liability ageing, Copilot routing defects (period ignored in finance
answers, refund routing inconsistency, empty segment text), item-level/partial returns,
GST invoice + settlement recon, cycle count, festival mode, delivery-promise tracker,
customer order-tracking page, schema-apply single-call optimisation (~50s/deploy saving,
staging lane-reported), Cloudflare connector doc still unfilled template.

### P3 — polish / hygiene

Design-token drift (two golds/radii, append-only CSS overrides), admin module-template
sameness/density, paragraph walls, PDP/home phone fold, Quick Buy semantics, related
products, filename alt-text poison in data, description boilerplate, checkout field
order, footer duplication, contract-doc drift (CORS/export/reset descriptions),
`api.test.mjs` targets production (guarded; replace with staging), retention cleanup
only on events ingest, idempotency-key expiry/scoping.

## 3. Adversarial test register — 30 tests with status

Status key: **PASS-L** lane/checker-reported pass, local/mock only · **PASS-S**
staging/real-D1 lane-reported · **FAIL-K** known failing/absent · **NOT-RUN**
designed, no evidence · **BLOCKED** approval/access needed. This lane ran none.

| # | Adversarial test | Status |
|---|---|---|
| 1 | Mid-batch fault during admin PUT → version/data unchanged, retry succeeds once | PASS-L |
| 2 | Concurrent duplicate submit same idempotency key+body → exactly one order; replay same id | PASS-L |
| 3 | Two buyers race for last stock → one 201, one clean 422, available = 0, no oversell | PASS-L |
| 4 | Legacy unreserved order cancel/ship/capture at 0 stock → no phantom mint, no negative | PASS-L |
| 5 | Fabricated store credit (999999) / second credit per return / credit > cash paid → rejected | PASS-L |
| 6 | Money-matrix tamper ×16 (COD paid, prepaid collected, orphan/negative/string amounts, total≠items, dup ids…) → clean reject, no throw | PASS-L |
| 7 | Refund payout + credit redeem/cancel → contribution-neutral; double transitions no-op | PASS-L |
| 8 | Fake-COD flood: 4th unverified COD/phone blocked; IP-rotation + Turnstile-off residual | PASS-L (cap) / FAIL-K (Turnstile off) |
| 9 | Unverified COD 48h TTL expiry releases once; second sweep no-op | PASS-L; cron liveness live UNVERIFIED for latest build |
| 10 | Manager tamper: export/snapshot/reset/user-create 403; price/payment/settings PUT still allowed | PASS-L (403s) / FAIL-K (policy) |
| 11 | Marketer/viewer/warehouse PII needle (name/phone/address/email/PIN) absent; totals zeroed; masked save-back cannot wipe/inject | PASS-L |
| 12 | Staff/sales/support history PII masked; marketer/warehouse/viewer history 403 | PASS-L |
| 13 | Copilot R1/R2: non-finance summary has no ₹ figure; evidence links ⊆ role modules, 9 roles × 12 intents | PASS-L (builder addendum; checker re-verify pending = P0-1) |
| 14 | Webhook duplicate/out-of-order/amount-mismatch/regression decisions; live route 503, state unchanged | PASS-L (decision layer + 503); provider wiring NOT-RUN by design |
| 15 | Expired/garbage session → 401; login throttle race + owner-lockout DoS | PASS-L (401) / NOT-RUN (lockout race) |
| 16 | Setup takeover if users table emptied (no setup token) | FAIL-K (known, low probability/high impact) |
| 17 | Snapshot corruption → sha mismatch loud 500, export owner-only, integrity verified | PASS-L |
| 18 | Restore fresh-DB + in-place: counts/ids/relations/finance/stock exact, RPO window, limits proven | PASS-L (32/32 isolated) |
| 19 | Real-D1 staging restore: wipe → restore → reconcile exact, prod untouched, staging deleted | PASS-S (DB layer, synthetic) |
| 20 | Worker-bound staging restore (`PUT /api/admin/state` on staging Worker) + owner re-setup timed | NOT-RUN |
| 21 | Offsite copy retrieval + decrypt + human procedure timed (true RTO) | NOT-RUN / BLOCKED (founder-held copy) |
| 22 | Scale brick: PUT 200@2,000 orders, 413@2,200, wall ≈2,163; GET/payload/lock ceilings 1k/10k/50k | PASS-L (benchmark; real-D1 NOT-RUN) |
| 23 | Events flood starves write lock; purchase-dedupe scan grows unbounded | FAIL-K (design; measured rows 100k@50k) |
| 24 | Catalogue ledger-replay + monitoring/snapshot full-load at scale; snapshot table growth (10× full JSON) | FAIL-K (measured local; redesign thresholds in benchmark) |
| 25 | Non-owner history pagination negated by full-load PII scrub; deep-offset page scan | FAIL-K (code-inspected, unmeasured) |
| 26 | Real courier AWB (non-`DEMO-`) through validateState/admin PUT | FAIL-K suspected (benchmark side-observation; confirm first) |
| 27 | Audit positional-id reassignment + ledger order without `ORDER BY` under reconstruction | NOT-RUN (code-inspected risk) |
| 28 | Demo-flag flip on real record → reset deletes it; purge preserves real records/zero sample money | PASS-L (purge) / FAIL-K (flip) |
| 29 | Warehouse mints 100,000 units self-approved; low-role fake chat/note/lead creation | FAIL-K (known gaps) |
| 30 | Concurrent PUT same version / lock-expiry fencing / large-diff real-D1 batch+query limits; XSS session theft + live headers | PASS-L (CAS tamper abort local) / NOT-RUN (real-D1, fencing, live headers, pen test) |

## 4. Parallel vs sequential

**Parallel-safe (disjoint ownership, no shared-file edits):** client-data collection
(founder/client), benchmark Phase 0 design, SEO pre-render design, WCAG rendered/SR
audit, runbook/monitoring-receiver selection, algorithm calibration design, pack
README drafting. Parallel lanes editing `worker.js`/`core.js`/`harness` concurrently
already caused count drift (98→106→107 core; 127→167→185→194 harness) — future lanes
need exclusive file ownership or isolated copies, merged by one integrator.

**Strictly sequential:** (1) founder approval to process flagged content → checker
re-verify → deploy → live verify → pack update/push. (2) Manager policy decision →
enforcement → role-matrix test. (3) Turnstile site-key → widget verify → secret →
enforcement verify (secret-first breaks checkout). (4) Offsite cadence decision →
staging-Worker restore drill → RTO/RPO statement. (5) Domain-write Phase 0 → Phase 1
→ Phase 2/3 (benchmark thresholds). (6) Webhook/outbox infra → any provider connection.
(7) Sample purge + snapshot → first real order. Single deployer throughout; batched
approvals, no retry loops, stop at first limit/429 signal.

## 5. Acceptance tests (gate evidence, not builder assertion)

- **Deploy gate:** checker verdict file timestamped before any link/deploy shown;
  core+harness+css-coverage re-run by checker; adversarial spot probes (§3 #5,#10,#11,#13);
  secrets/PII scan; deployed file hashes = checked files; health/home/admin 200,
  unauth 401, webhook 503; own-eyes screenshots laptop 1440 + phone 393/360.
- **Pilot gate:** P0-3/P0-4/P0-6/P0-10 closed or founder-waived in writing; cron +
  first scheduled snapshot observed; monitoring alert received on founder phone;
  purge verified zero sample money; success criteria set by founder before start.
- **Scale gate:** Phase 0 acceptance (admin GET rows drop, catalogue rows ≈ variants,
  re-benchmark published); Phase 1 (order/transition p50 <100ms local @10k synthetic,
  row/statement counts flat vs scale, concurrency/replay chaos pass) live before ~2,000 orders.
- **Restore gate:** staging-Worker drill + offsite decrypt timed; counts/finance/stock
  reconcile exact; RPO/RTO quoted only from that timed drill.
- **Security gate:** role×collection×field matrix test all 8 roles; PII needle scan per
  role; manager policy enforced; Turnstile connected or risk accepted; auth hardening
  items closed or explicitly deferred with owner.
- **Coverage statement mandatory** on every PASS: what was NOT covered in same sentence.

## 6. Execution order

1. **Stage 0 — unblock + prove:** founder approval (P0-1) → §7 re-verify → batched
   deploy + live verify → pack update. In parallel (founder/client): client asks,
   manager policy, offsite cadence, monitoring receiver, Cloudflare plan, Turnstile keys.
2. **Stage 1 — pilot-ready:** Turnstile or accepted risk, PIN checker resolved,
   no-photo hidden, purge+snapshot+offsite, alert receiver live, real-iPhone check,
   staging-Worker restore drill. Then controlled COD-only pilot, capped staff/logins.
3. **Stage 2 — scale-proof:** benchmark Phase 0 immediately; Phase 1 domain writes
   before 1,500–2,000 orders; append-only audit; auth hardening; events off-lock.
4. **Stage 3 — depth:** Phase 2 paginated reads, SEO pre-render + payload split,
   finance period/COGS/GST (CA-confirmed), integrations one-by-one (webhook infra
   first: payment → courier → WhatsApp → Meta → email → GA4/GSC → Ads), P2 algorithms
   calibrated on real pilot data. P3 polish folded into touched surfaces only.

## 7. Re-verify fixes list (checker, independent, before deploy/pack)

Atomic save + idempotency claim-unknown/reconcile; manager restrictions + CORS exact
origin + rate limits (named in reaudit scope, unverified there); Lane A F1–F10
(phantom reservation, failed-inspection mutation, return seq/hold rollback, RTO guard,
validateState money matrix, torn-record guard, duplicate-selection dedupe, day-close
date, NDR pre-validation, Copilot evidence); Lane B monitoring thresholds/roles/no-PII,
health 503, structured logging, restore drill 32/32; Lane C2 marketer/viewer masking,
history scrub, export owner-only, WCAG contrast/tap/skip-links, script defer;
R1/R2 Copilot money gate + evidence filter + 24px nav; earlier veto residuals
(revenue→order-value labelling, phone label truncation) on the deployed build;
benchmark wall + staging-restore claims spot-corroborated; secrets/PII scan of pack;
README rendering after pack update. Each item: PASS/FAIL/BLOCKED with evidence —
builder counts (107/194/300-311-0) are the claim to test, not the result.

## Coverage statement

Covered: the five named reports in full, FINAL_CHECKER_DEPLOY, CHECKER_LOGIC_GATES
+addendum, laneA/B/C, RUNBOOK, P0 verdict, code structure listing. NOT covered:
executing any code/test, live site/API/D1, real device, Cloudflare account/plan,
client/founder interviews, legal review, pen test, Lighthouse/WCAG tooling.
All PASSes above are lane-reported unless labelled otherwise; this lane's verdict
is prioritisation only — **deploy/pack remain BLOCKED under the reaudit veto until
P0-1 unblocks, and production readiness remains NOT ready for full handover.**
