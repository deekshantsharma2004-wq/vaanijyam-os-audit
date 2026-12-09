# Vaanijyam — Staging D1 Restore Drill (Lane D, 2026-12-10)

## Verdict
**Real-D1 restore path PROVEN at the database layer, synthetic data only.**
A separate staging D1 was created, schema applied, synthetic snapshot-copy
loaded, wiped (simulated loss), restored, reconciled exactly, and deleted.
Production `vaanijyam-db` was never written to (list-read only, verified
present before and after; it is the only D1 remaining after cleanup).
**Not proven:** Worker-bound restore (`PUT /api/admin/state` against a staging
Worker), offsite-copy retrieval/decrypt, owner re-setup, human procedure time.
Do not quote a client RTO until those are timed.

## Access / feasibility findings
- Custom connector doc `~/workspace/custom-connectors/custom.cloudflare/CONNECTOR.md`
  is still the unfilled template (placeholders, no operations documented).
  Working route is the surrogate credential used by
  `backend/deploy_backend.py` / `bin/cf_pages_deploy.py`
  (`add_surrogate_to_request`, host `api.cloudflare.com`); token never read.
- Read-only probe: 1 account, 1 D1 (`vaanijyam-db`, created 2026-12-09,
  ~2.9 MB file size in listing). Token has D1 create/query/delete rights
  (proven by this drill), so a separate staging DB is feasible without
  founder integration steps.
- **D1 REST limit proven the hard way:** bound-parameter bulk insert fails
  `HTTP 400, code 7500, "too many SQL variables"` (100-variable cap).
  Bulk restore via REST must use literal-SQL chunks (this drill: <60 KB
  statements, quotes escaped) or a Worker/`wrangler d1 import` route.
- **Schema apply:** one multi-statement query call = **1.51 s** for all
  60 statements / 45 tables. The per-statement loop in `deploy_backend.py`
  measured **49–54 s** for the same schema (two aborted attempts, see below).
  Recommendation: switch `apply_schema` to a single multi-statement call.
- Per-API-call latency via this route is ~0.85–1 s and dominates every phase;
  machine time here is mostly call count, not data volume.

## Drill executed (final run)
Staging DB `vaanijyam-staging-restore-20261210` (created, then deleted;
post-cleanup D1 list = [`vaanijyam-db`] only). Guards: abort if staging name
pre-existed, no retries, cleanup in `finally`, synthetic data only
(900000xxxx phones, `syn-*` ids, ~300-char padding per record to approximate
the ~0.78 MB state size from the Lane B isolated drill).

Dataset: 1,595 rows — products 154, variants 857, customers 50, orders 100,
order_items 150, finance_entries 100, stock_ledger 154, leads 30 — plus a
`snapshots` row with sha256 of the snapshot payload.

| Phase | Measured |
|---|---|
| Create staging D1 | 1.36 s |
| Apply schema.sql (1 call, 45 tables) | 1.51 s |
| Initial synthetic load + snapshot row | 16.25 s |
| Simulated loss (wipe 8 tables, staging only) | 6.83 s |
| **Restore insert (snapshot-copy)** | **15.05 s** |
| Reconcile (counts, totals, orphans, id-hash, snapshot sha) | 17.83 s |
| **Fresh-DB RTO (create+schema+restore+reconcile)** | **35.76 s** |
| Cleanup delete | 0.93 s |

Reconciliation, pre-loss and post-restore identical: per-table counts exact,
orders total = finance total = 249,500, 0 orphan orders (customer join),
SHA-256 of all 1,595 `table:id` pairs identical before/after, snapshot
sha256 verified in-DB. Total API calls: 88, no rate-limit/429 encountered.

## Honest RPO / RTO statement
- **RTO (database layer, this volume): ~36 s machine time** on real D1.
  End-to-end RTO will be dominated by unmeasured human steps: retrieving and
  decrypting the offsite copy, owner re-setup + staff re-create (users/
  sessions are not in snapshots — Lane B finding), Worker rebind/redeploy to
  the new DB, and verification. Quote "under an hour, procedure-dependent"
  internally only; nothing client-facing yet.
- **RPO:** in-D1 snapshots are daily at best (hourly cron, >24 h gate) and
  **do not survive total D1/account loss**. For that case RPO = age of the
  last offsite export; runbook procedure is weekly minimum, so worst-case
  RPO today is **up to ~7 days** unless the offsite routine is actually run
  daily. This is the biggest remaining backup gap, not restore speed.
- Restore limits from Lane B still apply: analytics `events` not restored,
  login users/sessions/snapshots table not in snapshot, post-snapshot
  records absent.

## Incidents during this drill (owned)
- First script version used 40-row bound-parameter batches → D1 100-variable
  cap error after schema apply; staging DB was auto-deleted by the cleanup
  guard. A shell fallback (`|| python3 ...`) then re-ran the whole script
  once, creating and deleting a second staging DB with the same failure.
  Both cleanups verified (only `vaanijyam-db` remained each time); production
  untouched. Lesson: no `||` fallback around non-idempotent drills.

## Remaining / next steps
1. Staging-Worker drill: deploy `vaanijyam-api-staging` bound to a staging
   D1, owner setup, `PUT /api/admin/state` from a synthetic snapshot, verify,
   delete both. This closes the last unverified restore leg.
2. Time the offsite-copy retrieval + decrypt step (founder-held copy).
3. Decide offsite cadence (daily vs weekly) — that decision *is* the RPO.
4. Fill in the Cloudflare connector doc (still template) with the proven
   operations and the 100-variable / multi-statement findings above.
5. Optional: single-call schema in `deploy_backend.py` (saves ~50 s/deploy).
