# Vaanijyam P0 Lane B — Live Staging D1 Atomicity + Worker-Bound Restore (2026-12-10)

## Verdict
**P0-3 PASS on real D1. P0-4 PASS at staging-Worker layer with simulated
offsite copy.** 21/21 checks in the final run. Synthetic data only
(`syn-*` ids, 900000xxxx phones, `owner@staging.invalid`, in-memory
passwords/tokens, never printed or stored). Production was never written:
`vaanijyam-db` / `vaanijyam-api` were list-read only, present before and
after; post-cleanup D1 list = [`vaanijyam-db`] only, no staging Workers
remain. No prod deploy, no repo push.

Final-run staging resources (all deleted, verified by re-listing):
D1 `vaanijyam-staging-p0b-5b58b9`, Workers
`vaanijyam-atomic-staging-p0b-5b58b9` (batch-pattern harness) and
`vaanijyam-api-staging-p0b-5b58b9` (real `worker.js` + injected
`core.js`, same bundle recipe as `backend/deploy_backend.py`).
Access: `custom.cloudflare` surrogate via
`~/workspace/.venv-cf/bin/python` (token never read/printed). The
connector doc is still the unfilled template (see STAGING_RESTORE report).

## P0-3 — Live D1 atomicity (same batch pattern as `saveStateAtomic`)
A staging-only harness Worker executed the identical statement sequence
as `worker.js saveStateAtomic`: `cas_guard` CAS-version + write-lock
fencing guard first, collection upserts (products/customers/orders),
`stateVersion` bump, meta writes incl. `lastSaveNonce`, `DELETE FROM
cas_guard` last — all in ONE `db.batch()`. Seeded state: version 5,
`lastSaveNonce=nonce-old`, product `syn-atomic-p1` = "Synthetic Atomic OLD".
Failure injection = duplicate-PK insert mid-batch (after product +
customer upserts, before order upsert + version/nonce writes).
Reconcile = worker.js logic: read `lastSaveNonce`/`stateVersion` after
the batch error (nonce present = committed, absent = rollback), plus
independent REST read-back of rows/version/nonce/guard.

| Step | Result |
|---|---|
| Mid-batch duplicate-PK failure | 500 `UNIQUE constraint failed: products.id`; reconcile: `committed=false`, nonce=`nonce-old`, version=5 |
| Rollback read-back | product still OLD, customer absent, order absent, version 5, nonce-old, cas_guard empty — **no partial writes** |
| Retry same batch (no failure stmt) | 200, 10 statements; product NEW + customer + order + version 5→6 + `nonce-new` all present together |
| Stale-version batch (expected 5, actual 6) | 500 `CHECK constraint failed: x=1` (cas_guard); nonce/version unchanged |
| Wrong lock-token batch | 500 `CHECK constraint failed: x=1` (fencing); nonce/version unchanged |

This proves on real D1 (not SQLite stand-in): batch atomicity,
mid-batch rollback, retry-after-rollback, CAS guard, lock fencing, and
version/nonce reconcile distinguishing rollback from commit.

## P0-4 — Backup/DR: Worker-bound restore + offsite retrieval
Real Worker bound to the staging D1. `meta.seeded` was pre-set to a
synthetic marker so `ensureSeed` never fetched the real catalogue
(synthetic-only constraint; in a real total-loss restore the seed content
is overwritten by the restore PUT except server-owned `events`).

Flow, all timed: owner setup → GET state (version 6, atomic rows) →
PUT synthetic state (2 products, 2 customers, 2 orders totalling ₹2,500,
1 collected COD payment, 1 shipment, 1 ledger entry, 1 lead) → version 7
→ `POST /api/admin/snapshot` (id `SNAP-6c654fc45932fd0695f2618a`,
2,571 bytes, sha256 `bba19a67…ed5fef`) → `GET
/api/admin/snapshot/<id>/export`, sha256 verified against snapshot record
and `X-Snapshot-Sha256` header → encrypted offsite copy
(`openssl enc -aes-256-cbc -pbkdf2`, passphrase in-memory only),
plaintext deleted → **simulated total loss** (staging-only wipe:
collections, users, sessions, snapshots, settings, events; version reset
to 1 = fresh-DB equivalent) → owner **re-setup** (users/sessions are not
in snapshots — proven necessary and sufficient) → GET fresh state
(version 1, empty) → offsite retrieve + decrypt + sha256 re-verify →
`PUT /api/admin/state` with snapshot state → GET verify: counts
products 2 / customers 2 / orders 2 / payments 1 / ledger 1 / leads 1 /
shipments 1, audit = snapshot audit + 1 server `state_saved` entry,
order total ₹2,500 exact → fresh post-restore snapshot created.

**Machine RTO (wipe-complete → verified restore, incl. owner re-setup,
decrypt, PUT, verify GET): 17.83 s** at this small synthetic volume.
Not included: human retrieval of the offsite copy from owner storage
(simulated locally — still untested with the founder-held copy), Worker
redeploy/rebind if the Worker is also lost (measured separately:
upload 1.72 s + route propagation poll 8.37 s), and volume scaling
(snapshot here 2.6 KB vs ~0.78 MB real state; DB-layer volume was
covered by the Lane D drill, 35.76 s fresh-DB RTO at 1,595 rows).
Known restore limits unchanged: `events` not rolled back,
users/sessions/snapshots not in snapshot, post-snapshot records absent.
RPO unchanged: age of last offsite export (runbook weekly minimum ⇒
worst case ~7 days until cadence is decided/run daily).

## Timings (final run, seconds; includes CF API/edge latency + retries)
preflight list 3.57 · create staging D1 1.01 · schema one call (45
tables) 0.92 · seed 0.73 · deploy atomic harness 1.76 · propagation
poll 0.63 · P0-3 midfail 0.87 / verify 1.07 / retry 0.42 / verify 0.75 /
stale-CAS 0.71 / wrong-lock 0.59 · clear seeded lock 0.87 · deploy real
Worker 1.72 · propagation poll 8.37 · owner setup 1.95 (incl. one
connection-reset + login reconcile) · GET state 8.30 (edge retries) ·
PUT state 2.10 · snapshot 4.77 · export+verify+encrypt 2.26 · wipe 1.09
· owner re-setup 2.93 · GET fresh 3.17 · retrieve+decrypt+verify 0.01 ·
restore PUT 5.09 · verify GET 2.73 · post-restore snapshot 3.89 ·
cleanup deletes 0.58 / 0.65 / 0.85.

## Incidents during this drill (owned, all staging-only, cleanup verified each time)
Several attempts preceded the final run; every attempt deleted its
staging Worker(s)/D1 in `finally` and re-listed prod-only D1. Causes:
(1) connection resets to workers.dev during route propagation — fixed
with poll/retry only where safe (GETs, CF 1042 = request never reached
Worker, CAS-guarded retries, setup→login reconcile);
(2) seeded `writeLock` row blocked the real Worker's `withWriteLock`
(409 busy) — harness fences but does not release; row cleared before
P0-4 (prod holders release in `finally`, so this is drill-only);
(3) synthetic delivered order initially lacked a shipment record —
422 from `validateState`, correctly rejected, fixture fixed;
(4) reusing identical staging names across rapid delete/recreate served
stale edges (CF 1042/1104, once bound to the deleted D1) — final run
used unique suffixed names. Lesson: unique staging names + propagation
polling are mandatory for staging Worker drills.

## Remaining blockers / next steps
1. Human offsite leg untested: founder-held encrypted copy retrieval +
   decrypt timing, and offsite cadence decision (= RPO). Needs founder.
2. Volume-realistic Worker-bound restore (real-size state) not run;
   DB-layer volume proven in STAGING_RESTORE_2026-12-10.md. Optional
   follow-up with padded synthetic state (~0.8 MB).
3. Cloudflare connector doc still template; proven operations are in
   this report + STAGING_RESTORE_2026-12-10.md.
