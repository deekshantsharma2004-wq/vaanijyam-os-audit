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
    try {
      for (const s of stmts) {
        sqlite.prepare(s._sql).run(...s._params);
        if (globalThis.__batchFault === "throw") {
          globalThis.__batchFault = null;
          throw new Error("injected mid-batch failure");
        }
      }
      sqlite.exec("COMMIT");
    }
    catch (e) { sqlite.exec("ROLLBACK"); throw e; }
    return stmts.map(() => ({ success: true }));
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
      st.audit.push({ at: st.today, actor: "Warehouse One", action: "stock_adjustment_in", ref: prod.id, detail: "Count correction" });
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
      capSt.audit.push({ at: capSt.today, actor: "Warehouse One", action: "stock_adjustment_in", ref: prod.id, detail: "Count correction" });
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
      "SELECT COUNT(*) n FROM analytics_events WHERE dedup_key='S-p0-dedup|view_item|7'").get().n;
    check("P0 events dedup unique index holds one row", dupRows === 1, "rows=" + dupRows);
  }
}

const counts = sqlite.prepare("SELECT (SELECT COUNT(*) FROM orders) o,(SELECT COUNT(*) FROM products) p,(SELECT COUNT(*) FROM analytics_events) e,(SELECT COUNT(*) FROM stock_ledger) l,(SELECT COUNT(*) FROM order_items) oi,(SELECT COUNT(*) FROM variants) v").get();
console.log("D1 rows", counts);
check("relational rows present", counts.p === 154 && counts.o >= 1 && counts.oi > 0 && counts.v > 0);
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
