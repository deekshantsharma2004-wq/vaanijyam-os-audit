// Vaanijyam restore drill — ISOLATED ONLY.
// Two in-memory SQLite databases stand in for D1 (same schema.sql + same
// worker bundle as local_harness.mjs). No network, no credentials, no live
// data: catalogue is the local products.json, all people/orders are
// synthetic (900000xxxx phones). Proves the runbook restore path
// (snapshot export -> sha256 verify -> owner PUT /api/admin/state) into a
// FRESH database (total-D1-loss case) and again in place, with consistency
// checks and timings. Run: node backend/restore_drill.mjs
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import crypto from "node:crypto";

const root = process.env.HOME + "/workspace/vaanijyam-build";
const schema = fs.readFileSync(root + "/backend/schema.sql", "utf8");
const catalogue = JSON.parse(fs.readFileSync(root + "/copy/data/products.json", "utf8"));

function makeDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(schema);
  const stmt = (sql, params = []) => ({
    bind(...p) { return stmt(sql, p); },
    async first() { return sqlite.prepare(sql).get(...params) ?? null; },
    async all() { return { results: sqlite.prepare(sql).all(...params) }; },
    async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: r.changes } }; },
    _sql: sql, _params: params,
  });
  const DB = {
    prepare: sql => stmt(sql),
    async batch(stmts) {
      sqlite.exec("BEGIN");
      try { for (const s of stmts) sqlite.prepare(s._sql).run(...s._params); sqlite.exec("COMMIT"); }
      catch (e) { sqlite.exec("ROLLBACK"); throw e; }
      return stmts.map(() => ({ success: true }));
    },
  };
  return { sqlite, DB };
}

globalThis.fetch = async (url) => {
  if (String(url).includes("products.json")) return { ok: true, status: 200, json: async () => catalogue };
  throw new Error("drill: unexpected fetch " + url);
};
let src = fs.readFileSync(root + "/backend/worker.js", "utf8");
src = src.replace("/*__CORE_JS__*/", fs.readFileSync(root + "/copy/admin/core.js", "utf8"));
fs.writeFileSync("/tmp/vaanijyam-restore-drill-bundle.mjs", src);
const worker = (await import("/tmp/vaanijyam-restore-drill-bundle.mjs")).default;
const Core = globalThis.AdminCore;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? " — " + extra : ""));
  cond ? pass++ : fail++;
};
async function call(DB, method, path, body, headers = {}) {
  const req = new Request("https://vaanijyam-api.vaanijyam.workers.dev" + path, {
    method, headers: { "Content-Type": "application/json", Origin: "https://vaanijyam.pages.dev", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await worker.fetch(req, { DB });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, body: json, text, headers: res.headers };
}
const auth = t => ({ Authorization: "Bearer " + t });
const sha256 = s => crypto.createHash("sha256").update(s).digest("hex");
const now = () => performance.now();

/* ---------- consistency checks: restored state vs snapshot state ---------- */
function consistency(label, snapState, restored) {
  const arrayKeys = Object.keys(snapState).filter(k => Array.isArray(snapState[k]));
  const countDiffs = [];
  for (const k of arrayKeys) {
    if (k === "events") continue; // server-owned, known not-restored (checked separately)
    const a = snapState[k].length, b = (restored[k] || []).length;
    // audit gains exactly the server "state_saved" entry from the restore PUT
    const expected = k === "audit" ? a + 1 : a;
    if (b !== expected) countDiffs.push(`${k}: snapshot=${a} restored=${b} expected=${expected}`);
  }
  check(`${label}: per-collection counts match snapshot (audit +1 server entry)`,
    countDiffs.length === 0, countDiffs.join("; ") || arrayKeys.length + " collections");

  const ids = k => new Set((restored[k] || []).map(r => r && r.id));
  const missingIds = [];
  for (const k of arrayKeys) {
    if (k === "events" || k === "audit") continue;
    const have = ids(k);
    for (const r of snapState[k]) if (r && r.id != null && !have.has(r.id)) missingIds.push(`${k}:${r.id}`);
  }
  check(`${label}: every snapshot record id present after restore`, missingIds.length === 0,
    missingIds.slice(0, 5).join(",") || "none missing");

  // Relations (JSON-blob model: no SQL FKs, so check references explicitly)
  const cust = ids("customers"), ord = ids("orders"), prod = ids("products");
  const rel = [];
  for (const o of restored.orders || []) if (o.customerId && !cust.has(o.customerId)) rel.push("order->customer " + o.id);
  for (const o of restored.orders || []) for (const it of o.items || [])
    if (it.productId && !prod.has(it.productId)) rel.push("orderItem->product " + o.id);
  for (const s of restored.shipments || []) if (s.orderId && !ord.has(s.orderId)) rel.push("shipment->order " + s.id);
  for (const r of restored.returns || []) if (r.orderId && !ord.has(r.orderId)) rel.push("return->order " + r.id);
  for (const p of restored.payments || []) if (p.orderId && !ord.has(p.orderId)) rel.push("payment->order " + p.id);
  for (const c of restored.credits || []) if (c.customerId && !cust.has(c.customerId)) rel.push("credit->customer " + c.id);
  for (const e of restored.ledger || []) if (e.productId && !prod.has(e.productId)) rel.push("ledger->product " + e.id);
  check(`${label}: relations intact (order/customer/product/shipment/return/payment/credit/ledger)`,
    rel.length === 0, rel.slice(0, 5).join(",") || "0 orphans");

  // Finance reconcile: identical financeSummary on snapshot vs restored
  const fA = Core.financeSummary(snapState), fB = Core.financeSummary(restored);
  const moneyKeys = ["grossOrderValue", "deliveredOrderValue", "cashCollected", "cashRetained",
    "refundsPending", "refundsPaid", "storeCreditOutstanding", "storeCreditRedeemed",
    "expensesTotal", "contribution", "codPendingCourier", "codShortfallTotal"];
  const moneyDiffs = moneyKeys.filter(k => fA[k] !== fB[k]).map(k => `${k}: ${fA[k]} != ${fB[k]}`);
  check(`${label}: finance totals reconcile exactly`, moneyDiffs.length === 0,
    moneyDiffs.join("; ") || moneyKeys.map(k => `${k}=${fB[k]}`).join(" "));

  // Stock: ledger balances identical per product|size, none negative-available
  const balA = Core.ledgerBalances(snapState), balB = Core.ledgerBalances(restored);
  const balKeys = new Set([...Object.keys(balA), ...Object.keys(balB)]);
  let balDiffs = 0, negative = 0;
  for (const k of balKeys) {
    const a = balA[k] || {}, b = balB[k] || {};
    if (a.onHand !== b.onHand || a.reserved !== b.reserved || a.quarantine !== b.quarantine) balDiffs++;
    if ((b.available || 0) < 0) negative++;
  }
  check(`${label}: stock ledger balances identical (${balKeys.size} product-sizes)`, balDiffs === 0, "diffs=" + balDiffs);
  check(`${label}: no negative available stock`, negative === 0, "negative=" + negative);

  const v = Core.validateState(restored);
  check(`${label}: restored state passes validateState`, v.ok === true, (v.errors || []).slice(0, 3).join("; "));
  return { finance: fB };
}

/* ================= source DB A: seed + synthetic activity ================= */
const A = makeDb();
let t0 = now();
let r = await call(A.DB, "GET", "/api/catalogue");
check("A seeded catalogue", r.status === 200 && r.body.products.length === 154, "n=" + r.body.products?.length);
const prod = r.body.products.find(p => p.orderable && p.sizes.some(s => s.stock > 2 && !s.needsConfirmation));
const size = prod.sizes.find(s => s.stock > 2 && !s.needsConfirmation);
r = await call(A.DB, "POST", "/api/auth/setup",
  { name: "Drill Owner", email: "drill-owner@test.in", password: "drill-password-123" });
check("A owner setup (synthetic)", r.status === 201, "status=" + r.status);
const tokenA = r.body.token;
const orderBody = phone => ({ customer: { name: "Drill Customer", phone, city: "Jaipur", address: "Drill address", pin: "302018" },
  items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" });
r = await call(A.DB, "POST", "/api/orders", orderBody("9000000101"), { "Idempotency-Key": "drill-order-1" });
check("A synthetic COD order", r.status === 201, "status=" + r.status + " total=" + r.body?.order?.total);
const drillOrderId = r.body.order.id;
r = await call(A.DB, "POST", "/api/leads", { name: "Drill Lead", phone: "9000000102", source: "website", message: "Drill" });
check("A synthetic lead", r.status === 201, "status=" + r.status);
await call(A.DB, "POST", "/api/events", { events: [{ type: "page_view", sessionId: "S-drill", path: "/" }] });
console.log(`source setup ms=${Math.round(now() - t0)}`);

/* ================= snapshot + export (offsite copy) ================= */
t0 = now();
r = await call(A.DB, "POST", "/api/admin/snapshot", {}, auth(tokenA));
const snap = r.body.snapshot;
check("snapshot created", r.status === 201 && !!snap?.id, JSON.stringify(snap));
const snapshotCreateMs = now() - t0;
t0 = now();
r = await call(A.DB, "GET", `/api/admin/snapshot/${snap.id}/export`, null, auth(tokenA));
const exportMs = now() - t0;
check("snapshot export 200 + sha256(file) matches header/list",
  r.status === 200 && sha256(r.text) === snap.sha256 && r.headers.get("x-snapshot-sha256") === snap.sha256,
  `bytes=${r.text.length}`);
const exported = JSON.parse(r.text);
check("export shape {exportedAt,version,state}", !!exported.exportedAt && exported.version === snap.version && !!exported.state);
const snapState = exported.state;
// Negative control: a corrupted copy must be refused before restore.
check("corrupted snapshot copy detected by sha (refuse-restore control)",
  sha256(r.text + " ") !== snap.sha256);

/* ===== post-snapshot activity on A = the RPO loss window if A dies now ===== */
r = await call(A.DB, "POST", "/api/orders", orderBody("9000000103"), { "Idempotency-Key": "drill-order-2" });
const postSnapOrderId = r.body?.order?.id;
check("A post-snapshot order exists on A (would be lost in restore)", r.status === 201 && !!postSnapOrderId);

/* ============ restore into FRESH DB B (total D1 loss simulation) ============ */
const B = makeDb();
t0 = now();
// B has no users/sessions: snapshot does NOT carry logins. Owner re-setup first.
r = await call(B.DB, "POST", "/api/auth/setup",
  { name: "Drill Owner", email: "drill-owner@test.in", password: "drill-password-123" });
check("B owner re-setup (logins are not in snapshot)", r.status === 201, "status=" + r.status);
const tokenB = r.body.token;
r = await call(B.DB, "GET", "/api/admin/state", null, auth(tokenB)); // seeds B catalogue
check("B seeded before restore", r.status === 200 && r.body.state.products.length === 154);
const bVersion = r.body.version, bSeedEvents = r.body.state.events.length;
const restoreStart = now();
r = await call(B.DB, "PUT", "/api/admin/state", { state: snapState, version: bVersion }, auth(tokenB));
const restorePutMs = now() - restoreStart;
check("B restore PUT (runbook path) succeeds", r.status === 200, "status=" + r.status + " " + (r.body?.error || ""));
r = await call(B.DB, "GET", "/api/admin/state", null, auth(tokenB));
const restoredB = r.body.state;
const freshRestoreTotalMs = now() - t0;
const { finance } = consistency("fresh-DB restore", snapState, restoredB);
check("fresh-DB restore: drill order present, post-snapshot order absent (RPO window)",
  restoredB.orders.some(o => o.id === drillOrderId) && !restoredB.orders.some(o => o.id === postSnapOrderId));
check("fresh-DB restore: analytics events NOT restored (server-owned, known limit)",
  restoredB.events.length === bSeedEvents && snapState.events.length !== restoredB.events.length,
  `snapshotEvents=${snapState.events.length} restoredEvents=${restoredB.events.length} (B seed events)`);
const bTables = {};
for (const t of ["orders", "products", "order_items", "variants", "stock_ledger", "finance_entries", "audit_log", "users", "snapshots"])
  bTables[t] = B.sqlite.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
console.log("B table rows", bTables);
check("fresh-DB restore: relational rows rebuilt (order_items/variants/ledger)",
  bTables.order_items > 0 && bTables.variants > 0 && bTables.stock_ledger === snapState.ledger.length);
check("fresh-DB restore: snapshots table itself not restored (expected)",
  bTables.snapshots === 0);

/* ============ restore in place on B after further damage/change ============ */
r = await call(B.DB, "POST", "/api/orders", orderBody("9000000104"), { "Idempotency-Key": "drill-order-3" });
check("B post-restore order works (system usable)", r.status === 201, "status=" + r.status);
r = await call(B.DB, "GET", "/api/admin/state", null, auth(tokenB));
const beforeInPlace = r.body;
t0 = now();
r = await call(B.DB, "PUT", "/api/admin/state",
  { state: JSON.parse(JSON.stringify(snapState)), version: beforeInPlace.version }, auth(tokenB));
const inPlaceRestoreMs = now() - t0;
check("in-place restore PUT succeeds", r.status === 200, "status=" + r.status + " " + (r.body?.error || ""));
r = await call(B.DB, "GET", "/api/admin/state", null, auth(tokenB));
consistency("in-place restore", snapState, r.body.state);

const summary = {
  snapshotBytes: snap.bytes, snapshotVersion: snap.version,
  counts: Object.fromEntries(Object.keys(snapState).filter(k => Array.isArray(snapState[k]))
    .map(k => [k, snapState[k].length])),
  finance: { grossOrderValue: finance.grossOrderValue, cashCollected: finance.cashCollected,
    contribution: finance.contribution, codPendingCourier: finance.codPendingCourier },
  timingsMs: { snapshotCreate: Math.round(snapshotCreateMs), export: Math.round(exportMs),
    freshDbRestorePut: Math.round(restorePutMs), freshDbRestoreTotalInclSetupSeedVerifyFetch: Math.round(freshRestoreTotalMs),
    inPlaceRestorePut: Math.round(inPlaceRestoreMs) },
};
console.log("DRILL_SUMMARY " + JSON.stringify(summary));
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
