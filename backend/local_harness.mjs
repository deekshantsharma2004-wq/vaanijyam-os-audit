// Local Worker test harness: mock D1 over node:sqlite, core injected.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";

const root = process.env.HOME + "/workspace/vaanijyam-build";
const sqlite = new DatabaseSync(":memory:");
sqlite.exec(fs.readFileSync(root + "/backend/schema.sql", "utf8"));

function stmt(sql, params = []) {
  // Lane E fault injection: globalThis.__afterQuery(sql, params) is
  // awaited after a non-batch query executes, so probes can mutate
  // meta/lock mid-operation (torn read, lock steal, expiry) exactly
  // where a concurrent writer would. Probes must disarm it.
  const after = async (out) => {
    if (globalThis.__afterQuery) await globalThis.__afterQuery(sql, params);
    return out;
  };
  return {
    bind(...p) { return stmt(sql, p); },
    async first() { return after(sqlite.prepare(sql).get(...params) ?? null); },
    async all() { return after({ results: sqlite.prepare(sql).all(...params) }); },
    async run() { const r = sqlite.prepare(sql).run(...params); return after({ success: true, meta: { changes: r.changes } }); },
    _sql: sql, _params: params,
  };
}
const DB = {
  prepare: sql => stmt(sql),
  async batch(stmts) {
    globalThis.__batchCount = (globalThis.__batchCount || 0) + 1;
    if (globalThis.__batchFault === "tamperVersion") {
      globalThis.__batchFault = null;
      sqlite.prepare("UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key='stateVersion'").run();
    }
    sqlite.exec("BEGIN");
    const results = [];
    try {
      for (const s of stmts) {
        const r = sqlite.prepare(s._sql).run(...s._params);
        results.push({ success: true, meta: { changes: r.changes } });
        if (globalThis.__batchFault === "throw") {
          globalThis.__batchFault = null;
          throw new Error("injected mid-batch failure");
        }
      }
      sqlite.exec("COMMIT");
    }
    catch (e) { sqlite.exec("ROLLBACK"); throw e; }
    return results;
  },
};

// catalogue fetch stub
const catalogue = JSON.parse(fs.readFileSync(root + "/copy/data/products.json", "utf8"));
globalThis.fetch = async (url, opts) => {
  if (String(url).includes("siteverify"))
    return { ok: true, status: 200, json: async () => ({ success: String(opts && opts.body).includes("good-token") }) };
  if (String(url).includes("products.json")) return { ok: true, status: 200, json: async () => catalogue };
  throw new Error("unexpected fetch " + url);
};

let src = fs.readFileSync(root + "/backend/worker.js", "utf8");
src = src.replace("/*__CORE_JS__*/", fs.readFileSync(root + "/copy/admin/core.js", "utf8"));
fs.writeFileSync("/tmp/vaanijyam-worker-bundle.mjs", src);
const worker = (await import("/tmp/vaanijyam-worker-bundle.mjs")).default;

let pass = 0, fail = 0;
async function call(method, path, body, headers = {}, envExtra = {}) {
  const req = new Request("https://vaanijyam-api.vaanijyam.workers.dev" + path, {
    method, headers: { "Content-Type": "application/json", Origin: "https://vaanijyam.pages.dev", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await worker.fetch(req, { DB, ...envExtra });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
function check(name, cond, extra = "") {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra ? " — " + extra : ""));
  cond ? pass++ : fail++;
}

let r = await call("GET", "/api/health");
check("health (no setupRequired leak)", r.status === 200 && r.body.ok && r.body.db && !("setupRequired" in r.body), JSON.stringify(r.body));
r = await call("GET", "/api/auth/status");
check("setup required", r.body.setupRequired === true);
r = await call("GET", "/api/catalogue");
check("catalogue 154 seeded", r.body.products?.length === 154, "n=" + r.body.products?.length);
const prod = r.body.products.find(p => p.sizes.some(s => s.stock > 2));
const size = prod.sizes.find(s => s.stock > 2);
console.log("test product", prod.name, size);

r = await call("POST", "/api/auth/setup", { name: "Owner", email: "owner@test.in", password: "test-password-123" });
check("setup owner", r.status === 201 && r.body.token, JSON.stringify(r.body).slice(0, 120));
const token = r.body.token;
r = await call("POST", "/api/auth/setup", { name: "X", email: "x@test.in", password: "test-password-123" });
check("setup second blocked", r.status === 409);
r = await call("POST", "/api/auth/login", { email: "owner@test.in", password: "wrong-password" });
check("login wrong generic", r.status === 401);
r = await call("POST", "/api/auth/login", { email: "owner@test.in", password: "test-password-123" });
check("login ok", r.status === 200 && r.body.user.role === "owner");
r = await call("GET", "/api/admin/state");
check("state no token 401", r.status === 401);
r = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
check("state load", r.status === 200 && r.body.state.products.length === 154 && r.body.state.orders.length >= 30, "v=" + r.body.version);
const version = r.body.version, state = r.body.state;

const orderBody = { customer: { name: "API Test — delete", phone: "9000000000", city: "Jaipur", address: "Test address", pin: "302018" }, items: [{ productId: prod.id, size: size.size, qty: 1, price: 1 }], paymentMethod: "COD", total: 1 };
r = await call("POST", "/api/orders", orderBody, { "Idempotency-Key": "test-key-1" });
check("COD order real total", r.status === 201 && r.body.order.total === size.price, JSON.stringify(r.body));
const orderId = r.body.order.id;
r = await call("POST", "/api/orders", orderBody, { "Idempotency-Key": "test-key-1" });
check("idempotency replay same id", r.body.order.id === orderId);
r = await call("POST", "/api/orders", { ...orderBody, paymentMethod: "Prepaid" }, { "Idempotency-Key": "test-key-2" });
check("prepaid honest 422", r.status === 422);
r = await call("POST", "/api/orders", { ...orderBody, items: [{ productId: "nope", size: "M", qty: 1 }] }, { "Idempotency-Key": "test-key-3" });
check("invalid product 422", r.status === 422);
r = await call("POST", "/api/orders", { ...orderBody, items: [{ productId: prod.id, size: size.size, qty: 99999 }] }, { "Idempotency-Key": "test-key-4" });
check("stock cap 422", r.status === 422, r.body.error);
r = await call("GET", "/api/catalogue");
const pending = r.body.products.filter(p => p.photographyPending);
check("catalogue flags 21 photography-pending / 133 orderable",
  pending.length === 21 && r.body.products.filter(p => p.orderable).length === 133,
  "pending=" + pending.length);
const np = pending[0];
r = await call("POST", "/api/orders",
  { ...orderBody, items: [{ productId: np.id, size: np.sizes[0].size, qty: 1 }] },
  { "Idempotency-Key": "test-key-nophoto" });
check("no-photo product order rejected 422", r.status === 422 && /photography is coming soon/.test(r.body.error), r.body.error);
r = await call("POST", "/api/orders",
  { ...orderBody, items: [{ productId: np.slug, size: np.sizes[0].size, qty: 1 }] },
  { "Idempotency-Key": "test-key-nophoto-slug" });
check("no-photo order by slug also rejected 422", r.status === 422, r.body.error);

r = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
check("order in admin state", r.body.state.orders.some(o => o.id === orderId && !o.demo));
check("version bumped by order", r.body.version > version, r.body.version + ">" + version);
const stale = await call("PUT", "/api/admin/state", { state, version }, { Authorization: "Bearer " + token });
check("stale PUT 409", stale.status === 409);

r = await call("POST", "/api/leads", { name: "Lead Test", phone: "9000000001", source: "website", message: "Price please" });
check("lead create", r.status === 201 && r.body.lead.id);
r = await call("POST", "/api/events", { events: [{ type: "product_view", sessionId: "S-test", productId: prod.id }, { type: "bogus" }] });
check("events accepted 1", r.body.accepted === 1);

r = await call("POST", "/api/auth/users", { name: "Staff One", email: "staff@test.in", password: "staff-password-123", role: "staff" }, { Authorization: "Bearer " + token });
check("owner creates staff", r.status === 201);
r = await call("POST", "/api/auth/login", { email: "staff@test.in", password: "staff-password-123" });
const staffToken = r.body.token;
r = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + staffToken });
const sState = r.body.state, sVer = r.body.version;
sState.expenses.push({ id: "EXP-999", label: "hack", amount: 1, category: "X", at: sState.today });
r = await call("PUT", "/api/admin/state", { state: sState, version: sVer }, { Authorization: "Bearer " + staffToken });
const staffPutStatus = r.status;
r = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
check("staff cannot change expenses (stripped + restored server-side)", staffPutStatus === 200 && !r.body.state.expenses.some(e => e.id === "EXP-999"));


// --- checker veto regressions ---
r = await call("POST", "/api/events", { events: [
  { type: "lead_submit", sessionId: "S-x" },
  { type: "order_placed", sessionId: "S-x" },
  { type: "product_view", sessionId: "S-x", productId: "fake-product" },
  { type: "page_view", sessionId: "S-x", path: "/shop.html?phone=9000000002" },
]});
check("poison events dropped, page_view accepted", r.body.accepted === 1, JSON.stringify(r.body));
r = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
const vBefore = r.body.version, stBefore = r.body.state;
check("no poisoned events in state", !stBefore.events.some(e => e.type === "lead_submit" || (e.type === "purchase" && !e.orderId)));
r = await call("PUT", "/api/admin/state", { state: stBefore, version: vBefore }, { Authorization: "Bearer " + token });
check("admin PUT after events succeeds (no brick, no conflict)", r.status === 200, JSON.stringify(r.body).slice(0,120));
// staff tamper attempts
r = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + staffToken });
const tamper = JSON.parse(JSON.stringify(r.body.state)); const tVer = r.body.version;
tamper.products[0].price = 1;
let tr = await call("PUT", "/api/admin/state", { state: tamper, version: tVer }, { Authorization: "Bearer " + staffToken });
check("staff cannot change product price", tr.status === 403, tr.body.error);
const tamper2 = JSON.parse(JSON.stringify(r.body.state));
tamper2.audit = [];
tr = await call("PUT", "/api/admin/state", { state: tamper2, version: tVer }, { Authorization: "Bearer " + staffToken });
check("staff cannot wipe audit", tr.status === 403, tr.body.error);
const tamper3 = JSON.parse(JSON.stringify(r.body.state));
tamper3.orders[0].total = 0;
tr = await call("PUT", "/api/admin/state", { state: tamper3, version: tVer }, { Authorization: "Bearer " + staffToken });
check("order total tamper rejected", tr.status === 403, tr.body.error);
// viewer read filtering
r = await call("POST", "/api/auth/users", { name: "Viewer One", email: "viewer@test.in", password: "viewer-password-123", role: "viewer" }, { Authorization: "Bearer " + token });
r = await call("POST", "/api/auth/login", { email: "viewer@test.in", password: "viewer-password-123" });
const viewerToken = r.body.token;
r = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + viewerToken });
check("viewer GET stripped finance + masked phones", r.body.state.payments.length === 0 && r.body.state.customers.every(c => !c.phone));
r = await call("PUT", "/api/admin/state", { state: r.body.state, version: r.body.version }, { Authorization: "Bearer " + viewerToken });
check("viewer PUT read-only 403", r.status === 403);

// --- audit2 regressions ---
{
  // events preserved across admin PUT loaded before event
  let rr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
  const v0 = rr.body.version, st0 = rr.body.state;
  const ev0 = rr.body.sync?.truncated?.events?.total ?? st0.events.length;
  await call("POST", "/api/events", { events: [{ type: "page_view", sessionId: "S-audit2", path: "/shop" }] });
  rr = await call("PUT", "/api/admin/state", { state: st0, version: v0 }, { Authorization: "Bearer " + token });
  check("audit2 PUT does not delete fresh events", rr.status === 200, JSON.stringify(rr.body).slice(0,120));
  rr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
  const evTotal = rr.body.sync?.truncated?.events?.total ?? rr.body.state.events.length;
  check("audit2 fresh event survived", evTotal === ev0 + 1, evTotal + " vs " + (ev0+1));
  // staff cannot delete lead / forge audit
  rr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + staffToken });
  const tamperDel = JSON.parse(JSON.stringify(rr.body.state)); tamperDel.leads = tamperDel.leads.slice(1);
  let tr2 = await call("PUT", "/api/admin/state", { state: tamperDel, version: rr.body.version }, { Authorization: "Bearer " + staffToken });
  check("audit2 staff cannot delete lead", tr2.status === 403, tr2.body.error);
  const forge = JSON.parse(JSON.stringify(rr.body.state));
  forge.audit.push({ at: forge.today, actor: "Owner", action: "fake_approval", ref: "x", detail: "forged" });
  tr2 = await call("PUT", "/api/admin/state", { state: forge, version: rr.body.version }, { Authorization: "Bearer " + staffToken });
  check("audit2 forged audit restamped to session user", tr2.status === 200 && tr2.body.restampedAudit?.[0]?.actor === "Staff One" && tr2.body.serverAudit?.actor === "Staff One", JSON.stringify(tr2.body).slice(0,200));
  // viewer PII in orders masked
  rr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + viewerToken });
  const blob = JSON.stringify(rr.body.state.orders) + JSON.stringify(rr.body.state.chats);
  check("audit2 viewer orders/chats PII masked", !/\+91-\d{10}/.test(blob) && rr.body.state.orders.every(o => !o.customerPhone && !o.deliveryAddress));
  // anomaly product not orderable
  rr = await call("GET", "/api/catalogue");
  const rhea = rr.body.products.find(x => x.sizes.some(z => z.needsConfirmation));
  check("audit2 catalogue flags needs-confirmation stock", !!rhea && rhea.sizes.every(z => z.stock === null || !z.needsConfirmation));
  if (rhea) {
    const sz = rhea.sizes.find(z => z.needsConfirmation);
    const orr = await call("POST", "/api/orders", { customer: { name: "T", phone: "9000000099", city: "Jaipur", address: "A", pin: "302018" }, items: [{ productId: rhea.id, size: sz.size, qty: 1 }], paymentMethod: "COD" }, { "Idempotency-Key": "audit2-rhea" });
    check("audit2 anomaly order blocked with WhatsApp help", orr.status === 422 && /WhatsApp/.test(orr.body.error), orr.body.error);
  }
  // user disable revokes sessions
  rr = await call("GET", "/api/auth/users", null, { Authorization: "Bearer " + token });
  const staffUser = rr.body.users.find(u => u.email === "staff@test.in");
  check("audit2 owner lists users", !!staffUser);
  rr = await call("POST", "/api/auth/users/manage", { id: staffUser.id, action: "disable" }, { Authorization: "Bearer " + token });
  check("audit2 disable user", rr.status === 200);
  rr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + staffToken });
  check("audit2 disabled session revoked", rr.status === 401);
  await call("POST", "/api/auth/users/manage", { id: staffUser.id, action: "enable" }, { Authorization: "Bearer " + token });
  // --- veto V3/V4 regressions ---
  {
    // Real-shaped PII order + lead (spaced phone + address in message)
    let rr = await call("POST", "/api/orders", { customer: { name: "Zoya Khan", phone: "9812345678", city: "Jaipur", address: "12 Rose Lane", pin: "302001" }, items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD", note: "Call Zoya Khan on 98123 45678" }, { "Idempotency-Key": "veto-pii-order" });
    check("veto PII order created", rr.status === 201, JSON.stringify(rr.body).slice(0, 120));
    const piiOrderId = rr.body.order.id;
    rr = await call("POST", "/api/leads", { name: "Zoya Khan", phone: "9812345678", source: "website", message: "Deliver to 12 Rose Lane Jaipur 302001, call 98123 45678 - Zoya Khan" });
    check("veto PII lead created", rr.status === 201);
    rr = await call("POST", "/api/auth/users", { name: "Warehouse One", email: "warehouse@test.in", password: "warehouse-password-123", role: "warehouse" }, { Authorization: "Bearer " + token });
    check("veto owner creates warehouse", rr.status === 201);
    rr = await call("POST", "/api/auth/login", { email: "warehouse@test.in", password: "warehouse-password-123" });
    const warehouseToken = rr.body.token;
    for (const [label, tok] of [["viewer", viewerToken], ["warehouse", warehouseToken]]) {
      const gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + tok });
      const blob = JSON.stringify(gr.body.state);
      const leaks = ["Zoya", "Khan", "Rose Lane", "98123", "9812345678", "302001"].filter(x => blob.includes(x));
      check("veto V3 " + label + " whole-payload PII scan clean", gr.status === 200 && leaks.length === 0, "leaks=" + leaks.join(","));
    }
    // staff re-login (session was revoked by disable test above)
    rr = await call("POST", "/api/auth/login", { email: "staff@test.in", password: "staff-password-123" });
    const staffTok2 = rr.body.token;
    const tamperCases = [
      ["order customerPhone", st => { st.orders.find(o => o.id === piiOrderId).customerPhone = "+91-9000000099"; }],
      ["order deliveryAddress", st => { st.orders.find(o => o.id === piiOrderId).deliveryAddress = "Elsewhere"; }],
      ["order customerName", st => { st.orders.find(o => o.id === piiOrderId).customerName = "Someone Else"; }],
      ["customer phone", st => { st.customers.find(c => c.phone && c.phone.includes("9812345678")).phone = "+91-9000000099"; }],
      ["customer name", st => { st.customers.find(c => c.name === "Zoya Khan").name = "Someone Else"; }],
      ["fake ledger sale append", st => { st.seq.ledger = 99998; st.ledger.push({ id: "LED-99998", at: st.today, type: "sale", productId: prod.id, size: size.size, qty: 1, ref: piiOrderId, note: "fake" }); }],
      ["delete task", st => { st.tasks = st.tasks.slice(1); }],
      ["delete customerNote", st => { st.customerNotes = st.customerNotes.slice(1); }],
      ["delete waitlist", st => { st.waitlist = st.waitlist.slice(1); }],
      ["delete lead (again)", st => { st.leads = st.leads.slice(1); }],
    ];
    for (const [label, mutate] of tamperCases) {
      const gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + staffTok2 });
      const st = JSON.parse(JSON.stringify(gr.body.state));
      mutate(st);
      const pr = await call("PUT", "/api/admin/state", { state: st, version: gr.body.version }, { Authorization: "Bearer " + staffTok2 });
      check("veto V4 staff tamper rejected: " + label, pr.status === 403, pr.status + " " + (pr.body.error || ""));
    }
    // warehouse raw ledger append without validated adjustment pattern
    {
      const gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + warehouseToken });
      const st = JSON.parse(JSON.stringify(gr.body.state));
      st.seq.ledger = 99997;
      st.ledger.push({ id: "LED-99997", at: st.today, type: "adjustment_in", productId: prod.id, size: size.size, qty: 50, ref: "manual", note: "" });
      const pr = await call("PUT", "/api/admin/state", { state: st, version: gr.body.version }, { Authorization: "Bearer " + warehouseToken });
      check("veto V4 warehouse raw adjustment_in 50 rejected", pr.status === 403, pr.status + " " + (pr.body.error || ""));
    }
    // legitimate staff flow: confirm -> pack -> verify+ship (core-shaped saves)
    async function staffSave(mutate) {
      const gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + staffTok2 });
      const st = JSON.parse(JSON.stringify(gr.body.state));
      mutate(st);
      return call("PUT", "/api/admin/state", { state: st, version: gr.body.version }, { Authorization: "Bearer " + staffTok2 });
    }
    let pr = await staffSave(st => {
      const o = st.orders.find(x => x.id === piiOrderId);
      o.status = "confirmed"; o.timeline.push({ at: st.today, event: "Confirmed — stock reserved" });
      st.seq.shipment = 9999;
      st.shipments.push({ id: "SHIP-9999", orderId: o.id, status: "to-pack", courier: "Demo courier — not connected", awb: null, packedDate: null, dispatchedDate: null, deliveredDate: null, ndrReason: null, ndrAttempts: 0, codAmount: o.total - (o.creditApplied || 0), codRemittedDate: null });
    });
    check("veto V4 legitimate staff confirm accepted", pr.status === 200, JSON.stringify(pr.body).slice(0, 160));
    // Lane1: codVerified flip without a logged confirmed attempt is tamper.
    pr = await staffSave(st => {
      const o = st.orders.find(x => x.id === piiOrderId);
      o.codVerified = true;
    });
    check("lane1 staff codVerified flip without attempt rejected", pr.status === 403, pr.status + " " + (pr.body.error || ""));
    pr = await staffSave(st => {
      const o = st.orders.find(x => x.id === piiOrderId);
      o.status = "packed"; o.codVerified = true;
      o.confirmation = o.confirmation || { status: "pending", attempts: [] };
      o.confirmation.status = "confirmed";
      o.confirmation.attempts.push({ at: st.today, atIso: null, channel: "call",
        outcome: "confirmed", by: "Staff One", note: null, nextRetryAt: null, riskScore: 0 });
      o.timeline.push({ at: st.today, event: "COD confirmed by customer (call, attempt 1, risk 0)" }, { at: st.today, event: "Packed" });
      const sh = st.shipments.find(x => x.orderId === o.id);
      sh.status = "packed"; sh.packedDate = st.today;
    });
    check("veto V4 legitimate staff pack accepted", pr.status === 200, JSON.stringify(pr.body).slice(0, 160));
    pr = await staffSave(st => {
      const o = st.orders.find(x => x.id === piiOrderId);
      o.status = "shipped"; o.timeline.push({ at: st.today, event: "Shipped" });
      const sh = st.shipments.find(x => x.orderId === o.id);
      sh.status = "in-transit"; sh.dispatchedDate = st.today; sh.awb = "DEMO-" + o.id;
      st.seq.ledger = 99999;
      st.ledger.push({ id: "LED-99999", at: st.today, type: "sale", productId: prod.id, size: size.size, qty: 1, ref: o.id, note: "Sold on dispatch" });
    });
    check("veto V4 legitimate staff ship + sale ledger accepted", pr.status === 200, JSON.stringify(pr.body).slice(0, 160));
    pr = await staffSave(st => {
      st.seq.task = 9999;
      st.tasks.push({ id: "TASK-9999", title: "Call courier", due: st.today, done: false, status: "open", createdAt: st.today });
    });
    check("veto V4 legitimate staff add task accepted", pr.status === 200, JSON.stringify(pr.body).slice(0, 160));
    // legitimate warehouse stock adjustment (reason + audit) and masked-save PII restore
    {
      const gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + warehouseToken });
      const st = JSON.parse(JSON.stringify(gr.body.state));
      st.seq.ledger = 100000;
      st.ledger.push({ id: "LED-100000", at: st.today, type: "adjustment_in", productId: prod.id, size: size.size, qty: 1, ref: "manual", note: "Count correction" });
      st.audit.push({ at: st.today, actor: "Warehouse One", action: "stock_adjustment_in", ref: prod.id, detail: prod.name + " size " + size.size + " qty 1 — Count correction" });
      const pr2 = await call("PUT", "/api/admin/state", { state: st, version: gr.body.version }, { Authorization: "Bearer " + warehouseToken });
      check("veto V4 legitimate warehouse adjustment accepted", pr2.status === 200, JSON.stringify(pr2.body).slice(0, 160));
      const orr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
      const ord = orr.body.state.orders.find(o => o.id === piiOrderId);
      check("veto V3 warehouse masked save did not wipe PII", ord.customerPhone.includes("9812345678") && ord.deliveryAddress === "12 Rose Lane" && ord.customerName === "Zoya Khan");
      check("veto V4 tampered values never persisted", !JSON.stringify(orr.body.state).includes("9000000099"));
    }
    // --- V3-residual: phone followed by house number / PIN in free text ---
    {
      const variants = [
        "Zoya Khan +91-9812345678 77 Rose Lane 302001", // known phone+house+PIN (checker PoC shape)
        "Call 9812345678 302001",                        // known phone+PIN
        "Call +91-7654321098 302017",                    // unknown +91 phone+PIN
        "Call 0 76543 21098 302017",                     // 0-prefixed grouped + PIN
        "Call 7654321098 77 Rose Lane",                  // unknown phone+house number
        "PIN only 302001 for Zoya Khan",                 // known PIN alone
      ];
      let gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
      const st = JSON.parse(JSON.stringify(gr.body.state));
      variants.forEach((detail, i) => st.audit.push({ at: st.today, actor: "Owner", action: "note", ref: "v3r-" + i, detail }));
      variants.forEach((title, i) => st.tasks.push({ id: "TASK-V3R-" + i, title, due: st.today, done: false, status: "open", createdAt: st.today }));
      if (st.issues.length) st.issues[0].title = variants[0];
      let pr = await call("PUT", "/api/admin/state", { state: st, version: gr.body.version }, { Authorization: "Bearer " + token });
      check("v3-residual owner free-text variants saved", pr.status === 200, JSON.stringify(pr.body).slice(0, 160));
      for (const [label, tok] of [["viewer", viewerToken], ["warehouse", warehouseToken]]) {
        const vr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + tok });
        const blob = JSON.stringify(vr.body.state);
        const leaks = ["9812345678", "98123", "7654321098", "76543", "302001", "302017", "Zoya", "Rose Lane"].filter(x => blob.includes(x));
        check("v3-residual " + label + " whole-payload scan clean (audit/task/issue free text)", vr.status === 200 && leaks.length === 0, "leaks=" + leaks.join(","));
      }
      // Warehouse save of its masked payload must succeed and not wipe PII/audit.
      gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + warehouseToken });
      pr = await call("PUT", "/api/admin/state", { state: gr.body.state, version: gr.body.version }, { Authorization: "Bearer " + warehouseToken });
      check("v3-residual warehouse masked save accepted", pr.status === 200, JSON.stringify(pr.body).slice(0, 160));
      const orr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
      check("v3-residual owner audit/PII intact after warehouse save",
        orr.body.state.audit.some(a => a.detail === variants[0]) &&
        orr.body.state.orders.find(o => o.id === piiOrderId).customerPhone.includes("9812345678"));
      // Warehouse manual adjustment qty cap mirrors core adjustStock (100000).
      gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + warehouseToken });
      const capSt = JSON.parse(JSON.stringify(gr.body.state));
      capSt.seq.ledger = 200000;
      capSt.ledger.push({ id: "LED-200000", at: capSt.today, type: "adjustment_in", productId: prod.id, size: size.size, qty: 100001, ref: "manual", note: "Count correction" });
      capSt.audit.push({ at: capSt.today, actor: "Warehouse One", action: "stock_adjustment_in", ref: prod.id, detail: prod.name + " size " + size.size + " qty 100001 — Count correction" });
      pr = await call("PUT", "/api/admin/state", { state: capSt, version: gr.body.version }, { Authorization: "Bearer " + warehouseToken });
      check("v3-residual warehouse adjustment_in qty 100001 rejected (core cap)", pr.status === 403, pr.status + " " + (pr.body.error || ""));
    }
  }
  // copilot endpoint: auth, computed answer, role refusal
  rr = await call("POST", "/api/copilot", { question: "aaj ka summary do" });
  check("copilot unauth 401", rr.status === 401, rr.status);
  rr = await call("POST", "/api/copilot", { question: "aaj ka summary do" }, { Authorization: "Bearer " + token });
  check("copilot owner summary", rr.status === 200 && rr.body.intent === "summary" && rr.body.evidence.length >= 1, JSON.stringify(rr.body).slice(0,160));
  rr = await call("POST", "/api/copilot", { question: "profit kitna hai" }, { Authorization: "Bearer " + viewerToken });
  check("copilot viewer finance refused", rr.status === 200 && rr.body.intent === "role-refused", JSON.stringify(rr.body).slice(0,160));
  // reset purge preserves real order, removes samples
  rr = await call("POST", "/api/admin/reset-demo", { confirm: "RESET" }, { Authorization: "Bearer " + token });
  check("audit2 reset ok", rr.status === 200, JSON.stringify(rr.body));
  rr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
  check("audit2 reset removed samples, kept real order", rr.body.state.orders.every(o => !o.demo) && rr.body.state.orders.some(o => o.id === orderId) && rr.body.state.customers.every(c => !c.demo), "orders=" + rr.body.state.orders.length);
  check("veto V2 reset removed sample POs/vendors, kept real records", rr.body.state.purchaseOrders.length === 0 && rr.body.state.vendors.length === 0 && rr.body.state.orders.length >= 2 && rr.body.state.customers.some(c => c.name === "Zoya Khan"), "po=" + rr.body.state.purchaseOrders.length + " vendors=" + rr.body.state.vendors.length);
}


// --- Lane B P0: atomicity / idempotency / sync caps / COD TTL / snapshot ---
{
  const cat = await call("GET", "/api/catalogue");
  const p2 = cat.body.products.find(p => p.orderable && p.sizes.some(z => z.stock >= 10));
  const s2 = p2.sizes.find(z => z.stock >= 10);
  const mkBody = phone => ({ customer: { name: "Lane B", phone, city: "Jaipur", address: "Test address", pin: "302018" },
    items: [{ productId: p2.id, size: s2.size, qty: 1 }], paymentMethod: "COD" });
  const ordersFor = phone => sqlite.prepare("SELECT COUNT(*) n FROM orders WHERE data LIKE ?").get("%" + phone + "%").n;
  const versionNow = () => parseInt(sqlite.prepare("SELECT value FROM meta WHERE key='stateVersion'").get().value, 10);

  // canonical hash replay + single-batch save
  globalThis.__batchCount = 0;
  let rr = await call("POST", "/api/orders", mkBody("9000000020"), { "Idempotency-Key": "canon-1" });
  check("laneB order save is one atomic batch", rr.status === 201 && globalThis.__batchCount === 1,
    "batches=" + globalThis.__batchCount);
  const canonId = rr.body.order.id;
  const reordered = { paymentMethod: "COD", items: [{ qty: 1, size: s2.size, productId: p2.id }],
    customer: { pin: "302018", address: "Test address", city: "Jaipur", phone: "9000000020", name: "Lane B" } };
  rr = await call("POST", "/api/orders", reordered, { "Idempotency-Key": "canon-1" });
  check("laneB canonical-hash replay same order", rr.status === 200 && rr.body.order.id === canonId, JSON.stringify(rr.body).slice(0, 120));

  // torn write: mid-batch failure rolls back everything, claim NOT released
  const vTorn = versionNow();
  globalThis.__batchFault = "throw";
  rr = await call("POST", "/api/orders", mkBody("9000000021"), { "Idempotency-Key": "torn-1" });
  check("laneB torn save fails, no order, version unchanged",
    rr.status === 500 && ordersFor("9000000021") === 0 && versionNow() === vTorn,
    rr.status + " orders=" + ordersFor("9000000021"));
  const claimRow = sqlite.prepare("SELECT response FROM idempotency_keys WHERE key='torn-1'").get();
  check("laneB claim retained as unknown after torn write",
    !!claimRow && JSON.parse(claimRow.response).__unknown === true);
  rr = await call("POST", "/api/orders", mkBody("9000000021"), { "Idempotency-Key": "torn-1" });
  check("laneB immediate retry 409, still no duplicate", rr.status === 409 && ordersFor("9000000021") === 0);
  const aged = JSON.parse(claimRow.response); aged.__unknownAt = Date.now() - 10 * 60 * 1000;
  sqlite.prepare("UPDATE idempotency_keys SET response=? WHERE key='torn-1'").run(JSON.stringify(aged));
  rr = await call("POST", "/api/orders", mkBody("9000000021"), { "Idempotency-Key": "torn-1" });
  const tornId = rr.body.order && rr.body.order.id;
  check("laneB lease-expired reconcile creates exactly one order",
    rr.status === 201 && ordersFor("9000000021") === 1, JSON.stringify(rr.body).slice(0, 120));
  rr = await call("POST", "/api/orders", mkBody("9000000021"), { "Idempotency-Key": "torn-1" });
  check("laneB post-reconcile replay same id, no duplicate",
    rr.body.order.id === tornId && ordersFor("9000000021") === 1);

  // stale CAS inside batch: concurrent version bump aborts whole save
  globalThis.__batchFault = "tamperVersion";
  rr = await call("POST", "/api/orders", mkBody("9000000022"), { "Idempotency-Key": "cas-1" });
  check("laneB stale CAS guard aborts save, no order", rr.status === 409 && ordersFor("9000000022") === 0,
    rr.status + " " + (rr.body.error || ""));
  rr = await call("POST", "/api/orders", mkBody("9000000022"), { "Idempotency-Key": "cas-1" });
  check("laneB definitive-rollback retry succeeds once", rr.status === 201 && ordersFor("9000000022") === 1);

  // per-phone active unverified cap
  const capIds = [];
  for (let i = 1; i <= 3; i++) {
    rr = await call("POST", "/api/orders", mkBody("9000000023"), { "Idempotency-Key": "cap-" + i });
    capIds.push(rr.body.order && rr.body.order.id);
  }
  rr = await call("POST", "/api/orders", mkBody("9000000023"), { "Idempotency-Key": "cap-4" });
  check("laneB 4th active unverified COD per phone blocked",
    capIds.every(Boolean) && rr.status === 422 && /awaiting confirmation/.test(rr.body.error), rr.body.error);

  // COD reservation TTL expiry + no double release
  const expRow = sqlite.prepare("SELECT data FROM orders WHERE id=?").get(capIds[0]);
  const expOrder = JSON.parse(expRow.data);
  check("laneB website COD carries 48h reservation expiry", !!expOrder.reservationExpiresAt && expOrder.codVerification === "unverified");
  expOrder.reservationExpiresAt = new Date(Date.now() - 3600 * 1000).toISOString();
  sqlite.prepare("UPDATE orders SET data=? WHERE id=?").run(JSON.stringify(expOrder), capIds[0]);
  rr = await call("POST", "/api/admin/cod-expiry/run", {}, { Authorization: "Bearer " + viewerToken });
  check("laneB cod-expiry run forbidden for viewer", rr.status === 403);
  rr = await call("POST", "/api/admin/cod-expiry/run", {}, { Authorization: "Bearer " + token });
  check("laneB expired COD auto-cancelled", rr.status === 200 && rr.body.expired.includes(capIds[0]), JSON.stringify(rr.body));
  const afterExp = JSON.parse(sqlite.prepare("SELECT data FROM orders WHERE id=?").get(capIds[0]).data);
  const releases = sqlite.prepare("SELECT COUNT(*) n FROM stock_ledger WHERE type='release' AND ref=?").get(capIds[0]).n;
  check("laneB expiry released reservation exactly once",
    afterExp.status === "cancelled" && afterExp.paymentStatus === "cancelled" && releases === 1,
    afterExp.status + "/" + afterExp.paymentStatus + " releases=" + releases);
  rr = await call("POST", "/api/admin/cod-expiry/run", {}, { Authorization: "Bearer " + token });
  check("laneB second expiry run is a no-op", rr.status === 200 && !rr.body.expired.includes(capIds[0]));

  // Turnstile connect-ready: honest not_connected, enforced when secret set
  rr = await call("GET", "/api/health");
  check("laneB health honestly reports turnstile not_connected",
    rr.body.integrations && rr.body.integrations.turnstile === "not_connected", JSON.stringify(rr.body.integrations));
  rr = await call("POST", "/api/orders", mkBody("9000000024"), { "Idempotency-Key": "ts-1" }, { TURNSTILE_SECRET_KEY: "test-secret" });
  check("laneB turnstile enforced when secret set (no token 422)", rr.status === 422 && ordersFor("9000000024") === 0);
  rr = await call("POST", "/api/orders", { ...mkBody("9000000024"), turnstileToken: "good-token" },
    { "Idempotency-Key": "ts-1" }, { TURNSTILE_SECRET_KEY: "test-secret" });
  check("laneB turnstile good token passes, claim not burned", rr.status === 201 && ordersFor("9000000024") === 1,
    JSON.stringify(rr.body).slice(0, 120));

  // snapshot endpoint owner-only
  rr = await call("POST", "/api/admin/snapshot", {}, { Authorization: "Bearer " + viewerToken });
  check("laneB snapshot forbidden for viewer", rr.status === 403);
  rr = await call("POST", "/api/admin/snapshot", {}, { Authorization: "Bearer " + token });
  const snapId = rr.body.snapshot && rr.body.snapshot.id;
  check("laneB owner snapshot created with sha/bytes",
    rr.status === 201 && !!snapId && rr.body.snapshot.sha256.length === 64 && rr.body.snapshot.bytes > 1000,
    JSON.stringify(rr.body).slice(0, 160));
  rr = await call("GET", "/api/admin/snapshot", null, { Authorization: "Bearer " + token });
  check("laneB snapshot list contains new snapshot", rr.body.snapshots.some(x => x.id === snapId));
  rr = await call("GET", "/api/admin/snapshot/" + snapId, null, { Authorization: "Bearer " + token });
  check("laneB snapshot download has full state", rr.body.snapshot.state.products.length === 154);

  // Lane 3: offsite snapshot export route (raw file, sha-verified, owner-only)
  const rawExport = async (id, tok) => {
    const res = await worker.fetch(new Request(
      "https://vaanijyam-api.vaanijyam.workers.dev/api/admin/snapshot/" + id + "/export",
      { headers: { Origin: "https://vaanijyam.pages.dev", Authorization: "Bearer " + tok } }), { DB });
    return { status: res.status, headers: res.headers, text: await res.text() };
  };
  let ex = await rawExport(snapId, viewerToken);
  check("lane3 snapshot export forbidden for viewer", ex.status === 403);
  ex = await rawExport(snapId, token);
  const exSha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ex.text)))]
    .map(x => x.toString(16).padStart(2, "0")).join("");
  check("lane3 snapshot export is attachment with matching sha256(file)",
    ex.status === 200 && /attachment; filename="vaanijyam-snapshot-/.test(ex.headers.get("content-disposition") || "") &&
    ex.headers.get("x-snapshot-sha256") === exSha && ex.headers.get("x-snapshot-id") === snapId &&
    JSON.parse(ex.text).state.products.length === 154,
    ex.status + " " + (ex.headers.get("content-disposition") || ""));
  ex = await rawExport("latest", token);
  check("lane3 snapshot export latest alias", ex.status === 200 && ex.headers.get("x-snapshot-id") === snapId);
  ex = await rawExport("SNAP-nope", token);
  check("lane3 snapshot export unknown id 404", ex.status === 404);
  sqlite.prepare("UPDATE snapshots SET data=data||' ' WHERE id=?").run(snapId);
  ex = await rawExport(snapId, token);
  check("lane3 snapshot export integrity mismatch is loud 500", ex.status === 500);
  sqlite.prepare("UPDATE snapshots SET data=substr(data,1,length(data)-1) WHERE id=?").run(snapId);

  // Lane 3: scheduled() daily-snapshot gate (no-op fresh, creates when stale)
  const snapCount = () => sqlite.prepare("SELECT COUNT(*) n FROM snapshots").get().n;
  const beforeSched = snapCount();
  await worker.scheduled({}, { DB }, null);
  check("lane3 scheduled no snapshot while newest <24h", snapCount() === beforeSched);
  sqlite.prepare("UPDATE snapshots SET created_at=?").run(new Date(Date.now() - 25 * 3600 * 1000).toISOString());
  await worker.scheduled({}, { DB }, null);
  const schedRow = sqlite.prepare("SELECT created_by FROM snapshots ORDER BY created_at DESC LIMIT 1").get();
  check("lane3 scheduled creates daily snapshot when newest >24h",
    snapCount() === beforeSched + 1 && schedRow.created_by === "scheduled");

  // Lane 3: Turnstile config honesty (not_connected / partial / connected)
  rr = await call("GET", "/api/config");
  check("lane3 config turnstile not_connected, no site key",
    rr.body.turnstile.status === "not_connected" && rr.body.turnstile.siteKey === null, JSON.stringify(rr.body));
  rr = await call("GET", "/api/config", null, {}, { TURNSTILE_SECRET_KEY: "test-secret" });
  check("lane3 config secret-only is partially_configured",
    rr.body.turnstile.status === "partially_configured" && rr.body.turnstile.siteKey === null);
  rr = await call("GET", "/api/health", null, {}, { TURNSTILE_SECRET_KEY: "test-secret" });
  check("lane3 health secret-only is partially_configured",
    rr.body.integrations.turnstile === "partially_configured");
  rr = await call("GET", "/api/config", null, {},
    { TURNSTILE_SECRET_KEY: "test-secret", TURNSTILE_SITE_KEY: "test-site-key" });
  check("lane3 config both set is connected with public site key",
    rr.body.turnstile.status === "connected" && rr.body.turnstile.siteKey === "test-site-key");
  rr = await call("POST", "/api/leads", { name: "TS Lead", phone: "9000000025", source: "website" },
    { "Idempotency-Key": "ts-lead-1" }, { TURNSTILE_SECRET_KEY: "test-secret" });
  check("lane3 turnstile enforced on leads when secret set (no token 422)", rr.status === 422);

  // history pagination
  rr = await call("GET", "/api/admin/history?collection=audit&limit=2&offset=0", null, { Authorization: "Bearer " + token });
  const histTotal = rr.body.total;
  check("laneB history page 1", rr.status === 200 && rr.body.records.length === 2 && rr.body.hasMore === true && histTotal > 2);
  const firstRef = JSON.stringify(rr.body.records[0]);
  rr = await call("GET", "/api/admin/history?collection=audit&limit=2&offset=2", null, { Authorization: "Bearer " + token });
  check("laneB history page 2 differs", rr.status === 200 && JSON.stringify(rr.body.records[0]) !== firstRef);
  rr = await call("GET", "/api/admin/history?collection=audit", null, { Authorization: "Bearer " + viewerToken });
  check("laneB history forbidden for viewer", rr.status === 403);
  rr = await call("GET", "/api/admin/history?collection=nope", null, { Authorization: "Bearer " + token });
  check("laneB history bad collection 422", rr.status === 422);

  // sync truncation: capped GET, PUT back cannot delete history
  const insEv = sqlite.prepare("INSERT INTO analytics_events(id,demo,type,date,session_id,source,product_id,data,updated_at) VALUES(?,0,'session_start','2026-12-09','S-bulk','direct',NULL,?,?)");
  const insAu = sqlite.prepare("INSERT INTO audit_log(id,demo,seq,actor,action,ref,at,data,updated_at) VALUES(?,0,?,'Owner','bulk_note',?,'2026-12-09',?,?)");
  sqlite.exec("BEGIN");
  for (let i = 0; i < 5100; i++) {
    const bulkId = "EVT-BULK-" + i.toString(26).split("").map(d => "abcdefghijklmnopqrstuvwxyz"[parseInt(d, 26)]).join("");
    insEv.run(bulkId, JSON.stringify({ id: bulkId, date: "2026-12-09", sessionId: "S-bulk", type: "session_start", source: "direct", medium: "", device: "mobile", path: "/" }), new Date().toISOString());
    if (i < 3100) insAu.run("AUD-BULK-" + i, 100000 + i, "bulk-" + i,
      JSON.stringify({ at: "2026-12-09", actor: "Owner", action: "bulk_note", ref: "bulk-" + i, detail: "bulk" }), new Date().toISOString());
  }
  sqlite.exec("COMMIT");
  const evCount = sqlite.prepare("SELECT COUNT(*) n FROM analytics_events").get().n;
  const auCount = sqlite.prepare("SELECT COUNT(*) n FROM audit_log").get().n;
  rr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
  check("laneB GET caps events/audit with honest truncation flag",
    rr.body.sync.truncated.events.returned === 5000 && rr.body.sync.truncated.events.total === evCount &&
    rr.body.sync.truncated.audit.returned === 3000 && rr.body.sync.truncated.audit.total === auCount,
    JSON.stringify(rr.body.sync.truncated));
  const cappedState = rr.body.state, cappedVer = rr.body.version;
  rr = await call("PUT", "/api/admin/state", { state: cappedState, version: cappedVer }, { Authorization: "Bearer " + token });
  const evAfter = sqlite.prepare("SELECT COUNT(*) n FROM analytics_events").get().n;
  const auAfter = sqlite.prepare("SELECT COUNT(*) n FROM audit_log").get().n;
  check("laneB capped PUT preserves full history (audit +1 server entry only)",
    rr.status === 200 && evAfter === evCount && auAfter === auCount + 1,
    rr.status + " " + (rr.body.error||"") + " ev " + evAfter + "/" + evCount + " au " + auAfter + "/" + auCount);

  // --- lane2: saved views / notification reads / drafts / festival role gates ---
  {
    let lr = await call("POST", "/api/auth/users",
      { name: "Lane2 Staff", email: "lane2staff@test.in", password: "lane2-staff-pass-1", role: "staff" },
      { Authorization: "Bearer " + token });
    check("lane2 owner creates staff", lr.status === 201, JSON.stringify(lr.body).slice(0, 120));
    lr = await call("POST", "/api/auth/login", { email: "lane2staff@test.in", password: "lane2-staff-pass-1" });
    const l2Staff = lr.body.token;
    lr = await call("POST", "/api/auth/users",
      { name: "Lane2 Manager", email: "lane2mgr@test.in", password: "lane2-mgr-pass-123", role: "manager" },
      { Authorization: "Bearer " + token });
    lr = await call("POST", "/api/auth/login", { email: "lane2mgr@test.in", password: "lane2-mgr-pass-123" });
    const l2Mgr = lr.body.token;

    // Staff: own saved view + own notification reads + own unapproved draft OK.
    lr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + l2Staff });
    const l2State = lr.body.state, l2Ver = lr.body.version;
    l2State.settings.savedViews = [...(l2State.settings.savedViews || []),
      { id: "VIEW-L2-1", name: "Lane2 queue", module: "orders",
        filters: { orderFilter: "new" }, createdBy: "Lane2 Staff", createdAt: l2State.today }];
    l2State.settings.notificationReads = { ...(l2State.settings.notificationReads || {}),
      "Lane2 Staff": { "order_new:VN-1": l2State.today } };
    l2State.settings.copilotDrafts = [...(l2State.settings.copilotDrafts || []),
      { id: "DRAFT-L2-1", sourceKey: "lane2:test", title: "Lane2 draft", body: "Proposal only.",
        evidence: [], status: "draft", createdBy: "Lane2 Staff", createdAt: l2State.today,
        decidedBy: null, decidedAt: null }];
    lr = await call("PUT", "/api/admin/state", { state: l2State, version: l2Ver },
      { Authorization: "Bearer " + l2Staff });
    check("lane2 staff own saved view/reads/draft PUT ok", lr.status === 200,
      lr.status + " " + (lr.body.error || ""));

    // Staff: festival toggle denied server-side.
    lr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + l2Staff });
    const festState = JSON.parse(JSON.stringify(lr.body.state));
    festState.settings.festival = { enabled: true, name: "Diwali", startsDate: null,
      cutoffDate: null, capacityOrders: null };
    lr = await call("PUT", "/api/admin/state", { state: festState, version: lr.body.version },
      { Authorization: "Bearer " + l2Staff });
    check("lane2 staff festival toggle 403", lr.status === 403, lr.status + " " + (lr.body.error || ""));

    // Staff and manager: approving a Copilot draft denied; owner allowed.
    for (const [label2, tok] of [["staff", l2Staff], ["manager", l2Mgr]]) {
      lr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + tok });
      const appr = JSON.parse(JSON.stringify(lr.body.state));
      const d = appr.settings.copilotDrafts.find(x => x.id === "DRAFT-L2-1");
      d.status = "approved"; d.decidedBy = label2; d.decidedAt = appr.today;
      lr = await call("PUT", "/api/admin/state", { state: appr, version: lr.body.version },
        { Authorization: "Bearer " + tok });
      check("lane2 " + label2 + " draft approval 403", lr.status === 403,
        lr.status + " " + (lr.body.error || ""));
    }
    lr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
    const ownerState = JSON.parse(JSON.stringify(lr.body.state));
    const od = ownerState.settings.copilotDrafts.find(x => x.id === "DRAFT-L2-1");
    od.status = "approved"; od.decidedBy = "Owner"; od.decidedAt = ownerState.today;
    ownerState.settings.festival = { enabled: true, name: "Diwali", startsDate: null,
      cutoffDate: null, capacityOrders: null };
    lr = await call("PUT", "/api/admin/state", { state: ownerState, version: lr.body.version },
      { Authorization: "Bearer " + token });
    check("lane2 owner draft approval + festival PUT ok", lr.status === 200,
      lr.status + " " + (lr.body.error || ""));
    lr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
    check("lane2 persisted view/draft/festival read back",
      lr.body.state.settings.savedViews.some(v => v.id === "VIEW-L2-1") &&
      lr.body.state.settings.copilotDrafts.find(x => x.id === "DRAFT-L2-1").status === "approved" &&
      lr.body.state.settings.festival.enabled === true);
    // Restore festival off so later checks see the baseline workspace.
    const restore = JSON.parse(JSON.stringify(lr.body.state));
    restore.settings.festival = { enabled: false, name: "", startsDate: null,
      cutoffDate: null, capacityOrders: null };
    await call("PUT", "/api/admin/state", { state: restore, version: lr.body.version },
      { Authorization: "Bearer " + token });
  }

  // --- Lane C2: manager/marketer/history/export-by-role probes ---
  {
    const mkUser = async (name, email, role) => {
      let ur = await call("POST", "/api/auth/users",
        { name, email, password: "laneC2-pass-12345", role },
        { Authorization: "Bearer " + token });
      if (ur.status !== 201) return null;
      ur = await call("POST", "/api/auth/login", { email, password: "laneC2-pass-12345" });
      return ur.body.token;
    };
    const mgrTok = await mkUser("LaneC Manager", "lanec-mgr@test.in", "manager");
    const mktTok = await mkUser("LaneC Marketer", "lanec-mkt@test.in", "marketer");
    const salesTok = await mkUser("LaneC Sales", "lanec-sales@test.in", "sales");
    const supportTok = await mkUser("LaneC Support", "lanec-support@test.in", "support");
    const whTok = await mkUser("LaneC Warehouse", "lanec-wh@test.in", "warehouse");
    check("laneC2 role users created", !!(mgrTok && mktTok && salesTok && supportTok && whTok));

    // Manager SAFE DEFAULT (Lane B): finance stripped, PII masked,
    // revenue figures zeroed server-side until founder decides otherwise.
    let gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + mgrTok });
    const mgrBlob = JSON.stringify(gr.body.state);
    const mgrLeaks = ["Zoya", "Khan", "Rose Lane", "98123", "9812345678", "302001"]
      .filter(x => mgrBlob.includes(x));
    check("laneB manager state PII masked whole-payload",
      gr.status === 200 && mgrLeaks.length === 0, "leaks=" + mgrLeaks.join(","));
    check("laneB manager finance stripped + revenue masked",
      gr.body.state.payments.length === 0 && gr.body.state.expenses.length === 0 &&
      gr.body.state.credits.length === 0 && gr.body.state.dayCloses.length === 0 &&
      gr.body.state.orders.every(o => o.total === 0 && !o.creditApplied &&
        (o.items || []).every(it => !it.unitPrice)) &&
      gr.body.state.shipments.every(sh => !sh.codAmount));
    // Manager masked save-back: accepted, tamper is a no-op, real
    // PII/totals/finance intact for owner afterwards.
    const mgrState = JSON.parse(JSON.stringify(gr.body.state));
    if (mgrState.customers.length) mgrState.customers[0].phone = "+91-9000000098";
    if (mgrState.orders.length) mgrState.orders[0].total = 888888;
    mgrState.payments = [{ id: "PAY-MGR-FAKE", orderId: null, amount: 1, status: "collected" }];
    let mgrPut = await call("PUT", "/api/admin/state",
      { state: mgrState, version: gr.body.version }, { Authorization: "Bearer " + mgrTok });
    check("laneB manager masked save accepted", mgrPut.status === 200,
      mgrPut.status + " " + (mgrPut.body.error || ""));
    gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
    check("laneB manager save did not wipe/tamper PII, totals or finance",
      !JSON.stringify(gr.body.state).includes("9000000098") &&
      gr.body.state.customers.some(c => c.name === "Zoya Khan") &&
      !gr.body.state.orders.some(o => o.total === 888888) &&
      !gr.body.state.payments.some(x => x.id === "PAY-MGR-FAKE"));
    // ... but no bulk exfiltration / owner-only surfaces.
    for (const [label, method, path, body] of [
      ["export", "GET", "/api/admin/export", null],
      ["snapshot create", "POST", "/api/admin/snapshot", {}],
      ["snapshot list", "GET", "/api/admin/snapshot", null],
      ["reset-demo", "POST", "/api/admin/reset-demo", { confirm: "RESET" }],
      ["create user", "POST", "/api/auth/users",
        { name: "Nope", email: "nope@test.in", password: "nope-pass-12345", role: "viewer" }],
    ]) {
      const er = await call(method, path, body, { Authorization: "Bearer " + mgrTok });
      check("laneC2 manager " + label + " forbidden", er.status === 403, er.status);
    }

    // Marketer: whole-payload PII scan clean, finance stripped, totals zero.
    gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + mktTok });
    const mktBlob = JSON.stringify(gr.body.state);
    const mktLeaks = ["Zoya", "Khan", "Rose Lane", "98123", "9812345678", "302001"]
      .filter(x => mktBlob.includes(x));
    check("laneC2 marketer whole-payload PII scan clean",
      gr.status === 200 && mktLeaks.length === 0, "leaks=" + mktLeaks.join(","));
    check("laneC2 marketer finance stripped + order totals masked",
      gr.body.state.payments.length === 0 && gr.body.state.expenses.length === 0 &&
      gr.body.state.orders.every(o => o.total === 0 && !o.creditApplied) &&
      gr.body.state.shipments.every(sh => !sh.codAmount));
    // Marketer masked save-back: accepted, tamper is a no-op, PII intact.
    const mktState = JSON.parse(JSON.stringify(gr.body.state));
    if (mktState.customers.length) mktState.customers[0].phone = "+91-9000000099";
    if (mktState.orders.length) mktState.orders[0].total = 999999;
    let pr = await call("PUT", "/api/admin/state",
      { state: mktState, version: gr.body.version }, { Authorization: "Bearer " + mktTok });
    check("laneC2 marketer masked save accepted", pr.status === 200,
      pr.status + " " + (pr.body.error || ""));
    gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
    check("laneC2 marketer save did not wipe/tamper PII or totals",
      !JSON.stringify(gr.body.state).includes("9000000099") &&
      gr.body.state.customers.some(c => c.name === "Zoya Khan") &&
      !gr.body.state.orders.some(o => o.total === 999999));

    // Viewer: order totals / credit / COD amounts masked.
    gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + viewerToken });
    check("laneC2 viewer order totals masked",
      gr.body.state.orders.every(o => o.total === 0 && !o.creditApplied &&
        (o.items || []).every(it => !it.unitPrice)) &&
      gr.body.state.shipments.every(sh => !sh.codAmount));

    // Export by role: owner only.
    for (const [label, tok] of [["manager", mgrTok], ["marketer", mktTok],
        ["sales", salesTok], ["support", supportTok], ["warehouse", whTok],
        ["viewer", viewerToken]]) {
      const er = await call("GET", "/api/admin/export", null, { Authorization: "Bearer " + tok });
      check("laneC2 export forbidden for " + label, er.status === 403, er.status);
    }
    const ownerExport = await call("GET", "/api/admin/export", null, { Authorization: "Bearer " + token });
    check("laneC2 export allowed for owner",
      ownerExport.status === 200 && ownerExport.body.state.products.length === 154);

    // History by role: seed a PII-bearing audit entry, then read it back
    // as each role. Staff/sales/support/manager get it masked; marketer/
    // warehouse/viewer are refused; only owner is unmasked.
    gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
    const seedState = JSON.parse(JSON.stringify(gr.body.state));
    seedState.audit.push({ at: seedState.today, actor: "Owner", action: "note",
      ref: "laneC2", detail: "LaneC2 Zoya Khan 9812345678 12 Rose Lane 302001" });
    pr = await call("PUT", "/api/admin/state",
      { state: seedState, version: gr.body.version }, { Authorization: "Bearer " + token });
    check("laneC2 history PII seed saved", pr.status === 200, pr.status + " " + (pr.body.error || ""));
    const histTotal2 = (await call("GET", "/api/admin/history?collection=audit&limit=1",
      null, { Authorization: "Bearer " + token })).body.total;
    // Audit history is seq-ordered and bulk rows carry huge seqs, so find
    // the seeded entry's page as owner instead of assuming it is last.
    let histOffset = 0;
    for (let off = 0; off < histTotal2; off += 500) {
      const page = await call("GET",
        "/api/admin/history?collection=audit&limit=500&offset=" + off,
        null, { Authorization: "Bearer " + token });
      const idx = (page.body.records || []).findIndex(x => x && x.ref === "laneC2");
      if (idx !== -1) { histOffset = off + idx; break; }
    }
    const histPath = "/api/admin/history?collection=audit&limit=1&offset=" + histOffset;
    const staffRelogin = await call("POST", "/api/auth/login",
      { email: "staff@test.in", password: "staff-password-123" });
    for (const [label, tok] of [["staff", staffRelogin.body.token],
        ["sales", salesTok], ["support", supportTok]]) {
      const hr = await call("GET", histPath, null, { Authorization: "Bearer " + tok });
      const blob = JSON.stringify(hr.body.records || []);
      const leaks = ["Zoya", "Khan", "Rose Lane", "9812345678", "302001"].filter(x => blob.includes(x));
      check("laneC2 history masked for " + label,
        hr.status === 200 && leaks.length === 0 && blob.includes("[masked]"),
        hr.status + " leaks=" + leaks.join(","));
    }
    for (const [label, tok] of [["marketer", mktTok], ["warehouse", whTok], ["viewer", viewerToken]]) {
      const hr = await call("GET", histPath, null, { Authorization: "Bearer " + tok });
      check("laneC2 history forbidden for " + label, hr.status === 403, hr.status);
    }
    const mgrHist = await call("GET", histPath, null, { Authorization: "Bearer " + mgrTok });
    const mgrHistBlob = JSON.stringify(mgrHist.body.records || []);
    check("laneB history masked for manager (safe default)",
      mgrHist.status === 200 && !mgrHistBlob.includes("Zoya Khan") &&
      !mgrHistBlob.includes("9812345678") && mgrHistBlob.includes("[masked]"));

    // R1/R2 (checker 2026-12-10): server Copilot summary must not leak
    // today's order value to non-finance roles (full state server-side),
    // and evidence links must be role-filtered in every intent.
    for (const [label, tok] of [["staff", staffRelogin.body.token],
        ["sales", salesTok], ["support", supportTok], ["warehouse", whTok],
        ["viewer", viewerToken], ["marketer", mktTok], ["manager", mgrTok]]) {
      const cr = await call("POST", "/api/copilot",
        { question: "aaj ka summary do" }, { Authorization: "Bearer " + tok });
      check("R1 copilot summary no money for " + label,
        cr.status === 200 && cr.body.intent === "summary" &&
        !String(cr.body.answer).includes("₹") &&
        !String(cr.body.answer).includes("order value"),
        cr.status + " " + String(cr.body.answer).slice(0, 120));
    }
    {
      // Positive control when today actually has order value on record.
      const ogr = await call("GET", "/api/admin/state", null,
        { Authorization: "Bearer " + token });
      const today = String(ogr.body.state.today).slice(0, 10);
      const todayValue = ogr.body.state.orders
        .filter(o => o.status !== "cancelled" &&
          String(o.createdAt).slice(0, 10) === today)
        .reduce((n, o) => n + (o.total || 0), 0);
      const ocr = await call("POST", "/api/copilot",
        { question: "aaj ka summary do" }, { Authorization: "Bearer " + token });
      check("R1 copilot summary keeps money for owner",
        ocr.status === 200 && (todayValue === 0 ||
          (String(ocr.body.answer).includes("₹") &&
           String(ocr.body.answer).includes("order value"))),
        "todayValue=" + todayValue + " " + String(ocr.body.answer).slice(0, 120));
    }
    {
      const cr = await call("POST", "/api/copilot",
        { question: "is mahine revenue kitna hai" },
        { Authorization: "Bearer " + mgrTok });
      check("laneB copilot revenue refused/no money for manager",
        cr.status === 200 && !String(cr.body.answer).includes("₹"),
        cr.status + " " + String(cr.body.answer).slice(0, 120));
    }
    {
      const cr = await call("POST", "/api/copilot",
        { question: "sabse zyada bikne wala product kaun sa hai" },
        { Authorization: "Bearer " + mktTok });
      check("R2 marketer top-product evidence has no Orders link",
        cr.status === 200 && cr.body.intent === "top-product" &&
        !(cr.body.evidence || []).some(e => e.module === "orders"),
        JSON.stringify(cr.body.evidence));
      const sr2 = await call("POST", "/api/copilot",
        { question: "kitne orders pack karne hain" },
        { Authorization: "Bearer " + supportTok });
      check("R2 support orders-pending evidence has no Shipping link",
        sr2.status === 200 && sr2.body.intent === "orders-pending" &&
        !(sr2.body.evidence || []).some(e => e.module === "shipping"),
        JSON.stringify(sr2.body.evidence));
    }
  }

  // graceful 6MB guard
  rr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
  const huge = JSON.parse(JSON.stringify(rr.body.state));
  huge.settings.pad = "x".repeat(6_100_000);
  rr = await call("PUT", "/api/admin/state", { state: huge, version: rr.body.version }, { Authorization: "Bearer " + token });
  check("laneB oversize PUT graceful 413 state_too_large", rr.status === 413 && rr.body.code === "state_too_large",
    rr.status + " " + JSON.stringify(rr.body).slice(0, 120));
}

// --- Lane B monitoring/alerting: health detail, thresholds, webhook, logs ---
{
  let mr = await call("GET", "/api/health");
  check("laneB-mon health status/checks + honest not_connected integrations",
    mr.status === 200 && mr.body.status === "ok" && mr.body.checks.db === true &&
    mr.body.integrations.ownerNotification === "not_connected" &&
    mr.body.integrations.apiErrorTracking === "not_connected", JSON.stringify(mr.body));
  // DB down -> 503 degraded (uptime monitor alerts on status code alone)
  const downRes = await worker.fetch(
    new Request("https://vaanijyam-api.vaanijyam.workers.dev/api/health"),
    { DB: { prepare: () => ({ first: async () => { throw new Error("down"); } }) } });
  const downBody = await downRes.json();
  check("laneB-mon health DB-down is 503 degraded", downRes.status === 503 && downBody.ok === false && downBody.status === "degraded");

  mr = await call("GET", "/api/admin/monitoring", null, { Authorization: "Bearer " + viewerToken });
  check("laneB-mon monitoring forbidden for viewer", mr.status === 403);
  mr = await call("GET", "/api/admin/monitoring", null, { Authorization: "Bearer " + token });
  const mon = mr.body.monitoring || {};
  const codes = (mon.alerts || []).map(a => a.code);
  check("laneB-mon owner monitoring report with all alert codes + thresholds",
    mr.status === 200 && ["backup_stale", "state_payload_large", "suspicious_login",
      "payment_mismatch", "stock_inconsistency", "cod_unverified_expiring",
      "api_errors", "owner_notification"].every(c => codes.includes(c)) &&
    mon.thresholds.backupStaleWarnHours === 25 && mon.snapshot.count >= 1 &&
    mon.integrations.ownerNotification === "not_connected", codes.join(","));
  check("laneB-mon monitoring payload carries no PII",
    !/@test\.in/.test(JSON.stringify(mon)) && !/9000000/.test(JSON.stringify(mon)));

  // Suspicious login: 12 synthetic failures inside 15m trips the warn threshold.
  const insFail = sqlite.prepare("INSERT INTO login_attempts(email,ip,at,success) VALUES(?,?,?,0)");
  for (let i = 0; i < 12; i++) insFail.run("probe@test.in", "10.0.0.9", Date.now() - i * 1000);
  mr = await call("GET", "/api/admin/monitoring", null, { Authorization: "Bearer " + token });
  const loginAlert = mr.body.monitoring.alerts.find(a => a.code === "suspicious_login");
  check("laneB-mon suspicious_login alert fires at threshold",
    loginAlert.status === "alert" && loginAlert.severity === "warn" && loginAlert.value >= 12,
    JSON.stringify(loginAlert));

  // Payment mismatch + stock inconsistency: inject, detect, remove, clear.
  sqlite.prepare("INSERT INTO finance_entries(id,demo,kind,order_id,amount,status,at,data,updated_at) VALUES('PAY-ORPHAN-MON',0,'payment','ORD-MISSING-MON',100,'collected','2026-12-09',?,?)")
    .run(JSON.stringify({ id: "PAY-ORPHAN-MON", orderId: "ORD-MISSING-MON", amount: 100, method: "COD", status: "collected" }), new Date().toISOString());
  const someProduct = sqlite.prepare("SELECT id FROM products LIMIT 1").get().id;
  sqlite.prepare("INSERT INTO stock_ledger(id,demo,product_id,size,type,qty,ref,at,data,updated_at) VALUES('LED-MON-NEG',0,?,'M','reservation',999999,'mon','2026-12-09',?,?)")
    .run(someProduct, JSON.stringify({ id: "LED-MON-NEG", productId: someProduct, size: "M", type: "reservation", qty: 999999 }), new Date().toISOString());
  mr = await call("GET", "/api/admin/monitoring", null, { Authorization: "Bearer " + token });
  const payAlert = mr.body.monitoring.alerts.find(a => a.code === "payment_mismatch");
  const stockAlert = mr.body.monitoring.alerts.find(a => a.code === "stock_inconsistency");
  check("laneB-mon payment_mismatch + stock_inconsistency critical on injected faults",
    payAlert.severity === "critical" && payAlert.value >= 1 &&
    stockAlert.severity === "critical" && stockAlert.value >= 1,
    JSON.stringify({ payAlert, stockAlert }));
  sqlite.prepare("DELETE FROM finance_entries WHERE id='PAY-ORPHAN-MON'").run();
  sqlite.prepare("DELETE FROM stock_ledger WHERE id='LED-MON-NEG'").run();
  mr = await call("GET", "/api/admin/monitoring", null, { Authorization: "Bearer " + token });
  check("laneB-mon mismatch alerts clear after fault removal",
    mr.body.monitoring.alerts.find(a => a.code === "payment_mismatch").status === "ok" &&
    mr.body.monitoring.alerts.find(a => a.code === "stock_inconsistency").status === "ok");

  // Owner notification webhook: connect-ready, codes only, throttled hourly.
  const hookCalls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("alerts.example.test")) {
      hookCalls.push(JSON.parse(opts.body));
      return { ok: true, status: 200, json: async () => ({}) };
    }
    return realFetch(url, opts);
  };
  try {
    await worker.scheduled({}, { DB, ALERT_WEBHOOK_URL: "https://alerts.example.test/hook" }, null);
    await worker.scheduled({}, { DB, ALERT_WEBHOOK_URL: "https://alerts.example.test/hook" }, null);
  } finally { globalThis.fetch = realFetch; }
  check("laneB-mon webhook sends active alerts once, throttled on repeat",
    hookCalls.length === 1 && hookCalls[0].alerts.some(a => a.code === "suspicious_login"),
    "calls=" + hookCalls.length + " " + JSON.stringify(hookCalls[0] || {}).slice(0, 160));
  check("laneB-mon webhook payload carries no PII",
    !/@test\.in|9000000|probe/.test(JSON.stringify(hookCalls)));
  mr = await call("GET", "/api/health", null, {}, { ALERT_WEBHOOK_URL: "https://alerts.example.test/hook" });
  check("laneB-mon health reports ownerNotification connected only when env set",
    mr.body.integrations.ownerNotification === "connected");
  mr = await call("GET", "/api/health", null, {}, { ALERT_WEBHOOK_URL: "http://insecure.example.test/hook" });
  check("laneB-mon non-https webhook is partially_configured, never sent",
    mr.body.integrations.ownerNotification === "partially_configured");

  // Structured log on snapshot integrity failure: JSON, route pattern, no id/PII.
  const latestSnap = sqlite.prepare("SELECT id FROM snapshots ORDER BY created_at DESC LIMIT 1").get();
  sqlite.prepare("UPDATE snapshots SET data=data||' ' WHERE id=?").run(latestSnap.id);
  const logLines = [];
  const realError = console.error;
  console.error = (...args) => logLines.push(args.join(" "));
  try {
    mr = await call("GET", "/api/admin/snapshot/" + latestSnap.id + "/export", null,
      { Authorization: "Bearer " + token });
  } finally { console.error = realError; }
  sqlite.prepare("UPDATE snapshots SET data=substr(data,1,length(data)-1) WHERE id=?").run(latestSnap.id);
  let parsedLog = null;
  try { parsedLog = JSON.parse(logLines[logLines.length - 1]); } catch {}
  check("laneB-mon integrity failure logs structured JSON without snapshot id/PII",
    mr.status === 500 && parsedLog && parsedLog.event === "snapshot_integrity_failed" &&
    parsedLog.path === "/api/admin/snapshot/:id/export" &&
    !logLines.join(" ").includes(latestSnap.id), logLines.join(" ").slice(0, 200));
}


// --- Lane A chaos + integration contracts (simulated payloads only) ---
{
  const ordersBefore = sqlite.prepare("SELECT COUNT(*) AS n FROM orders").get().n;
  // Provider webhooks are NOT connected: signed-looking simulated
  // payloads are refused honestly and move no money/stock/state.
  for (const provider of ["payment", "whatsapp", "courier"]) {
    const wr = await call("POST", "/api/webhooks/" + provider,
      { eventId: "sim-" + provider + "-1", type: "payment.captured",
        orderId: "VN-1", amount: 995 },
      { "X-Signature": "sha256=" + "a".repeat(64) });
    check("laneA webhook " + provider + " not_connected 503, no action",
      wr.status === 503 && wr.body.code === "integration_not_connected" &&
      wr.body.status === "not_connected", wr.status + " " + JSON.stringify(wr.body));
  }
  let wr = await call("POST", "/api/webhooks/unknown-provider", { eventId: "x" });
  check("laneA webhook unknown provider 404", wr.status === 404);
  wr = await call("GET", "/api/webhooks/payment");
  check("laneA webhook GET 405", wr.status === 405);
  check("laneA webhooks created no orders",
    sqlite.prepare("SELECT COUNT(*) AS n FROM orders").get().n === ordersBefore);
  wr = await call("GET", "/api/health");
  check("laneA health honest integration statuses",
    wr.body.integrations.paymentGateway === "not_connected" &&
    wr.body.integrations.whatsapp === "not_connected" &&
    wr.body.integrations.courier === "not_connected",
    JSON.stringify(wr.body.integrations));

  // Concurrent duplicate submit: same idempotency key + body in parallel
  // must create exactly one order; replay returns the same id.
  const dupBody = { customer: { name: "LaneA Dup", phone: "9000000031", city: "Jaipur",
      address: "Test address", pin: "302018" },
    items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" };
  const dupHeaders = { "Idempotency-Key": "laneA-dup-1", "CF-Connecting-IP": "10.0.0.31" };
  const dupResults = await Promise.all([
    call("POST", "/api/orders", dupBody, dupHeaders),
    call("POST", "/api/orders", dupBody, dupHeaders),
  ]);
  const dupOrders = sqlite.prepare("SELECT data FROM orders").all()
    .map(r => JSON.parse(r.data)).filter(o => o.customerPhone === "+91-9000000031");
  check("laneA concurrent duplicate submit creates exactly one order",
    dupOrders.length === 1 &&
    dupResults.some(r => r.status === 201 || r.status === 200),
    dupResults.map(r => r.status).join(",") + " orders=" + dupOrders.length);
  wr = await call("POST", "/api/orders", dupBody, dupHeaders);
  check("laneA duplicate replay returns original order",
    wr.status === 200 && wr.body.order.id === dupOrders[0].id);

  // Concurrent stock contention: two buyers race for the full remaining
  // stock of a size; exactly one wins, the other gets a clean 422.
  const cat = await call("GET", "/api/catalogue");
  let raceProd = null, raceSize = null;
  for (const p of cat.body.products) {
    if (!p.orderable) continue;
    const s = p.sizes.find(z => z.stock >= 1 && z.stock <= 3);
    if (s) { raceProd = p; raceSize = s; break; }
  }
  check("laneA stock-contention fixture found", !!raceProd,
    raceProd ? raceProd.name + " " + raceSize.size + " stock=" + raceSize.stock : "none");
  if (raceProd) {
    const mkRace = (phone, ip, key) => call("POST", "/api/orders",
      { customer: { name: "LaneA Race", phone, city: "Jaipur",
          address: "Test address", pin: "302018" },
        items: [{ productId: raceProd.id, size: raceSize.size, qty: raceSize.stock }],
        paymentMethod: "COD" },
      { "Idempotency-Key": key, "CF-Connecting-IP": ip });
    const race = await Promise.all([
      mkRace("9000000032", "10.0.0.32", "laneA-race-1"),
      mkRace("9000000033", "10.0.0.33", "laneA-race-2"),
    ]);
    const raceStatuses = race.map(r => r.status).sort();
    check("laneA concurrent stock contention: one 201, one clean 422, no oversell",
      raceStatuses[0] === 201 && raceStatuses[1] === 422,
      race.map(r => r.status + ":" + (r.body.error || r.body.order?.id)).join(" | "));
    const catAfter = await call("GET", "/api/catalogue");
    const afterSize = catAfter.body.products.find(p => p.id === raceProd.id)
      .sizes.find(z => String(z.size) === String(raceSize.size));
    check("laneA contention leaves available stock at exactly 0",
      afterSize.stock === 0, "stock=" + afterSize.stock);
  }

  // Expired session + garbage token are refused; fresh login still works.
  let sr = await call("POST", "/api/auth/login",
    { email: "owner@test.in", password: "test-password-123" });
  const expToken = sr.body.token;
  const hashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(expToken));
  const expHash = [...new Uint8Array(hashBuf)].map(x => x.toString(16).padStart(2, "0")).join("");
  sqlite.prepare("UPDATE sessions SET expires_at=0 WHERE token_hash=?").run(expHash);
  sr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + expToken });
  check("laneA expired session 401", sr.status === 401);
  sr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer garbage-token" });
  check("laneA garbage session 401", sr.status === 401);

  // Torn admin PUT: mid-batch failure rolls back whole save; version and
  // data unchanged; the same PUT then succeeds on retry.
  let gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
  const tornVersion = gr.body.version;
  const tornState = JSON.parse(JSON.stringify(gr.body.state));
  const whatsappBefore = tornState.settings.whatsapp;
  tornState.settings.whatsapp = "+91-9000000034";
  globalThis.__batchFault = "throw";
  let pr = await call("PUT", "/api/admin/state",
    { state: tornState, version: tornVersion }, { Authorization: "Bearer " + token });
  check("laneA torn admin PUT fails loudly", pr.status === 500, "status=" + pr.status);
  gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
  check("laneA torn PUT left version + data unchanged (no partial write)",
    gr.body.version === tornVersion && gr.body.state.settings.whatsapp === whatsappBefore,
    "v=" + gr.body.version + "/" + tornVersion);
  pr = await call("PUT", "/api/admin/state",
    { state: tornState, version: tornVersion }, { Authorization: "Bearer " + token });
  check("laneA retry after torn PUT succeeds once", pr.status === 200,
    pr.status + " " + JSON.stringify(pr.body).slice(0, 120));
  gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
  check("laneA retried PUT persisted exactly once",
    gr.body.version === tornVersion + 1 &&
    gr.body.state.settings.whatsapp === "+91-9000000034");
}

// --- Lane B: CORS allowlist + scheduled retention cleanup ---
{
  const corsProbe = async (origin) => {
    const res = await worker.fetch(new Request(
      "https://vaanijyam-api.vaanijyam.workers.dev/api/health",
      { method: "OPTIONS", headers: { Origin: origin } }), { DB });
    return res.headers.get("Access-Control-Allow-Origin");
  };
  check("laneB CORS prod origin allowed",
    await corsProbe("https://vaanijyam.pages.dev") === "https://vaanijyam.pages.dev");
  check("laneB CORS localhost dev origins allowed (exact list)",
    await corsProbe("http://localhost:8000") === "http://localhost:8000" &&
    await corsProbe("http://127.0.0.1:5500") === "http://127.0.0.1:5500");
  check("laneB CORS unknown origin not echoed",
    await corsProbe("https://evil.example") === "https://vaanijyam.pages.dev" &&
    await corsProbe("http://localhost:9999") === "https://vaanijyam.pages.dev");

  const idx = sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='rate_limits'")
    .all().map(r => r.name);
  check("laneB rate_limits indexes present (kind,ip,at)+(at)",
    idx.includes("idx_rate_limits_kind_ip_at") && idx.includes("idx_rate_limits_at"),
    idx.join(","));

  const now = Date.now(), day = 24 * 3600 * 1000;
  sqlite.prepare("INSERT INTO rate_limits(kind,ip,at) VALUES('laneB-old','10.9.9.9',?)").run(now - 8 * day);
  sqlite.prepare("INSERT INTO rate_limits(kind,ip,at) VALUES('laneB-new','10.9.9.9',?)").run(now - 3600 * 1000);
  sqlite.prepare("INSERT INTO login_attempts(email,ip,at,success) VALUES('old@test.in','10.9.9.9',?,0)").run(now - 31 * day);
  sqlite.prepare("INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES('laneb-expired','x',?,?)")
    .run(now - 1000, new Date(now - 8 * day).toISOString());
  sqlite.prepare("INSERT INTO idempotency_keys(key,order_id,response,created_at) VALUES('laneb-old-key','x','{}',?)")
    .run(new Date(now - 31 * day).toISOString());
  await worker.scheduled({}, { DB }, null);
  const rl = sqlite.prepare("SELECT kind FROM rate_limits WHERE kind LIKE 'laneB-%'").all().map(r => r.kind);
  check("laneB scheduled retention deletes old rate_limits, keeps recent",
    rl.length === 1 && rl[0] === "laneB-new", rl.join(","));
  check("laneB scheduled retention clears old login_attempts/sessions/idempotency",
    sqlite.prepare("SELECT COUNT(*) n FROM login_attempts WHERE email='old@test.in'").get().n === 0 &&
    sqlite.prepare("SELECT COUNT(*) n FROM sessions WHERE token_hash='laneb-expired'").get().n === 0 &&
    sqlite.prepare("SELECT COUNT(*) n FROM idempotency_keys WHERE key='laneb-old-key'").get().n === 0);
}

// --- Lane E: torn-read sandwich / events fencing / snapshot fencing /
// --- heartbeat expiry + periodic heartbeat (fault injection) ---
{
  const metaVal = k => { const r = sqlite.prepare("SELECT value FROM meta WHERE key=?").get(k); return r ? r.value : null; };
  const setMeta = (k, v) => sqlite.prepare("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k, String(v));
  const versionNow = () => parseInt(metaVal("stateVersion"), 10);
  const auth = { Authorization: "Bearer " + token };
  const isStateVersionRead = (sql, params) =>
    sql === "SELECT value FROM meta WHERE key=?" && params[0] === "stateVersion";

  // Phase-0 scale decision: events stay in admin GET (analytics reads
  // them) but capped, with honest truncation totals — not excluded.
  let gr = await call("GET", "/api/admin/state", null, auth);
  check("laneE admin GET events capped not excluded",
    gr.body.state.events.length > 0 && gr.body.state.events.length <= 5000 &&
    gr.body.sync.truncated.events.total > 5000 &&
    gr.body.state.events.length === gr.body.sync.truncated.events.returned,
    "returned=" + gr.body.state.events.length + " total=" + gr.body.sync.truncated.events.total);

  // 1a. Torn GET retry: a save commits mid-load (product + settings +
  // version move after products were read). Sandwich must retry and
  // return the new version whole, never old-product/new-settings mix.
  const v0 = gr.body.version;
  const prodId = gr.body.state.products[0].id;
  const name0 = gr.body.state.products[0].name;
  const whatsapp0 = gr.body.state.settings.whatsapp;
  const mutateTorn = (name, whatsapp) => {
    const prow = JSON.parse(sqlite.prepare("SELECT data FROM products WHERE id=?").get(prodId).data);
    prow.name = name;
    sqlite.prepare("UPDATE products SET data=? WHERE id=?").run(JSON.stringify(prow), prodId);
    const srow = JSON.parse(sqlite.prepare("SELECT data FROM settings WHERE id='main'").get().data);
    if (whatsapp === undefined) delete srow.whatsapp; else srow.whatsapp = whatsapp;
    sqlite.prepare("UPDATE settings SET data=? WHERE id='main'").run(JSON.stringify(srow));
    setMeta("stateVersion", versionNow() + 1);
  };
  globalThis.__afterQuery = async (sql) => {
    if (!sql.startsWith("SELECT data FROM products")) return;
    globalThis.__afterQuery = null;
    mutateTorn("LaneE Torn Probe", "+91-9000000041");
  };
  try { gr = await call("GET", "/api/admin/state", null, auth); }
  finally { globalThis.__afterQuery = null; }
  check("laneE torn GET retries to one whole version",
    gr.status === 200 && gr.body.version === v0 + 1 &&
    gr.body.state.products.find(p => p.id === prodId).name === "LaneE Torn Probe" &&
    gr.body.state.settings.whatsapp === "+91-9000000041",
    "status=" + gr.status + " v=" + gr.body.version + "/" + (v0 + 1));
  mutateTorn(name0, whatsapp0);
  gr = await call("GET", "/api/admin/state", null, auth);
  check("laneE torn probe restored cleanly",
    gr.status === 200 && gr.body.version === v0 + 2 &&
    gr.body.state.products.find(p => p.id === prodId).name === name0);

  // 1b. Torn GET exhaustion: version moves on every attempt -> bounded
  // retries then honest 409, never a torn 200.
  const v1 = versionNow();
  let tornAttempts = 0;
  globalThis.__afterQuery = async (sql) => {
    if (!sql.startsWith("SELECT data FROM products")) return;
    tornAttempts++;
    setMeta("stateVersion", versionNow() + 1);
  };
  try { gr = await call("GET", "/api/admin/state", null, auth); }
  finally { globalThis.__afterQuery = null; }
  check("laneE torn GET bounded retries then 409",
    gr.status === 409 && tornAttempts === 3 && versionNow() === v1 + 3,
    "status=" + gr.status + " attempts=" + tornAttempts);
  gr = await call("GET", "/api/admin/state", null, auth);
  check("laneE GET recovers after torn exhaustion",
    gr.status === 200 && gr.body.version === v1 + 3);

  // 2. Events fencing: lock stolen + successor seq written after our
  // seq read. Guarded batch must abort whole: no event row, successor
  // seq not clobbered, honest 409. Retry then lands rows+seq together.
  const seqBefore = JSON.parse(metaVal("seq") || "{}");
  const evCountBefore = sqlite.prepare("SELECT COUNT(*) n FROM analytics_events").get().n;
  const sentinelSeq = { ...seqBefore, event: (seqBefore.event || 0) + 100000 };
  globalThis.__afterQuery = async (sql, params) => {
    if (!(sql === "SELECT value FROM meta WHERE key=?" && params[0] === "seq")) return;
    globalThis.__afterQuery = null;
    setMeta("writeLock", "lock_stolen|" + (Date.now() + 30000));
    setMeta("seq", JSON.stringify(sentinelSeq));
  };
  let er;
  try {
    er = await call("POST", "/api/events",
      { events: [{ type: "page_view", sessionId: "S-laneE", path: "/shop" }] });
  } finally { globalThis.__afterQuery = null; }
  check("laneE events lock-loss aborts batch, successor seq intact",
    er.status === 409 &&
    JSON.parse(metaVal("seq")).event === sentinelSeq.event &&
    sqlite.prepare("SELECT COUNT(*) n FROM analytics_events").get().n === evCountBefore &&
    sqlite.prepare("SELECT COUNT(*) n FROM cas_guard").get().n === 0,
    "status=" + er.status);
  setMeta("seq", JSON.stringify(seqBefore));
  setMeta("writeLock", "");
  er = await call("POST", "/api/events",
    { events: [{ type: "page_view", sessionId: "S-laneE", path: "/shop" }] });
  const seqAfter = JSON.parse(metaVal("seq") || "{}");
  const landed = sqlite.prepare("SELECT data FROM analytics_events WHERE id=?")
    .get("EVT-" + ((seqBefore.event || 0) + 1));
  check("laneE events retry lands row+seq atomically in one batch",
    er.status === 200 && er.body.accepted === 1 &&
    seqAfter.event === (seqBefore.event || 0) + 1 &&
    !!landed && JSON.parse(landed.data).sessionId === "S-laneE" &&
    sqlite.prepare("SELECT COUNT(*) n FROM cas_guard").get().n === 0,
    JSON.stringify(er.body));

  // 3. Snapshot fencing: lock stolen after load (2nd sandwich read),
  // before insert. Guarded insert must refuse: 409, no snapshot row.
  const snapCount = () => sqlite.prepare("SELECT COUNT(*) n FROM snapshots").get().n;
  const snapsBefore = snapCount();
  let svReads = 0;
  globalThis.__afterQuery = async (sql, params) => {
    if (!isStateVersionRead(sql, params)) return;
    if (++svReads === 2) {
      globalThis.__afterQuery = null;
      setMeta("writeLock", "lock_stolen|" + (Date.now() + 30000));
    }
  };
  let sr2;
  try { sr2 = await call("POST", "/api/admin/snapshot", {}, auth); }
  finally { globalThis.__afterQuery = null; }
  check("laneE snapshot insert fenced on lock loss",
    sr2.status === 409 && snapCount() === snapsBefore, "status=" + sr2.status);
  setMeta("writeLock", "");
  sr2 = await call("POST", "/api/admin/snapshot", {}, auth);
  check("laneE snapshot retry succeeds under live lock",
    sr2.status === 201 && snapCount() === snapsBefore + 1, "status=" + sr2.status);

  // 4. Expired holder cannot resurrect: lease expires after PUT load;
  // pre-commit heartbeat is expiry-guarded, so save aborts 409 with
  // version+data unchanged. Same PUT then succeeds under a live lease.
  gr = await call("GET", "/api/admin/state", null, auth);
  const putVersion = gr.body.version;
  const putState = JSON.parse(JSON.stringify(gr.body.state));
  const whatsappBefore = putState.settings.whatsapp;
  putState.settings.whatsapp = "+91-9000000042";
  svReads = 0;
  globalThis.__afterQuery = async (sql, params) => {
    if (!isStateVersionRead(sql, params)) return;
    if (++svReads === 2) {
      globalThis.__afterQuery = null;
      const lock = metaVal("writeLock") || "";
      setMeta("writeLock", lock.split("|")[0] + "|1"); // same token, expired
    }
  };
  let pr2;
  try {
    pr2 = await call("PUT", "/api/admin/state",
      { state: putState, version: putVersion }, auth);
  } finally { globalThis.__afterQuery = null; }
  gr = await call("GET", "/api/admin/state", null, auth);
  check("laneE expired lease cannot resurrect or save",
    pr2.status === 409 && gr.body.version === putVersion &&
    gr.body.state.settings.whatsapp === whatsappBefore,
    "status=" + pr2.status + " v=" + gr.body.version + "/" + putVersion);
  pr2 = await call("PUT", "/api/admin/state",
    { state: putState, version: putVersion }, auth);
  check("laneE PUT retry under live lease succeeds",
    pr2.status === 200, "status=" + pr2.status);
  gr = await call("GET", "/api/admin/state", null, auth);
  const restoreState = JSON.parse(JSON.stringify(gr.body.state));
  if (whatsappBefore === undefined) delete restoreState.settings.whatsapp;
  else restoreState.settings.whatsapp = whatsappBefore;
  await call("PUT", "/api/admin/state",
    { state: restoreState, version: gr.body.version }, auth);

  // 3b. Periodic heartbeat: hold the lock ~11s inside snapshot load
  // with lease shortened to 12s; the 10s heartbeat must extend it
  // (token+expiry guarded) so the fenced insert still lands, and the
  // lock is released cleanly afterwards.
  const snapsBeforeHb = snapCount();
  let hbRemainingMs = null;
  globalThis.__afterQuery = async (sql) => {
    if (!sql.startsWith("SELECT data FROM products")) return;
    globalThis.__afterQuery = null;
    const lockTokenPart = (metaVal("writeLock") || "").split("|")[0];
    setMeta("writeLock", lockTokenPart + "|" + (Date.now() + 12000));
    await new Promise(res => setTimeout(res, 11000));
    const expiry = parseInt((metaVal("writeLock") || "").split("|")[1], 10);
    hbRemainingMs = expiry - Date.now();
  };
  try { sr2 = await call("POST", "/api/admin/snapshot", {}, auth); }
  finally { globalThis.__afterQuery = null; }
  check("laneE 10s heartbeat extends live lease during long hold",
    sr2.status === 201 && snapCount() === snapsBeforeHb + 1 &&
    hbRemainingMs !== null && hbRemainingMs > 15000 &&
    (metaVal("writeLock") || "") === "",
    "status=" + sr2.status + " remainingMs=" + hbRemainingMs);
}


// --- Lane C P0 closure: alert-receiver failure, Turnstile fail paths, scale caps ---
{
  const auth = { Authorization: "Bearer " + token };
  // Turnstile: mock verify FAIL (bad token) and siteverify throw both fail
  // closed 422 with no order; not_connected honesty already checked above.
  const ordBody = phone => ({ customer: { name: "Lane C", phone, city: "Jaipur",
    address: "Test address", pin: "302018" },
    items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" });
  const ordersForC = phone => sqlite.prepare(
    "SELECT COUNT(*) n FROM orders WHERE data LIKE ?").get("%" + phone + "%").n;
  const ordersBeforeC = ordersForC("9000000031") + ordersForC("9000000032");
  let cr = await call("POST", "/api/orders",
    { ...ordBody("9000000031"), turnstileToken: "bad-token" },
    { "Idempotency-Key": "lanec-ts-bad" }, { TURNSTILE_SECRET_KEY: "test-secret" });
  check("laneC turnstile bad token 422, no order (mock verify fail)",
    cr.status === 422 && ordersForC("9000000031") + ordersForC("9000000032") === ordersBeforeC, cr.status);
  const fetchBeforeTs = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("siteverify")) throw new Error("siteverify down");
    return fetchBeforeTs(url, opts);
  };
  try {
    cr = await call("POST", "/api/orders",
      { ...ordBody("9000000032"), turnstileToken: "good-token" },
      { "Idempotency-Key": "lanec-ts-down" }, { TURNSTILE_SECRET_KEY: "test-secret" });
  } finally { globalThis.fetch = fetchBeforeTs; }
  check("laneC turnstile siteverify unreachable fails closed 422, no order",
    cr.status === 422 && ordersForC("9000000031") + ordersForC("9000000032") === ordersBeforeC, cr.status);
  cr = await call("GET", "/api/config");
  check("laneC turnstile not_connected honest when neither key set",
    cr.body.turnstile.status === "not_connected" && cr.body.turnstile.siteKey === null);

  // Alert receiver synthetic FAILURE: 500 then throw. scheduled() must not
  // crash on notify failure, throttle must NOT be stamped (retry allowed),
  // structured alert_notify_failed logged without PII; success then stamps.
  sqlite.prepare("DELETE FROM meta WHERE key='lastAlertNotify'").run();
  const insFailC = sqlite.prepare("INSERT INTO login_attempts(email,ip,at,success) VALUES(?,?,?,0)");
  for (let i = 0; i < 12; i++) insFailC.run("lanec@test.in", "10.0.0.10", Date.now() - i * 1000);
  let hookMode = "500"; const hookHits = [];
  const fetchBeforeHook = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("alerts.example.test")) {
      hookHits.push(JSON.parse(opts.body));
      if (hookMode === "throw") throw new Error("receiver down");
      if (hookMode === "500") return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({}) };
    }
    return fetchBeforeHook(url, opts);
  };
  const errLines = []; const realErrC = console.error;
  console.error = (...a) => errLines.push(a.join(" "));
  let schedThrew = false;
  try {
    await worker.scheduled({}, { DB, ALERT_WEBHOOK_URL: "https://alerts.example.test/hook" }, null);
    hookMode = "throw";
    await worker.scheduled({}, { DB, ALERT_WEBHOOK_URL: "https://alerts.example.test/hook" }, null);
  } catch { schedThrew = true; }
  finally { console.error = realErrC; }
  const throttleAfterFail = sqlite.prepare(
    "SELECT value FROM meta WHERE key='lastAlertNotify'").get();
  check("laneC alert receiver 500+throw: scheduled survives, retry not throttled",
    !schedThrew && hookHits.length === 2 && !throttleAfterFail,
    "hits=" + hookHits.length + " threw=" + schedThrew);
  check("laneC alert_notify_failed structured log, no PII",
    errLines.some(l => { try { return JSON.parse(l).event === "alert_notify_failed"; } catch { return false; } }) &&
    !/@test\.in|9000000/.test(errLines.join(" ")), errLines.join(" ").slice(0, 160));
  hookMode = "ok";
  try {
    await worker.scheduled({}, { DB, ALERT_WEBHOOK_URL: "https://alerts.example.test/hook" }, null);
    await worker.scheduled({}, { DB, ALERT_WEBHOOK_URL: "https://alerts.example.test/hook" }, null);
  } finally { globalThis.fetch = fetchBeforeHook; }
  check("laneC alert receiver recovery sends once then throttles",
    hookHits.length === 3 &&
    !!sqlite.prepare("SELECT value FROM meta WHERE key='lastAlertNotify'").get() &&
    hookHits[2].alerts.some(a => a.code === "suspicious_login"),
    "hits=" + hookHits.length);

  // Scale Phase-0: automationRuns sync cap + mutation-preserving PUT merge,
  // history pagination for automationRuns/backupLog/messages.
  let autoRow = sqlite.prepare("SELECT id FROM automations LIMIT 1").get();
  if (!autoRow) { // earlier reset-demo lane may have cleared seed automations
    sqlite.prepare("INSERT INTO automations(id,demo,key_name,status,data,updated_at) VALUES('AUTO-LANEC',0,'lanec','on',?,?)")
      .run(JSON.stringify({ id: "AUTO-LANEC", key: "lanec", name: "Lane C", channel: "internal",
        consentRequired: "none", status: "on", provider: "Admin OS (internal)", lastRunDate: null }),
        new Date().toISOString());
    autoRow = { id: "AUTO-LANEC" };
  }
  const autoId = autoRow.id;
  const insRun = sqlite.prepare(
    "INSERT INTO automation_runs(id,demo,automation_id,date,data,updated_at) VALUES(?,0,?,'2026-12-09',?,?)");
  sqlite.exec("BEGIN");
  for (let i = 0; i < 2100; i++) {
    const id = "RUN-BULK-" + i;
    insRun.run(id, autoId, JSON.stringify({ id, automationId: autoId, date: "2026-12-09",
      triggerRef: "bulk", audienceCount: 1, eligibleCount: 0, excludedNoConsent: 0,
      action: "alert", status: "queued", result: "bulk" }), new Date().toISOString());
  }
  sqlite.exec("COMMIT");
  const runTotal = sqlite.prepare("SELECT COUNT(*) n FROM automation_runs").get().n;
  cr = await call("GET", "/api/admin/state", null, auth);
  check("laneC GET caps automationRuns 2000 with truncation flag",
    cr.body.state.automationRuns.length === 2000 &&
    cr.body.sync.truncated.automationRuns.returned === 2000 &&
    cr.body.sync.truncated.automationRuns.total === runTotal,
    JSON.stringify(cr.body.sync.truncated.automationRuns));
  const cappedC = cr.body.state, cappedVerC = cr.body.version;
  cappedC.automationRuns[cappedC.automationRuns.length - 1].status = "cancelled";
  cappedC.seq = { ...(cappedC.seq || {}), run: 99999 }; // bulk ids injected directly
  cr = await call("PUT", "/api/admin/state", { state: cappedC, version: cappedVerC }, auth);
  const runAfter = sqlite.prepare("SELECT COUNT(*) n FROM automation_runs").get().n;
  const lastRun = JSON.parse(sqlite.prepare(
    "SELECT data FROM automation_runs WHERE id='RUN-BULK-2099'").get().data);
  check("laneC capped PUT preserves full automationRuns + slice mutation",
    cr.status === 200 && runAfter === runTotal && lastRun.status === "cancelled",
    cr.status + " " + (cr.body.error || "") + " runs " + runAfter + "/" + runTotal);
  cr = await call("GET", "/api/admin/history?collection=automationRuns&limit=2&offset=0", null, auth);
  check("laneC history automationRuns paginated",
    cr.status === 200 && cr.body.records.length === 2 && cr.body.total === runTotal && cr.body.hasMore === true);
  cr = await call("GET", "/api/admin/history?collection=backupLog&limit=2", null, auth);
  check("laneC history backupLog paginated", cr.status === 200 && Array.isArray(cr.body.records));
  // Seed derived messages directly (reset-demo lane may have cleared chats).
  const insMsg = sqlite.prepare(
    "INSERT OR IGNORE INTO messages(id,demo,conversation_id,sender,data,updated_at) VALUES(?,0,'CHAT-LANEC',?,?,?)");
  for (let i = 0; i < 3; i++)
    insMsg.run("CHAT-LANEC::" + i, i % 2 ? "staff" : "customer",
      JSON.stringify({ id: "CHAT-LANEC::" + i, conversationId: "CHAT-LANEC",
        from: i % 2 ? "staff" : "customer", text: "laneC message " + i }),
      new Date().toISOString());
  const msgTotal = sqlite.prepare("SELECT COUNT(*) n FROM messages").get().n;
  cr = await call("GET", "/api/admin/history?collection=messages&limit=2", null, auth);
  check("laneC history messages paginated (owner unmasked)",
    cr.status === 200 && cr.body.total === msgTotal && cr.body.records.length === Math.min(2, msgTotal),
    "total=" + msgTotal);
  const convRow = sqlite.prepare(
    "SELECT conversation_id c, COUNT(*) n FROM messages GROUP BY conversation_id ORDER BY n DESC LIMIT 1").get();
  if (convRow) {
    cr = await call("GET", "/api/admin/history?collection=messages&limit=500&conversationId=" +
      encodeURIComponent(convRow.c), null, auth);
    check("laneC history messages conversationId filter exact",
      cr.status === 200 && cr.body.total === convRow.n &&
      cr.body.records.every(m => m.conversationId === convRow.c));
  }
  // Manager history: message text masked.
  await call("POST", "/api/auth/users",
    { name: "Lane C Manager", email: "lanecmgr@test.in", password: "lanec-mgr-pass-123", role: "manager" }, auth);
  const mgrLogin = await call("POST", "/api/auth/login",
    { email: "lanecmgr@test.in", password: "lanec-mgr-pass-123" });
  cr = await call("GET", "/api/admin/history?collection=messages&limit=5", null,
    { Authorization: "Bearer " + mgrLogin.body.token });
  check("laneC history messages text masked for manager",
    cr.status === 200 && cr.body.records.every(m => !("text" in m) || m.text === "[masked]"),
    JSON.stringify(cr.body.records[0] || {}).slice(0, 120));
}


// --- P0 closure Lane A: role x collection x field matrix, all 8 roles ---
{
  const p0Roles = ["manager", "staff", "sales", "support", "warehouse", "marketer", "viewer"];
  const p0Tok = { owner: token };
  for (const role of p0Roles) {
    let ur = await call("POST", "/api/auth/users",
      { name: "P0 " + role, email: "p0-" + role + "@test.in", password: "p0-matrix-pass-123", role },
      { Authorization: "Bearer " + token });
    ur = await call("POST", "/api/auth/login",
      { email: "p0-" + role + "@test.in", password: "p0-matrix-pass-123" });
    p0Tok[role] = ur.body.token;
  }
  check("P0 matrix users for all 7 non-owner roles",
    p0Roles.every(r => !!p0Tok[r]));
  const piiVisible = { owner: true, manager: false, staff: true, sales: true,
    support: true, warehouse: false, marketer: false, viewer: false };
  const monitoringOk = { owner: true, manager: true };
  const historyOk = { owner: true, manager: true, staff: true, sales: true, support: true };
  for (const role of ["owner", ...p0Roles]) {
    const auth = { Authorization: "Bearer " + p0Tok[role] };
    let gr = await call("GET", "/api/admin/state", null, auth);
    const fin = gr.body.state.payments.length + gr.body.state.expenses.length +
      gr.body.state.credits.length + gr.body.state.dayCloses.length;
    check("P0 " + role + " finance " + (role === "owner" ? "unmasked totals" : "stripped"),
      gr.status === 200 && (role === "owner"
        ? gr.body.state.orders.some(o => o.total > 0) : fin === 0), "fin=" + fin);
    check("P0 " + role + " customer PII " + (piiVisible[role] ? "visible" : "masked"),
      JSON.stringify(gr.body.state).includes("Zoya Khan") === !!piiVisible[role]);
    let mr2 = await call("GET", "/api/admin/monitoring", null, auth);
    check("P0 " + role + " monitoring " + (monitoringOk[role] ? "allowed" : "forbidden"),
      mr2.status === (monitoringOk[role] ? 200 : 403), mr2.status);
    let hr = await call("GET", "/api/admin/history?collection=audit&limit=1", null, auth);
    check("P0 " + role + " history " + (historyOk[role] ? "allowed" : "forbidden"),
      hr.status === (historyOk[role] ? 200 : 403), hr.status);
    let er = await call("GET", "/api/admin/export", null, auth);
    check("P0 " + role + " export " + (role === "owner" ? "allowed" : "forbidden"),
      er.status === (role === "owner" ? 200 : 403), er.status);
    // Positive mutation boundary: saving the state as served back is
    // accepted for every role except read-only viewer.
    gr = await call("GET", "/api/admin/state", null, auth);
    let pr3 = await call("PUT", "/api/admin/state",
      { state: gr.body.state, version: gr.body.version }, auth);
    check("P0 " + role + " save-back " + (role === "viewer" ? "read-only 403" : "accepted"),
      pr3.status === (role === "viewer" ? 403 : 200),
      pr3.status + " " + (pr3.body.error || ""));
  }
  const mgrAuth = { Authorization: "Bearer " + p0Tok.manager };
  // Manager deletion boundary: products/tasks are owner-only deletions.
  for (const coll of ["products", "tasks"]) {
    let gr = await call("GET", "/api/admin/state", null, mgrAuth);
    const st = JSON.parse(JSON.stringify(gr.body.state));
    st[coll] = st[coll].slice(1);
    let pr3 = await call("PUT", "/api/admin/state", { state: st, version: gr.body.version }, mgrAuth);
    check("P0 manager delete " + coll + " forbidden", pr3.status === 403,
      pr3.status + " " + (pr3.body.error || ""));
  }
  // Demo-flag flip guard: owner and manager alike.
  for (const [role, auth] of [["owner", { Authorization: "Bearer " + token }], ["manager", mgrAuth]]) {
    let gr = await call("GET", "/api/admin/state", null, auth);
    const st = JSON.parse(JSON.stringify(gr.body.state));
    const prod0 = st.products.find(x => !x.demo);
    prod0.demo = true;
    let pr3 = await call("PUT", "/api/admin/state", { state: st, version: gr.body.version }, auth);
    check("P0 " + role + " demo-flag flip forbidden", pr3.status === 403,
      pr3.status + " " + (pr3.body.error || ""));
  }
  // Audit append-only: owner rewriting an entry is refused.
  {
    let gr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
    const st = JSON.parse(JSON.stringify(gr.body.state));
    st.audit[st.audit.length - 1] = { ...st.audit[st.audit.length - 1], detail: "tampered-p0" };
    let pr3 = await call("PUT", "/api/admin/state", { state: st, version: gr.body.version },
      { Authorization: "Bearer " + token });
    check("P0 owner audit rewrite forbidden", pr3.status === 403,
      pr3.status + " " + (pr3.body.error || ""));
  }
  // Veto B1 regression: audit over the 3000 sync cap with a masked
  // detail inside the capped slice. Unchanged save-back must succeed
  // for every masked role (manager/warehouse/marketer); rewriting the
  // masked entry's detail must still be refused, original intact.
  {
    const auTotal0 = sqlite.prepare("SELECT COUNT(*) n FROM audit_log").get().n;
    let seq0 = sqlite.prepare("SELECT COALESCE(MAX(seq),0) m FROM audit_log").get().m;
    const insVetoAu = sqlite.prepare("INSERT INTO audit_log(id,demo,seq,actor,action,ref,at,data,updated_at) VALUES(?,0,?,'Owner','note',?,'2026-12-09',?,?)");
    sqlite.exec("BEGIN");
    for (let i = 0; i < Math.max(0, 3001 - auTotal0); i++)
      insVetoAu.run("AUD-VETO-B1-FILL-" + i, ++seq0, "veto-b1-fill-" + i,
        JSON.stringify({ at: "2026-12-09", actor: "Owner", action: "note",
          ref: "veto-b1-fill-" + i, detail: "fill" }), new Date().toISOString());
    insVetoAu.run("AUD-VETO-B1-MASKED", ++seq0, "veto-b1-masked",
      JSON.stringify({ at: "2026-12-09", actor: "Owner", action: "note",
        ref: "veto-b1-masked", detail: "call 9812345678 once" }), new Date().toISOString());
    for (let i = 1; i <= 2; i++)
      insVetoAu.run("AUD-VETO-B1-AFTER-" + i, ++seq0, "veto-b1-after-" + i,
        JSON.stringify({ at: "2026-12-09", actor: "Owner", action: "note",
          ref: "veto-b1-after-" + i, detail: "after" }), new Date().toISOString());
    sqlite.exec("COMMIT");
    for (const role of ["manager", "warehouse", "marketer"]) {
      const auth = { Authorization: "Bearer " + p0Tok[role] };
      let gr = await call("GET", "/api/admin/state", null, auth);
      const maskedEntry = gr.body.state.audit.find(a => a.ref === "veto-b1-masked");
      check("veto B1 " + role + " capped audit slice carries masked detail",
        gr.status === 200 && gr.body.sync.truncated.audit.total > gr.body.state.audit.length &&
        !!maskedEntry && maskedEntry.detail.includes("[masked]") &&
        !maskedEntry.detail.includes("9812345678"),
        JSON.stringify(gr.body.sync.truncated.audit) + " " + (maskedEntry && maskedEntry.detail));
      let pr3 = await call("PUT", "/api/admin/state",
        { state: gr.body.state, version: gr.body.version }, auth);
      check("veto B1 " + role + " unchanged capped masked save-back accepted",
        pr3.status === 200, pr3.status + " " + (pr3.body.error || ""));
    }
    const auBeforeRewrite = sqlite.prepare("SELECT COUNT(*) n FROM audit_log").get().n;
    for (const role of ["manager", "warehouse", "marketer"]) {
      const auth = { Authorization: "Bearer " + p0Tok[role] };
      let gr = await call("GET", "/api/admin/state", null, auth);
      const st = JSON.parse(JSON.stringify(gr.body.state));
      st.audit.find(a => a.ref === "veto-b1-masked").detail = "tampered-veto-b1";
      let pr3 = await call("PUT", "/api/admin/state",
        { state: st, version: gr.body.version }, auth);
      check("veto B1 " + role + " capped audit detail rewrite forbidden",
        pr3.status === 403, pr3.status + " " + (pr3.body.error || ""));
    }
    const auAfterRewrite = sqlite.prepare("SELECT COUNT(*) n FROM audit_log").get().n;
    const origDetail = JSON.parse(sqlite.prepare(
      "SELECT data FROM audit_log WHERE ref='veto-b1-masked'").get().data).detail;
    check("veto B1 original audit detail intact, no entries lost/added by rewrites",
      origDetail === "call 9812345678 once" && auAfterRewrite === auBeforeRewrite,
      origDetail + " au " + auAfterRewrite + "/" + auBeforeRewrite);
  }
  // Veto B2 regression: owner deleting one run from the capped
  // automationRuns slice must be refused, never silently delete the
  // truncated prefix; an unchanged capped save-back still succeeds.
  {
    let runTotal0 = sqlite.prepare("SELECT COUNT(*) n FROM automation_runs").get().n;
    if (runTotal0 <= 2000) {
      const autoRow2 = sqlite.prepare("SELECT id FROM automations LIMIT 1").get();
      const insVetoRun = sqlite.prepare(
        "INSERT INTO automation_runs(id,demo,automation_id,date,data,updated_at) VALUES(?,0,?,'2026-12-09',?,?)");
      sqlite.exec("BEGIN");
      for (let i = 0; runTotal0 + i <= 2000; i++) {
        const id = "RUN-VETO-B2-" + i;
        insVetoRun.run(id, autoRow2.id, JSON.stringify({ id, automationId: autoRow2.id,
          date: "2026-12-09", triggerRef: "veto-b2", audienceCount: 1, eligibleCount: 0,
          excludedNoConsent: 0, action: "alert", status: "queued", result: "veto-b2" }),
          new Date().toISOString());
      }
      sqlite.exec("COMMIT");
      runTotal0 = sqlite.prepare("SELECT COUNT(*) n FROM automation_runs").get().n;
    }
    const prefixRunId = sqlite.prepare(
      "SELECT id FROM automation_runs ORDER BY rowid ASC LIMIT 1").get().id;
    const ownerAuth = { Authorization: "Bearer " + token };
    let gr = await call("GET", "/api/admin/state", null, ownerAuth);
    const st = JSON.parse(JSON.stringify(gr.body.state));
    check("veto B2 owner automationRuns slice is capped",
      gr.body.sync.truncated.automationRuns.total === runTotal0 &&
      st.automationRuns.length < runTotal0,
      JSON.stringify(gr.body.sync.truncated.automationRuns));
    st.automationRuns.splice(1000, 1); // delete one run from the slice
    let pr3 = await call("PUT", "/api/admin/state",
      { state: st, version: gr.body.version }, ownerAuth);
    const runAfterDelete = sqlite.prepare("SELECT COUNT(*) n FROM automation_runs").get().n;
    const prefixAlive = !!sqlite.prepare(
      "SELECT id FROM automation_runs WHERE id=?").get(prefixRunId);
    check("veto B2 owner delete-one-from-capped-slice refused, prefix intact",
      pr3.status === 403 && runAfterDelete === runTotal0 && prefixAlive,
      pr3.status + " " + (pr3.body.error || "") + " runs " + runAfterDelete + "/" + runTotal0);
    gr = await call("GET", "/api/admin/state", null, ownerAuth);
    pr3 = await call("PUT", "/api/admin/state",
      { state: gr.body.state, version: gr.body.version }, ownerAuth);
    const runAfterSave = sqlite.prepare("SELECT COUNT(*) n FROM automation_runs").get().n;
    check("veto B2 owner unchanged capped save-back still accepted",
      pr3.status === 200 && runAfterSave === runTotal0,
      pr3.status + " " + (pr3.body.error || "") + " runs " + runAfterSave + "/" + runTotal0);
  }
  // Low role cannot create demo records.
  {
    const auth = { Authorization: "Bearer " + p0Tok.staff };
    let gr = await call("GET", "/api/admin/state", null, auth);
    const st = JSON.parse(JSON.stringify(gr.body.state));
    st.tasks.push({ id: "TASK-P0-DEMO", title: "demo", demo: true });
    let pr3 = await call("PUT", "/api/admin/state", { state: st, version: gr.body.version }, auth);
    check("P0 staff create demo record forbidden", pr3.status === 403,
      pr3.status + " " + (pr3.body.error || ""));
  }
  // Unknown role: safe-default deny, never unfiltered state.
  {
    sqlite.prepare("UPDATE users SET role='bogus-role' WHERE email='p0-viewer@test.in'").run();
    let gr = await call("GET", "/api/admin/state", null,
      { Authorization: "Bearer " + p0Tok.viewer });
    check("P0 unknown role denied admin state", gr.status === 403, gr.status);
    sqlite.prepare("UPDATE users SET role='viewer' WHERE email='p0-viewer@test.in'").run();
  }
  // Events dedup: same session+type+clientSeq replay inserts nothing.
  {
    const ev = { events: [{ type: "product_view", sessionId: "S-p0-dedup", productId: prod.id, seq: 7 }] };
    let e1 = await call("POST", "/api/events", ev);
    let e2 = await call("POST", "/api/events", ev);
    let e3 = await call("POST", "/api/events",
      { events: [{ type: "product_view", sessionId: "S-p0-dedup", productId: prod.id, seq: 8 }] });
    check("P0 events dedup replay accepted 0, new seq accepted 1",
      e1.body.accepted === 1 && e2.body.accepted === 0 && e3.body.accepted === 1,
      JSON.stringify([e1.body.accepted, e2.body.accepted, e3.body.accepted]));
    const dupRows = sqlite.prepare(
      "SELECT COUNT(*) n FROM analytics_events WHERE session_id='S-p0-dedup' AND dedup_key LIKE 'v2:%'").get().n;
    check("P0 events dedup v2 keys, replay inserted nothing (2 rows)", dupRows === 2, "rows=" + dupRows);
  }
  // Phase 2 lane C: analytics dedup v2 regressions.
  {
    const post = (events) => call("POST", "/api/events", { events });
    const rowsFor = (sid) => sqlite.prepare(
      "SELECT COUNT(*) n FROM analytics_events WHERE session_id=?").get(sid).n;
    // Clamp collision: seq >100000 distinct, stored unclamped, replay deduped.
    let a = await post([{ type: "product_view", sessionId: "S-c-clamp", productId: prod.id, seq: 100001 }]);
    let b = await post([{ type: "product_view", sessionId: "S-c-clamp", productId: prod.id, seq: 200000 }]);
    let c = await post([{ type: "product_view", sessionId: "S-c-clamp", productId: prod.id, seq: 100001 }]);
    const clampSeqs = sqlite.prepare(
      "SELECT data FROM analytics_events WHERE session_id='S-c-clamp'").all()
      .map(r => JSON.parse(r.data).clientSeq).sort((x, y) => x - y);
    check("laneC seq 100001 vs 200000 both accepted, replay 0, clientSeq unclamped",
      a.body.accepted === 1 && b.body.accepted === 1 && c.body.accepted === 0
      && JSON.stringify(clampSeqs) === "[100001,200000]",
      JSON.stringify([a.body.accepted, b.body.accepted, c.body.accepted, clampSeqs]));
    // Negative seqs distinct (old clamp collapsed them to 0).
    a = await post([{ type: "page_view", sessionId: "S-c-neg", path: "/n", seq: -1 }]);
    b = await post([{ type: "page_view", sessionId: "S-c-neg", path: "/n", seq: -2 }]);
    c = await post([{ type: "page_view", sessionId: "S-c-neg", path: "/n", seq: -1 }]);
    check("laneC negative seqs distinct, replay 0",
      a.body.accepted === 1 && b.body.accepted === 1 && c.body.accepted === 0,
      JSON.stringify([a.body.accepted, b.body.accepted, c.body.accepted]));
    // No-seq/no-identity: exact same-day replay deduped, different path counted,
    // duplicate inside one batch counted once.
    const noseq = { type: "page_view", sessionId: "S-c-noseq", path: "/a" };
    a = await post([noseq]); b = await post([noseq]);
    c = await post([{ ...noseq, path: "/b" }]);
    let d = await post([{ ...noseq, path: "/c" }, { ...noseq, path: "/c" }]);
    check("laneC no-seq replay 0, different path 1, in-batch duplicate once",
      a.body.accepted === 1 && b.body.accepted === 0 && c.body.accepted === 1
      && d.body.accepted === 1 && rowsFor("S-c-noseq") === 3,
      JSON.stringify([a.body.accepted, b.body.accepted, c.body.accepted, d.body.accepted, rowsFor("S-c-noseq")]));
    // Same seq, different product: distinct, not discarded (content in hash).
    const otherProd = sqlite.prepare("SELECT id FROM products WHERE id<>? LIMIT 1").get(prod.id).id;
    a = await post([
      { type: "product_view", sessionId: "S-c-collide", productId: prod.id, seq: 5 },
      { type: "product_view", sessionId: "S-c-collide", productId: otherProd, seq: 5 },
    ]);
    b = await post([{ type: "product_view", sessionId: "S-c-collide", productId: prod.id, seq: 5 }]);
    check("laneC same seq different product both accepted, exact replay 0",
      a.body.accepted === 2 && b.body.accepted === 0 && rowsFor("S-c-collide") === 2,
      JSON.stringify([a.body.accepted, b.body.accepted, rowsFor("S-c-collide")]));
    // Same seq+content, different client ts (seq reset / repeat): distinct.
    a = await post([{ type: "page_view", sessionId: "S-c-ts", path: "/t", seq: 1, ts: 1765000000000 }]);
    b = await post([{ type: "page_view", sessionId: "S-c-ts", path: "/t", seq: 1, ts: 1765000060000 }]);
    c = await post([{ type: "page_view", sessionId: "S-c-ts", path: "/t", seq: 1, ts: 1765000000000 }]);
    check("laneC same seq+content different ts both accepted, exact replay 0",
      a.body.accepted === 1 && b.body.accepted === 1 && c.body.accepted === 0,
      JSON.stringify([a.body.accepted, b.body.accepted, c.body.accepted]));
    // eventId identity: replay 0; same eventId different content accepted.
    a = await post([{ type: "page_view", sessionId: "S-c-eid", path: "/e", eventId: "ev-1" }]);
    b = await post([{ type: "page_view", sessionId: "S-c-eid", path: "/e", eventId: "ev-1" }]);
    c = await post([{ type: "page_view", sessionId: "S-c-eid", path: "/e2", eventId: "ev-1" }]);
    d = await post([{ type: "page_view", sessionId: "S-c-eid", path: "/e", clientEventId: "ev-2" }]);
    check("laneC eventId replay 0, same eventId different content 1, new eventId 1",
      a.body.accepted === 1 && b.body.accepted === 0 && c.body.accepted === 1 && d.body.accepted === 1,
      JSON.stringify([a.body.accepted, b.body.accepted, c.body.accepted, d.body.accepted]));
    // Invalid eventId / non-safe seq = absent identity (event still accepted,
    // exact replay deduped as no-identity, no clamped clientSeq stored).
    a = await post([{ type: "page_view", sessionId: "S-c-badid", path: "/x", eventId: "bad id!" }]);
    b = await post([{ type: "page_view", sessionId: "S-c-badid", path: "/x", eventId: "bad id!" }]);
    c = await post([{ type: "page_view", sessionId: "S-c-unsafe", path: "/u", seq: 9007199254740992 }]);
    d = await post([{ type: "page_view", sessionId: "S-c-unsafe", path: "/u", seq: 9007199254740992 }]);
    const unsafeRec = JSON.parse(sqlite.prepare(
      "SELECT data FROM analytics_events WHERE session_id='S-c-unsafe'").get().data);
    const longId = "a".repeat(81);
    const e1 = await post([{ type: "page_view", sessionId: "S-c-longid", path: "/y", eventId: longId }]);
    const e2 = await post([{ type: "page_view", sessionId: "S-c-longid", path: "/y", eventId: longId }]);
    check("laneC invalid/over-long eventId/non-safe seq absent identity, replay 0, no clientSeq",
      a.body.accepted === 1 && b.body.accepted === 0 && c.body.accepted === 1
      && d.body.accepted === 0 && !("clientSeq" in unsafeRec)
      && e1.body.accepted === 1 && e2.body.accepted === 0,
      JSON.stringify([a.body.accepted, b.body.accepted, c.body.accepted, d.body.accepted, e1.body.accepted, e2.body.accepted]));
    // Legacy compat: pre-v2 row blocks exact replay, not distinct content;
    // legacy clamped key blocks replay of a >100000 seq with same content.
    const legacyRec = (id, sid, path, clientSeq) => JSON.stringify({
      id, date: "2026-12-09", sessionId: sid, type: "view_item", source: "direct",
      medium: "", device: "mobile", path, productId: prod.id, clientSeq });
    sqlite.prepare("INSERT INTO analytics_events(id,demo,type,date,session_id,source,product_id,data,updated_at,dedup_key) VALUES(?,0,'view_item','2026-12-09',?,'direct',?,?,?,?)")
      .run("EVT-legacy-c1", "S-c-legacy", prod.id,
        legacyRec("EVT-legacy-c1", "S-c-legacy", "/legacy", 7),
        "2026-12-09T00:00:00.000Z", "S-c-legacy|view_item|7");
    sqlite.prepare("INSERT INTO analytics_events(id,demo,type,date,session_id,source,product_id,data,updated_at,dedup_key) VALUES(?,0,'view_item','2026-12-09',?,'direct',?,?,?,?)")
      .run("EVT-legacy-c2", "S-c-legacy2", prod.id,
        legacyRec("EVT-legacy-c2", "S-c-legacy2", "/legacy-clamp", 100000),
        "2026-12-09T00:00:00.000Z", "S-c-legacy2|view_item|100000");
    a = await post([{ type: "product_view", sessionId: "S-c-legacy", productId: prod.id, path: "/legacy", seq: 7 }]);
    b = await post([{ type: "product_view", sessionId: "S-c-legacy", productId: prod.id, path: "/other", seq: 7 }]);
    c = await post([{ type: "product_view", sessionId: "S-c-legacy2", productId: prod.id, path: "/legacy-clamp", seq: 200000 }]);
    d = await post([{ type: "product_view", sessionId: "S-c-legacy2", productId: prod.id, path: "/new", seq: 200001 }]);
    check("laneC legacy row blocks exact/clamped replay, distinct content accepted",
      a.body.accepted === 0 && b.body.accepted === 1 && c.body.accepted === 0 && d.body.accepted === 1,
      JSON.stringify([a.body.accepted, b.body.accepted, c.body.accepted, d.body.accepted]));
    // Concurrent identical batches: one batch worth accepted, one row per key.
    const conc = { events: [
      { type: "page_view", sessionId: "S-c-conc", path: "/1", seq: 1, ts: 1765000000000 },
      { type: "page_view", sessionId: "S-c-conc", path: "/2", seq: 2, ts: 1765000001000 },
    ] };
    const [r1, r2] = await Promise.all([
      call("POST", "/api/events", conc), call("POST", "/api/events", conc)]);
    check("laneC concurrent identical batches accepted once total",
      r1.body.accepted + r2.body.accepted === 2 && rowsFor("S-c-conc") === 2,
      JSON.stringify([r1.body.accepted, r2.body.accepted, rowsFor("S-c-conc")]));
    // Accepted overcount: EVT-id conflict (ON CONFLICT DO NOTHING) counts 0.
    const seqNow = JSON.parse(sqlite.prepare(
      "SELECT value FROM meta WHERE key='seq'").get().value);
    const blockerId = "EVT-" + ((seqNow.event || 0) + 1);
    sqlite.prepare("INSERT INTO analytics_events(id,demo,type,date,session_id,source,product_id,data,updated_at,dedup_key) VALUES(?,0,'session_start','2026-12-09','S-c-blocker','direct',NULL,?,?,NULL)")
      .run(blockerId, JSON.stringify({ id: blockerId, date: "2026-12-09",
        sessionId: "S-c-blocker", type: "session_start", source: "direct",
        medium: "", device: "mobile", path: "/blocker" }),
        "2026-12-09T00:00:00.000Z");
    a = await post([{ type: "page_view", sessionId: "S-c-overcount", path: "/o", seq: 1 }]);
    b = await post([{ type: "page_view", sessionId: "S-c-overcount", path: "/o", seq: 2 }]);
    sqlite.prepare("DELETE FROM analytics_events WHERE id=?").run(blockerId);
    check("laneC accepted counts inserted rows only (EVT conflict 0, next 1)",
      a.body.accepted === 0 && b.body.accepted === 1 && rowsFor("S-c-overcount") === 1,
      JSON.stringify([a.body.accepted, b.body.accepted, rowsFor("S-c-overcount")]));
  }
}

// --- Phase 2 Lane 3 D+E: webhook timeout, Turnstile hardening (mocks) ---
{
  const ordBody3 = phone => ({ customer: { name: "Lane3 DE", phone, city: "Jaipur",
    address: "Test address", pin: "302018" },
    items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" });
  const ordersFor3 = phone => sqlite.prepare(
    "SELECT COUNT(*) n FROM orders WHERE data LIKE ?").get("%" + phone + "%").n;
  const pinnedEnv = { TURNSTILE_SECRET_KEY: "test-secret",
    TURNSTILE_EXPECTED_HOSTNAME: "shop.example.test, vaanijyam.pages.dev",
    TURNSTILE_EXPECTED_ACTION: "checkout" };
  const freshTs = () => new Date().toISOString();
  let svMode = "match";
  const fetchBefore3 = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("siteverify")) {
      if (svMode === "hang") return new Promise(() => {}); // ignores abort signal
      if (svMode === "malformed")
        return { ok: true, status: 200, json: async () => { throw new Error("bad json"); } };
      const base = { success: true, hostname: "vaanijyam.pages.dev",
        action: "checkout", challenge_ts: freshTs() };
      if (svMode === "host-mismatch") base.hostname = "other.example.test";
      if (svMode === "action-mismatch") base.action = "login";
      if (svMode === "stale") base.challenge_ts = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      if (svMode === "bad-ts") base.challenge_ts = "not-a-date";
      if (svMode === "http500") return { ok: false, status: 500, json: async () => base };
      return { ok: true, status: 200, json: async () => base };
    }
    return fetchBefore3(url, opts);
  };
  try {
    let r3 = await call("POST", "/api/orders",
      { ...ordBody3("9000000041"), turnstileToken: "good-token" },
      { "Idempotency-Key": "lane3-ts-match" }, pinnedEnv);
    check("lane3 turnstile success+matching hostname/action/fresh ts passes",
      r3.status === 201 && ordersFor3("9000000041") === 1, r3.status);
    const failCases = [
      ["host-mismatch", "9000000042", "hostname mismatch"],
      ["action-mismatch", "9000000043", "action mismatch"],
      ["http500", "9000000044", "HTTP 500 with success:true body"],
      ["malformed", "9000000045", "malformed JSON"],
      ["stale", "9000000046", "stale challenge_ts"],
      ["bad-ts", "9000000047", "unparseable challenge_ts"],
    ];
    for (const [mode, phone, label] of failCases) {
      svMode = mode;
      r3 = await call("POST", "/api/orders",
        { ...ordBody3(phone), turnstileToken: "good-token" },
        { "Idempotency-Key": "lane3-ts-" + mode }, pinnedEnv);
      check("lane3 turnstile " + label + " fails closed 422, no order",
        r3.status === 422 && ordersFor3(phone) === 0, r3.status);
    }
    svMode = "hang";
    const t0 = Date.now();
    r3 = await call("POST", "/api/orders",
      { ...ordBody3("9000000048"), turnstileToken: "good-token" },
      { "Idempotency-Key": "lane3-ts-hang" }, pinnedEnv);
    const hangMs = Date.now() - t0;
    check("lane3 turnstile hanging siteverify fails closed 422 within deadline, no order",
      r3.status === 422 && ordersFor3("9000000048") === 0 && hangMs >= 4500 && hangMs < 15000,
      "status=" + r3.status + " ms=" + hangMs);
    svMode = "match";
    r3 = await call("POST", "/api/orders",
      { ...ordBody3("9000000048"), turnstileToken: "good-token" },
      { "Idempotency-Key": "lane3-ts-hang" }, pinnedEnv);
    check("lane3 turnstile hang did not burn idempotency claim (retry 201)",
      r3.status === 201 && ordersFor3("9000000048") === 1, r3.status);
  } finally { globalThis.fetch = fetchBefore3; }

  // Webhook: hanging receiver (honours abort, then ignores it) must not
  // hang scheduled(); throttle unstamped; recovery sends once, then throttles.
  // (Success/500/unavailable/throttle basics already covered laneB/laneC.)
  sqlite.prepare("DELETE FROM meta WHERE key='lastAlertNotify'").run();
  const insFail3 = sqlite.prepare("INSERT INTO login_attempts(email,ip,at,success) VALUES(?,?,?,0)");
  for (let i = 0; i < 12; i++) insFail3.run("lane3@test.in", "10.0.0.11", Date.now() - i * 1000);
  let hookMode3 = "hang-abort"; const hookHits3 = [];
  const fetchBeforeHook3 = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("alerts.example.test")) {
      hookHits3.push(hookMode3);
      if (hookMode3 === "hang-abort")
        return new Promise((_, reject) => {
          if (opts && opts.signal)
            opts.signal.addEventListener("abort", () => reject(new Error("aborted")));
        });
      if (hookMode3 === "hang-ignore") return new Promise(() => {});
      return { ok: true, status: 200, json: async () => ({}) };
    }
    return fetchBeforeHook3(url, opts);
  };
  const errLines3 = []; const realErr3 = console.error;
  console.error = (...a) => errLines3.push(a.join(" "));
  let schedThrew3 = false; const hookMs = [];
  try {
    for (const mode of ["hang-abort", "hang-ignore"]) {
      hookMode3 = mode;
      const t0 = Date.now();
      await worker.scheduled({}, { DB, ALERT_WEBHOOK_URL: "https://alerts.example.test/hook" }, null);
      hookMs.push(Date.now() - t0);
    }
  } catch { schedThrew3 = true; }
  finally { console.error = realErr3; }
  const throttleAfterHang = sqlite.prepare(
    "SELECT value FROM meta WHERE key='lastAlertNotify'").get();
  check("lane3 webhook hanging receiver (abort-honouring + abort-ignoring): scheduled completes, no throttle stamp",
    !schedThrew3 && hookHits3.length === 2 && !throttleAfterHang &&
    hookMs.every(ms => ms >= 4500 && ms < 15000),
    "hits=" + hookHits3.length + " ms=" + hookMs.join(",") + " threw=" + schedThrew3);
  check("lane3 webhook timeout logs alert_notify_failed, no PII",
    errLines3.some(l => { try { return JSON.parse(l).event === "alert_notify_failed"; } catch { return false; } }) &&
    !/@test\.in|9000000/.test(errLines3.join(" ")), errLines3.join(" ").slice(0, 160));
  hookMode3 = "ok";
  try {
    await worker.scheduled({}, { DB, ALERT_WEBHOOK_URL: "https://alerts.example.test/hook" }, null);
    await worker.scheduled({}, { DB, ALERT_WEBHOOK_URL: "https://alerts.example.test/hook" }, null);
  } finally { globalThis.fetch = fetchBeforeHook3; }
  check("lane3 webhook recovery after timeout sends once then throttles",
    hookHits3.length === 3 &&
    !!sqlite.prepare("SELECT value FROM meta WHERE key='lastAlertNotify'").get(),
    "hits=" + hookHits3.length);
}

// --- Phase 2 lane 1: B backupLog server-owned + H maskText ID corruption ---
{
  // Test hygiene: lane C's EVT-conflict probe leaves a synthetic
  // analytics_events row with data '{}' (no id/type), which makes every
  // later whole-state PUT fail validateState. Remove that probe row
  // only; it is not product data.
  sqlite.prepare("DELETE FROM analytics_events WHERE session_id='S-c-blocker' AND data='{}'").run();
  const bhTok = { owner: token };
  for (const role of ["manager", "warehouse", "staff"]) {
    await call("POST", "/api/auth/users",
      { name: "BH " + role, email: "bh-" + role + "@test.in", password: "bh-matrix-pass-123", role },
      { Authorization: "Bearer " + token });
    const ur = await call("POST", "/api/auth/login",
      { email: "bh-" + role + "@test.in", password: "bh-matrix-pass-123" });
    bhTok[role] = ur.body.token;
  }
  const bhAuth = role => ({ Authorization: "Bearer " + bhTok[role] });
  const now = new Date().toISOString();
  // Crafted phone-like hex ids (finding H): the digit run 8123456789 is
  // also the customer's real phone, so both the generic phone regex and
  // the known-phone literal pass would corrupt the id if id/*Id fields
  // were scrubbed.
  const custId = "CUST-9f8123456789abcdef0123";
  const ordId = "ORD-9f8123456789abcdef0123x";
  const cust0 = JSON.parse(sqlite.prepare("SELECT data FROM customers LIMIT 1").get().data);
  const cust = { ...cust0, id: custId, name: "Bh Crafted", phone: "8123456789",
    email: "bh-crafted@test.in", address: "1 Bh Lane, Jaipur 302001", pin: "302001", demo: false };
  sqlite.prepare("INSERT INTO customers(id,demo,name,phone,city,data,updated_at) VALUES(?,0,?,?,?,?,?)")
    .run(custId, cust.name, cust.phone, cust.city || "Jaipur", JSON.stringify(cust), now);
  const ord0 = JSON.parse(sqlite.prepare("SELECT data FROM orders LIMIT 1").get().data);
  const ord = { ...ord0, id: ordId, customerId: custId, customerName: cust.name,
    customerPhone: "8123456789", demo: false };
  sqlite.prepare("INSERT INTO orders(id,demo,customer_id,status,payment_method,payment_status,total,channel,created_at,data,updated_at) VALUES(?,0,?,?,?,?,?,?,?,?,?)")
    .run(ordId, custId, ord.status, ord.paymentMethod, ord.paymentStatus, ord.total,
      ord.channel, ord.createdAt, JSON.stringify(ord), now);
  const task0 = JSON.parse(sqlite.prepare("SELECT data FROM tasks LIMIT 1").get().data);
  const task = { ...task0, id: "TASK-BH-H1", demo: false,
    title: "Call 9812345678 re CUST-9f8765432109abcdef0123" };
  sqlite.prepare("INSERT INTO tasks(id,demo,status,due,data,updated_at) VALUES(?,0,?,?,?,?)")
    .run(task.id, task.status, task.due, JSON.stringify(task), now);
  // Legacy client-recorded backup entry: must be preserved untouched.
  sqlite.prepare("INSERT INTO backup_log(id,demo,data,updated_at) VALUES(?,0,?,?)")
    .run("BACKUP-LEGACY1", JSON.stringify({ id: "BACKUP-LEGACY1", kind: "export",
      format: "json", date: "2026-12-01", actor: "Legacy Actor" }), now);

  // H: manager GET keeps crafted ids verbatim, real PII still masked,
  // unchanged save-back accepted deterministically.
  let gr = await call("GET", "/api/admin/state", null, bhAuth("manager"));
  const mgrCust = gr.body.state.customers.find(c => c.id === custId);
  const mgrOrd = gr.body.state.orders.find(o => o.id === ordId);
  const mgrTask = gr.body.state.tasks.find(t => t.id === "TASK-BH-H1");
  check("lane1-H manager GET crafted customer/order ids intact, PII masked",
    !!mgrCust && !!mgrOrd && !mgrCust.phone && !mgrOrd.customerPhone &&
    mgrOrd.customerId === custId && !JSON.stringify(gr.body.state).includes("Bh Crafted"),
    JSON.stringify([mgrCust && mgrCust.id, mgrOrd && mgrOrd.id]));
  check("lane1-H manager free text: standalone phone masked, id token intact",
    !!mgrTask && mgrTask.title.includes("[masked]") &&
    mgrTask.title.includes("CUST-9f8765432109abcdef0123") &&
    !mgrTask.title.includes("9812345678"), mgrTask && mgrTask.title);
  let pr = await call("PUT", "/api/admin/state",
    { state: gr.body.state, version: gr.body.version }, bhAuth("manager"));
  check("lane1-H manager unchanged save-back accepted (crafted ids)",
    pr.status === 200, pr.status + " " + (pr.body.error || ""));
  // H: warehouse same mechanism via orders.
  gr = await call("GET", "/api/admin/state", null, bhAuth("warehouse"));
  const whOrd = gr.body.state.orders.find(o => o.id === ordId);
  check("lane1-H warehouse GET crafted order id intact, phone masked",
    !!whOrd && !whOrd.customerPhone && whOrd.customerId === custId,
    whOrd && whOrd.id);
  pr = await call("PUT", "/api/admin/state",
    { state: gr.body.state, version: gr.body.version }, bhAuth("warehouse"));
  check("lane1-H warehouse unchanged save-back accepted (crafted ids)",
    pr.status === 200, pr.status + " " + (pr.body.error || ""));

  // B: fabricated appends (even claiming verified/server) are stripped
  // for every role incl. owner; legacy history preserved.
  for (const role of ["manager", "warehouse", "staff", "owner"]) {
    gr = await call("GET", "/api/admin/state", null, bhAuth(role));
    const st = JSON.parse(JSON.stringify(gr.body.state));
    st.backupLog.push({ id: "BACKUP-FAB-" + role, kind: "export", format: "json",
      date: st.today, actor: "Forged Actor", verified: true, source: "server" });
    pr = await call("PUT", "/api/admin/state", { state: st, version: gr.body.version }, bhAuth(role));
    const og = await call("GET", "/api/admin/state", null, bhAuth("owner"));
    check("lane1-B " + role + " fabricated backupLog append stripped",
      pr.status === 200 && !og.body.state.backupLog.some(b => b.id === "BACKUP-FAB-" + role) &&
      og.body.state.backupLog.some(b => b.id === "BACKUP-LEGACY1"),
      pr.status + " " + (pr.body.error || ""));
  }
  // B: rewrite/delete attempt leaves history unchanged (strip, not brick).
  gr = await call("GET", "/api/admin/state", null, bhAuth("owner"));
  const logBefore = JSON.stringify(gr.body.state.backupLog);
  const stWipe = JSON.parse(JSON.stringify(gr.body.state));
  stWipe.backupLog = [];
  pr = await call("PUT", "/api/admin/state",
    { state: stWipe, version: gr.body.version }, bhAuth("owner"));
  gr = await call("GET", "/api/admin/state", null, bhAuth("owner"));
  check("lane1-B owner backupLog wipe stripped, history preserved",
    pr.status === 200 && JSON.stringify(gr.body.state.backupLog) === logBefore,
    pr.status + " " + (pr.body.error || ""));

  const verifiedLog = () => sqlite.prepare("SELECT data FROM backup_log ORDER BY rowid ASC").all()
    .map(r => JSON.parse(r.data)).filter(b => b.verified === true && b.source === "server");
  // B: snapshot writes exactly one verified entry matching id/sha.
  const vBeforeSnap = verifiedLog().length;
  let sr = await call("POST", "/api/admin/snapshot", {}, bhAuth("owner"));
  const snapEntries = verifiedLog().filter(b => b.format === "snapshot" &&
    b.snapshotId === (sr.body.snapshot && sr.body.snapshot.id));
  check("lane1-B snapshot writes one verified backupLog entry (id+sha match)",
    sr.status === 201 && verifiedLog().length === vBeforeSnap + 1 &&
    snapEntries.length === 1 && snapEntries[0].sha256 === sr.body.snapshot.sha256 &&
    snapEntries[0].kind === "export",
    sr.status + " " + JSON.stringify(snapEntries[0] || {}).slice(0, 160));
  // B: owner export writes a verified entry, present in returned state.
  const vBeforeExp = verifiedLog().length;
  let er = await call("GET", "/api/admin/export", null, bhAuth("owner"));
  const expEntry = (er.body.state.backupLog || []).slice(-1)[0];
  check("lane1-B owner export writes verified backupLog entry",
    er.status === 200 && verifiedLog().length === vBeforeExp + 1 &&
    !!expEntry && expEntry.verified === true && expEntry.source === "server" &&
    expEntry.format === "json",
    er.status + " " + JSON.stringify(expEntry || {}).slice(0, 160));
  // B+H: history endpoint returns legacy + verified; manager copy keeps
  // ids/sha verbatim (scrub-exempt), actor names are not PII here.
  let hr = await call("GET", "/api/admin/history?collection=backupLog&limit=500", null, bhAuth("manager"));
  const histSnap = (hr.body.records || []).find(b => b.snapshotId === sr.body.snapshot.id);
  check("lane1-B history backupLog: legacy + verified, manager ids/sha intact",
    hr.status === 200 && hr.body.records.some(b => b.id === "BACKUP-LEGACY1" && b.verified !== true) &&
    !!histSnap && histSnap.sha256 === sr.body.snapshot.sha256 && histSnap.verified === true,
    hr.status + " n=" + (hr.body.records || []).length);
  // B: cron scheduled snapshot writes verified entry as actor scheduled.
  sqlite.prepare("UPDATE snapshots SET created_at=?")
    .run(new Date(Date.now() - 25 * 3600 * 1000).toISOString());
  const vBeforeCron = verifiedLog().length;
  await worker.scheduled({}, { DB }, null);
  const cronEntries = verifiedLog().slice(vBeforeCron);
  check("lane1-B cron snapshot writes verified backupLog entry (scheduled)",
    cronEntries.length === 1 && cronEntries[0].actor === "scheduled" &&
    cronEntries[0].format === "snapshot",
    JSON.stringify(cronEntries).slice(0, 160));
  // B: reset-demo preserves verified + legacy entries (and its own
  // pre-reset snapshot entry).
  const vBeforeReset = verifiedLog().length;
  let rr = await call("POST", "/api/admin/reset-demo", { confirm: "RESET" }, bhAuth("owner"));
  gr = await call("GET", "/api/admin/state", null, bhAuth("owner"));
  check("lane1-B reset-demo preserves verified + legacy backupLog",
    rr.status === 200 && gr.body.state.backupLog.some(b => b.id === "BACKUP-LEGACY1") &&
    gr.body.state.backupLog.filter(b => b.verified === true).length === vBeforeReset + 1,
    rr.status + " " + (rr.body.error || "") +
    " verified=" + gr.body.state.backupLog.filter(b => b.verified === true).length +
    "/" + (vBeforeReset + 1));
}


// --- Regression fixes B1-B11 + A-lows (2026-12-10) ---
{
  await import(root + "/copy/admin/core.js");
  const Core = globalThis.AdminCore;
  const ownerAuth = { Authorization: "Bearer " + token };
  const mkRole = async (role) => {
    const email = "reg-" + role + "@test.in";
    await call("POST", "/api/auth/users",
      { name: "Reg " + role, email, password: "reg-password-123", role }, ownerAuth);
    const lr = await call("POST", "/api/auth/login", { email, password: "reg-password-123" });
    return { Authorization: "Bearer " + lr.body.token };
  };
  const auth = {};
  for (const role of ["manager", "staff", "sales", "support", "warehouse", "marketer"])
    auth[role] = await mkRole(role);
  const getSt = async (a) => (await call("GET", "/api/admin/state", null, a)).body;
  const putSt = async (a, g) => call("PUT", "/api/admin/state", { state: g.state, version: g.version }, a);
  const clone = (v) => JSON.parse(JSON.stringify(v));

  // B8 server order validation mirrors storefront.
  let rr = await call("POST", "/api/orders",
    { customer: { name: "Bad Phone", phone: "0000000000", city: "Jaipur", address: "X", pin: "302018" },
      items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" },
    { "Idempotency-Key": "reg-b8-phone" });
  check("B8 phone 0000000000 rejected 422", rr.status === 422, rr.body.error);
  rr = await call("POST", "/api/orders",
    { customer: { name: "Bad Pin", phone: "9000000031", city: "Jaipur", address: "X", pin: "000000" },
      items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" },
    { "Idempotency-Key": "reg-b8-pin" });
  check("B8 PIN 000000 rejected 422", rr.status === 422, rr.body.error);
  rr = await call("POST", "/api/orders",
    { customer: { name: "Bad Email", phone: "9000000032", city: "Jaipur", address: "X", pin: "302018", email: "garbage" },
      items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" },
    { "Idempotency-Key": "reg-b8-email" });
  check("B8 garbage email rejected 422", rr.status === 422, rr.body.error);

  // B7 distributed failures do not lock victim; disabled != success.
  await call("POST", "/api/auth/users",
    { name: "Reg Victim", email: "reg-victim@test.in", password: "victim-password-123", role: "staff" }, ownerAuth);
  for (let i = 1; i <= 10; i++)
    await call("POST", "/api/auth/login",
      { email: "reg-victim@test.in", password: "wrong-password" },
      { "CF-Connecting-IP": "10.9.0." + i });
  rr = await call("POST", "/api/auth/login",
    { email: "reg-victim@test.in", password: "victim-password-123" },
    { "CF-Connecting-IP": "10.9.9.9" });
  check("B7 victim correct login from fresh IP not locked", rr.status === 200, rr.status);
  const dis = await call("POST", "/api/auth/users",
    { name: "Reg Disabled", email: "reg-disabled@test.in", password: "disabled-password-123", role: "staff" }, ownerAuth);
  await call("POST", "/api/auth/users/manage", { id: dis.body.user.id, action: "disable" }, ownerAuth);
  rr = await call("POST", "/api/auth/login",
    { email: "reg-disabled@test.in", password: "disabled-password-123" },
    { "CF-Connecting-IP": "10.9.8.8" });
  const disAttempt = sqlite.prepare(
    "SELECT success FROM login_attempts WHERE email=? ORDER BY at DESC LIMIT 1")
    .get("reg-disabled@test.in");
  check("B7 disabled correct-password login 401 + recorded failure",
    rr.status === 401 && disAttempt && disAttempt.success === 0, rr.status);

  // Build a delivered COD order (owner transitions via core).
  rr = await call("POST", "/api/orders",
    { customer: { name: "Reg Customer", phone: "9000000021", city: "Jaipur", address: "1 Reg Lane", pin: "302018" },
      items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" },
    { "Idempotency-Key": "reg-b1-cod" });
  const codOrderId = rr.body.order.id, codTotal = rr.body.order.total;
  let g = await getSt(ownerAuth);
  const custId = g.state.orders.find(o => o.id === codOrderId).customerId;
  for (const action of ["verify_cod", "confirm", "pack", "ship", "deliver"]) {
    const t = Core.transitionOrder(g.state, codOrderId, action);
    if (!t.ok) throw new Error("setup transition " + action + ": " + t.error);
  }
  rr = await putSt(ownerAuth, g);
  check("B1 setup delivered COD order", rr.status === 200, rr.body.error);

  // B1 manager collect blocked (finance-masked), staff collect replays.
  g = await getSt(auth.manager);
  // Raw tamper (core itself rejects masked-zero totals): server must gate.
  const mgrOrd = g.state.orders.find(o => o.id === codOrderId);
  mgrOrd.paymentStatus = "collected"; mgrOrd.codCollectedAmount = 0;
  rr = await putSt(auth.manager, g);
  check("B1 manager Collect COD blocked 403", rr.status === 403, rr.body.error);
  g = await getSt(auth.staff);
  const collectRes = Core.transitionOrder(g.state, codOrderId, "collect_cod", { amountCollected: codTotal });
  rr = await putSt(auth.staff, g);
  let og = await getSt(ownerAuth);
  check("B1 staff Collect COD works, payment replayed server-side",
    collectRes.ok && rr.status === 200 &&
    og.state.orders.find(o => o.id === codOrderId).paymentStatus === "collected" &&
    og.state.payments.some(p => p.orderId === codOrderId && p.method === "COD" &&
      p.status === "collected" && p.amount === codTotal),
    rr.status + " " + (rr.body.error || ""));

  // B1 staff cancel prepaid-paid replays refund-pending payment.
  g = await getSt(ownerAuth);
  const pre = Core.createOrder(g.state, { customerId: custId,
    items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "Prepaid" });
  Core.transitionOrder(g.state, pre.order.id, "capture_prepaid");
  await putSt(ownerAuth, g);
  g = await getSt(auth.staff);
  Core.transitionOrder(g.state, pre.order.id, "cancel");
  rr = await putSt(auth.staff, g);
  og = await getSt(ownerAuth);
  check("B1 staff cancel prepaid-paid works, refund payment replayed",
    rr.status === 200 &&
    og.state.orders.find(o => o.id === pre.order.id).paymentStatus === "refund_pending" &&
    og.state.payments.some(p => p.orderId === pre.order.id &&
      p.status === "refund_pending" && p.amount === pre.order.total),
    rr.status + " " + (rr.body.error || ""));

  // B1 warehouse return approval creates store credit; manager blocked.
  g = await getSt(ownerAuth);
  const retRes = Core.createReturn(g.state, codOrderId);
  await putSt(ownerAuth, g);
  const retId = retRes.returnRecord.id;
  g = await getSt(auth.manager);
  Core.inspectReturn(g.state, retId, "approve", "restock");
  rr = await putSt(auth.manager, g);
  check("B1 manager return approval blocked 403", rr.status === 403, rr.body.error);
  g = await getSt(auth.warehouse);
  Core.inspectReturn(g.state, retId, "approve", "restock");
  rr = await putSt(auth.warehouse, g);
  og = await getSt(ownerAuth);
  const retAfter = og.state.returns.find(r => r.id === retId);
  const creditAfter = og.state.credits.find(c => c.returnId === retId);
  check("B1 warehouse return approval creates matching store credit",
    rr.status === 200 && retAfter.status === "approved" && retAfter.creditAmount > 0 &&
    !!creditAfter && creditAfter.amount === retAfter.creditAmount,
    rr.status + " " + (rr.body.error || "") + " credit=" + JSON.stringify(creditAfter || null));

  // B2 warehouse address fix persists with evidence; without, 403.
  rr = await call("POST", "/api/orders",
    { customer: { name: "Reg Addr", phone: "9000000022", city: "Jaipur", address: "Old Address", pin: "302018" },
      items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" },
    { "Idempotency-Key": "reg-b2-order" });
  const addrOrderId = rr.body.order.id;
  g = await getSt(auth.warehouse);
  let wo = g.state.orders.find(o => o.id === addrOrderId);
  wo.deliveryAddress = "99 Corrected Lane"; wo.deliveryCity = "Jaipur"; wo.deliveryPin = "302001";
  rr = await putSt(auth.warehouse, g);
  check("B2 warehouse address fix without evidence 403", rr.status === 403, rr.body.error);
  g = await getSt(auth.warehouse);
  wo = g.state.orders.find(o => o.id === addrOrderId);
  wo.deliveryAddress = "99 Corrected Lane"; wo.deliveryCity = "Jaipur"; wo.deliveryPin = "302001";
  wo.confirmation.attempts.push({ at: g.state.today, channel: "call", outcome: "address-fixed" });
  rr = await putSt(auth.warehouse, g);
  og = await getSt(ownerAuth);
  const addrAfter = og.state.orders.find(o => o.id === addrOrderId);
  check("B2 warehouse address fix persists (not silently reverted)",
    rr.status === 200 && addrAfter.deliveryAddress === "99 Corrected Lane" &&
    addrAfter.deliveryPin === "302001" && !addrAfter.customerPhone === false,
    rr.status + " " + (rr.body.error || "") + " " + addrAfter.deliveryAddress);

  // B3 fabricated consent rejected; recorded-consent flow works.
  g = await getSt(auth.staff);
  let cust = g.state.customers.find(c => c.id === custId);
  cust.consent = true;
  cust.consentDetail = { whatsapp: true, marketing: true, source: "fabricated", date: g.state.today, withdrawnDate: null };
  rr = await putSt(auth.staff, g);
  check("B3 staff fabricated consent rejected 403", rr.status === 403, rr.body.error);
  g = await getSt(auth.support);
  Core.recordConsent(g.state, custId, { marketing: true, source: "Recorded in Admin OS" });
  rr = await putSt(auth.support, g);
  og = await getSt(ownerAuth);
  check("B3 support recorded-consent flow preserved",
    rr.status === 200 && og.state.customers.find(c => c.id === custId).consent === true,
    rr.status + " " + (rr.body.error || ""));

  // B4 manager settings bypass closed.
  g = await getSt(auth.manager);
  g.state.settings.codHighValueThreshold = 1;
  rr = await putSt(auth.manager, g);
  check("B4 manager COD threshold change 403", rr.status === 403, rr.body.error);
  g = await getSt(auth.manager);
  g.state.settings.festival = { enabled: true, name: "RegFest", startsDate: null, cutoffDate: null, capacityOrders: null };
  rr = await putSt(auth.manager, g);
  check("B4 manager festival change 403", rr.status === 403, rr.body.error);
  g = await getSt(auth.manager);
  g.state.settings.copilotDrafts = [...(g.state.settings.copilotDrafts || []),
    { id: "DRAFT-REGX", sourceKey: "reg:1", title: "T", body: "B", evidence: [],
      status: "approved", createdBy: "Reg manager", createdAt: g.state.today,
      decidedBy: "Owner", decidedAt: g.state.today }];
  rr = await putSt(auth.manager, g);
  check("B4 manager pre-approved Copilot draft 403", rr.status === 403, rr.body.error);

  // B5 marketer self-approval / fabrication gates. Owner seeds records.
  g = await getSt(ownerAuth);
  const camp = Core.createCampaign(g.state, { name: "Reg Campaign", segmentKey: "all-customers" }).campaign;
  const post = Core.addPost(g.state, { caption: "Reg post" }).post;
  g.state.sitePages.push({ id: "PAGE-REGX", slug: "reg-policy", title: "Reg Policy", kind: "policy",
    status: "approved", bodySummary: "x", seoTitle: "x", seoDescription: "x",
    updatedDate: g.state.today, updatedBy: "Owner", approvedBy: "Owner", approvalDate: g.state.today });
  g.state.automations.push({ id: "AUTO-REGX", key: "reg-auto", name: "Reg Auto",
    description: "x", trigger: "x", channel: "whatsapp", consentRequired: "opt-in", status: "off" });
  g.state.messageTemplates.push({ id: "TPL-REGX", name: "Reg Tpl", category: "marketing",
    body: "Original body", variables: [], language: "en", status: "ready-for-approval",
    consentRequired: "opt-in" });
  g.state.reviews.push({ id: "REV-REGX", customerId: custId, orderId: null, rating: 5,
    status: "received", text: "Great", receivedDate: g.state.today });
  rr = await putSt(ownerAuth, g);
  check("B5 setup records", rr.status === 200, rr.body.error);
  const marketerTry = async (mutate) => {
    const mg = await getSt(auth.marketer);
    mutate(mg.state);
    return putSt(auth.marketer, mg);
  };
  rr = await marketerTry(st => { const c = st.campaigns.find(x => x.id === camp.id);
    c.status = "approved"; c.approvedBy = "Owner"; });
  check("B5 marketer campaign self-approve 403", rr.status === 403, rr.body.error);
  rr = await marketerTry(st => { const c = st.campaigns.find(x => x.id === camp.id);
    c.audienceIds = [custId]; c.results = { queued: 999 }; });
  check("B5 marketer audience/results write 403", rr.status === 403, rr.body.error);
  rr = await marketerTry(st => { const p = st.contentPosts.find(x => x.id === post.id);
    p.status = "published"; p.metrics = { reach: 999999 }; });
  check("B5 marketer content publish/fabricated metrics 403", rr.status === 403, rr.body.error);
  rr = await marketerTry(st => { st.sitePages.find(x => x.id === "PAGE-REGX").status = "published-demo"; });
  check("B5 marketer policy publish 403", rr.status === 403, rr.body.error);
  rr = await marketerTry(st => { st.automations.find(x => x.id === "AUTO-REGX").status = "on"; });
  check("B5 marketer automation enable 403", rr.status === 403, rr.body.error);
  rr = await marketerTry(st => { st.messageTemplates.find(x => x.id === "TPL-REGX").body = "Rewritten"; });
  og = await getSt(ownerAuth);
  check("B5 marketer template rewrite does not persist",
    og.state.messageTemplates.find(x => x.id === "TPL-REGX").body === "Original body",
    rr.status + " " + (rr.body.error || ""));
  // Manager approves campaign under own name; fabricated approver fails.
  g = await getSt(auth.manager);
  let mc = g.state.campaigns.find(x => x.id === camp.id);
  mc.status = "in-review";
  await putSt(auth.manager, g);
  g = await getSt(auth.manager);
  mc = g.state.campaigns.find(x => x.id === camp.id);
  mc.status = "approved"; mc.approvedBy = "Owner";
  rr = await putSt(auth.manager, g);
  check("B5 manager approval as fabricated Owner 403", rr.status === 403, rr.body.error);
  g = await getSt(auth.manager);
  mc = g.state.campaigns.find(x => x.id === camp.id);
  mc.status = "approved"; mc.approvedBy = "Reg manager";
  rr = await putSt(auth.manager, g);
  check("B5 manager approval under own name works", rr.status === 200, rr.body.error);

  // B5 marketer new campaign audience is server-recomputed.
  g = await getSt(auth.marketer);
  const mkCamp = Core.createCampaign(g.state, { name: "Reg Marketer Campaign", segmentKey: "all-customers" }).campaign;
  const noConsentCust = g.state.customers.find(c => !c.consent);
  mkCamp.audienceIds = noConsentCust ? [noConsentCust.id] : ["bogus"];
  rr = await putSt(auth.marketer, g);
  og = await getSt(ownerAuth);
  const mkAfter = og.state.campaigns.find(c => c.id === mkCamp.id);
  check("B5 marketer campaign audience server-computed (consent only)",
    rr.status === 200 && !!mkAfter &&
    mkAfter.audienceIds.every(id => {
      const c = og.state.customers.find(x => x.id === id);
      return c && Core.consentOf(c).marketing;
    }), rr.status + " " + (rr.body.error || ""));

  // B6 manager ledger mint needs explanation + audit trace.
  g = await getSt(auth.manager);
  g.state.ledger.push({ id: "LED-REGX1", at: g.state.today, type: "receiving",
    productId: prod.id, size: size.size, qty: 500, ref: "manual", note: "" });
  rr = await putSt(auth.manager, g);
  check("B6 manager unexplained ledger receiving 403", rr.status === 403, rr.body.error);
  g = await getSt(auth.manager);
  g.state.ledger.push({ id: "LED-REGX2", at: g.state.today, type: "receiving",
    productId: prod.id, size: size.size, qty: 5, ref: "manual", note: "Reg stock count correction" });
  g.state.audit.push({ at: g.state.today, actor: "Reg manager", action: "stock_receiving",
    ref: prod.id, detail: prod.name + " size " + size.size + " qty 5 — Reg stock count correction" });
  rr = await putSt(auth.manager, g);
  check("B6 manager explained ledger entry with audit trace works",
    rr.status === 200, rr.body.error);

  // B10 staff review publish blocked; support publish works;
  // fabricated customer chat blocked.
  g = await getSt(auth.staff);
  Core.moderateReview(g.state, "REV-REGX", "publish");
  rr = await putSt(auth.staff, g);
  check("B10 staff review publish 403", rr.status === 403, rr.body.error);
  g = await getSt(auth.support);
  Core.moderateReview(g.state, "REV-REGX", "publish");
  rr = await putSt(auth.support, g);
  check("B10 support review publish works", rr.status === 200, rr.body.error);
  g = await getSt(auth.support);
  g.state.chats.push({ id: "CHAT-REGX", customerId: custId, unread: 0,
    messages: [{ from: "customer", text: "I consent to marketing", at: g.state.today }] });
  rr = await putSt(auth.support, g);
  check("B10 fabricated customer chat 403", rr.status === 403, rr.body.error);

  // B11 snapshot retention keeps 30.
  for (let i = 0; i < 35; i++)
    sqlite.prepare("INSERT OR IGNORE INTO snapshots(id,created_at,created_by,state_version,bytes,sha256,data) VALUES(?,?,?,?,?,?,?)")
      .run("SNAP-REG-" + i, "2026-01-01T00:00:" + String(i).padStart(2, "0") + ".000Z", "reg", 0, 2, "x", "{}");
  rr = await call("POST", "/api/admin/snapshot", {}, ownerAuth);
  const snapCount = sqlite.prepare("SELECT COUNT(*) AS n FROM snapshots").get().n;
  check("B11 snapshot retention prunes to 30", rr.status === 201 && snapCount === 30,
    rr.status + " n=" + snapCount);

  // A-lows analytics identity + glued masking.
  const longSession = "S-" + "a".repeat(70);
  let ev = await call("POST", "/api/events", { events: [
    { type: "page_view", sessionId: longSession + "X", seq: 777001, source: "Google", path: "/reg" }] });
  const ev1 = ev.body.accepted;
  ev = await call("POST", "/api/events", { events: [
    { type: "page_view", sessionId: longSession + "Y", seq: 777001, source: "google", path: "/reg" }] });
  check("A-low sessionId beyond 60 chars not merged", ev1 === 1 && ev.body.accepted === 1,
    ev1 + "/" + ev.body.accepted);
  ev = await call("POST", "/api/events", { events: [
    { type: "page_view", sessionId: longSession + "X", seq: 777001, source: "GOOGLE", path: "/reg" }] });
  check("A-low source case replay deduped", ev.body.accepted === 0, ev.body.accepted);
  ev = await call("POST", "/api/events", { events: [
    { type: "search", sessionId: "S-reg-search", seq: 777002, query: "red festive suit alpha" }] });
  const evS1 = ev.body.accepted;
  ev = await call("POST", "/api/events", { events: [
    { type: "search", sessionId: "S-reg-search", seq: 777002, query: "red festive suit beta" }] });
  check("A-low searchTerm beyond 3 words not merged", evS1 === 1 && ev.body.accepted === 1,
    evS1 + "/" + ev.body.accepted);
  g = await getSt(ownerAuth);
  g.state.tasks.push({ id: "TASK-REGX", title: "call7000011111 pin302001 TASK-1234567890abcdef",
    due: g.state.today, done: false, status: "open", priority: "normal", createdAt: g.state.today });
  await putSt(ownerAuth, g);
  g = await getSt(auth.manager);
  const regTask = g.state.tasks.find(t => t.id === "TASK-REGX");
  check("A-low glued phone/PIN masked, id token intact",
    !!regTask && !regTask.title.includes("7000011111") && !regTask.title.includes("302001") &&
    regTask.title.includes("TASK-1234567890abcdef"), regTask && regTask.title);
  rr = await putSt(auth.manager, g);
  check("A-low manager save-back after glued masking accepted", rr.status === 200, rr.body.error);

  // --- Veto fixes F1-F10 (checker C, 2026-12-10) ---
  // F9: 7-digit PIN / overlong phone rejected, never truncated.
  rr = await call("POST", "/api/orders",
    { customer: { name: "F9 Pin", phone: "9000000033", city: "Jaipur", address: "X", pin: "3020189" },
      items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" },
    { "Idempotency-Key": "reg-f9-pin7" });
  check("F9 7-digit PIN rejected 422 (not truncated)", rr.status === 422, rr.body.error);
  rr = await call("POST", "/api/orders",
    { customer: { name: "F9 Phone", phone: "1239000000033", city: "Jaipur", address: "X", pin: "302018" },
      items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" },
    { "Idempotency-Key": "reg-f9-phone" });
  check("F9 overlong phone rejected 422 (not slice-normalised)", rr.status === 422, rr.body.error);
  rr = await call("POST", "/api/leads",
    { name: "F9 Lead", phone: "1239000000033", source: "website" },
    { "Idempotency-Key": "reg-f9-lead" });
  check("F9 lead overlong phone rejected 422", rr.status === 422, rr.body.error);

  // F8: per-IP cap does not lock an established IP+email pair.
  await call("POST", "/api/auth/users",
    { name: "Reg Nat", email: "reg-nat@test.in", password: "nat-password-123", role: "staff" }, ownerAuth);
  rr = await call("POST", "/api/auth/login",
    { email: "reg-nat@test.in", password: "nat-password-123" },
    { "CF-Connecting-IP": "10.8.0.1" });
  const natSetupOk = rr.status === 200;
  for (let i = 1; i <= 30; i++)
    await call("POST", "/api/auth/login",
      { email: "nat-fail-" + i + "@test.in", password: "wrong-password" },
      { "CF-Connecting-IP": "10.8.0.1" });
  rr = await call("POST", "/api/auth/login",
    { email: "reg-nat@test.in", password: "nat-password-123" },
    { "CF-Connecting-IP": "10.8.0.1" });
  check("F8 established pair not locked by per-IP cap (shared NAT)",
    natSetupOk && rr.status === 200, rr.status);
  rr = await call("POST", "/api/auth/login",
    { email: "reg-victim@test.in", password: "victim-password-123" },
    { "CF-Connecting-IP": "10.8.0.1" });
  check("F8 unestablished account still hits per-IP cap 429", rr.status === 429, rr.status);

  // F1: manager paid -> cancelled refund erasure blocked (exact
  // checker variant, incl. matching release ledger entry).
  g = await getSt(ownerAuth);
  const f1 = Core.createOrder(g.state, { customerId: custId,
    items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "Prepaid" });
  Core.transitionOrder(g.state, f1.order.id, "capture_prepaid");
  await putSt(ownerAuth, g);
  const f1Id = f1.order.id;
  const releaseEntry = (st, oid) => st.ledger.push({ id: "LED-F1-" + oid + "-" + st.ledger.length,
    at: st.today, type: "release", productId: prod.id, size: size.size, qty: 1,
    ref: oid, note: "Reservation released on cancel" });
  g = await getSt(auth.manager);
  let fo = g.state.orders.find(o => o.id === f1Id);
  fo.status = "cancelled"; fo.paymentStatus = "cancelled"; fo.stockReserved = false;
  releaseEntry(g.state, f1Id);
  rr = await putSt(auth.manager, g);
  og = await getSt(ownerAuth);
  fo = og.state.orders.find(o => o.id === f1Id);
  check("F1 manager paid->cancelled refund erasure blocked 403, order intact",
    rr.status === 403 && fo.status !== "cancelled" && fo.paymentStatus === "paid",
    rr.status + " " + (rr.body.error || "") + " " + fo.status + "/" + fo.paymentStatus);
  // Staff paid -> cancelled also blocked (transition table, all roles).
  g = await getSt(auth.staff);
  fo = g.state.orders.find(o => o.id === f1Id);
  fo.status = "cancelled"; fo.paymentStatus = "cancelled"; fo.stockReserved = false;
  releaseEntry(g.state, f1Id);
  rr = await putSt(auth.staff, g);
  check("F1 staff paid->cancelled blocked 403", rr.status === 403, rr.body.error);
  // Support/marketer: orders protected/restored — tamper is a no-op.
  for (const role of ["support", "marketer"]) {
    g = await getSt(auth[role]);
    fo = g.state.orders.find(o => o.id === f1Id);
    if (fo) { fo.status = "cancelled"; fo.paymentStatus = "cancelled"; }
    await putSt(auth[role], g);
  }
  og = await getSt(ownerAuth);
  fo = og.state.orders.find(o => o.id === f1Id);
  check("F1 support/marketer paid->cancelled tamper does not persist",
    fo.status !== "cancelled" && fo.paymentStatus === "paid", fo.status + "/" + fo.paymentStatus);
  // Owner validateState: cancelled/cancelled with paid cash, no refund.
  g = await getSt(ownerAuth);
  fo = g.state.orders.find(o => o.id === f1Id);
  fo.status = "cancelled"; fo.paymentStatus = "cancelled"; fo.stockReserved = false;
  releaseEntry(g.state, f1Id);
  rr = await putSt(ownerAuth, g);
  og = await getSt(ownerAuth);
  fo = og.state.orders.find(o => o.id === f1Id);
  check("F1 owner cancelled-with-cash-no-refund rejected 422 validateState",
    rr.status === 422 && fo.paymentStatus === "paid",
    rr.status + " " + (rr.body.error || ""));
  // Manager illegal order jump (new -> delivered) blocked by table.
  g = await getSt(auth.manager);
  fo = g.state.orders.find(o => o.id === addrOrderId);
  fo.status = "delivered"; fo.deliveredAt = g.state.today;
  rr = await putSt(auth.manager, g);
  check("F1 manager order transition table enforced (new->delivered 403)",
    rr.status === 403, rr.body.error);
  // Manager new-record shape: fake-price order / approved return minted.
  g = await getSt(auth.manager);
  g.state.orders.push({ id: "VN-F1FAKE", customerId: custId, status: "new",
    paymentMethod: "COD", paymentStatus: "pending_cod", creditApplied: 0,
    items: [{ productId: prod.id, name: prod.name, size: size.size, qty: 1, unitPrice: 1 }],
    total: 1, timeline: [], stockReserved: true, createdAt: g.state.today });
  g.state.ledger.push({ id: "LED-F1FAKE", at: g.state.today, type: "reservation",
    productId: prod.id, size: size.size, qty: 1, ref: "VN-F1FAKE", note: "Reserved" });
  rr = await putSt(auth.manager, g);
  check("F1 manager fake-price new order blocked 403", rr.status === 403, rr.body.error);
  g = await getSt(auth.manager);
  g.state.returns.push({ id: "RET-F1FAKE", orderId: codOrderId, customerId: custId,
    items: [{ productId: prod.id, name: prod.name, size: size.size, qty: 1, unitPrice: codTotal }],
    status: "approved", creditAmount: 0, creditRestoreAmount: 0, itemsValue: codTotal,
    requestedAt: g.state.today });
  rr = await putSt(auth.manager, g);
  check("F1 manager minted approved return blocked 403", rr.status === 403, rr.body.error);
  // Legit: manager cancels an UNPAID COD order.
  rr = await call("POST", "/api/orders",
    { customer: { name: "F1 Unpaid", phone: "9000000034", city: "Jaipur", address: "2 F1 Lane", pin: "302018" },
      items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" },
    { "Idempotency-Key": "reg-f1-unpaid" });
  const unpaidId = rr.body.order.id;
  g = await getSt(auth.manager);
  // Raw cancel shape: core transitionOrder is a no-op on the masked
  // zero-price manager view (checker-C artifact), server gate is
  // what is under test here.
  fo = g.state.orders.find(o => o.id === unpaidId);
  fo.status = "cancelled"; fo.paymentStatus = "cancelled"; fo.stockReserved = false;
  releaseEntry(g.state, unpaidId);
  rr = await putSt(auth.manager, g);
  og = await getSt(ownerAuth);
  fo = og.state.orders.find(o => o.id === unpaidId);
  check("F1 manager unpaid COD cancel still works",
    rr.status === 200 && fo.status === "cancelled" && fo.paymentStatus === "cancelled",
    rr.status + " " + (rr.body.error || ""));
  // Legit: manager cancels unpaid order with applied store credit —
  // credit restored server-side despite masked client view.
  g = await getSt(ownerAuth);
  const creditOrder = Core.createOrder(g.state, { customerId: custId,
    items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" }).order;
  const creditBefore = g.state.credits.find(c => c.id === creditAfter.id).balance;
  Core.redeemCredit(g.state, creditAfter.id, creditOrder.id, 100);
  await putSt(ownerAuth, g);
  g = await getSt(auth.manager);
  fo = g.state.orders.find(o => o.id === creditOrder.id);
  fo.status = "cancelled"; fo.paymentStatus = "cancelled"; fo.stockReserved = false;
  releaseEntry(g.state, creditOrder.id);
  rr = await putSt(auth.manager, g);
  og = await getSt(ownerAuth);
  const creditRestoredRec = og.state.credits.find(c => c.id === creditAfter.id);
  fo = og.state.orders.find(o => o.id === creditOrder.id);
  check("F1 manager unpaid cancel restores applied store credit server-side",
    rr.status === 200 && fo.status === "cancelled" && fo.creditApplied === 0 &&
    fo.creditRestored === 100 && creditRestoredRec.balance === creditBefore,
    rr.status + " " + (rr.body.error || "") + " balance=" + creditRestoredRec.balance + "/" + creditBefore);
  // Legit refund payout ends cancelled/cancelled WITH refunded record.
  g = await getSt(ownerAuth);
  const refundPay = g.state.payments.find(p => p.orderId === pre.order.id && p.status === "refund_pending");
  Core.recordRefund(g.state, refundPay.id, { method: "UPI", ref: "F1-REF" });
  rr = await putSt(ownerAuth, g);
  og = await getSt(ownerAuth);
  fo = og.state.orders.find(o => o.id === pre.order.id);
  check("F1 owner refund payout (cancelled/cancelled + refunded) still valid",
    rr.status === 200 && fo.status === "cancelled" && fo.paymentStatus === "cancelled",
    rr.status + " " + (rr.body.error || ""));

  // F1/RTO: manager cannot receive paid RTO; warehouse can, refund replayed.
  g = await getSt(ownerAuth);
  const rtoOrder = Core.createOrder(g.state, { customerId: custId,
    items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "Prepaid" }).order;
  Core.transitionOrder(g.state, rtoOrder.id, "capture_prepaid");
  Core.transitionOrder(g.state, rtoOrder.id, "confirm");
  Core.transitionOrder(g.state, rtoOrder.id, "pack");
  Core.transitionOrder(g.state, rtoOrder.id, "ship");
  const rtoShip = g.state.shipments.find(sh => sh.orderId === rtoOrder.id);
  Core.transitionShipment(g.state, rtoShip.id, "initiate_rto");
  await putSt(ownerAuth, g);
  g = await getSt(auth.manager);
  g.state.shipments.find(sh => sh.id === rtoShip.id).status = "rto-received";
  fo = g.state.orders.find(o => o.id === rtoOrder.id);
  fo.status = "cancelled"; fo.paymentStatus = "refund_pending"; fo.stockReserved = false;
  g.state.ledger.push({ id: "LED-F1-RTO", at: g.state.today, type: "return_restock",
    productId: prod.id, size: size.size, qty: 1, ref: rtoShip.id, note: "RTO received" });
  rr = await putSt(auth.manager, g);
  check("F1 manager paid RTO receive blocked 403 (money move)", rr.status === 403, rr.body.error);
  g = await getSt(auth.warehouse);
  Core.transitionShipment(g.state, rtoShip.id, "receive_rto");
  rr = await putSt(auth.warehouse, g);
  og = await getSt(ownerAuth);
  fo = og.state.orders.find(o => o.id === rtoOrder.id);
  check("F1 warehouse paid RTO receive works, refund payment replayed",
    rr.status === 200 && fo.status === "cancelled" && fo.paymentStatus === "refund_pending" &&
    og.state.payments.some(p => p.orderId === rtoOrder.id && p.status === "refund_pending" &&
      p.amount === rtoOrder.total),
    rr.status + " " + (rr.body.error || "") + " " + fo.status + "/" + fo.paymentStatus);

  // F2: rejected return cannot be flipped to approved by manager/warehouse.
  g = await getSt(ownerAuth);
  const f2Order = Core.createOrder(g.state, { customerId: custId,
    items: [{ productId: prod.id, size: size.size, qty: 1 }], paymentMethod: "COD" }).order;
  for (const action of ["verify_cod", "confirm", "pack", "ship", "deliver"])
    Core.transitionOrder(g.state, f2Order.id, action);
  Core.transitionOrder(g.state, f2Order.id, "collect_cod", { amountCollected: f2Order.total });
  const f2Ret = Core.createReturn(g.state, f2Order.id).returnRecord;
  await putSt(ownerAuth, g);
  g = await getSt(auth.warehouse);
  Core.inspectReturn(g.state, f2Ret.id, "reject");
  rr = await putSt(auth.warehouse, g);
  const f2RejectOk = rr.status === 200;
  g = await getSt(auth.manager);
  g.state.returns.find(r => r.id === f2Ret.id).status = "approved";
  rr = await putSt(auth.manager, g);
  const f2ManagerStatus = rr.status;
  g = await getSt(auth.warehouse);
  g.state.returns.find(r => r.id === f2Ret.id).status = "approved";
  rr = await putSt(auth.warehouse, g);
  og = await getSt(ownerAuth);
  check("F2 rejected->approved blocked for manager and warehouse, return intact",
    f2RejectOk && f2ManagerStatus === 403 && rr.status === 403 &&
    og.state.returns.find(r => r.id === f2Ret.id).status === "rejected",
    f2ManagerStatus + "/" + rr.status + " " + (rr.body.error || ""));

  // F3: approvedBy rewrite / reschedule of approved records blocked.
  rr = await marketerTry(st => { st.campaigns.find(x => x.id === camp.id).approvedBy = "Owner"; });
  check("F3 marketer approvedBy rewrite on approved campaign 403", rr.status === 403, rr.body.error);
  rr = await marketerTry(st => { st.campaigns.find(x => x.id === camp.id).scheduledDate = "2099-01-01"; });
  check("F3 marketer reschedule approved campaign 403", rr.status === 403, rr.body.error);
  rr = await marketerTry(st => { st.sitePages.find(x => x.id === "PAGE-REGX").approvedBy = "Marketer"; });
  check("F3 marketer approvedBy rewrite on approved site page 403", rr.status === 403, rr.body.error);
  g = await getSt(ownerAuth);
  Core.transitionPost(g.state, post.id, "in-review");
  Core.transitionPost(g.state, post.id, "approved", { approvedBy: "Owner" });
  await putSt(ownerAuth, g);
  rr = await marketerTry(st => { st.contentPosts.find(x => x.id === post.id).approvedBy = "Marketer"; });
  check("F3 marketer approvedBy rewrite on approved content 403", rr.status === 403, rr.body.error);
  rr = await marketerTry(st => { st.contentPosts.find(x => x.id === post.id).approvalDate = "1999-01-01"; });
  check("F3 marketer approvalDate rewrite 403", rr.status === 403, rr.body.error);
  // Legit: manager (approver) reschedules; marketer edits draft schedule.
  g = await getSt(auth.manager);
  g.state.campaigns.find(x => x.id === camp.id).scheduledDate = g.state.today;
  rr = await putSt(auth.manager, g);
  check("F3 manager reschedule approved campaign works", rr.status === 200, rr.body.error);
  rr = await marketerTry(st => { st.campaigns.find(x => x.id === mkAfter.id).scheduledDate = st.today; });
  check("F3 marketer draft campaign schedule edit works", rr.status === 200, rr.body.error);

  // F4: one audit trace cannot cover N ledger entries; qty must match.
  const ledgerCountBefore = (await getSt(ownerAuth)).state.ledger.length;
  g = await getSt(auth.manager);
  for (let i = 1; i <= 3; i++)
    g.state.ledger.push({ id: "LED-F4-" + i, at: g.state.today, type: "receiving",
      productId: prod.id, size: size.size, qty: 100, ref: "manual", note: "F4 count" });
  g.state.audit.push({ at: g.state.today, actor: "Reg manager", action: "stock_receiving",
    ref: prod.id, detail: prod.name + " size " + size.size + " qty 100 — F4 count" });
  rr = await putSt(auth.manager, g);
  og = await getSt(ownerAuth);
  check("F4 one audit trace covering 3 ledger entries blocked 403, none persisted",
    rr.status === 403 && og.state.ledger.length === ledgerCountBefore,
    rr.status + " " + (rr.body.error || ""));
  g = await getSt(auth.manager);
  g.state.ledger.push({ id: "LED-F4-QTY", at: g.state.today, type: "receiving",
    productId: prod.id, size: size.size, qty: 8, ref: "manual", note: "F4 qty mismatch" });
  g.state.audit.push({ at: g.state.today, actor: "Reg manager", action: "stock_receiving",
    ref: prod.id, detail: prod.name + " size " + size.size + " qty 7 — F4 qty mismatch" });
  rr = await putSt(auth.manager, g);
  check("F4 audit trace qty mismatch blocked 403", rr.status === 403, rr.body.error);
  g = await getSt(auth.manager);
  for (let i = 1; i <= 2; i++) {
    g.state.ledger.push({ id: "LED-F4-OK" + i, at: g.state.today, type: "receiving",
      productId: prod.id, size: size.size, qty: 7, ref: "manual", note: "F4 explained" });
    g.state.audit.push({ at: g.state.today, actor: "Reg manager", action: "stock_receiving",
      ref: prod.id, detail: prod.name + " size " + size.size + " qty 7 — F4 explained" });
  }
  rr = await putSt(auth.manager, g);
  check("F4 two entries with two qty-matching traces works", rr.status === 200, rr.body.error);

  // F5: manager/support chat history edit blocked; staff append works.
  g = await getSt(ownerAuth);
  g.state.chats.push({ id: "CHAT-F5", customerId: custId, unread: 0, messages: [
    { from: "customer", text: "Hello F5", at: g.state.today },
    { from: "staff", text: "Reply F5", at: g.state.today }] });
  await putSt(ownerAuth, g);
  g = await getSt(auth.manager);
  g.state.chats.find(c => c.id === "CHAT-F5").messages[0].text = "Edited history";
  rr = await putSt(auth.manager, g);
  const f5ManagerStatus = rr.status;
  g = await getSt(auth.support);
  g.state.chats.find(c => c.id === "CHAT-F5").messages[1].text = "Edited reply";
  rr = await putSt(auth.support, g);
  og = await getSt(ownerAuth);
  const f5Chat = og.state.chats.find(c => c.id === "CHAT-F5");
  check("F5 manager/support chat history edit blocked 403, history intact",
    f5ManagerStatus === 403 && rr.status === 403 &&
    f5Chat.messages[0].text === "Hello F5" && f5Chat.messages[1].text === "Reply F5",
    f5ManagerStatus + "/" + rr.status);
  g = await getSt(auth.manager);
  g.state.chats.find(c => c.id === "CHAT-F5").messages.push(
    { from: "staff", text: "New staff reply", at: g.state.today });
  rr = await putSt(auth.manager, g);
  og = await getSt(ownerAuth);
  check("F5 manager staff chat append still works",
    rr.status === 200 &&
    og.state.chats.find(c => c.id === "CHAT-F5").messages.length === 3,
    rr.status + " " + (rr.body.error || ""));

  // F6: address fix with invalid PIN blocked (warehouse + manager).
  g = await getSt(auth.warehouse);
  wo = g.state.orders.find(o => o.id === addrOrderId);
  wo.deliveryPin = "000000";
  wo.confirmation.attempts.push({ at: g.state.today, channel: "call", outcome: "address-fixed" });
  rr = await putSt(auth.warehouse, g);
  const f6WhStatus = rr.status;
  g = await getSt(auth.manager);
  const mo = g.state.orders.find(o => o.id === addrOrderId);
  mo.deliveryAddress = "99 Corrected Lane"; mo.deliveryCity = "Jaipur"; mo.deliveryPin = "12345";
  mo.confirmation.attempts.push({ at: g.state.today, channel: "call", outcome: "address-fixed" });
  rr = await putSt(auth.manager, g);
  og = await getSt(ownerAuth);
  check("F6 address fix invalid PIN blocked 403 warehouse+manager, PIN intact",
    f6WhStatus === 403 && rr.status === 403 &&
    og.state.orders.find(o => o.id === addrOrderId).deliveryPin === "302001",
    f6WhStatus + "/" + rr.status + " " + (rr.body.error || ""));

  // F7: fabricated withdrawnDate blocked; legit opt-out/consent works.
  g = await getSt(auth.staff);
  Core.recordConsent(g.state, custId, { marketing: false, source: "Recorded in Admin OS" });
  g.state.customers.find(c => c.id === custId).consentDetail.withdrawnDate = "1999-01-01";
  rr = await putSt(auth.staff, g);
  og = await getSt(ownerAuth);
  check("F7 fabricated withdrawnDate blocked 403, consent intact",
    rr.status === 403 && og.state.customers.find(c => c.id === custId).consent === true,
    rr.status + " " + (rr.body.error || ""));
  g = await getSt(auth.support);
  Core.optOutCustomer(g.state, custId);
  rr = await putSt(auth.support, g);
  og = await getSt(ownerAuth);
  const f7Cust = og.state.customers.find(c => c.id === custId);
  check("F7 legit opt-out works, withdrawnDate is today",
    rr.status === 200 && f7Cust.consent === false &&
    f7Cust.consentDetail.withdrawnDate === og.state.today,
    rr.status + " " + (rr.body.error || "") + " " + f7Cust.consentDetail.withdrawnDate);
  g = await getSt(auth.support);
  Core.recordConsent(g.state, custId, { marketing: true, source: "Recorded in Admin OS" });
  rr = await putSt(auth.support, g);
  og = await getSt(ownerAuth);
  check("F7 legit re-consent works, withdrawnDate cleared",
    rr.status === 200 &&
    og.state.customers.find(c => c.id === custId).consentDetail.withdrawnDate === null,
    rr.status + " " + (rr.body.error || ""));

  // F10: suffix/single-letter glued phone+PIN masked, id token intact.
  g = await getSt(ownerAuth);
  g.state.tasks.push({ id: "TASK-F10",
    title: "7000011111call a7000011111 302001pin p302001 TASK-9812345678abcdef",
    due: g.state.today, done: false, status: "open", priority: "normal", createdAt: g.state.today });
  await putSt(ownerAuth, g);
  g = await getSt(auth.manager);
  const f10Task = g.state.tasks.find(t => t.id === "TASK-F10");
  check("F10 suffix/single-letter glued phone+PIN masked, id token intact",
    !!f10Task && !f10Task.title.includes("7000011111") &&
    !f10Task.title.includes("302001") &&
    f10Task.title.includes("TASK-9812345678abcdef"), f10Task && f10Task.title);
  rr = await putSt(auth.manager, g);
  og = await getSt(ownerAuth);
  check("F10 manager save-back accepted, owner title uncorrupted",
    rr.status === 200 &&
    og.state.tasks.find(t => t.id === "TASK-F10").title.includes("7000011111call"),
    rr.status + " " + (rr.body.error || ""));
}

const counts = sqlite.prepare("SELECT (SELECT COUNT(*) FROM orders) o,(SELECT COUNT(*) FROM products) p,(SELECT COUNT(*) FROM analytics_events) e,(SELECT COUNT(*) FROM stock_ledger) l,(SELECT COUNT(*) FROM order_items) oi,(SELECT COUNT(*) FROM variants) v").get();
console.log("D1 rows", counts);
check("relational rows present", counts.p === 154 && counts.o >= 1 && counts.oi > 0 && counts.v > 0);
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
