# Vaanijyam — Workspace Scale Benchmark (Lane C, read-only)

Date: 2026-12-10 (IST) · Scope: `backend/worker.js` `loadState` / `saveStateAtomic`,
`backend/schema.sql` JSON-record tables, `backend/local_harness.mjs` mock-D1 pattern.
Benchmark ran **only in /tmp** (`/tmp/vaanijyam-bench/bench.mjs`) against synthetic data.
No production data, no prod edits, no deploy. **Local numbers only — this report makes
no claim about Cloudflare D1 / Workers capacity, latency, or limits.** D1 network
round-trips, Worker CPU/memory limits, and browser rendering on a phone are all
outside what was measured and would need a staging test to establish.

## Verdict (one paragraph)

The workspace is a **full-state sync system**: admin GET loads every row of every
collection, admin PUT re-uploads the (partially capped) state, and every save diffs
every record in scope by `JSON.stringify`, even though the actual D1 batch for a
no-op save is only **8 statements**. That design is already near its hard wall at
**1,000 orders** (admin GET payload **4.71 MB**, PUT **4.71 MB** against a 6 MB cap,
full state **7.76 MB**), and under the stated assumptions admin saves **hard-fail
with 413 at ≈2,163 orders** (measured: PUT 200 at 2,000 orders / 5.56 MB, PUT 413 at
2,200 orders / 6.10 MB). At 10k/50k orders the admin payload is 27.3 MB / 136.5 MB,
a single new COD order takes ~1.17 s / ~6.4–7.1 s locally because it loads and diffs
all orders/customers/ledger/audit, and all writes serialize behind one global lock.
Pagination exists only for audit/ledger/events history — and that path works well
(500-record page ≈3–5 ms at every scale). The fix is domain-level writes + paginated
reads (plan in §7), and it must land **before ~2,000 orders**, not at 10k.

---

## 1. Method

- Real code under test: `worker.js` with `copy/admin/core.js` injected at the
  `/*__CORE_JS__*/` marker (same as `local_harness.mjs`), seeded from the real
  catalogue (`copy/data/products.json`, 154 products / 857 variants), mock D1 over
  `node:sqlite` in-memory, schema from `backend/schema.sql`. Node v24.22.1, shared
  VM (4 vCPU visible, other lanes running — durations are indicative, bytes/counts
  are deterministic).
- Note: `worker.js` was edited by a parallel lane during the run (2,125 → 2,233
  lines; current sha256 `248829cd…`). The benchmark bundle was read once at process
  start; afterwards I verified the scale-relevant logic is unchanged in the current
  file (`loadState` :229, `diffStatements` :283, `saveStateAtomic` :307,
  `SYNC_CAPS` :1711, 6 MB PUT cap :1892 — same constants and structure).
- Synthetic operational data was injected directly into the SQLite tables as
  JSON `data` rows (+ extracted columns + derived `order_items`/`messages` rows,
  exactly as `saveStateAtomic` maintains them), cloned from the seeded demo record
  shapes, normalized to a coherent delivered-order lifecycle so
  `Core.validateState` passes (unique ids/phones, payments reconciling to orders,
  shipments per delivered order, reservation+sale ledger pairs, credits linked to
  returns). Demo operational rows were wiped first; products/variants/settings/
  automations/templates and opening `receiving` ledger rows were kept.
- Each route was measured end-to-end through `worker.fetch` (server serialize
  included, client `JSON.parse` timed separately where shown). Reps: GET ×5,
  others ×3 (×2–3 at 50k). Query/row/batch counts come from instrumenting the mock
  D1 (`prepare`/`all`/`first`/`run`/`batch`).
- The first 50k attempt **OOM-killed Node at its default ~2 GB heap** (harness +
  worker in one process, retaining parsed GET bodies). After stripping retained
  bodies in the harness and raising the heap to 4 GB, 50k completed. Treat the OOM
  as evidence of memory scaling in-process, not as a Worker limit measurement.

### Assumptions — records per 1 order ("order-equivalent")

| Collection | per order | | Collection | per order |
|---|---:|---|---|---:|
| orders | 1.0 | | ledger | 2.0 (+154 receiving) |
| customers | 0.7 | | audit | 5.0 |
| leads | 0.5 | | events | 20.0 |
| chats | 0.25 | | tasks / reviews / feedback | 0.2 / 0.3 / 0.2 |
| returns / credits | 0.06 / 0.03 | | issues / customerNotes | 0.15 / 0.25 |
| payments / expenses | 1.0 / 0.05 | | automationRuns / waitlist | 0.3 / 0.1 |
| shipments | 1.0 | | products | fixed 154 |

Grounding: seed demo lifecycle has audit ≈5.7/order, operational ledger ≈1.85/order,
customers ≈0.65/order, items ≈1.03/order — close to the above. Events are the big
unknown (seed demo has ≈68/order; base case uses 20 — sensitivity in §6). Order
records include website delivery fields (name/phone/address/city/pin) on top of the
seed shape: measured avg order JSON **1,119–1,135 B**. Other measured averages:
customer ≈280 B, lead ≈754 B, shipment ≈303 B, payment ≈165 B, ledger ≈168 B,
audit ≈169 B, event ≈182 B, chat ≈309 B.

Resulting dataset sizes:

| Scale | Total rows (all tables) | Σ `data` JSON | SQLite DB size* | Full state JSON | Full/order |
|---|---:|---:|---:|---:|---:|
| 1k orders | 36,654 | 8.05 MB | 14.7 MB | 7.76 MB | 7,757 B |
| 10k orders | 347,948 | 77.83 MB | 138.8 MB | 75.70 MB | 7,570 B |
| 50k orders | 1,731,474 | 388.92 MB | 692.9 MB | 378.67 MB | 7,573 B |

\* In-memory SQLite `page_count × page_size` after injection, before the snapshot
measure; ≈1.78–1.82× the JSON bytes (extracted columns, indexes, derived
`order_items`/`variants`/`messages` duplicate JSON, page overhead). MB = 10⁶ bytes
throughout (the code's caps are decimal).

---

## 2. Measured results

Durations = median (min–max) local ms. "Rows returned" = rows materialized from
SQLite into JS by that request. Query count is **flat** with scale — rows/bytes are
what grow.

### 2.1 Admin state GET / PUT (the sync path)

| Measure | 1k orders | 10k orders | 50k orders |
|---|---:|---:|---:|
| GET status / payload | 200 / **4,705,923 B** | 200 / **27,343,690 B** | 200 / **136,464,867 B** |
| GET duration | 214 (210–230) | 3,141 (3,003–3,273) | 19,428 (18,801–21,444) |
| GET client JSON.parse | 24 | 267 | not parsed in harness |
| GET queries / rows returned | 37 / 34,301 | 37 / 332,111 | 37 / 1,655,711 |
| Caps after shrink loop | ev 5000, aud 3000, led 8000 | **100 / 100 / 100** | **100 / 100 / 100** |
| PUT request body (capped state) | 4,705,636 B | 27,343,365 B | 136,464,538 B |
| PUT client serialize (JSON.stringify) | 80 ms | 276 ms | 1,262 ms |
| PUT status / duration | **200** / 433 (357–461) | **413** / 211† | **413** / 12–23† |
| PUT queries / rows / batch statements | 41 / 34,302 / **8** | 3 / 0 / 0 | 3 / 0 / 0 |

† 413 path only: body rejected by the 6 MB cap before load/diff (at 50k a 6.1 MB
dummy body was sent to avoid building a 136 MB body in-process; the real capped
payload size is measured from GET). A no-op PUT at 1k diffs ~34k current records +
~17k incoming capped records (audit/ledger/events reconstructed to full server-side)
plus derived variants/order_items/messages, runs `validateState` over the whole
state, and `JSON.stringify`s every collection twice for the changed-collection
check — to write **8 statements** (CAS guard, 1 audit append, version bump, 4 meta,
guard delete). Save cost is O(state), not O(change).

**Brick threshold (measured):** 1,800 orders → GET 5,012,424 B, PUT 200;
2,000 → 5,556,756 B, PUT 200 (785 ms); 2,200 → 6,100,350 B, PUT **413**.
Interpolated hard wall ≈ **2,163 orders** under base assumptions. Note the
non-monotonic approach: at 1k the payload is already 4.71 MB because caps haven't
shrunk yet (budget 5 MB); past ~1.1k orders the shrink loop cuts
events/audit/ledger slices by 4× steps down to 100 each, buying headroom that the
**uncapped** collections (≈2,718 B/order: orders, customers, leads, payments,
shipments, chats, …) then consume until 6 MB. Once caps hit the 100 floor, nothing
else gives — every new order adds ~2.7 KB to every admin load **and** save forever.

### 2.2 Storefront / write paths

| Measure | 1k | 10k | 50k | Queries / rows @50k | Batch stmts |
|---|---:|---:|---:|---|---:|
| New COD order POST | 93 (85–97) ms | 1,174 (994–1,281) ms | 6,395–7,109 ms | 18 q / 436,169 rows | 13 |
| Events POST (batch of 50) | 5.5 ms | 49.9 ms | 198–239 ms | 15 q / 100,154 rows | 50 |
| Catalogue GET | 9.6 ms | 42.9 ms | 204–234 ms | 6 q / 101,164 rows | 0 |
| History GET (audit, limit 500, owner) | 5.0 ms | 3.2 ms | 3.8–4.5 ms | 5 q / 500 rows | 0 |
| Monitoring GET | 134 ms | 1,880 ms | 12,016–12,210 ms | 39 q / 1,655,711 rows | 0 |
| Snapshot POST (1 rep) | 158 ms | 2,901 ms | 15,879 ms | 42 q / 1,655,711 rows | 0 |
| Snapshot size (one JSON row) | 7.76 MB | 75.70 MB | 378.67 MB | — | — |

Why these grow:
- **Order POST** partial-loads products+ledger+customers+orders+audit — *all rows
  of each* (no `WHERE`/`LIMIT`), clones the slice, then `saveStateAtomic` diffs all
  of them plus derived `order_items` rebuilt from **all** orders. 13 statements
  written; 436k rows read at 50k. It also scans all `status='new'` orders
  (`expiredCodExists`) parsing each JSON.
- **Events POST** (50 events) reads all product ids, all website order ids, and
  **parses every purchase event ever recorded** to dedupe — rows returned
  2,154 / 20,154 / 100,154. It runs under the global write lock despite only
  appending.
- **Catalogue GET** loads products + the entire ledger and replays balances
  (`ledgerBalances`) on every request (plus the expired-COD scan). Response is a
  constant 84,926 B; cost is all in the ledger replay (101k rows at 50k).
- **Monitoring / snapshot / copilot / export / reset** full-load state
  (1.66M rows at 50k). Monitoring's own thresholds (warn 4 MB, critical 5.5 MB
  full-state) are already exceeded at 1k orders (7.76 MB); under base assumptions
  they trip at ≈530 / ≈730 orders. Snapshots keep the last 10 full-state JSON
  rows: 77.6 MB / 757 MB / **3.79 GB** of snapshot table at 1k/10k/50k if daily
  snapshots keep succeeding.
- **History pagination is the one healthy path**: limit ≤500 + offset over
  audit/ledger/events, ~84 KB and ~3–5 ms at every scale (owner). Caveat from code
  inspection (not measured): for non-owner roles the same endpoint full-loads state
  to collect PII strings for scrubbing (`worker.js:1843`), negating the pagination.

### 2.3 Concurrency ceiling (local, derived)

All writes serialize on one global lock (`withWriteLock`, 30 s lease, 8 s wait
deadline, 60 ms poll): admin PUT, order, lead, events, snapshot, export, reset,
COD sweep. Local lock-hold ≈ request duration, so serialized ceilings are roughly:
new order ~10.7/s @1k, **~0.85/s @10k, ~0.15/s @50k**; one admin PUT at 1k (~433 ms)
blocks ~4–5 order placements. At 10k, a queue of ~7 orders exceeds the 8 s wait
deadline → `409 Workspace is busy`. These are local-mock ceilings; D1 latency will
move them, the serialization itself will not change.

---

## 3. Caps & pagination inventory (present today)

| Mechanism | Where | Effect / gap |
|---|---|---|
| Sync caps events 5000 / audit 3000 / ledger 8000, 5 MB budget, shrink ÷4 to min 100 | `capStateForSync` :1711 | Only these 3 collections capped. Orders/customers/leads/payments/shipments/chats/tasks/reviews/etc. **uncapped** in GET and PUT — they set the 2.16k brick. Shrink loop also `JSON.stringify`s the whole capped state per iteration (~4× at 10k/50k). |
| PUT body cap 6,000,000 B → 413 | :1892 | Hard wall; no partial-save fallback. GET has no cap (returns 136 MB at 50k). |
| History pagination limit ≤500, offset | :1823 | audit/ledger/events only; offset-based (deep pages scan); non-owner path full-loads for PII scrub. No list pagination for orders/customers/leads/payments/shipments. |
| Events ingest slice 50/req + rate limits | `handleEvents` :1062 | Ingest bounded; **no retention/pruning** for events/audit/ledger (retention cleanup covers only rate_limits/login_attempts/sessions/idempotency_keys). Events are 46–48% of full-state bytes and grow forever. |
| Snapshots keep 10 | :504 | Each is one full-state JSON row (378.67 MB at 50k). |
| Monitoring payload thresholds 4 MB / 5.5 MB | :521 | Alerting exists; already critical at 1k under base assumptions. |
| Partial `loadState(db, only)` | :229 | Order/lead/catalogue/sweep load subsets — but **all rows** of each subset, serially (29 collections + finance + audit + settings + meta = 33 queries for full load; `loadCollection` has no `LIMIT` and no `ORDER BY` except audit). |
| Diff-to-batch save | `diffStatements` :283 | Only changed records become statements (good), but diffing stringifies every current+incoming record in scope and rebuilds derived variants/order_items/messages from full parents. Audit ids are positional (`AUD-(i+1)`) reassigned each save. |
| Extracted columns + indexes | `schema.sql` | orders(status/customer/status+channel), ledger(product,size), events(type,date/session), leads(source,status), customers(phone), audit(seq). Missing for domain queries: orders(created_at), order_items(order_id), shipments(order_id), finance_entries(order_id), messages(conversation_id), returns/credits FKs. Derived tables are written but never read by `loadState`. |

Other scale-relevant observations from code (not separately measured):
`reconstructAppendOnly` assumes ledger/audit list order equals insertion order, but
`loadCollection` issues no `ORDER BY` for ledger — order is whatever SQLite's plan
returns. `expiredCodExists` parses every `status='new'` order JSON on catalogue,
admin GET, order POST, and cron. Copilot full-loads state per question.
Side observation while synthesizing valid data: `validateState` requires shipment
AWB to be `DEMO-`-prefixed — a real courier AWB would fail admin PUT validation
(flagging only; outside this lane's scope to fix).

---

## 4. What breaks first (in order)

1. **~530–730 orders:** monitoring full-state payload warn/critical (base assumptions).
2. **~1k orders:** admin GET/PUT ≈4.7 MB; PUT ~0.43 s local; phone admin load/parse
   of 4.7 MB JSON (browser cost unmeasured here).
3. **≈2,163 orders:** admin PUT **413 — admin saves bricked** (measured 200 @2,000,
   413 @2,200). Storefront orders/leads/events still work (partial loads), so the
   shop sells but the admin cannot save. This is the deadline that matters.
4. **10k orders:** GET 27.3 MB / 3.1 s local; order POST 1.17 s under global lock
   (~0.85 orders/s ceiling, 409s under small queues); snapshot row 75.7 MB.
5. **50k orders:** GET 136.5 MB / ~19.4 s; order POST ~6.4–7.1 s; monitoring ~12 s;
   snapshot 15.9 s / 378.7 MB per row; local Node OOM at 2 GB heap in-process.

## 5. Sensitivity (analytic, from measured record sizes)

- **Events/order** moves full-state size, not the PUT brick (events are capped to
  100 in sync): full bytes/order ≈4.80 KB @5 events, **7.57 KB @20**, ≈16.1 KB @68
  (seed-demo ratio). At 10k orders that's a 48 / 76 / 161 MB full load for
  monitoring/snapshot/copilot/export — and events retention (or excluding events
  from full loads) is the single biggest lever: events are ~48% of full bytes.
- **Leads** are the second lever on the brick: 0.5 leads/order × 754 B = 377 B of
  the 2,718 B/order uncapped payload. Halving leads/order moves the brick from
  ~2,163 to ~2,330 orders; excluding leads/chats/reviews/tasks/etc. from sync
  entirely (paginated reads instead) moves it much further.
- Leaner orders (shorter timeline, no delivery fields, ~910 B seed shape) move the
  brick up by roughly 150–200 orders. No plausible record-size tweak changes the
  order of magnitude: the wall is ~2–2.5k orders, not 10k.

## 6. Coverage / not covered

Covered: payload bytes, load/save durations, query/row/statement counts, caps,
pagination presence, threshold scan, at 1k/10k/50k + 1.8k/2k/2.2k, local mock.
Not covered: real D1 latency/throughput/limits, Worker CPU/memory ceilings,
network transfer, admin UI render/state cost on iPhone Safari, concurrent-user
behavior beyond the lock arithmetic, lead POST / copilot / export durations
(same full/partial-load pattern; code-inspected only), non-owner history cost.

---

## 7. Domain-write migration plan (with thresholds)

Principle: keep the JSON `data` row as the record body initially (extracted columns
already exist) — change **access patterns**, not storage format, first. Every phase
ships behind the existing atomic-batch + CAS discipline, with the full-state PUT
kept as fallback until the phase's acceptance checks pass.

### Phase 0 — stop the bleeding (do now; trigger already met at ~1k orders / payload >3.5 MB)
- Exclude `events` from admin GET/PUT/monitoring loads: GET slice via SQL
  `ORDER BY rowid DESC LIMIT cap`, PUT already discards incoming events — stop
  loading/diffing them. (~48% of full-load bytes gone.)
- Same SQL-slice loading for audit/ledger in admin GET instead of load-all-then-cap.
- Events retention: daily rollup table + delete raw events older than 90 days
  (owner decision on window); add `order_id` extracted column + unique index for
  purchase dedupe, drop the parse-all-purchases scan; take events POST **off** the
  global write lock (append-only insert + seq via atomic counter row).
- Catalogue: materialized `stock_balances(product_id,size,on_hand,reserved,quarantine)`
  maintained in the same batch as ledger writes; catalogue reads balances, not the
  ledger. Backfill by one ledger replay; verify against `ledgerBalances`.
- `expiredCodExists`: indexed query on extracted columns
  (`status='new' AND payment_method='COD'`) + `reservation_expires_at` column.
- Acceptance: admin GET rows returned drops by events+audit+ledger excess; catalogue
  rows ≈ variants; harness + existing tests green; payload/latency re-benchmarked.

### Phase 1 — domain write endpoints for hot paths (start by 1,500 orders or capped payload >4.5 MB; must finish before ~2,000)
- `POST /api/admin/orders/:id/transition`, `…/payments`, `…/shipment`,
  `POST /api/admin/stock/adjust`, `PATCH /api/admin/leads/:id`, tasks/issues —
  each loads **one aggregate by id** (+ indexed related rows), runs the core
  transition on that slice, writes changed rows + audit append + derived rows in
  one batch. Per-record optimistic concurrency (`updated_at`/hash CAS in the batch
  guard), idempotency keys as today.
- Order placement: customer lookup by phone index, product/size rows by id,
  balances table for stock check — no orders/customers/ledger/audit full loads.
  Target: <50 rows read, <20 statements, no global lock (per-aggregate CAS;
  keep a narrow lock only where a true invariant spans aggregates).
- Admin UI: order actions call domain endpoints; full-state PUT remains for
  catalogue/settings/config edits only, with a collection allowlist.
- Acceptance: order POST and order transition p50 <100 ms local at 10k synthetic;
  statement/row counts flat vs scale; chaos tests (concurrent transition, replay)
  pass; PUT payload no longer grows with orders for daily operations.

### Phase 2 — paginated admin reads (before admin lists feel slow; by ~5k orders)
- `GET /api/admin/bootstrap` (settings, products, staff, templates, counts) +
  cursor-paginated lists (`/orders`, `/customers`, `/leads`, `/payments`,
  `/shipments`) with status/search filters on extracted columns; detail endpoints
  by id. Cursor = `(created_at, id)`; add missing indexes (§3).
- Dashboard aggregates via SQL `COUNT/SUM` on extracted columns; analytics from
  rollups, not event scans. Copilot answers from aggregate queries / bounded slices.
- Non-owner history PII scrub without full load (scrub patterns + targeted lookups).
- Acceptance: admin first load <500 KB at 50k synthetic; list page <100 KB;
  no endpoint returns >1 MB except explicit export.

### Phase 3 — retire full-state sync (by ~10k orders or when Phase 1/2 cover all daily ops)
- PUT becomes config/catalogue-only (≤1 MB cap) or is removed; per-collection
  versioning replaces the single workspace version; audit/ledger/events are
  append-only cursor feeds, never in a sync payload.
- Snapshots: replace 10× full-JSON rows with DB-level backup/export (streamed
  NDJSON to object storage) once full state >25 MB (~3.3k orders); keep sha256
  manifest + restore drill.
- Optional later normalization of hot fields (order totals/status/dates already
  extracted; items/messages already derived tables — promote them to source of
  truth only if reporting needs it).
- Acceptance: no request loads >5k rows; restore drill from export passes;
  re-run this benchmark at 10k/50k and publish deltas.

### Threshold summary
| Trigger | Action |
|---|---|
| Payload >3.5 MB or >1,000 orders or events >50k | Phase 0 (already due) |
| >1,500 orders or capped payload >4.5 MB or PUT p50 >500 ms local | Phase 1 underway |
| **~2,000 orders** | **Hard deadline: domain writes live (brick ≈2,163)** |
| Full state >25 MB (~3.3k orders) | Snapshot redesign |
| Ledger >50k rows | Balances table (Phase 0) before catalogue degrades further |
| ~5k / ~10k orders | Phase 2 / Phase 3 complete |

Rollback per phase: endpoints are additive; UI feature-flag per action; full-state
PUT stays available until Phase 3; balances/rollups are derived and rebuildable
from ledger/events. No phase requires a data-format migration or downtime.

---

## Appendix — key counts per route (measured)

| Route | Queries (all scales) | Rows @1k / @10k / @50k | Batch stmts |
|---|---:|---|---:|
| Admin GET | 37 | 34,301 / 332,111 / 1,655,711 | 0 |
| Admin PUT (no-op, 1k) | 41 | 34,302 / 413 / 413 | 8 |
| New COD order | 18 | 9,872 / 88,169 / 436,169 | 13 |
| Events ×50 | 15 | 2,154 / 20,154 / 100,154 | 50 |
| Catalogue | 6 | 3,164 / 21,164 / 101,164 | 0 |
| History page 500 (owner) | 5 | 500 / 500 / 500 | 0 |
| Monitoring | 39 | 34,301 / 332,111 / 1,655,711 | 0 |
| Snapshot | 42 | 34,304 / 332,111 / 1,655,711 | 0 |

Reproduction: `/tmp/vaanijyam-bench/bench.mjs` (`SCALES=1000,10000,50000 node
--expose-gc bench.mjs`; 50k needs `--max-old-space-size=4096` in-process).
Raw results: `/tmp/vaanijyam-bench/results-1k-10k.json`, `results-50k.json`,
`results-threshold.json`. (/tmp is ephemeral — numbers above are the record.)
