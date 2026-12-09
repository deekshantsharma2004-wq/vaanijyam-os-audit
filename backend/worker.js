/* Vaanijyam OS backend — Cloudflare Worker + D1.
   Single-file API. AdminCore logic is injected at deploy time at the marker
   below so server and admin UI share identical business rules.
   No secrets in code. Payment gateway NOT connected: COD only, prepaid
   honestly rejected until founder connects a provider. */
/*__CORE_JS__*/

const Core = globalThis.AdminCore;
const SITE_ORIGIN = "https://vaanijyam.pages.dev";
const CATALOGUE_URL = SITE_ORIGIN + "/data/products.json";

/* state collection -> table + extracted columns */
const COLLECTIONS = {
  products:      { table: "products",         cols: r => ({ slug: r.slug, name: r.name, category: r.category, price: r.price, visible: r.visible === false ? 0 : 1 }) },
  ledger:        { table: "stock_ledger",     cols: r => ({ product_id: r.productId, size: r.size, type: r.type, qty: r.qty, ref: r.ref, at: r.at }) },
  orders:        { table: "orders",           cols: r => ({ customer_id: r.customerId, status: r.status, payment_method: r.paymentMethod, payment_status: r.paymentStatus, total: r.total, channel: r.channel, created_at: r.createdAt }) },
  customers:     { table: "customers",        cols: r => ({ name: r.name, phone: r.phone, city: r.city }) },
  chats:         { table: "conversations",    cols: r => ({ customer_id: r.customerId, channel: r.channel, unread: r.unread || 0 }) },
  returns:       { table: "returns",          cols: r => ({ order_id: r.orderId, status: r.status }) },
  credits:       { table: "store_credit",     cols: r => ({ customer_id: r.customerId, amount: r.amount, balance: r.balance, status: r.status }) },
  tasks:         { table: "tasks",            cols: r => ({ status: r.status, due: r.due }) },
  events:        { table: "analytics_events", cols: r => ({ type: r.type, date: r.date, session_id: r.sessionId, source: r.source, product_id: r.productId || null }) },
  leads:         { table: "leads",            cols: r => ({ source: r.source, status: r.status, phone: r.phone, created_date: r.createdDate }) },
  contentPosts:  { table: "social_posts",     cols: r => ({ platform: r.platform, status: r.status }) },
  customerNotes: { table: "customer_notes",   cols: r => ({ customer_id: r.customerId, date: r.date }) },
  automations:   { table: "automations",      cols: r => ({ key_name: r.key, status: r.status }) },
  automationRuns:{ table: "automation_runs",  cols: r => ({ automation_id: r.automationId, date: r.date }) },
  reviews:       { table: "reviews",          cols: r => ({ product_id: r.productId, rating: r.rating, status: r.status }) },
  feedback:      { table: "feedback",         cols: r => ({ score: r.score, date: r.date }) },
  campaigns:     { table: "campaigns",        cols: r => ({ status: r.status, channel: r.channel }) },
  issues:        { table: "support_issues",   cols: r => ({ status: r.status, category: r.category, customer_id: r.customerId }) },
  messageTemplates:{ table: "message_templates", cols: r => ({ category: r.category }) },
  flows:         { table: "flows",            cols: r => ({ trigger_name: r.trigger }) },
  waitlist:      { table: "waitlist",         cols: r => ({ product_id: r.productId, status: r.status }) },
  staff:         { table: "staff",            cols: r => ({ role_key: r.roleKey, status: r.status }) },
  shipments:     { table: "shipments",        cols: r => ({ order_id: r.orderId, status: r.status }) },
  sitePages:     { table: "site_pages",       cols: r => ({ slug: r.slug, status: r.status }) },
  siteBanners:   { table: "site_banners",     cols: r => ({ status: r.status }) },
  vendors:       { table: "vendors",          cols: r => ({ name: r.name }) },
  purchaseOrders:{ table: "purchases",        cols: r => ({ vendor_id: r.vendorId, status: r.status }) },
  backupLog:     { table: "backup_log",       cols: () => ({}) },
};
const FINANCE_KINDS = { payments: "payment", expenses: "expense" };

function istToday() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}
function nowIso() { return new Date().toISOString(); }
function uid(prefix) {
  const b = new Uint8Array(12); crypto.getRandomValues(b);
  return prefix + [...b].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function sha256Hex(s) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function pbkdf2(password, saltHex, iterations) {
  const salt = Uint8Array.from(saltHex.match(/../g).map(h => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return [...new Uint8Array(bits)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "";
  const allowed = origin === SITE_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allowed ? origin : SITE_ORIGIN,
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization,Idempotency-Key",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
function json(req, status, obj, extraHeaders) {
  return new Response(JSON.stringify(obj), { status, headers: {
    "Content-Type": "application/json", "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    ...corsHeaders(req), ...(extraHeaders || {}) } });
}
function fail(req, status, error) { return json(req, status, { ok: false, error }); }
async function readBody(req, maxBytes) {
  const max = maxBytes || 3_000_000;
  const len = parseInt(req.headers.get("Content-Length") || "0", 10);
  if (len > max) { const e = new Error("Request body too large."); e.status = 413; throw e; }
  const text = await req.text();
  if (text.length > max) { const e = new Error("Request body too large."); e.status = 413; throw e; }
  if (!text) return {};
  let parsed;
  try { parsed = JSON.parse(text); }
  catch { const e = new Error("Request body must be valid JSON."); e.status = 400; throw e; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    const e = new Error("Request body must be a JSON object."); e.status = 400; throw e;
  }
  return parsed;
}
async function rateLimit(db, req, kind, limit, windowMs) {
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  const since = Date.now() - windowMs;
  await db.prepare("CREATE TABLE IF NOT EXISTS rate_limits (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, ip TEXT, at INTEGER)").run();
  const ins = await db.prepare(
    "INSERT INTO rate_limits(kind,ip,at) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM rate_limits WHERE kind=? AND ip=? AND at>?) < ?"
  ).bind(kind, ip, Date.now(), kind, ip, since, limit).run();
  return !!(ins.meta && ins.meta.changes === 1);
}
const cap = (v, n) => (v == null ? "" : String(v)).trim().slice(0, n);

/* ---------------- state <-> D1 ---------------- */
async function metaGet(db, key) {
  const row = await db.prepare("SELECT value FROM meta WHERE key=?").bind(key).first();
  return row ? row.value : null;
}
async function metaSet(db, key, value) {
  await db.prepare("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(key, String(value)).run();
}
async function loadCollection(db, table, orderBy) {
  const { results } = await db.prepare(`SELECT data FROM ${table} ${orderBy || ""}`).all();
  return results.map(r => JSON.parse(r.data));
}
async function loadState(db, only) {
  const state = { version: 1, today: istToday(), currentActor: "Admin", messagingPaused: false, settings: {}, seq: {} };
  for (const [name, def] of Object.entries(COLLECTIONS)) {
    state[name] = (!only || only.includes(name)) ? await loadCollection(db, def.table) : [];
  }
  state.payments = []; state.expenses = [];
  if (!only || only.includes("payments") || only.includes("expenses")) {
    const fin = await db.prepare("SELECT kind,data FROM finance_entries").all();
    for (const r of fin.results) { const rec = JSON.parse(r.data); delete rec.__kind; (r.kind === "expense" ? state.expenses : state.payments).push(rec); }
  }
  state.audit = (!only || only.includes("audit"))
    ? (await db.prepare("SELECT data FROM audit_log ORDER BY seq ASC").all()).results.map(r => JSON.parse(r.data))
    : [];
  const settingsRow = await db.prepare("SELECT data FROM settings WHERE id='main'").first();
  if (settingsRow) state.settings = JSON.parse(settingsRow.data);
  const seq = await metaGet(db, "seq"); if (seq) state.seq = JSON.parse(seq);
  const today = await metaGet(db, "today"); if (today) state.today = today;
  const mp = await metaGet(db, "messagingPaused"); state.messagingPaused = mp === "1";
  const version = parseInt((await metaGet(db, "stateVersion")) || "0", 10);
  return { state, version };
}
function recordId(name, r, i) {
  if (r && r.id != null) return String(r.id);
  return name + "-" + i;
}
async function syncCollection(db, table, records, colsFn, extra) {
  const existing = await db.prepare(`SELECT id,data FROM ${table}`).all();
  const old = new Map(existing.results.map(r => [r.id, r.data]));
  const stmts = []; const seen = new Set();
  records.forEach((r, i) => {
    const id = recordId(table, r, i); seen.add(id);
    const data = JSON.stringify(r);
    if (old.get(id) === data) return;
    const cols = { id, demo: r && r.demo ? 1 : 0, data, updated_at: nowIso(), ...(colsFn ? colsFn(r) : {}), ...(extra ? extra(r, i) : {}) };
    const keys = Object.keys(cols);
    stmts.push(db.prepare(
      `INSERT INTO ${table}(${keys.join(",")}) VALUES(${keys.map(() => "?").join(",")}) ON CONFLICT(id) DO UPDATE SET ${keys.filter(k => k !== "id").map(k => k + "=excluded." + k).join(",")}`
    ).bind(...keys.map(k => cols[k] === undefined ? null : cols[k])));
  });
  for (const id of old.keys()) {
    if (!seen.has(id)) stmts.push(db.prepare(`DELETE FROM ${table} WHERE id=?`).bind(id));
  }
  for (let i = 0; i < stmts.length; i += 100) await db.batch(stmts.slice(i, i + 100));
  return stmts.length;
}
async function saveState(db, state, only) {
  for (const [name, def] of Object.entries(COLLECTIONS)) {
    if (only && !only.includes(name)) continue;
    await syncCollection(db, def.table, Array.isArray(state[name]) ? state[name] : [], def.cols);
  }
  // finance entries (payments + expenses in one table)
  const finRecords = [
    ...(state.payments || []).map(r => ({ ...r, __kind: "payment" })),
    ...(state.expenses || []).map(r => ({ ...r, __kind: "expense" })),
  ];
  if (!only || only.includes("payments") || only.includes("expenses"))
  await syncCollection(db, "finance_entries", finRecords, r => ({
    kind: r.__kind, order_id: r.orderId || null, amount: r.amount, status: r.status || r.category || null, at: r.at || null,
  }));
  // audit log (entries have no id; seq preserves order)
  const auditRecords = (state.audit || []).map((r, i) => ({ ...r, id: "AUD-" + (i + 1) }));
  if (!only || only.includes("audit"))
  await syncCollection(db, "audit_log", auditRecords, r => ({
    seq: parseInt(r.id.slice(4), 10), actor: r.actor, action: r.action, ref: r.ref, at: r.at,
  }));
  // derived: variants, order_items, messages
  const variants = [];
  for (const p of state.products || []) for (const s of p.sizes || [])
    variants.push({ id: p.id + "::" + s.size, productId: p.id, size: s.size, price: s.price });
  if (!only || only.includes("products"))
  await syncCollection(db, "variants", variants, r => ({ product_id: r.productId, size: r.size, price: r.price }));
  const items = [];
  for (const o of state.orders || []) (o.items || []).forEach((it, i) =>
    items.push({ id: o.id + "::" + i, orderId: o.id, ...it }));
  if (!only || only.includes("orders"))
  await syncCollection(db, "order_items", items, r => ({ order_id: r.orderId, product_id: r.productId, size: r.size, qty: r.qty, unit_price: r.unitPrice }));
  const messages = [];
  for (const c of state.chats || []) (c.messages || []).forEach((m, i) =>
    messages.push({ id: c.id + "::" + i, conversationId: c.id, ...m }));
  if (!only || only.includes("chats"))
  await syncCollection(db, "messages", messages, r => ({ conversation_id: r.conversationId, sender: r.from }));
  await db.prepare("INSERT INTO settings(id,demo,data,updated_at) VALUES('main',0,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at")
    .bind(JSON.stringify(state.settings || {}), nowIso()).run();
  await metaSet(db, "seq", JSON.stringify(state.seq || {}));
  await metaSet(db, "today", state.today || istToday());
  await metaSet(db, "messagingPaused", state.messagingPaused ? "1" : "0");
}
async function bumpVersion(db) {
  const v = parseInt((await metaGet(db, "stateVersion")) || "0", 10) + 1;
  await metaSet(db, "stateVersion", v);
  return v;
}
async function casVersion(db, expected) {
  const r = await db.prepare("UPDATE meta SET value=? WHERE key='stateVersion' AND value=?")
    .bind(String(expected + 1), String(expected)).run();
  return !!(r.meta && r.meta.changes === 1);
}
async function withWriteLock(db, fn) {
  await db.prepare("INSERT OR IGNORE INTO meta(key,value) VALUES('writeLock','')").run();
  const token = uid("lock_");
  const deadline = Date.now() + 8000;
  while (true) {
    const now = Date.now();
    const cur = await metaGet(db, "writeLock");
    const expiry = cur && cur.includes("|") ? parseInt(cur.split("|")[1], 10) : 0;
    if (!cur || expiry < now) {
      const r = await db.prepare("UPDATE meta SET value=? WHERE key='writeLock' AND value=?")
        .bind(token + "|" + (now + 20000), cur || "").run();
      if (r.meta && r.meta.changes === 1) break;
    }
    if (Date.now() > deadline) { const e = new Error("Workspace is busy. Please try again in a moment."); e.status = 409; throw e; }
    await new Promise(res => setTimeout(res, 60));
  }
  try { return await fn(); }
  finally {
    const cur = await metaGet(db, "writeLock");
    if (cur && cur.startsWith(token)) await metaSet(db, "writeLock", "");
  }
}
async function ensureSeed(db) {
  if (await metaGet(db, "seeded")) return;
  const res = await fetch(CATALOGUE_URL);
  if (!res.ok) throw new Error("Catalogue fetch failed: " + res.status);
  const catalogue = await res.json();
  const state = Core.seedState(catalogue);
  state.today = istToday();
  await saveState(db, state);
  await metaSet(db, "seeded", nowIso());
  await metaSet(db, "stateVersion", "1");
}

/* ---------------- auth ---------------- */
const ROLES = ["owner", "manager", "staff", "warehouse", "sales", "support", "marketer", "viewer"];
async function userCount(db) {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM users").first();
  return r.n;
}
async function createSession(db, userId) {
  const token = uid("tok_") + uid("");
  await db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)")
    .bind(await sha256Hex(token), userId, Date.now() + 7 * 24 * 3600 * 1000, nowIso()).run();
  return token;
}
async function ensureAuthSchema(db) {
  try { await db.prepare("ALTER TABLE users ADD COLUMN disabled INTEGER DEFAULT 0").run(); } catch {}
}
async function authUser(db, req) {
  await ensureAuthSchema(db);
  const h = req.headers.get("Authorization") || "";
  if (!h.startsWith("Bearer ")) return null;
  const row = await db.prepare(
    "SELECT u.id,u.email,u.name,u.role,u.disabled,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?"
  ).bind(await sha256Hex(h.slice(7))).first();
  if (!row || row.disabled || row.expires_at < Date.now()) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}
async function hashPassword(password) {
  const saltBytes = new Uint8Array(16); crypto.getRandomValues(saltBytes);
  const salt = [...saltBytes].map(x => x.toString(16).padStart(2, "0")).join("");
  const iterations = 100000; // Workers WebCrypto PBKDF2 cap
  return { salt, iterations, hash: await pbkdf2(password, salt, iterations) };
}
function validEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 120; }

async function handleAuth(db, req, path) {
  if (path === "/api/auth/status" && req.method === "GET") {
    return json(req, 200, { ok: true, setupRequired: (await userCount(db)) === 0 });
  }
  if (path === "/api/auth/setup" && req.method === "POST") {
    await ensureAuthSchema(db);
    if (!(await rateLimit(db, req, "setup", 10, 3600 * 1000)))
      return fail(req, 429, "Too many setup attempts. Please wait and try again.");
    if ((await userCount(db)) > 0) return fail(req, 409, "Owner account already exists. Please sign in.");
    const b = await readBody(req);
    const name = cap(b.name, 80), email = cap(b.email, 120).toLowerCase(), password = String(b.password || "");
    if (!name || !validEmail(email)) return fail(req, 422, "Please enter your name and a valid email.");
    if (password.length < 10 || password.length > 128) return fail(req, 422, "Password must be 10 to 128 characters.");
    const { salt, iterations, hash } = await hashPassword(password);
    const id = uid("USR-");
    const ins = await db.prepare("INSERT INTO users(id,email,name,role,pass_hash,salt,iterations,created_at) SELECT ?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM users)=0")
      .bind(id, email, name, "owner", hash, salt, iterations, nowIso()).run();
    if (!ins.meta || ins.meta.changes !== 1) return fail(req, 409, "Owner account already exists. Please sign in.");
    const token = await createSession(db, id);
    return json(req, 201, { ok: true, token, user: { id, name, email, role: "owner" } });
  }
  if (path === "/api/auth/login" && req.method === "POST") {
    const b = await readBody(req);
    const email = cap(b.email, 120).toLowerCase(), password = String(b.password || "");
    const ip = req.headers.get("CF-Connecting-IP") || "unknown";
    const since = Date.now() - 15 * 60 * 1000;
    await ensureAuthSchema(db);
    if (password.length > 128) return fail(req, 401, "Email or password is incorrect.");
    const lastSuccess = await db.prepare("SELECT MAX(at) AS at FROM login_attempts WHERE email=? AND success=1").bind(email).first();
    const failSince = Math.max(since, (lastSuccess && lastSuccess.at) || 0);
    const attempts = await db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE at>? AND success=0 AND (ip=? OR email=?)")
      .bind(failSince, ip, email).first();
    if (attempts.n >= 10) return fail(req, 429, "Too many sign-in attempts. Please wait 15 minutes and try again.");
    const user = await db.prepare("SELECT * FROM users WHERE email=?").bind(email).first();
    let ok = false;
    if (user) {
      const hash = await pbkdf2(password, user.salt, user.iterations);
      ok = timingSafeEqual(hash, user.pass_hash);
    } else {
      await pbkdf2(password, "00".repeat(16), 100000); // equalise timing
    }
    await db.prepare("INSERT INTO login_attempts(email,ip,at,success) VALUES(?,?,?,?)").bind(email, ip, Date.now(), ok ? 1 : 0).run();
    if (!ok || user.disabled) return fail(req, 401, "Email or password is incorrect.");
    await db.prepare("UPDATE users SET last_login_at=? WHERE id=?").bind(nowIso(), user.id).run();
    const token = await createSession(db, user.id);
    return json(req, 200, { ok: true, token, user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  }
  const user = await authUser(db, req);
  if (!user) return fail(req, 401, "Please sign in.");
  if (path === "/api/auth/me" && req.method === "GET") return json(req, 200, { ok: true, user });
  if (path === "/api/auth/logout" && req.method === "POST") {
    const h = req.headers.get("Authorization") || "";
    await db.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256Hex(h.slice(7))).run();
    return json(req, 200, { ok: true });
  }
  if (path === "/api/auth/users" && req.method === "GET") {
    if (user.role !== "owner") return fail(req, 403, "Only the owner can view login accounts.");
    await ensureAuthSchema(db);
    const rows = await db.prepare("SELECT id,email,name,role,disabled,created_at,last_login_at FROM users ORDER BY created_at").all();
    return json(req, 200, { ok: true, users: rows.results });
  }
  if (path === "/api/auth/change-password" && req.method === "POST") {
    const b = await readBody(req, 10000);
    const current = String(b.currentPassword || ""), next = String(b.newPassword || "");
    if (next.length < 10 || next.length > 128) return fail(req, 422, "New password must be 10 to 128 characters.");
    const row = await db.prepare("SELECT * FROM users WHERE id=?").bind(user.id).first();
    const hash = await pbkdf2(current, row.salt, row.iterations);
    if (!timingSafeEqual(hash, row.pass_hash)) return fail(req, 401, "Current password is incorrect.");
    const h = await hashPassword(next);
    await db.prepare("UPDATE users SET pass_hash=?,salt=?,iterations=? WHERE id=?").bind(h.hash, h.salt, h.iterations, user.id).run();
    const tokHash = await sha256Hex((req.headers.get("Authorization") || "").slice(7));
    await db.prepare("DELETE FROM sessions WHERE user_id=? AND token_hash<>?").bind(user.id, tokHash).run();
    return json(req, 200, { ok: true });
  }
  if (path === "/api/auth/users/manage" && req.method === "POST") {
    if (user.role !== "owner") return fail(req, 403, "Only the owner can manage login accounts.");
    await ensureAuthSchema(db);
    const b = await readBody(req, 10000);
    const targetId = cap(b.id, 60), action = cap(b.action, 30);
    const target = await db.prepare("SELECT * FROM users WHERE id=?").bind(targetId).first();
    if (!target) return fail(req, 404, "Login account not found.");
    if (action === "disable" || action === "enable") {
      if (action === "disable" && target.id === user.id) return fail(req, 422, "You cannot disable your own account.");
      if (action === "disable" && target.role === "owner") {
        const owners = await db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='owner' AND COALESCE(disabled,0)=0").first();
        if (owners.n <= 1) return fail(req, 422, "The last active owner cannot be disabled.");
      }
      await db.prepare("UPDATE users SET disabled=? WHERE id=?").bind(action === "disable" ? 1 : 0, targetId).run();
      if (action === "disable") await db.prepare("DELETE FROM sessions WHERE user_id=?").bind(targetId).run();
      return json(req, 200, { ok: true });
    }
    if (action === "revoke-sessions") {
      await db.prepare("DELETE FROM sessions WHERE user_id=?").bind(targetId).run();
      return json(req, 200, { ok: true });
    }
    if (action === "reset-password") {
      const next = String(b.newPassword || "");
      if (next.length < 10 || next.length > 128) return fail(req, 422, "New password must be 10 to 128 characters.");
      const h = await hashPassword(next);
      await db.prepare("UPDATE users SET pass_hash=?,salt=?,iterations=? WHERE id=?").bind(h.hash, h.salt, h.iterations, targetId).run();
      await db.prepare("DELETE FROM sessions WHERE user_id=?").bind(targetId).run();
      return json(req, 200, { ok: true });
    }
    if (action === "set-role") {
      const role = cap(b.role, 30);
      if (!ROLES.includes(role) || role === "owner") return fail(req, 422, "Choose a non-owner role.");
      if (target.id === user.id) return fail(req, 422, "You cannot change your own role.");
      await db.prepare("UPDATE users SET role=? WHERE id=?").bind(role, targetId).run();
      await db.prepare("DELETE FROM sessions WHERE user_id=?").bind(targetId).run();
      return json(req, 200, { ok: true });
    }
    return fail(req, 422, "Unknown account action.");
  }
  if (path === "/api/auth/users" && req.method === "POST") {
    if (user.role !== "owner") return fail(req, 403, "Only the owner can create login accounts.");
    const b = await readBody(req);
    const name = cap(b.name, 80), email = cap(b.email, 120).toLowerCase(), password = String(b.password || "");
    const role = ROLES.includes(b.role) && b.role !== "owner" ? b.role : "staff";
    if (!name || !validEmail(email)) return fail(req, 422, "Please enter a name and a valid email.");
    if (password.length < 10 || password.length > 128) return fail(req, 422, "Password must be 10 to 128 characters.");
    if (await db.prepare("SELECT id FROM users WHERE email=?").bind(email).first())
      return fail(req, 409, "A login with this email already exists.");
    const { salt, iterations, hash } = await hashPassword(password);
    const id = uid("USR-");
    await db.prepare("INSERT INTO users(id,email,name,role,pass_hash,salt,iterations,created_at) VALUES(?,?,?,?,?,?,?,?)")
      .bind(id, email, name, role, hash, salt, iterations, nowIso()).run();
    return json(req, 201, { ok: true, user: { id, name, email, role } });
  }
  return fail(req, 404, "Not found.");
}

/* ---------------- public storefront ---------------- */
function phoneDigits(p) { return String(p || "").replace(/\D/g, "").slice(-10); }
async function handleOrder(db, req) {
  const idemKey = cap(req.headers.get("Idempotency-Key"), 100);
  if (!idemKey) return fail(req, 422, "Missing Idempotency-Key.");
  const b = await readBody(req, 100000);
  const bodyHash = await sha256Hex(JSON.stringify(b));
  // Claim the idempotency key atomically BEFORE creating anything.
  const claim = await db.prepare(
    "INSERT INTO idempotency_keys(key,order_id,response,created_at) VALUES(?,?,?,?) ON CONFLICT(key) DO NOTHING"
  ).bind(idemKey, "", JSON.stringify({ __hash: bodyHash, __pending: true }), nowIso()).run();
  if (!claim.meta || claim.meta.changes !== 1) {
    const prior = await db.prepare("SELECT response FROM idempotency_keys WHERE key=?").bind(idemKey).first();
    const stored = prior ? JSON.parse(prior.response) : null;
    if (stored && stored.__hash && stored.__hash !== bodyHash)
      return fail(req, 409, "This order request was already used with different details. Please refresh and try again.");
    if (stored && stored.response) return json(req, 200, stored.response);
    return fail(req, 409, "This order is already being processed. Please wait a moment and check before retrying.");
  }
  async function releaseClaim() {
    await db.prepare("DELETE FROM idempotency_keys WHERE key=? AND order_id=''").bind(idemKey).run();
  }
  try {
    if (!(await rateLimit(db, req, "order", 30, 3600 * 1000))) { await releaseClaim(); return fail(req, 429, "Too many order attempts. Please wait or message us on WhatsApp."); }
    if (b.paymentMethod && b.paymentMethod !== "COD") { await releaseClaim(); return fail(req, 422, "Online payment is not connected yet. Cash on Delivery is available."); }
    const c = b.customer || {};
    const name = cap(c.name, 80), phone = phoneDigits(c.phone), city = cap(c.city, 60),
          address = cap(c.address, 300), pin = cap(c.pin, 6), email = cap(c.email, 120);
    if (!name || phone.length !== 10 || !city || !address || !/^\d{6}$/.test(pin)) { await releaseClaim(); return fail(req, 422, "Please complete your name, 10-digit mobile number, address, city and 6-digit PIN code."); }
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 50) { await releaseClaim(); return fail(req, 422, "Your bag is empty."); }
    const items = b.items.map(it => ({ productId: cap(it && it.productId, 60), size: cap(it && it.size, 30), qty: it && it.qty }));
    await ensureSeed(db);
    return await withWriteLock(db, async () => {
      const { state, version } = await loadState(db, ["products", "ledger", "customers", "orders", "audit"]);
      state.today = istToday();
      state.currentActor = "Website";
      let customer = state.customers.find(x => !x.demo && phoneDigits(x.phone) === phone);
      if (!customer) {
        customer = {
          id: uid("CUST-"), name, phone: "+91-" + phone, email: email || null, city, address, pin,
          consent: false, joined: state.today, leadSource: "website",
          consentDetail: { whatsapp: false, marketing: false, source: "Recorded at first order", date: state.today, withdrawnDate: null },
        };
        state.customers.push(customer);
      }
      // Never overwrite an existing customer's stored details from an
      // unauthenticated order; delivery details live on the order itself.
      for (const it of items) {
        if (!state.products.some(p => p.id === it.productId)) {
          const bySlug = state.products.find(p => p.slug === it.productId);
          if (bySlug) it.productId = bySlug.id;
        }
      }
      // Photography-pending styles (no product photo) are not orderable
      // online — enforced here so a direct API call cannot bypass the
      // storefront. Adding a photo in admin makes a style orderable.
      for (const it of items) {
        const p = state.products.find(x => x.id === it.productId);
        if (p && !p.image && !(Array.isArray(p.images) && p.images.length)) {
          await releaseClaim();
          return fail(req, 422, p.name + " — photography is coming soon, so this style cannot be ordered online yet. Please message us on WhatsApp at +91-7426877067 for details.");
        }
      }
      const result = Core.createOrder(state, { customerId: customer.id, items, paymentMethod: "COD", channel: "Website" });
      if (!result.ok) { await releaseClaim(); return fail(req, 422, result.error); }
      const order = result.order;
      order.customerName = name; order.customerPhone = "+91-" + phone;
      order.deliveryAddress = address; order.deliveryCity = city; order.deliveryPin = pin;
      if (b.note) order.note = cap(b.note, 300);
      if (!(await casVersion(db, version))) { await releaseClaim(); return fail(req, 409, "Workspace changed while placing the order. Please retry."); }
      await saveState(db, state, ["customers", "orders", "audit", "ledger"]);
      const response = { ok: true, order: { id: order.id, total: order.total, status: order.status, paymentMethod: "COD", items: order.items } };
      await db.prepare("UPDATE idempotency_keys SET order_id=?,response=? WHERE key=?")
        .bind(order.id, JSON.stringify({ __hash: bodyHash, response }), idemKey).run();
      return json(req, 201, response);
    });
  } catch (e) { await releaseClaim().catch(() => {}); throw e; }
}

async function handleLead(db, req) {
  const b = await readBody(req, 50000);
  const idemKey = cap(req.headers.get("Idempotency-Key"), 100);
  const bodyHash = await sha256Hex(JSON.stringify(b));
  if (idemKey) {
    const claim = await db.prepare(
      "INSERT INTO idempotency_keys(key,order_id,response,created_at) VALUES(?,?,?,?) ON CONFLICT(key) DO NOTHING"
    ).bind("lead:" + idemKey, "", JSON.stringify({ __hash: bodyHash, __pending: true }), nowIso()).run();
    if (!claim.meta || claim.meta.changes !== 1) {
      const prior = await db.prepare("SELECT response FROM idempotency_keys WHERE key=?").bind("lead:" + idemKey).first();
      const stored = prior ? JSON.parse(prior.response) : null;
      if (stored && stored.__hash && stored.__hash !== bodyHash) return fail(req, 409, "This enquiry was already used with different details.");
      if (stored && stored.response) return json(req, 200, stored.response);
      return fail(req, 409, "This enquiry is already being processed.");
    }
  }
  async function releaseLeadClaim() {
    if (idemKey) await db.prepare("DELETE FROM idempotency_keys WHERE key=? AND order_id=''").bind("lead:" + idemKey).run();
  }
  try {
    if (!(await rateLimit(db, req, "lead", 30, 3600 * 1000))) { await releaseLeadClaim(); return fail(req, 429, "Too many enquiries. Please wait or message us on WhatsApp."); }
    const phone = cap(b.phone, 24);
    if (phone && phoneDigits(phone).length !== 10) { await releaseLeadClaim(); return fail(req, 422, "Please enter a valid 10-digit mobile number."); }
    const source = ["website", "whatsapp", "instagram", "google", "referral"].includes(b.source) ? b.source : "website";
    await ensureSeed(db);
    return await withWriteLock(db, async () => {
      const { state, version } = await loadState(db, ["products", "leads", "tasks", "audit"]);
      state.today = istToday();
      state.currentActor = "Website";
      const result = Core.addLead(state, {
        name: cap(b.name, 80), phone, source, medium: "website",
        message: cap(b.message, 500), productId: b.productId ? cap(b.productId, 60) : null,
      });
      if (!result.ok) { await releaseLeadClaim(); return fail(req, 422, result.error); }
      if (b.email) result.lead.email = cap(b.email, 120);
      if (!(await casVersion(db, version))) { await releaseLeadClaim(); return fail(req, 409, "Workspace changed. Please retry."); }
      await saveState(db, state, ["leads", "tasks", "audit"]);
      const response = { ok: true, lead: { id: result.lead.id } };
      if (idemKey) await db.prepare("UPDATE idempotency_keys SET order_id=?,response=? WHERE key=?")
        .bind(result.lead.id, JSON.stringify({ __hash: bodyHash, response }), "lead:" + idemKey).run();
      return json(req, 201, response);
    });
  } catch (e) { await releaseLeadClaim().catch(() => {}); throw e; }
}

const EVENT_TYPE_MAP = {
  page_view: "session_start", product_view: "view_item", category_view: "view_item_list",
  checkout_start: "begin_checkout", order_placed: "purchase", add_to_cart: "add_to_cart",
  search: "search", whatsapp_click: "whatsapp_click",
  session_start: "session_start", view_item: "view_item", view_item_list: "view_item_list",
  begin_checkout: "begin_checkout", purchase: "purchase",
};
async function handleEvents(db, req) {
  const b = await readBody(req, 100000);
  const list = Array.isArray(b.events) ? b.events.slice(0, 50) : [];
  if (!list.length) return json(req, 200, { ok: true, accepted: 0 });
  if (!(await rateLimit(db, req, "events", 600, 3600 * 1000)))
    return json(req, 200, { ok: true, accepted: 0 });
  await ensureSeed(db);
  return await withWriteLock(db, async () => {
  const productIds = new Set((await db.prepare("SELECT id FROM products").all()).results.map(r => r.id));
  const websiteOrders = new Set((await db.prepare("SELECT id FROM orders WHERE channel='Website'").all()).results.map(r => r.id));
  const purchaseSeen = new Set((await db.prepare("SELECT data FROM analytics_events WHERE type='purchase'").all()).results.map(r => { try { return JSON.parse(r.data).orderId; } catch { return null; } }));
  const seq = JSON.parse((await metaGet(db, "seq")) || "{}");
  const stmts = []; let accepted = 0;
  for (const e of list) {
    const type = EVENT_TYPE_MAP[e && e.type];
    if (!type) continue;
    if (e.productId && !productIds.has(cap(e.productId, 60))) continue;
    if (type === "purchase" && (!e.orderId || !websiteOrders.has(cap(e.orderId, 40)) || purchaseSeen.has(cap(e.orderId, 40)))) continue;
    if (type === "purchase") purchaseSeen.add(cap(e.orderId, 40));
    seq.event = (seq.event || 0) + 1;
    const rec = {
      id: "EVT-" + seq.event, date: istToday(),
      sessionId: cap(e.sessionId, 60) || "unknown", type,
      source: /^[a-z0-9_-]{1,40}$/i.test(cap(e.source, 40)) ? cap(e.source, 40) : "direct", medium: /^[a-z0-9_-]{0,40}$/i.test(cap(e.medium, 40)) ? cap(e.medium, 40) : "",
      device: e.device === "desktop" ? "desktop" : "mobile",
      path: cap(e.path, 120).split("?")[0],
    };
    if (e.productId) rec.productId = cap(e.productId, 60);
    if (e.category && /^[a-z0-9-]{1,60}$/i.test(cap(e.category, 60))) rec.category = cap(e.category, 60);
    if (e.query && !/@|\d{4,}/.test(String(e.query))) {
      const coarse = cap(e.query, 80).split(/\s+/).slice(0, 3).join(" ");
      if (/^[a-zA-Z][a-zA-Z\s-]*$/.test(coarse)) rec.searchTerm = coarse;
    }
    if (Number.isInteger(e.results)) rec.results = Math.max(0, Math.min(10000, e.results));
    if (Number.isInteger(e.seq)) rec.clientSeq = Math.max(0, Math.min(100000, e.seq));
    if (type === "purchase" && e.orderId) rec.orderId = cap(e.orderId, 40);
    stmts.push(db.prepare(
      "INSERT INTO analytics_events(id,demo,type,date,session_id,source,product_id,data,updated_at) VALUES(?,0,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING"
    ).bind(rec.id, rec.type, rec.date, rec.sessionId, rec.source, rec.productId || null, JSON.stringify(rec), nowIso()));
    accepted++;
  }
  if (accepted) {
    await db.batch(stmts);
    const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
    await db.prepare("DELETE FROM rate_limits WHERE at<?").bind(cutoff).run().catch(() => {});
    await db.prepare("DELETE FROM login_attempts WHERE at<?").bind(cutoff).run().catch(() => {});
    await db.prepare("DELETE FROM sessions WHERE expires_at<?").bind(Date.now()).run().catch(() => {});
    await metaSet(db, "seq", JSON.stringify(seq));
    // Events deliberately do NOT bump the admin state version: storefront
    // traffic must not conflict with admin saves.
  }
  return json(req, 200, { ok: true, accepted });
  });
}

/* ---------------- admin ---------------- */
const FINANCE_PROTECTED = ["expenses", "payments", "credits"];
const PROTECTED = {
  owner: [],
  manager: ["staff"],
  staff: [...FINANCE_PROTECTED, "settings", "staff", "products", "automations", "messageTemplates", "flows", "sitePages", "siteBanners", "vendors", "purchaseOrders", "backupLog", "campaigns", "contentPosts"],
  sales: [...FINANCE_PROTECTED, "settings", "staff", "products", "automations", "messageTemplates", "flows", "sitePages", "siteBanners", "vendors", "purchaseOrders", "backupLog", "campaigns", "contentPosts"],
  support: [...FINANCE_PROTECTED, "settings", "staff", "products", "automations", "messageTemplates", "flows", "sitePages", "siteBanners", "vendors", "purchaseOrders", "backupLog", "campaigns", "contentPosts", "orders", "shipments", "returns", "ledger"],
  warehouse: [...FINANCE_PROTECTED, "settings", "staff", "products", "automations", "messageTemplates", "flows", "sitePages", "siteBanners", "vendors", "backupLog", "campaigns", "contentPosts", "customers", "leads", "chats", "reviews", "issues"],
  marketer: [...FINANCE_PROTECTED, "settings", "staff", "products", "backupLog", "orders", "shipments", "returns", "ledger", "vendors", "purchaseOrders"],
  viewer: [],
};
const STRIPPED = {
  warehouse: FINANCE_PROTECTED, viewer: FINANCE_PROTECTED, staff: FINANCE_PROTECTED,
  sales: FINANCE_PROTECTED, support: FINANCE_PROTECTED, marketer: FINANCE_PROTECTED,
};
function maskText(v) {
  // Free-text masking: emails and Indian mobile numbers in every common
  // format — plain, +91/91/0 prefixed, spaced (98123 45678), dashed,
  // grouped (98123-456-78) or parenthesised. The phone match is BOUNDED
  // to exactly the prefix (if any) + 10 core digits: separators may sit
  // between core digits, but the match stops at the 10th core digit, so
  // a following house number or PIN ("+91-9812345678 77 … 302001",
  // "9812345678 302001", "0 98123 45678 302001") can never be absorbed
  // into the match and make it fail the 10-digit test (audit2 V3
  // residual). (?<!\d)/(?!\d) keep it from eating part of a longer
  // contiguous number (ids, AWBs); known phones/PINs merged into a
  // longer digit string are still removed by scrubPii's literal pass.
  const sep = "[\\s().-]{0,3}";
  // An immediately following 6-digit PIN ("9812345678 302001",
  // "9812345678-302001") is consumed with the phone even when it is
  // not a known customer's PIN; known PINs anywhere else are removed
  // by scrubPii's literal pass.
  const phone = new RegExp(
    "(?<!\\d)(?:\\(\\+91\\)|\\+91|\\(91\\)|91|\\(0\\)|0)?" + sep +
    "\\(?[6-9](?:" + sep + "\\d){9}(?!\\d)" +
    "(?:[\\s,-]{1,3}[1-9]\\d{5}(?!\\d))?", "g");
  return String(v == null ? "" : v)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[masked]")
    .replace(phone, "[masked]");
}
function collectPiiStrings(state) {
  // Known customer/lead PII that must not survive anywhere in a
  // warehouse/viewer payload, including inside free text written by
  // someone else (task titles, issue titles, review text, ...).
  const vals = new Set();
  const add = (v) => { if (v && String(v).trim().length >= 3) vals.add(String(v).trim()); };
  // Known phones (stored form + bare 10-digit core) and PINs are literal
  // PII needles too (audit2 V3 residual): a customer's PIN or phone
  // typed into audit detail / task / issue free text must not survive
  // just because it is not part of a recognisable phone pattern.
  const addPhone = (v) => {
    add(v);
    const d = String(v || "").replace(/\D/g, "");
    if (d.length >= 10) add(d.slice(-10));
  };
  const addPin = (v) => { if (/^\d{6}$/.test(String(v || "").trim())) add(String(v).trim()); };
  // Address fragments too: free text may carry the street without the
  // exact house number ("77 Rose Lane" vs stored "12 Rose Lane"), so
  // comma parts and house-number-stripped forms are needles as well.
  // The city part itself is skipped (store city is public).
  const addAddress = (v, city) => {
    if (!v) return;
    add(v);
    const stripHouse = (s) => s.replace(/^\d+[A-Za-z]?(?:[-/]\d+[A-Za-z]?)?\s+/, "").trim();
    add(stripHouse(String(v).trim()));
    for (const part of String(v).split(",").map(s => s.trim()).filter(Boolean)) {
      for (const cand of [part, stripHouse(part)]) {
        if (cand.length < 4 || /^\d{6}$/.test(cand)) continue;
        const bare = cand.replace(/\s*\d{6}$/, "").trim().toLowerCase();
        if (city && bare === String(city).trim().toLowerCase()) continue;
        add(cand);
      }
    }
  };
  for (const c of state.customers || []) {
    add(c.name); addAddress(c.address, c.city); add(c.email); add(c.instagramHandle);
    addPhone(c.phone); addPin(c.pin);
    String(c.name || "").split(/\s+/).forEach(add);
  }
  for (const l of state.leads || []) {
    add(l.name); add(l.email); add(l.instagramHandle); addPhone(l.phone);
    String(l.name || "").replace(/\(.*?\)/g, "").split(/\s+/).forEach(add);
  }
  for (const o of state.orders || []) {
    add(o.customerName); addAddress(o.deliveryAddress, o.deliveryCity);
    addPhone(o.customerPhone); addPin(o.deliveryPin);
    String(o.customerName || "").split(/\s+/).forEach(add);
  }
  for (const m of state.staff || []) { addPhone(m.phone); add(m.email); }
  for (const v of state.vendors || []) { addPhone(v.phone); add(v.email); }
  // Longest first so full names/addresses/phones are removed before
  // fragments and PINs.
  return [...vals].sort((a, b) => b.length - a.length);
}
const scrubPatternCache = new WeakMap();
function scrubPatterns(pii) {
  let patterns = scrubPatternCache.get(pii);
  if (patterns) return patterns;
  patterns = pii.map((needle) => {
    const digits = needle.replace(/\D/g, "");
    if (/^\+?[\d\s().-]+$/.test(needle) && (digits.length === 6 || digits.length >= 10)) {
      // Known phone/PIN literal: match the exact digit sequence with
      // optional separators between digits (spaced/grouped variants)
      // and, for phones, an optional +91/91/0 prefix. No digit
      // boundary requirement — a known phone/PIN merged against a
      // house number or each other ("9812345678-302001",
      // "+91-9812345678") is still removed, and the match is bounded
      // to exactly those digits so following numbers are not eaten.
      const core = digits.length >= 10 ? digits.slice(-10) : digits;
      const body = core.split("").join("[\\s().-]{0,3}");
      const prefix = digits.length >= 10 ? "(?:\\+91|91|0)?[\\s().-]{0,3}" : "";
      return new RegExp(prefix + body, "g");
    }
    const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(?<![A-Za-z0-9_-])" + esc + "(?![A-Za-z0-9_-])", "gi");
  });
  scrubPatternCache.set(pii, patterns);
  return patterns;
}
function scrubPii(value, pii) {
  if (typeof value === "string") {
    let out = value;
    for (const pattern of scrubPatterns(pii)) out = out.replace(pattern, "[masked]");
    // Generic pass last: unknown phones/emails in free text.
    return maskText(out);
  }
  if (Array.isArray(value)) return value.map(v => scrubPii(v, pii));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubPii(v, pii);
    return out;
  }
  return value;
}
function filterStateForRole(state, role) {
  if (role === "owner" || role === "manager") return state;
  const out = { ...state };
  for (const k of STRIPPED[role] || []) out[k] = [];
  if (role === "warehouse" || role === "viewer") {
    // Structured PII fields are blanked; free-text bodies these roles do
    // not need (lead message, chat text, notes, issue text, order/return
    // notes) are redacted outright, so an address or name typed only
    // inside a message cannot leak. Everything else is then scrubbed
    // whole-payload for known names/addresses/emails/handles, known
    // phones/PINs (literal) and generic phone patterns — audit detail
    // included. Products/settings are store-public and left intact.
    out.customers = (state.customers || []).map(c => ({ ...c, name: "", city: "", phone: "", email: null, address: "", pin: "", instagramHandle: null }));
    out.leads = (state.leads || []).map(l => ({ ...l, name: "", phone: "", email: null, instagramHandle: null, message: l.message ? "[masked]" : l.message }));
    out.orders = (state.orders || []).map(o => ({ ...o, customerName: "", customerPhone: "", deliveryAddress: "", deliveryCity: "", deliveryPin: "", note: o.note ? "[masked]" : o.note }));
    out.chats = (state.chats || []).map(c => ({ ...c, messages: (c.messages || []).map(m => ({ ...m, text: "[masked]" })) }));
    out.customerNotes = (state.customerNotes || []).map(n => ({ ...n, text: "[masked]" }));
    out.issues = (state.issues || []).map(i => ({ ...i, title: maskText(i.title), description: i.description ? "[masked]" : i.description, detail: i.detail ? "[masked]" : i.detail, resolutionNote: i.resolutionNote ? "[masked]" : i.resolutionNote }));
    out.returns = (state.returns || []).map(r => ({ ...r, note: r.note ? "[masked]" : r.note }));
    out.reviews = (state.reviews || []).map(r => ({ ...r, text: r.text ? "[masked]" : r.text, photoNote: r.photoNote ? "[masked]" : r.photoNote, responseText: r.responseText ? maskText(r.responseText) : r.responseText }));
    out.feedback = (state.feedback || []).map(f => ({ ...f, comment: f.comment ? "[masked]" : f.comment }));
    out.staff = (state.staff || []).map(m => ({ ...m, email: null, phone: null }));
    out.vendors = (state.vendors || []).map(v => ({ ...v, phone: null }));
    const pii = collectPiiStrings(state);
    for (const k of Object.keys(out)) {
      if (["products", "settings", "seq", "today", "currentActor", "messagingPaused", "version"].includes(k)) continue;
      out[k] = scrubPii(out[k], pii);
    }
    // Free-text fields where a typed PIN has no legitimate use for
    // these roles: mask any standalone 6-digit PIN-like number, known
    // or not (audit detail is the V3-residual leak site). Warehouse
    // save-back restores audit/ledger prefixes and task/issue titles
    // server-side, so this cannot break a legitimate save.
    const maskPin = (v) => typeof v === "string"
      ? v.replace(/(?<!\d)[1-9]\d{5}(?!\d)/g, "[masked]") : v;
    out.audit = (out.audit || []).map(a => ({ ...a, detail: maskPin(a.detail) }));
    out.tasks = (out.tasks || []).map(t => ({ ...t, title: maskPin(t.title) }));
    out.issues = (out.issues || []).map(i => ({ ...i, title: maskPin(i.title) }));
    out.ledger = (out.ledger || []).map(e => ({ ...e, note: maskPin(e.note) }));
  }
  return out;
}

/* ---- V4: server-side diff authorisation for staff-level roles ----
   Whole-state PUT stays, but a low role (staff/sales/support/warehouse/
   marketer) may only make the changes a legitimate core action makes:
   protected fields on existing records are immutable, deletions are
   barred, new records must look like core-created records, and ledger
   appends must match a validated transition in the same save (or a
   warehouse stock adjustment with reason + audit entry). Manager/owner
   keep their existing rights (manager still cannot delete sensitive
   records — deletion guard below). */
const LOW_ROLES = ["staff", "sales", "support", "warehouse", "marketer"];
const FIELD_ALLOW = {
  orders: ["status", "paymentStatus", "deliveredAt", "timeline", "codVerified",
    "codCollectedAmount", "codShortfall", "codShortfallReason", "stockReserved", "creditRestored"],
  customers: ["consent", "consentDetail"],
  leads: ["status", "lostReason", "nextFollowUpDate", "firstResponseDate", "owner", "customerId", "orderId", "consent"],
  shipments: ["status", "packedDate", "dispatchedDate", "deliveredDate", "awb",
    "ndrReason", "ndrAttempts", "codRemittedDate"],
  returns: ["status", "disposition", "creditAmount"],
  tasks: ["title", "due", "done", "status"],
  chats: ["messages", "unread", "takeover", "linkedOrderId"],
  customerNotes: [],
  waitlist: ["status"],
  issues: ["status", "resolutionNote", "resolvedDate", "reopenCount", "owner", "priority", "linkedTaskId"],
  reviews: ["status", "responseText", "publishedDate"],
  feedback: [],
  campaigns: ["status", "approvedBy", "scheduledDate", "audienceIds", "audienceSnapshot", "results"],
  contentPosts: ["status", "approvedBy", "approvalDate", "scheduledDate", "publishedDate", "publishedManually", "metrics", "metricsSource"],
  automations: ["status", "lastRunDate"],
  automationRuns: ["status"],
  purchaseOrders: ["status", "orderedDate", "receivedLines"],
  sitePages: ["status", "updatedDate", "updatedBy", "approvedBy", "approvalDate"],
  siteBanners: ["status"],
  messageTemplates: ["name", "category", "body", "variables", "language", "status", "consentRequired"],
  flows: ["name", "trigger", "steps"],
};
const ALL_COLLECTIONS = ["products", "ledger", "orders", "customers", "chats", "payments",
  "returns", "credits", "expenses", "tasks", "audit", "events", "leads", "contentPosts",
  "customerNotes", "automations", "automationRuns", "reviews", "feedback", "campaigns",
  "issues", "messageTemplates", "flows", "waitlist", "staff", "shipments", "sitePages",
  "siteBanners", "vendors", "purchaseOrders", "backupLog"];
function authorizeLowRolePut(current, incoming, role) {
  const deny = (msg) => msg;
  if (!!incoming.messagingPaused !== !!current.messagingPaused && role !== "marketer") {
    return deny("Your role cannot pause or resume customer messaging.");
  }
  const byId = (list) => new Map((list || []).filter(r => r && r.id != null).map(r => [r.id, r]));
  const cur = {}, inc = {};
  for (const k of ALL_COLLECTIONS) { cur[k] = byId(current[k]); inc[k] = byId(incoming[k]); }

  // Deletions: no record in any collection may disappear.
  for (const k of ALL_COLLECTIONS) {
    if (k === "audit" || k === "events") continue; // prefix / server-owned, checked elsewhere
    for (const id of cur[k].keys()) {
      if (!inc[k].has(id)) return deny("Your role cannot delete " + k + " records.");
    }
  }
  // Existing records: only allowlisted fields may change.
  for (const [k, allow] of Object.entries(FIELD_ALLOW)) {
    for (const [id, before] of cur[k]) {
      const after = inc[k].get(id);
      if (!after) continue;
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const f of keys) {
        if (allow.includes(f)) continue;
        if (JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null)) {
          return deny("Your role cannot change " + k + "." + f + " on existing records.");
        }
      }
    }
  }
  // New records: never demo-flagged, never in collections the role has no
  // business creating. (Whole-collection PROTECTED check already ran.)
  const NO_CREATE = {
    staff: ["reviews", "feedback", "vendors", "purchaseOrders", "campaigns", "contentPosts", "sitePages", "siteBanners", "staff", "products", "automationRuns"],
    sales: ["reviews", "feedback", "vendors", "purchaseOrders", "campaigns", "contentPosts", "sitePages", "siteBanners", "staff", "products", "automationRuns"],
    support: ["orders", "shipments", "returns", "ledger", "reviews", "vendors", "purchaseOrders", "campaigns", "contentPosts", "sitePages", "siteBanners", "staff", "products", "automationRuns"],
    warehouse: ["customers", "leads", "chats", "reviews", "feedback", "campaigns", "contentPosts", "sitePages", "siteBanners", "staff", "products", "vendors", "automationRuns", "waitlist"],
    marketer: ["orders", "shipments", "returns", "ledger", "vendors", "purchaseOrders", "staff", "products", "customers", "chats", "issues"],
  };
  const newRecs = {};
  for (const k of ALL_COLLECTIONS) {
    newRecs[k] = [...inc[k].values()].filter(r => !cur[k].has(r.id));
    for (const r of newRecs[k]) {
      if (r.demo) return deny("Your role cannot create sample/demo records.");
      if ((NO_CREATE[role] || []).includes(k)) return deny("Your role cannot create " + k + " records.");
    }
  }
  // Order transitions must follow the core state machine.
  const ORDER_MOVES = { new: ["new", "confirmed", "cancelled"], confirmed: ["confirmed", "packed", "cancelled"],
    packed: ["packed", "shipped", "cancelled"], shipped: ["shipped", "delivered"],
    delivered: ["delivered"], cancelled: ["cancelled"] };
  const PAY_MOVES = { pending_cod: ["pending_cod", "collected", "cancelled"],
    pending: ["pending", "paid", "failed", "cancelled"], failed: ["failed", "paid", "cancelled"],
    paid: ["paid", "refund_pending"], collected: ["collected"],
    refund_pending: ["refund_pending", "cancelled"], cancelled: ["cancelled"] };
  for (const [id, before] of cur.orders) {
    const after = inc.orders.get(id); if (!after) continue;
    if (!(ORDER_MOVES[before.status] || []).includes(after.status)) {
      return deny("Order " + id + " cannot move from " + before.status + " to " + after.status + ".");
    }
    if (!(PAY_MOVES[before.paymentStatus] || []).includes(after.paymentStatus)) {
      return deny("Order " + id + " payment cannot move from " + before.paymentStatus + " to " + after.paymentStatus + ".");
    }
    if (after.paymentStatus === "collected" && before.paymentStatus !== "collected" && after.status !== "delivered") {
      return deny("COD can be collected only after delivery.");
    }
    if (after.paymentStatus === "paid" && before.paymentStatus !== "paid" && after.paymentMethod !== "Prepaid") {
      return deny("Only prepaid orders can be marked paid.");
    }
    if (after.paymentStatus === "refund_pending" && before.paymentStatus !== "refund_pending" && after.status !== "cancelled") {
      return deny("Refund-pending requires a cancelled order.");
    }
    // Timeline is append-only.
    const bt = before.timeline || [], at = after.timeline || [];
    if (at.length < bt.length || bt.some((t, i) => JSON.stringify(t) !== JSON.stringify(at[i]))) {
      return deny("Order timeline history cannot be rewritten.");
    }
  }
  // New orders must look core-created: new status, catalogue prices,
  // matching reservation ledger entries (checked with ledger below).
  const productById = cur.products;
  for (const o of newRecs.orders) {
    if (o.status !== "new") return deny("New orders must start as new.");
    if (!["pending_cod", "pending"].includes(o.paymentStatus)) return deny("New order payment status is invalid.");
    if (!cur.customers.has(o.customerId) && !inc.customers.has(o.customerId)) return deny("New order customer does not exist.");
    if (o.creditApplied) return deny("Your role cannot apply store credit.");
    for (const it of o.items || []) {
      const prod = productById.get(it.productId);
      const size = prod && (prod.sizes || []).find(z => String(z.size) === String(it.size));
      const price = size ? (size.price == null ? prod.price : size.price) : null;
      if (price == null || it.unitPrice !== price) return deny("New order item price does not match the catalogue.");
    }
  }
  // New shipments/returns must match their order.
  for (const sh of newRecs.shipments) {
    const o = inc.orders.get(sh.orderId);
    if (!o) return deny("New shipment order does not exist.");
    if (!["to-pack", "packed"].includes(sh.status)) return deny("New shipments must start to-pack/packed.");
  }
  for (const r of newRecs.returns) {
    const o = inc.orders.get(r.orderId);
    if (!o || o.status !== "delivered") return deny("Returns are possible only for delivered orders.");
    if (r.status !== "pending_inspection") return deny("New returns must start pending inspection.");
    if (r.customerId !== o.customerId) return deny("Return customer does not match the order.");
  }
  for (const c of newRecs.customers) {
    if (!c.name || phoneDigits(c.phone).length !== 10) return deny("New customers need a name and a valid 10-digit phone.");
  }
  // Chat messages: history append-only, appended messages from staff only.
  for (const [id, before] of cur.chats) {
    const after = inc.chats.get(id); if (!after) continue;
    const bm = before.messages || [], am = after.messages || [];
    if (am.length < bm.length || bm.some((m, i) => JSON.stringify(m) !== JSON.stringify(am[i]))) {
      return deny("Chat history cannot be rewritten.");
    }
    for (let i = bm.length; i < am.length; i++) {
      if (am[i].from !== "staff") return deny("Appended chat messages must be staff replies.");
    }
  }
  // Purchase orders: receivedLines append-only (warehouse receiving).
  for (const [id, before] of cur.purchaseOrders) {
    const after = inc.purchaseOrders.get(id); if (!after) continue;
    const br = before.receivedLines || [], ar = after.receivedLines || [];
    if (ar.length < br.length || br.some((x, i) => JSON.stringify(x) !== JSON.stringify(ar[i]))) {
      return deny("Purchase receiving history cannot be rewritten.");
    }
    const PO_MOVES = { draft: ["draft", "ordered", "cancelled"], ordered: ["ordered", "partially-received", "received", "cancelled"],
      "partially-received": ["partially-received", "received"], received: ["received"], cancelled: ["cancelled"] };
    if (!(PO_MOVES[before.status] || []).includes(after.status)) {
      return deny("Purchase order " + id + " cannot move from " + before.status + " to " + after.status + ".");
    }
  }
  // Ledger appends: each must be explained by a validated transition in
  // this same save, matching product/size/qty exactly.
  const appendedLedger = (incoming.ledger || []).slice((current.ledger || []).length);
  {
    const expected = [];
    const aggItems = (items) => {
      const m = {};
      for (const it of items || []) {
        const key = it.productId + "|" + String(it.size);
        m[key] = m[key] || { productId: it.productId, size: it.size, qty: 0 };
        m[key].qty += it.qty;
      }
      return Object.values(m);
    };
    const expect = (type, ref, items) => aggItems(items).forEach(it =>
      expected.push({ type, ref, productId: it.productId, size: String(it.size), qty: it.qty }));
    for (const o of newRecs.orders) expect("reservation", o.id, o.items);
    for (const [id, before] of cur.orders) {
      const after = inc.orders.get(id); if (!after) continue;
      if (before.status !== "confirmed" && after.status === "confirmed" && !before.stockReserved && after.stockReserved) {
        expect("reservation", id, after.items);
      }
      if (before.status === "packed" && after.status === "shipped") expect("sale", id, after.items);
      if (after.status === "cancelled" && before.status !== "cancelled" &&
          (before.stockReserved || ["confirmed", "packed"].includes(before.status))) {
        expect("release", id, after.items);
      }
    }
    for (const [id, before] of cur.returns) {
      const after = inc.returns.get(id); if (!after) continue;
      if (before.status === "pending_inspection" && after.status === "approved") {
        expect(after.disposition === "quarantine" ? "return_quarantine" : "return_restock", id, after.items);
      }
    }
    for (const [id, before] of cur.shipments) {
      const after = inc.shipments.get(id); if (!after) continue;
      if (before.status === "rto-initiated" && after.status === "rto-received") {
        const o = inc.orders.get(after.orderId);
        if (o) expect("return_restock", id, o.items);
      }
    }
    for (const [id, before] of cur.purchaseOrders) {
      const after = inc.purchaseOrders.get(id); if (!after) continue;
      const added = (after.receivedLines || []).slice((before.receivedLines || []).length)
        .filter(x => x.qty > 0);
      if (added.length) expect("receiving", id, added);
    }
    // Warehouse manual stock adjustment: core adjustStock pattern only —
    // manual ref, reason note, matching audit entry in this save, and
    // outgoing types bounded by current available stock.
    const appendedAudit = (incoming.audit || []).slice((current.audit || []).length);
    const manualOk = (e) => {
      if (role !== "warehouse") return false;
      if (!["receiving", "damage", "adjustment_in", "adjustment_out", "quarantine", "release_quarantine"].includes(e.type)) return false;
      if (e.ref !== "manual" || !String(e.note || "").trim()) return false;
      if (!appendedAudit.some(a => a.action === "stock_" + e.type && a.ref === e.productId)) return false;
      // Mirror core adjustStock's own cap (100000) server-side so a raw
      // PUT cannot exceed what the legitimate UI flow can produce;
      // incoming types (adjustment_in/receiving) are otherwise unbounded.
      if (!Number.isInteger(e.qty) || e.qty < 1 || e.qty > 100000) return false;
      const bal = Core.balances(current, e.productId, e.size);
      if (["damage", "adjustment_out", "quarantine"].includes(e.type) && e.qty > bal.available) return false;
      if (e.type === "release_quarantine" && e.qty > bal.quarantine) return false;
      return true;
    };
    for (const e of appendedLedger) {
      const idx = expected.findIndex(x => x.type === e.type && x.ref === e.ref &&
        x.productId === e.productId && x.size === String(e.size) && x.qty === e.qty);
      if (idx !== -1) { expected.splice(idx, 1); continue; }
      if (manualOk(e)) continue;
      return deny("Stock ledger entry (" + e.type + ") is not explained by a validated action in this save.");
    }
    if (expected.length) {
      return deny("This save is missing the stock ledger entries its transitions require.");
    }
  }
  return null;
}
async function handleAdmin(db, req, path) {
  const user = await authUser(db, req);
  if (!user) return fail(req, 401, "Please sign in.");
  await ensureSeed(db);
  if (path === "/api/copilot" && req.method === "POST") {
    if (!(await rateLimit(db, req, "copilot", 60, 3600 * 1000)))
      return fail(req, 429, "Too many Copilot questions. Please wait and try again.");
    const b = await readBody(req, 10000);
    const question = cap(b.question, 300);
    if (!question) return fail(req, 422, "Please ask a question.");
    const { state } = await loadState(db);
    state.today = istToday();
    const result = Core.copilotAnswer(state, question, user.role);
    // Audit: intent + role + time only. Question text is never stored
    // (it may contain PII typed by the user).
    try {
      const prev = JSON.parse((await metaGet(db, "copilotAudit")) || "[]");
      prev.push({ at: nowIso(), role: user.role, intent: result.intent });
      await metaSet(db, "copilotAudit", JSON.stringify(prev.slice(-200)));
    } catch (e) { /* audit failure must not break the answer */ }
    return json(req, 200, { ok: true, ...result });
  }
  if (path === "/api/admin/state" && req.method === "GET") {
    const { state, version } = await loadState(db);
    const today = istToday();
    if (state.today < today) { state.today = today; await metaSet(db, "today", today); }
    state.currentActor = user.name;
    return json(req, 200, { ok: true, state: filterStateForRole(state, user.role), version, user });
  }
  if (path === "/api/admin/state" && req.method === "PUT") {
    if (user.role === "viewer") return fail(req, 403, "Viewer accounts are read-only.");
    const b = await readBody(req, 6_000_000);
    const incoming = b.state;
    if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return fail(req, 422, "Missing state.");
    return await withWriteLock(db, async () => {
      const { state: current, version } = await loadState(db);
      if (b.version !== version)
        return json(req, 409, { ok: false, error: "state_conflict", version });
      // Server-owned collections: analytics events are append-only and are
      // never deleted/rewritten by an admin save.
      incoming.events = current.events;
      for (const k of STRIPPED[user.role] || []) incoming[k] = current[k];
      if (user.role === "warehouse") {
        // Warehouse GET payload is PII-masked/scrubbed; restore masked
        // data server-side so a legitimate save neither wipes PII nor
        // trips protected-collection checks on scrubbed strings.
        // Protected collections are restored whole (tamper = no-op).
        for (const k of PROTECTED.warehouse) {
          if (k !== "backupLog") incoming[k] = current[k];
        }
        if (Array.isArray(incoming.audit) && incoming.audit.length >= current.audit.length) {
          incoming.audit = [...current.audit, ...incoming.audit.slice(current.audit.length)];
        }
        // Same for ledger history: scrubbed notes/ids in the masked
        // payload must not break (or rewrite) the append-only prefix;
        // appended entries are still authorised below.
        if (Array.isArray(incoming.ledger) && incoming.ledger.length >= current.ledger.length) {
          incoming.ledger = [...current.ledger, ...incoming.ledger.slice(current.ledger.length)];
        }
        const restore = (name, fields) => {
          const cur = new Map((current[name] || []).map(r => [r.id, r]));
          incoming[name] = (incoming[name] || []).map(r => {
            const c = cur.get(r.id); if (!c) return r;
            const out = { ...r }; for (const f of fields) out[f] = c[f]; return out;
          });
        };
        // Any field a low role may not change is restored from server
        // state: scrubbed strings in the masked payload can then never
        // break a legitimate save, and tampering with them is a no-op.
        for (const [name, allow] of Object.entries(FIELD_ALLOW)) {
          const cur = new Map((current[name] || []).map(r => [r.id, r]));
          incoming[name] = (incoming[name] || []).map(r => {
            const c = cur.get(r.id); if (!c) return r;
            const out = { ...r };
            for (const f of Object.keys(c)) if (!allow.includes(f)) out[f] = c[f];
            for (const f of Object.keys(out)) if (!allow.includes(f) && !(f in c)) delete out[f];
            return out;
          });
        }
        restore("orders", ["customerName", "customerPhone", "deliveryAddress", "deliveryCity", "deliveryPin", "note", "items"]);
        restore("returns", ["note", "items"]);
        restore("customerNotes", ["text"]);
        restore("feedback", ["comment"]);
        restore("tasks", ["title"]);
        restore("purchaseOrders", ["lines"]);
        // Order timeline: restore scrubbed history prefix, keep appends.
        const curOrders = new Map((current.orders || []).map(r => [r.id, r]));
        incoming.orders = (incoming.orders || []).map(r => {
          const c = curOrders.get(r.id);
          if (!c || !Array.isArray(r.timeline) || !Array.isArray(c.timeline)) return r;
          const timeline = r.timeline.map((t, i) => i < c.timeline.length ? c.timeline[i] : t);
          return { ...r, timeline };
        });
      }
      for (const key of PROTECTED[user.role] || []) {
        if (key === "backupLog") continue; // append-only check below
        if (JSON.stringify(incoming[key] ?? null) !== JSON.stringify(current[key] ?? null))
          return fail(req, 403, "Your role (" + user.role + ") cannot change " + key + ".");
      }
      const prefixOk = (a, bb) => Array.isArray(a) && a.length >= bb.length &&
        bb.every((r, i) => JSON.stringify(r) === JSON.stringify(a[i]));
      // backupLog append-only for non-owners
      if (user.role !== "owner" && !prefixOk(incoming.backupLog, current.backupLog))
        return fail(req, 403, "Backup log history cannot be rewritten.");
      // Deletion guard: non-owners cannot delete protected records.
      if (user.role !== "owner") {
        const noDelete = ["orders", "customers", "leads", "chats", "returns", "credits", "payments", "expenses", "shipments", "vendors", "purchaseOrders", "sitePages", "siteBanners", "campaigns", "issues", "reviews"];
        for (const key of noDelete) {
          const incIds = new Set((incoming[key] || []).map(r => r && r.id));
          const deleted = (current[key] || []).filter(r => !incIds.has(r.id));
          if (deleted.length) return fail(req, 403, "Your role cannot delete " + key + " records.");
        }
        if (!prefixOk(incoming.audit, current.audit))
          return fail(req, 403, "Audit history cannot be rewritten.");
        if (!prefixOk(incoming.ledger, current.ledger))
          return fail(req, 403, "Stock ledger history cannot be rewritten.");
        if (incoming.today !== current.today && incoming.today !== istToday())
          return fail(req, 403, "Workspace date cannot be changed.");
      }
      if (LOW_ROLES.includes(user.role)) {
        const authError = authorizeLowRolePut(current, incoming, user.role);
        if (authError) return fail(req, 403, authError);
      }
      // Seq merge: counters never go backwards (events/orders may have
      // advanced them since this client loaded).
      incoming.seq = incoming.seq || {};
      for (const k of Object.keys(current.seq || {})) {
        if (!Number.isInteger(incoming.seq[k]) || incoming.seq[k] < current.seq[k]) incoming.seq[k] = current.seq[k];
      }
      const check = Core.validateState(incoming);
      if (!check.ok) return fail(req, 422, "Invalid workspace data: " + (check.errors || []).slice(0, 3).join("; "));
      // Server-stamp appended audit entries; client cannot forge actor.
      const appended = [];
      if (Array.isArray(incoming.audit) && incoming.audit.length > current.audit.length) {
        for (let i = current.audit.length; i < incoming.audit.length; i++) {
          incoming.audit[i] = { ...incoming.audit[i], actor: user.name, at: istToday() };
          appended.push(incoming.audit[i]);
        }
      }
      const changed = Object.keys(COLLECTIONS).concat(["payments", "expenses", "settings"])
        .filter(k => JSON.stringify(incoming[k] ?? null) !== JSON.stringify(current[k] ?? null));
      const serverAudit = { at: istToday(), actor: user.name, action: "state_saved", ref: "workspace",
        detail: "Saved by " + user.name + " (" + user.role + "); changed: " + (changed.join(", ") || "none") };
      incoming.audit = [...(incoming.audit || []), serverAudit];
      incoming.currentActor = user.name;
      if (!(await casVersion(db, version)))
        return json(req, 409, { ok: false, error: "state_conflict", version });
      await saveState(db, incoming);
      return json(req, 200, { ok: true, version: version + 1, serverAudit, restampedAudit: appended });
    });
  }
  if (path === "/api/admin/reset-demo" && req.method === "POST") {
    if (user.role !== "owner") return fail(req, 403, "Only the owner can reset sample data.");
    const b = await readBody(req, 10000);
    if (b.confirm !== "RESET") return fail(req, 422, "Please confirm the reset.");
    return await withWriteLock(db, async () => {
      const { state: current, version } = await loadState(db);
      const purged = Core.purgeDemo(current);
      purged.today = istToday();
      purged.currentActor = user.name;
      purged.audit = [...(purged.audit || []),
        { at: istToday(), actor: user.name, action: "reset_demo", ref: "workspace", detail: "Sample records removed; real records, settings and price edits preserved" }];
      const check = Core.validateState(purged);
      if (!check.ok) return fail(req, 422, "Reset would produce invalid data and was not applied: " + (check.errors || []).slice(0, 3).join("; "));
      if (!(await casVersion(db, version))) return fail(req, 409, "Workspace changed. Please retry.");
      await saveState(db, purged);
      return json(req, 200, { ok: true, version: version + 1 });
    });
  }
  if (path === "/api/admin/export" && req.method === "GET") {
    if (!["owner", "manager"].includes(user.role)) return fail(req, 403, "Your role cannot export data.");
    return await withWriteLock(db, async () => {
      const { state, version } = await loadState(db);
      state.audit = [...(state.audit || []), { at: istToday(), actor: user.name, action: "export_generated", ref: "workspace", detail: "Full server export by " + user.name }];
      if (await casVersion(db, version)) await saveState(db, state, ["audit"]);
      return json(req, 200, { ok: true, exportedAt: nowIso(), exportedBy: user.name, state });
    });
  }
  return fail(req, 404, "Not found.");
}

export default {
  async fetch(req, env) {
    const db = env.DB;
    const path = new URL(req.url).pathname.replace(/\/+$/, "") || "/";
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
    try {
      if (path === "/api/health" && req.method === "GET") {
        let dbOk = true;
        try { await db.prepare("SELECT 1").first(); } catch { dbOk = false; }
        return json(req, 200, { ok: true, service: "vaanijyam-api", db: dbOk, time: nowIso() });
      }
      if (path === "/api/catalogue" && req.method === "GET") {
        await ensureSeed(db);
        const { state } = await loadState(db, ["products", "ledger"]);
        const balMap = Core.ledgerBalances ? Core.ledgerBalances(state) : null;
        const products = state.products.filter(p => p.visible !== false).map(p => ({
          id: p.id, slug: p.slug, name: p.name, category: p.category, price: p.price,
          orderable: !!(p.image || (Array.isArray(p.images) && p.images.length)),
          photographyPending: !(p.image || (Array.isArray(p.images) && p.images.length)),
          sizes: (p.sizes || []).map(sz => {
            const stock = balMap ? ((balMap[p.id + "|" + String(sz.size)] || {}).available || 0)
              : Core.balances(state, p.id, sz.size).available;
            const needsConfirmation = stock > 1000;
            return { size: sz.size, price: sz.price, stock: needsConfirmation ? null : stock, needsConfirmation };
          }),
        }));
        return json(req, 200, { ok: true, products }, { "Cache-Control": "public, max-age=60" });
      }
      if (path === "/api/orders" && req.method === "POST") return await handleOrder(db, req);
      if (path === "/api/leads" && req.method === "POST") return await handleLead(db, req);
      if (path === "/api/events" && req.method === "POST") return await handleEvents(db, req);
      if (path.startsWith("/api/auth/")) return await handleAuth(db, req, path);
      if (path.startsWith("/api/admin/")) return await handleAdmin(db, req, path);
      return fail(req, 404, "Not found.");
    } catch (e) {
      if (e && e.status) return fail(req, e.status, e.message);
      console.error("api_error", path);
      return fail(req, 500, "Server error. Please try again.");
    }
  },
};
