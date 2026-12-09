# Vaanijyam Phase 2 — Independent Checker + Remediation Report (2026-12-10)

**Checker role:** independent of the Phase 2 lane builders. **STOP before
deployment honoured:** nothing deployed, nothing pushed, founder not
messaged, no app code modified by this checker (this report file only;
probe script in `/tmp`). Local mocks only (node:sqlite D1 mock, stubbed
`fetch`); no live site/D1/device verification.

**Sources verified:** `PHASE2_LANE1_BH_2026-12-10.md`,
`PHASE2_LANE2_C_2026-12-10.md`, `PHASE2_LANE3_DE_2026-12-10.md`,
`CURRENT_STATUS_2026-12-10.md`, `DR_DRILL_PLAN_2026-12-10.md`,
`PHASE1_SCALABILITY_DESIGN_2026-12-10.md`, plus code inspection of the
final local tree in `~/workspace/vaanijyam-build`.

## Verdict

**PASS for the local release candidate (B/C/D/E/H code delta) — NOT
deployed, NOT production-handover ready.** The delta is deploy-safe in
the narrow sense defined per finding below (additive, no migration, no
prod config change, env-unset behaviour preserved), subject to founder
haan + the deploy plan in §6. **Readiness gates are preserved at
1 PASS / 5 FAIL / 2 BLOCKED** (§4); this PASS does not re-score any
gate, does not close any P0 that requires deployment, client data, a
real receiver/keys, or a human drill, and must not be quoted as
"production ready" or "handover ready".

Lettering note (to prevent a real confusion in the source docs):
findings **B/C/D/E/H** are code findings; gates **A–H** in §4 are the
readiness matrix and reuse letters with different meanings (e.g. gate C
= finance PASS, finding C = analytics dedup). §3 covers A–H as
requested: B/C/D/E/H are the remediated code findings; A/F/G had no
Phase 2 code fix in the supplied lanes and are reported as
not-remediated, with their governing design/status docs.

## 1. Exact test evidence (checker re-runs, final tree)

Tree identity (sha256, unchanged before/after checker runs):
`backend/worker.js` `bed8ec03…334e`, `backend/local_harness.mjs`
`cb89fc37…0062`, `backend/API_CONTRACT.md` `62c5192e…698b6a8bd9`
(full: `62c5192ec7be868bc26fbec7cfa3dc8e57786238f84237fbcd1bcf698b6a8bd9`),
`copy/admin/core.js` `c7911f0d…127d`, `copy/admin/admin.js`
`9af6c4fb…a99c4`, `copy/admin/core.test.js` `988380d0…ad4`.
Mtimes match lane 1's claim (worker.js 2026-12-09 21:00:14 UTC,
local_harness.mjs 21:02:02 UTC), so the lanes' final runs and these
runs tested the same code.

| Suite (checker-run) | Exact result |
|---|---|
| `node backend/local_harness.mjs` run 1 | **338 pass / 0 fail, exit 0** |
| `node backend/local_harness.mjs` run 2 | **338 pass / 0 fail, exit 0** |
| `node copy/admin/core.test.js` | **All 109 checks passed, exit 0** |
| `python3 backend/test_deploy_backend.py` | **Ran 3 tests, OK, exit 0** (fresh / existing-table-without-dedup_key / idempotent rerun; schema 61 statements) |
| `node copy/admin/admin-css-coverage.test.js` | **PASS, 0 missing classes** (300 emitted / 311 defined), exit 0 |
| `node --check` worker/harness/core/admin | clean |
| Checker adversarial probe (`/tmp/vj_checker_probe.mjs`, own values, fresh in-memory DB) | **11 pass / 0 fail, exit 0** (detail §2) |
| `api.test.mjs` | **Not run** — targets live API / creates real orders; unchanged policy |

Two consecutive 338/0 harness runs + deterministic crafted-ID
save-backs are the evidence that finding H flakiness (299/2 vs 301/0 on
identical pre-fix code) is fixed in this tree; a single green run would
not have been accepted.

**Secrets scan (changed files):** worker.js, local_harness.mjs,
API_CONTRACT.md, core.js, admin.js, core.test.js scanned for private
keys, AWS/GitHub token shapes, bearer literals, and generic
secret assignments. Result: **clean** — 0 hits except 26 `password:`
assignments in `local_harness.mjs`, all 26 fixture-like test passwords
(counted, values not reproduced here). Env names referenced in
worker.js only: `ALERT_WEBHOOK_URL`, `TURNSTILE_SECRET_KEY`,
`TURNSTILE_SECRET`, `TURNSTILE_SITE_KEY`,
`TURNSTILE_EXPECTED_HOSTNAME`, `TURNSTILE_EXPECTED_ACTION`. In
`backend/wrangler.toml` the Turnstile keys remain commented out; no
prod value was set or invented by any lane or this checker.

## 2. Checker adversarial probes (own, not the builders' tests)

Fresh DB, novel values (phone-like ID run `7654321098`, seq
100002/999999/−7/−8, `MAX_SAFE_INTEGER`):

| Probe | Result |
|---|---|
| H manager: crafted customer/order IDs + `customerId` verbatim on GET, real PII masked, unchanged save-back | PASS (PUT 200) |
| H warehouse: same via orders | PASS (PUT 200) |
| B manager: append fabricated verified entry **and** rewrite legacy entry in one PUT | PASS — PUT 200, fabrication absent, legacy byte-preserved, no `verified` flag gained |
| B owner: `backupLog: null` | PASS — stripped, history preserved, save not bricked |
| C clamp: seq 100002 vs 999999 vs −7 vs −8 distinct; exact replay | PASS — accepted 4, then 0 |
| C no-seq: exact replay / different path | PASS — 1, then 0, then 1 |
| C `seq = MAX_SAFE_INTEGER` | PASS — accepted once, replay 0 |
| E Turnstile HTTP 500 with `success:true` body (hostname/action pinned) | PASS — 422, no order row |
| E Turnstile wrong hostname | PASS — 422, no order row |
| E Turnstile hostname case variant (`VAANIJYAM.PAGES.DEV` vs pinned lower-case) | PASS — 201 (case-insensitive pinning works, not over-blocking) |
| D webhook receiver that ignores abort signal | PASS — `scheduled()` completed in 5,056 ms, no throttle stamp, `alert_notify_failed` logged |

Transparency: the probe's first two runs failed 4 checks because the
checker's own fixture copied a paid/packed seed order under a new ID
(no linked payment/shipment), so whole-state validation correctly
422'd every PUT. Fixture corrected (new/confirmed unpaid order); the
11/11 above is the corrected run. That was a probe bug, not a product
defect, and it incidentally re-confirmed `validateState` rejects
inconsistent orders.

## 3. Per-finding remediation (A–H)

### A — Storefront commerce (gate A; no Phase 2 code finding)
- **Risk:** selling without measurements/delivery policy; format-only
  PIN checker; 21 no-photo products listed; real-iPhone fold unverified.
- **Root cause:** missing client data + unverified device surface, not
  a code defect fixed in Phase 2.
- **Files:** none changed for A. Governing: `CURRENT_STATUS` §3.3/§4.
- **Fix/tests:** none claimed; no test in §1 evidences A.
- **Limitations/env:** unchanged by this RC.
- **Founder action:** client-data acquisition or written pilot waivers;
  real-iPhone check scheduling.
- **Deploy-safe:** **No** as remediation (not fixed); deploying this RC
  neither closes nor worsens A on available evidence.

### B — backupLog authenticity (code finding)
- **Risk:** any non-viewer (manager incl.) could append fabricated
  export/restore entries presented as fact, suppressing the
  export-overdue signal; real server backups wrote no log entry.
- **Root cause:** `backupLog` exempted from masked-role restore and
  protected-collection check; append-only prefix was the only guard;
  shape-only validation; client was the only writer.
- **Files:** `backend/worker.js` (PUT strip for all roles incl. owner,
  `serverBackupEntry()`, snapshot same-batch verified entry, owner
  export verified entry, reset-demo carry-over, manager `PROTECTED`),
  `copy/admin/core.js` (client entries `verified:false/source:"client"`;
  `backupSummary` verified-aware overdue), `copy/admin/admin.js`
  (Source column + labels), `backend/API_CONTRACT.md`,
  tests in `local_harness.mjs` (15 lane-1 checks incl. B) +
  `core.test.js`.
- **Fix verified by inspection:** `incoming.backupLog =
  current.backupLog` beside the server-owned `events` strip
  (worker.js ~2244); snapshot entry inserted in the same conditional
  D1 batch as the snapshot (lands iff snapshot lands, identical
  fencing, no stateVersion bump); export entry saved atomically with
  audit (`only:["audit","backupLog"]`, reverted on conflict).
- **Tests:** harness 338/0 ×2 (fabrication stripped for
  manager/warehouse/staff/owner, owner wipe stripped, snapshot/export/
  cron/reset-demo verified entries, history endpoint); core 109/109;
  checker probes B ×2 PASS (§2).
- **Limitations:** snapshot payload does not contain its own verified
  entry (written after serialization; PUT restore retains current
  server log anyway); `GET /api/admin/snapshot/:id/export` writes meta
  audit only, no backupLog entry (no write lock — deliberate);
  client CSV/JSON download + import-restore entries are unverified and
  stripped on save (UI now says so); legacy entries count toward
  overdue only until the first verified entry exists (documented
  day-one decision). Local mocks only.
- **Env:** none.
- **Founder action:** none for the fix; deploy haan only.
- **Deploy-safe:** **Yes** (additive; strip-not-reject cannot brick
  capped/legacy saves; `backup_log` table already exists in schema).

### C — Analytics dedup (code finding)
- **Risk:** distinct events silently discarded (clamp collision,
  content-blind seq key); no-seq replays double-counted; `accepted`
  overstated on conflict.
- **Root cause:** `dedupKeyOf = session|type|clampedSeq`, NULL key for
  no-seq, accepted counted before insert.
- **Files:** `backend/worker.js` (`handleEvents` v2 key, accepted from
  batch `meta.changes`, schema comment), `backend/local_harness.mjs`
  (batch mock `meta.changes`, 10 laneC checks), `backend/API_CONTRACT.md`.
  `schema.sql`/`deploy_backend.py` unchanged — **no migration**.
- **Fix verified:** `dedup_key = "v2:" + sha256(canonicalJson({content,
  identity}))`, unclamped safe-integer seq, validated eventId (≤80,
  reject-not-truncate), client ts, no-identity = content + server date,
  legacy-key replay only when content matches the legacy row (once per
  batch), unique index + `ON CONFLICT DO NOTHING` backstop.
- **Tests:** harness 338/0 ×2 (100001/200000, negatives, no-seq,
  same-seq-different-product, ts/eventId variants, legacy incl. clamped
  replay, concurrent batches, EVT-conflict accepted=0); checker probes
  C ×3 PASS with novel values incl. `MAX_SAFE_INTEGER`.
- **Limitations (documented trade-offs):** identical no-identity event
  repeated same day counts once; seq-only identity dedupes across days
  if session+seq+content repeat (ts/eventId is the supported contract;
  storefront already sends seq+ts); one possible double-count on first
  post-deploy replay of a pre-v2 no-seq event (NULL legacy key);
  genuinely-new event matching a legacy row's seq+content treated as
  its replay once.
- **Env:** none. **Founder action:** none.
- **Deploy-safe:** **Yes** (no schema change; deploy tests 3/3).

### D — Monitoring webhook timeout (code finding) + real receiver BLOCKED
- **Risk:** hanging alert receiver hangs `scheduled()` (incl. its
  failure path) until platform kill; no human alerted today because no
  receiver is connected.
- **Root cause:** webhook `fetch` had no deadline/abort.
- **Files:** `backend/worker.js` (`fetchWithTimeout`, 5 s, shared with
  E; webhook POST via it), harness Lane 3 D+E block,
  `backend/API_CONTRACT.md`.
- **Fix verified:** AbortController + `Promise.race` deadline, timer
  cleared, late rejection swallowed; timeout → PII-free
  `alert_notify_failed`, throttle not stamped, `{sent:false,
  failed:true}`, `scheduled()` completes.
- **Tests:** harness 338/0 ×2 (hang honouring + ignoring abort ~5.1 s
  each, recovery sends once then throttles; pre-existing
  success/500/throw/recovery re-passed); checker probe D PASS
  (5,056 ms, abort-ignoring, no throttle stamp).
- **Limitations:** real receiver **not validated** — no
  `ALERT_WEBHOOK_URL` supplied, none invented; owner notification stays
  honestly `not_connected`/`partially_configured`. Detection time for
  DR remains unbounded until a receiver exists (`DR_DRILL_PLAN` §3.7).
- **Env:** `ALERT_WEBHOOK_URL` (unset; founder-supplied https receiver).
- **Founder action:** choose/supply receiver + who gets alerts; one
  live synthetic-alert check is a separate approved step after that.
- **Deploy-safe:** **Yes for the code** (unset env = current honest
  behaviour); **No** for claiming monitoring is connected.

### E — Turnstile siteverify hardening (code finding) + prod config BLOCKED
- **Risk:** hanging siteverify hangs order/lead requests; non-2xx with
  `success:true` body would pass; token for another hostname/action on
  same sitekey would pass; stale challenge accepted. COD abuse while
  Turnstile unconnected.
- **Root cause:** no timeout, `res.ok` unchecked, hostname/action/
  `challenge_ts` ignored.
- **Files:** `backend/worker.js` (`verifyTurnstile` fail-closed),
  harness Lane 3 D+E block, `backend/API_CONTRACT.md`. No prod config
  change; wrangler keys still commented out.
- **Fix verified:** 5 s deadline (422, idempotency claim not burned —
  verification precedes claim); `res.ok` required; malformed/non-object
  JSON and `success !== true` fail; optional
  `TURNSTILE_EXPECTED_HOSTNAME` (comma list, case-insensitive) /
  `TURNSTILE_EXPECTED_ACTION` enforced only when configured;
  `challenge_ts` when present must parse and be ≤5 min old (60 s future
  skew). Enforcement only when secret set.
- **Tests:** harness 338/0 ×2 (match passes; host/action mismatch, 500,
  malformed, stale/bad ts, hang+retry all correct); checker probes
  E ×3 PASS (500, wrong host, upper-case host passes).
- **Limitations:** prod Turnstile **not enabled**; pinning inactive
  until founder values set; if an action is set, the storefront widget
  must send the same `action` (currently sends none — unchanged);
  absent `challenge_ts` does not fail (existing contract). COD-abuse
  risk acceptance remains **DRAFT, unsigned, untouched**.
- **Env:** `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` (+ optional
  `TURNSTILE_EXPECTED_HOSTNAME`, `TURNSTILE_EXPECTED_ACTION`) — all
  unset in prod.
- **Founder action:** real sitekey/secret + production hostname(s) +
  action decision, or sign the COD risk draft with kill-switch numbers
  + connect-by date. Enabling order: site key first, secret second
  (secret-first breaks checkout).
- **Deploy-safe:** **Yes for the code** (secret unset = enforcement off,
  honest `not_connected`); **No** for claiming bot protection is live.

### F — Performance / SEO / a11y + scale wall (gate F; design only)
- **Risk:** whole-state PUT hard-fails 413 at ≈2,163 orders (admin
  cannot save while shop still sells); ~1 MB catalogue payload; no
  Lighthouse/WCAG evidence; generic product SEO shell.
- **Root cause:** O(state) full-state sync, single global write lock.
- **Files:** no code fix; `PHASE1_SCALABILITY_DESIGN_2026-12-10.md`
  (Stage 0 slicing/retention/balances → Stage 1 order-level APIs before
  ~2,000 orders → Stage 2 paginated reads ~5k → Stage 3 retire
  full-state ~10k, with measurable acceptance + per-stage rollback).
  Checker verified the design against `CURRENT_STATUS`/benchmark
  claims as documented; implementation not covered.
- **Tests:** none in §1 evidence F; benchmark numbers are local
  synthetic (bytes deterministic, durations indicative).
- **Limitations/env:** real D1/Worker capacity, phone render, plan
  ceilings unmeasured; Cloudflare plan unconfirmed.
- **Founder action:** pilot volume cap with the wall in view; plan
  confirmation; Stage 0/1 scheduling before ~1,500 orders.
- **Deploy-safe:** **No** as remediation (design only).

### G — Backup / monitoring / support (gate G; plan only, overlaps B/D)
- **Risk:** human offsite leg untested; RPO up to ~7 days (weekly
  minimum, cadence undecided); no alert receiver; no client-quotable
  RTO.
- **Root cause:** staging machine drills proven (DB-layer 35.76 s /
  1,595 rows; Worker-bound 17.83 s / 2.6 KB simulated offsite) but
  founder-held retrieval/decrypt, Worker redeploy/rebind in one timed
  sequence, volume-realistic restore, and detection time are not.
- **Files:** no code fix beyond B/D; `DR_DRILL_PLAN_2026-12-10.md`
  (Variant A D1-loss, Variant B +Worker loss, timed phases,
  validation checklist, pass/fail rules). Checker verified
  prove/exclude boundary is honestly stated; drill not executed.
- **Tests:** none in §1 evidence the human drill.
- **Limitations/env:** as `DR_DRILL_PLAN` §3 (8 excluded items);
  `ALERT_WEBHOOK_URL` unset (see D).
- **Founder action:** offsite cadence (= RPO), copy location +
  passphrase holder(s), drill date/operator/observer, monitoring
  receiver.
- **Deploy-safe:** **No** as remediation (Gate G remains FAIL until
  human drill passes).

### H — PII masking corrupts random hex record IDs (code finding)
- **Risk:** unchanged manager/warehouse save-back intermittently 403
  (`cannot delete customers records`); ~1.00% of random customer IDs
  simulated phone-like, compounding across records; harness flaky
  299/2 vs 301/0.
- **Root cause:** whole-payload `scrubPii` → `maskText` phone regex
  matched 10-digit runs inside hex IDs; masked ID ≠ server record;
  deletion guard read it as a deletion.
- **Files:** `backend/worker.js` (`scrubPii` never scrubs `id`/`*Id`/
  `sha256`; `maskText` + all three `maskPin` copies use alphanumeric
  boundaries), harness lane-1 H checks, `backend/API_CONTRACT.md`.
- **Fix verified:** both defences present (field exemption is the
  invariant; boundaries are defence-in-depth for free text); three
  `maskPin` copies identical so capped-audit alignment still works.
- **Tests:** harness **338/0 twice consecutively** (deterministic
  crafted IDs, manager + warehouse save-back, free-text standalone
  phone masked / ID token intact); checker probes H ×2 PASS with a
  different crafted ID/phone.
- **Limitations:** phone glued to letters in free text
  (`call9812345678`) no longer masked by `maskText` alone (known
  phones still removed by literal pass); free-text ID token containing
  a known phone/PIN sequence can still be masked by the literal pass
  (display-only, save-back restores; `id`/`*Id` fields exempt).
- **Env:** none. **Founder action:** none for the fix; deploy haan.
- **Deploy-safe:** **Yes**.

## 4. Readiness matrix — gates preserved 1 PASS / 5 FAIL / 2 BLOCKED

Not re-scored by this checker. Phase 2 fixes narrow FAIL reasons in
gates B/D/G but no gate moves without a fresh gate-criteria re-score
after deployment + the blocked inputs below.

| Gate | Scope | Verdict | Still failing/blocking |
|---|---|---|---|
| A | Storefront commerce | **FAIL** | Measurements, delivery charge/timeline, format-only PIN, 21 no-photo products, real-iPhone unverified |
| B | Admin operations | **FAIL** | Finding H + B fixed **locally only, not deployed**; no COD desk/bulk/print, assignment UI thin, manager policy undecided, real-device visual unverified |
| C | Finance accuracy | **PASS (narrow)** | Cash-contribution only; profit/COGS/GST absent and labelled |
| D | Security & privacy | **FAIL** | H/E hardened locally only; Turnstile not connected, no MFA, PBKDF2 100k, session token in sessionStorage, plan limits unknown, no pen test |
| E | Integrations | **BLOCKED** | Every external provider unconnected; owner accounts + approvals needed |
| F | Performance / SEO / a11y | **FAIL** | Scale wall ≈2,163; no Lighthouse/WCAG; SEO shell; whole-state sync |
| G | Backup / monitoring / support | **FAIL** | Human offsite drill untested, RPO up to ~7 days, no alert receiver, no quotable RTO |
| H | Legal / client data / launch ops | **BLOCKED** | All client data outstanding; no client discussion; launch decisions pending |

**Overall: NOT production-ready for full client handover / real
volume.** A controlled COD-only low-volume pilot remains a founder
decision gated on §5 P0, not a conclusion of this report.

## 5. P0 / P1 checklist (acceptance = named evidence + independent checker)

### P0 — before any client-facing pilot/handover claim
- [x] Finding H fixed + regression-proven **locally** (crafted-ID tests,
      manager/warehouse save-back, harness 338/0 ×2, this checker).
- [ ] Finding H/B/C/D/E delta **deployed** on founder haan + post-deploy
      smoke (§6) — until then production still has the old behaviour.
- [ ] Turnstile connected (health/config `connected`, tokenless order
      422, real checkout passes) **or** founder-signed COD-abuse risk
      acceptance with kill-switch numbers + connect-by date. Draft:
      unsigned.
- [ ] Client data received or explicitly waived in writing for pilot
      scope (delivery, measurements, support email, 21 photos or hide
      no-photo products, PIN checker real or policy line).
- [ ] Human offsite DR drill executed (`DR_DRILL_PLAN` Variant A;
      Variant B before handover claim), timed, observer sign-off.
- [ ] Offsite cadence decided + first encrypted copies actually stored;
      retention 7 daily + 4 weekly.
- [ ] Monitoring receiver connected + test alert received by a human.
- [ ] Manager finance/PII policy decided by founder.
- [ ] Sample-data purge + first snapshot + offsite export before first
      real order; zero sample money verified.
- [ ] Real-iPhone Safari check (storefront checkout + admin), own-eyes,
      laptop + phone, recorded.
- [ ] Cloudflare plan confirmed; Free-plan D1 query-limit exposure
      assessed in writing if applicable.
- [ ] Cron confirmed firing in production (next-day scheduled snapshot
      observed; read-back at deploy already verified historically).

### P1 — before scale / staff expansion / integration promises
- [ ] Scale Stage 0 (events/audit/ledger SQL-slice, retention + dedup
      index use, stock-balances, indexed COD-expiry); re-benchmarked.
- [ ] Stage 1 order-level APIs live before ~2,000 orders (wall ≈2,163);
      design acceptance numbers met at 10k synthetic.
- [ ] Volume-realistic Worker-bound restore (~0.8 MB padded) timed.
- [ ] Auth hardening decision (PBKDF2, MFA/idle, forced change) or
      accepted-risk record.
- [ ] Assignment/My Queue UI + COD confirmation desk, or documented
      staffed manual discipline.
- [ ] Product SEO pre-render + catalogue payload split before SEO claims.
- [ ] Integrations one at a time (payment → courier → WhatsApp; each
      webhook/outbox + sandbox→live + reconciliation; never fake-live).
- [ ] Cloudflare connector doc filled from proven staging operations.
- [ ] Skills/governance gaps closed by pilot proof, not inventory.

## 6. Deploy + rollback plan (STOP before deployment — not executed)

**Pre-deploy:** founder haan naming this exact delta (hashes §1);
this checker PASS is the fresh-checker evidence for the local delta
(execution-risk notice at deploy time = stop, never bypass); owner
snapshot + offsite export + sha256 verify; harness/core/deploy green
on repeated runs (338/0 ×2, 109/109, 3/3 recorded §1 — re-run if tree
hashes change); current health/config noted; rollback target named
(previous Pages deployment + previous Worker version) before starting;
single deployer, one bunch.

**Deploy order:** backend via `backend/deploy_backend.py` (`--dry-run`
first; never raw `wrangler deploy` of `worker.js` — core marker
un-injected), then Pages, or as the delta requires. Changes are
additive (no migration for C; no schema change at all in this delta),
so Worker and Pages can roll back independently. Any step failure =
stop, report exact error, no retry loops. No env change in this
deploy: `ALERT_WEBHOOK_URL`/Turnstile vars stay unset, so health must
still report `not_connected` for both after deploy — a flip to
`connected` without founder keys is an incident, not a success.
Turnstile keys, if ever set later, follow site-key → verify
`partially_configured` → secret → verify `connected`.

**Post-deploy verify (read-only, no live test orders):** health 200
`ok/db` + integration statuses unchanged; config matches health;
home/admin 200; unauthenticated state/copilot 401; catalogue count
154; owner login/load own-eyes laptop + phone; manager unchanged
save-back on a real session (finding H production proof); snapshot
list; next-day scheduled snapshot. Record deployment id + commit +
smoke in release evidence same turn.

**Rollback:** Pages → previous deployment; Worker → dashboard
Deployments rollback or redeploy previous known-good via
`deploy_backend.py`; re-check bindings/cron/vars after (Turnstile and
`ALERT_WEBHOOK_URL` preserved across deploys per runbook). Schema DDL
is additive `IF NOT EXISTS`; no down-migration needed for this delta
(v2 dedup keys in `dedup_key` are inert to old code except the unique
index, which old code already respected; verified backupLog entries
are ordinary records old code preserves append-only). Data rollback =
snapshot restore with its named limits (events not rolled back;
users/sessions/snapshots not in snapshot; post-snapshot records
reconciled manually). Never edit history to "fix" data.

## 7. Blocked / founder list (consolidated)

1. **Deploy haan** for this exact B/C/D/E/H delta (or explicit hold).
2. **Manager policy:** should manager see finance/PII? (Default: no.)
3. **Turnstile vs risk acceptance:** sitekey/secret + hostname(s) +
   action decision, or sign COD draft with kill-switch + connect-by.
4. **Monitoring receiver:** tool/account + alert recipients
   (`ALERT_WEBHOOK_URL` value via approved secret route, never chat).
5. **Offsite backup:** cadence (daily vs weekly = RPO), copy location,
   passphrase holder(s), human-drill date/operator/observer.
6. **Client approach:** timing, pricing/terms, measurements, delivery
   policy, support email, GSTIN/legal entity, Rhea stock, 21 photos,
   credit-validity + exchange wording.
7. **Pilot scope:** catalogue/volume cap (wall ≈2,163 in view), staff
   logins/roles, success criteria, promotion limits.
8. **Cloudflare plan** confirmation; spend approval if paid plan needed
   (none assumed).
9. **Master spec:** supply original `.docx` if traceability required
   (not accessible here; no access claimed).
10. **Repo privacy:** make audit pack private after external audit.
11. **Real-iPhone check** scheduling; design pick if still open.

## Coverage statement

Covered: six named source reports read in full; final-tree code
inspection of B/C/D/E/H anchors; harness ×2 + core + deploy + CSS
re-runs with exact counts; 11 own adversarial probes; secrets scan of
the six changed files. NOT covered: live deployment/site/D1, real
alert receiver, live Turnstile, real devices, Cloudflare account/plan,
client/founder interviews, legal review, pen test, gate re-scoring.
Nothing deployed, pushed, or messaged; no app code modified.
