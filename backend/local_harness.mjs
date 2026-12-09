// Local Worker test harness: mock D1 over node:sqlite, core injected.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";

const root = process.env.HOME + "/workspace/vaanijyam-build";
const sqlite = new DatabaseSync(":memory:");
sqlite.exec(fs.readFileSync(root + "/backend/schema.sql", "utf8"));

function stmt(sql, params = []) {
  return {
    bind(...p) { return stmt(sql, p); },
    async first() { return sqlite.prepare(sql).get(...params) ?? null; },
    async all() { return { results: sqlite.prepare(sql).all(...params) }; },
    async run() { const r = sqlite.prepare(sql).run(...params); return { success: true, meta: { changes: r.changes } }; },
    _sql: sql, _params: params,
  };
}
const DB = {
  prepare: sql => stmt(sql),
  async batch(stmts) {
    sqlite.exec("BEGIN");
    try { for (const s of stmts) sqlite.prepare(s._sql).run(...s._params); sqlite.exec("COMMIT"); }
    catch (e) { sqlite.exec("ROLLBACK"); throw e; }
    return stmts.map(() => ({ success: true }));
  },
};

// catalogue fetch stub
const catalogue = JSON.parse(fs.readFileSync(root + "/copy/data/products.json", "utf8"));
globalThis.fetch = async url => {
  if (String(url).includes("products.json")) return { ok: true, status: 200, json: async () => catalogue };
  throw new Error("unexpected fetch " + url);
};

let src = fs.readFileSync(root + "/backend/worker.js", "utf8");
src = src.replace("/*__CORE_JS__*/", fs.readFileSync(root + "/copy/admin/core.js", "utf8"));
fs.writeFileSync("/tmp/vaanijyam-worker-bundle.mjs", src);
const worker = (await import("/tmp/vaanijyam-worker-bundle.mjs")).default;

let pass = 0, fail = 0;
async function call(method, path, body, headers = {}) {
  const req = new Request("https://vaanijyam-api.vaanijyam.workers.dev" + path, {
    method, headers: { "Content-Type": "application/json", Origin: "https://vaanijyam.pages.dev", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await worker.fetch(req, { DB });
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
  const v0 = rr.body.version, st0 = rr.body.state, ev0 = st0.events.length;
  await call("POST", "/api/events", { events: [{ type: "page_view", sessionId: "S-audit2", path: "/shop" }] });
  rr = await call("PUT", "/api/admin/state", { state: st0, version: v0 }, { Authorization: "Bearer " + token });
  check("audit2 PUT does not delete fresh events", rr.status === 200, JSON.stringify(rr.body).slice(0,120));
  rr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
  check("audit2 fresh event survived", rr.body.state.events.length === ev0 + 1, rr.body.state.events.length + " vs " + (ev0+1));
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
    pr = await staffSave(st => {
      const o = st.orders.find(x => x.id === piiOrderId);
      o.status = "packed"; o.codVerified = true;
      o.timeline.push({ at: st.today, event: "COD verified" }, { at: st.today, event: "Packed" });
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
  // reset purge preserves real order, removes samples
  rr = await call("POST", "/api/admin/reset-demo", { confirm: "RESET" }, { Authorization: "Bearer " + token });
  check("audit2 reset ok", rr.status === 200, JSON.stringify(rr.body));
  rr = await call("GET", "/api/admin/state", null, { Authorization: "Bearer " + token });
  check("audit2 reset removed samples, kept real order", rr.body.state.orders.every(o => !o.demo) && rr.body.state.orders.some(o => o.id === orderId) && rr.body.state.customers.every(c => !c.demo), "orders=" + rr.body.state.orders.length);
  check("veto V2 reset removed sample POs/vendors, kept real records", rr.body.state.purchaseOrders.length === 0 && rr.body.state.vendors.length === 0 && rr.body.state.orders.length >= 2 && rr.body.state.customers.some(c => c.name === "Zoya Khan"), "po=" + rr.body.state.purchaseOrders.length + " vendors=" + rr.body.state.vendors.length);
}

const counts = sqlite.prepare("SELECT (SELECT COUNT(*) FROM orders) o,(SELECT COUNT(*) FROM products) p,(SELECT COUNT(*) FROM analytics_events) e,(SELECT COUNT(*) FROM stock_ledger) l,(SELECT COUNT(*) FROM order_items) oi,(SELECT COUNT(*) FROM variants) v").get();
console.log("D1 rows", counts);
check("relational rows present", counts.p === 154 && counts.o >= 1 && counts.oi > 0 && counts.v > 0);
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
