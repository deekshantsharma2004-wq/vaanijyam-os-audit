/* Vaanijyam OS backend — Cloudflare Worker + D1.
   Single-file API. AdminCore logic is injected at deploy time at the marker
   below so server and admin UI share identical business rules.
   No secrets in code. Payment gateway NOT connected: COD only, prepaid
   honestly rejected until founder connects a provider. */
/*__CORE_JS__*/

const Core = globalThis.AdminCore;
const SITE_ORIGIN = "https://vaanijyam.pages.dev";
/* CORS allowlist (exact origins only, no wildcard): production site +
   local dev servers. Bearer-token auth (no cookies), so a localhost
   origin gains no credential access; it only lets a locally served
   admin/storefront call the API during development. Any other origin
   receives the production origin header and is blocked by the browser.
   Keep in sync with API_CONTRACT.md. */
const CORS_ALLOWED_ORIGINS = new Set([
  SITE_ORIGIN,
  "http://localhost:8000", "http://127.0.0.1:8000",
  "http://localhost:8080", "http://127.0.0.1:8080",
  "http://localhost:5500", "http://127.0.0.1:5500",
]);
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
  dayCloses:     { table: "day_closes",       cols: r => ({ date: r.date, status: r.variance === 0 ? "closed" : "closed-variance" }) },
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
  const allowed = CORS_ALLOWED_ORIGINS.has(origin);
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
/* Structured logs (monitoring): one JSON line, whitelisted fields only.
   Never log error messages, bodies, emails, phones, IPs, tokens or record
   ids — path is reduced to its route pattern first. Worker logs are the
   api-error source until an external error tracker is connected. */
function routePattern(path) {
  return String(path || "").replace(/\/api\/admin\/snapshot\/[^/]+/g, "/api/admin/snapshot/:id");
}
function logEvent(level, event, fields) {
  const out = { ts: nowIso(), level, event };
  for (const k of ["method", "status", "code", "stage"]) {
    const v = fields && fields[k];
    if (v != null && /^[A-Za-z0-9_.-]+$/.test(String(v))) out[k] = v;
  }
  if (fields && fields.path) out.path = routePattern(fields.path);
  const line = JSON.stringify(out);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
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
async function rateLimit(db, req, kind, limit, windowMs, keyOverride) {
  await ensureBackendSchema(db); // migration-safe table/index creation
  const ip = keyOverride || req.headers.get("CF-Connecting-IP") || "unknown";
  const since = Date.now() - windowMs;
  const ins = await db.prepare(
    "INSERT INTO rate_limits(kind,ip,at) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM rate_limits WHERE kind=? AND ip=? AND at>?) < ?"
  ).bind(kind, ip, Date.now(), kind, ip, since, limit).run();
  return !!(ins.meta && ins.meta.changes === 1);
}
/* Retention cleanup. Primary driver is scheduled() on the hourly cron
   (see bottom); the events janitor also calls it opportunistically so
   cleanup does not depend on storefront traffic alone. Windows:
   rate_limits 7d (limits look back at most 1h; IPs/phone-hashes are not
   kept longer), login_attempts 30d (security review), expired sessions
   immediately, idempotency_keys 30d. */
const RATE_LIMIT_RETENTION_MS = 7 * 24 * 3600 * 1000;
const LOGIN_ATTEMPT_RETENTION_MS = 30 * 24 * 3600 * 1000;
const IDEMPOTENCY_RETENTION_MS = 30 * 24 * 3600 * 1000;
async function cleanupRetention(db, nowMs) {
  const now = nowMs || Date.now();
  await ensureBackendSchema(db);
  const del = async (sql, bind) => {
    const r = await db.prepare(sql).bind(bind).run();
    return (r.meta && r.meta.changes) || 0;
  };
  return {
    rateLimits: await del("DELETE FROM rate_limits WHERE at<?", now - RATE_LIMIT_RETENTION_MS),
    loginAttempts: await del("DELETE FROM login_attempts WHERE at<?", now - LOGIN_ATTEMPT_RETENTION_MS),
    sessions: await del("DELETE FROM sessions WHERE expires_at<?", now),
    idempotencyKeys: await del("DELETE FROM idempotency_keys WHERE created_at<?",
      new Date(now - IDEMPOTENCY_RETENTION_MS).toISOString()),
  };
}
const cap = (v, n) => (v == null ? "" : String(v)).trim().slice(0, n);
const clone = (v) => JSON.parse(JSON.stringify(v));
function canonicalJson(v) {
  if (Array.isArray(v)) return "[" + v.map(canonicalJson).join(",") + "]";
  if (v && typeof v === "object")
    return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canonicalJson(v[k])).join(",") + "}";
  return JSON.stringify(v);
}
async function bodyHashOf(b) {
  const copy = { ...b }; delete copy.turnstileToken; // tokens rotate per attempt
  return sha256Hex(canonicalJson(copy));
}
/* Turnstile is connect-ready, not faked: enforcement starts only when the
   owner sets TURNSTILE_SECRET_KEY (Worker secret) AND TURNSTILE_SITE_KEY
   (Worker plain-text var, public by design, served via GET /api/config so
   the storefront widget needs no code edit). Until then orders/leads rely
   on per-IP + per-phone limits and the COD reservation TTL, and
   /api/health + /api/config honestly report "not_connected" (neither set)
   or "partially_configured" (only one set — if the secret alone is set,
   enforcement is ON and checkout will fail until the site key is set, so
   set the site key FIRST; see RUNBOOK_2026-12-10.md). */
/* Outbound fetch deadline (Phase 2 lanes D/E): a receiver/endpoint that
   accepts the connection and never responds must not hang scheduled()
   or an order/lead request. AbortController cancels a well-behaved
   fetch; the Promise.race deadline still returns even if the fetch
   ignores the signal. A late rejection from the losing fetch is
   swallowed so it can never surface as an unhandled rejection. */
const OUTBOUND_FETCH_TIMEOUT_MS = 5000;
async function fetchWithTimeout(url, opts = {}, ms = OUTBOUND_FETCH_TIMEOUT_MS) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer = null;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { if (controller) controller.abort(); } catch { /* already settled */ }
      reject(new Error("fetch_timeout"));
    }, ms);
  });
  const request = Promise.resolve().then(() =>
    fetch(url, controller ? { ...opts, signal: controller.signal } : opts));
  request.catch(() => { /* race loser: deadline already reported */ });
  try { return await Promise.race([request, deadline]); }
  finally { clearTimeout(timer); }
}
function turnstileSecret(env) {
  return (env && (env.TURNSTILE_SECRET_KEY || env.TURNSTILE_SECRET)) || null;
}
function turnstileSiteKey(env) {
  return (env && env.TURNSTILE_SITE_KEY) || null;
}
function turnstileStatus(env) {
  const secret = !!turnstileSecret(env), siteKey = !!turnstileSiteKey(env);
  if (secret && siteKey) return "connected";
  if (secret || siteKey) return "partially_configured";
  return "not_connected";
}
async function verifyTurnstile(env, req, b) {
  const secret = turnstileSecret(env);
  if (!secret) return { connected: false, ok: true };
  const token = cap(b && b.turnstileToken, 4096) || req.headers.get("CF-Turnstile-Response") || "";
  if (!token) return { connected: true, ok: false };
  try {
    const form = new URLSearchParams({ secret, response: token });
    const ip = req.headers.get("CF-Connecting-IP"); if (ip) form.set("remoteip", ip);
    const res = await fetchWithTimeout("https://challenges.cloudflare.com/turnstile/v0/siteverify",
      { method: "POST", body: form });
    // Fail closed on every doubt: non-2xx (even with success:true in the
    // body), malformed/non-object JSON, success !== true.
    if (!res || res.ok !== true) return { connected: true, ok: false };
    const out = await res.json().catch(() => null);
    if (!out || typeof out !== "object" || Array.isArray(out) || out.success !== true)
      return { connected: true, ok: false };
    // Optional pinning, enforced only when the owner configures it
    // (values are founder/Cloudflare inputs — none are invented here;
    // unset = no hostname/action enforcement, status stays honest).
    const expectedHosts = String((env && env.TURNSTILE_EXPECTED_HOSTNAME) || "")
      .split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    if (expectedHosts.length &&
        !expectedHosts.includes(String(out.hostname || "").trim().toLowerCase()))
      return { connected: true, ok: false };
    const expectedAction = String((env && env.TURNSTILE_EXPECTED_ACTION) || "").trim();
    if (expectedAction && out.action !== expectedAction)
      return { connected: true, ok: false };
    // Freshness when siteverify reports it: challenge_ts must parse and
    // be at most 5 minutes old (60s future clock-skew allowance).
    if (out.challenge_ts != null && out.challenge_ts !== "") {
      const tsMs = Date.parse(out.challenge_ts);
      const ageMs = Date.now() - tsMs;
      if (!Number.isFinite(tsMs) || ageMs > 5 * 60 * 1000 || ageMs < -60 * 1000)
        return { connected: true, ok: false };
    }
    return { connected: true, ok: true };
  } catch { return { connected: true, ok: false }; }
}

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
async function loadStateOnce(db, only) {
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
  const metaRows = await db.prepare(
    "SELECT key,value FROM meta WHERE key IN ('seq','today','messagingPaused','stateVersion')").all();
  const meta = {}; for (const r of metaRows.results) meta[r.key] = r.value;
  if (meta.seq) state.seq = JSON.parse(meta.seq);
  if (meta.today) state.today = meta.today;
  state.messagingPaused = meta.messagingPaused === "1";
  const version = parseInt(meta.stateVersion || "0", 10);
  return { state, version };
}
/* Torn-read guard (Lane E): a load is ~35 separate D1 queries, so a
   version-bumping save committing mid-load would otherwise return a
   mix of two versions labelled as one (admin GET, snapshot, export).
   Version-sandwich: read stateVersion before and after the load; the
   load is accepted only when before == loaded == after (stateVersion
   is monotonic, so it cannot move away and come back). On a move,
   retry the whole load, bounded; after 3 torn attempts fail honestly
   with 409 state_conflict instead of serving a torn mix. Events do
   not bump stateVersion (storefront traffic must not conflict admin
   saves); their seq+rows commit in one guarded batch (handleEvents),
   so a batch landing mid-load can only leave seq ahead of the events
   slice (ids reserved, never reused) — admin PUT restores server
   events and merges seq by max, so nothing is lost or duplicated. */
const LOAD_STATE_MAX_ATTEMPTS = 3;
async function loadState(db, only) {
  for (let attempt = 1; attempt <= LOAD_STATE_MAX_ATTEMPTS; attempt++) {
    const before = parseInt((await metaGet(db, "stateVersion")) || "0", 10);
    const loaded = await loadStateOnce(db, only);
    const after = parseInt((await metaGet(db, "stateVersion")) || "0", 10);
    if (before === loaded.version && after === loaded.version) return loaded;
  }
  throw conflictError("Workspace changed while loading. Please retry.");
}
function recordId(name, r, i) {
  if (r && r.id != null) return String(r.id);
  return name + "-" + i;
}
/* Atomic save (P0-1): the full diff for a save is built in memory against
   the state the caller loaded, then executed as ONE D1 batch() — D1 batch
   is a transaction, so a failure mid-save rolls back every collection,
   the version bump and any extra statements (e.g. idempotency finalize)
   together. The CAS + write-lock fencing check is a guard statement
   INSIDE the batch: it inserts 0 into a CHECK(x=1) table when the
   version moved or the lock was lost, aborting the whole transaction.
   Diffing against the loaded state also removes the old per-collection
   re-SELECT (one PUT was ~70 D1 queries). Callers must pass `current`
   (the pre-mutation loaded state) so deletions are computed correctly. */
let backendSchemaReady = null;
function ensureBackendSchema(db) {
  if (!backendSchemaReady) {
    backendSchemaReady = (async () => {
      await db.prepare("CREATE TABLE IF NOT EXISTS cas_guard (x INTEGER CHECK(x=1))").run();
      await db.prepare("CREATE TABLE IF NOT EXISTS snapshots (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, created_by TEXT, state_version INTEGER, bytes INTEGER, sha256 TEXT, data TEXT NOT NULL)").run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_snapshots_created ON snapshots(created_at)").run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys(created_at)").run();
      await db.prepare("CREATE TABLE IF NOT EXISTS day_closes (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, date TEXT, status TEXT, data TEXT NOT NULL, updated_at TEXT)").run();
      await db.prepare("CREATE TABLE IF NOT EXISTS rate_limits (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, ip TEXT, at INTEGER)").run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_rate_limits_kind_ip_at ON rate_limits(kind, ip, at)").run();
      await db.prepare("CREATE INDEX IF NOT EXISTS idx_rate_limits_at ON rate_limits(at)").run();
      // Events dedup: unique dedup_key holds the v2 content+identity hash
      // (handleEvents; legacy session|type|clampedSeq keys on pre-v2 rows
      // are honoured there), so retries/replays insert nothing twice. The
      // column/index already exist on deployed DBs — no migration needed
      // for v2; this ALTER+index stays idempotent for older DBs.
      try { await db.prepare("ALTER TABLE analytics_events ADD COLUMN dedup_key TEXT").run(); }
      catch (e) { /* column already present (fresh schema.sql) */ }
      await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_events_dedup_key ON analytics_events(dedup_key)").run();
    })().catch(e => { backendSchemaReady = null; throw e; });
  }
  return backendSchemaReady;
}
function diffStatements(db, table, currentRecords, records, colsFn, extra) {
  const old = new Map();
  (currentRecords || []).forEach((r, i) => old.set(recordId(table, r, i), JSON.stringify(r)));
  const stmts = []; const seen = new Set();
  (records || []).forEach((r, i) => {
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
  return stmts;
}
function conflictError(message) {
  const e = new Error(message || "Workspace changed. Please retry.");
  e.status = 409; e.code = "state_conflict"; e.definitiveRollback = true;
  return e;
}
async function saveStateAtomic(db, state, opts = {}) {
  await ensureBackendSchema(db);
  const only = opts.only || null;
  const current = opts.current || {};
  const stmts = [];
  // Guard first: CAS version + lock fencing, inside the transaction.
  const conds = [], condBinds = [];
  if (opts.expectedVersion != null) {
    conds.push("(SELECT value FROM meta WHERE key='stateVersion')=?");
    condBinds.push(String(opts.expectedVersion));
  }
  if (opts.lockToken) {
    conds.push("EXISTS(SELECT 1 FROM meta WHERE key='writeLock' AND substr(value,1,?)=? AND CAST(substr(value,?) AS INTEGER)>?)");
    condBinds.push(opts.lockToken.length, opts.lockToken, opts.lockToken.length + 2, Date.now());
  }
  if (conds.length)
    stmts.push(db.prepare(`INSERT INTO cas_guard(x) SELECT CASE WHEN ${conds.join(" AND ")} THEN 1 ELSE 0 END`).bind(...condBinds));
  for (const [name, def] of Object.entries(COLLECTIONS)) {
    if (only && !only.includes(name)) continue;
    stmts.push(...diffStatements(db, def.table, current[name], state[name], def.cols));
  }
  // Finance: diff per kind so a payments-only save can never delete expenses.
  for (const [name, kind] of Object.entries(FINANCE_KINDS)) {
    if (only && !only.includes(name)) continue;
    const tag = r => ({ ...r, __kind: kind });
    stmts.push(...diffStatements(db, "finance_entries",
      (current[name] || []).map(tag), (state[name] || []).map(tag),
      r => ({ kind: r.__kind, order_id: r.orderId || null, amount: r.amount, status: r.status || r.category || null, at: r.at || null })));
  }
  if (!only || only.includes("audit")) {
    const tagAudit = list => (list || []).map((r, i) => ({ ...r, id: "AUD-" + (i + 1) }));
    stmts.push(...diffStatements(db, "audit_log", tagAudit(current.audit), tagAudit(state.audit),
      r => ({ seq: parseInt(r.id.slice(4), 10), actor: r.actor, action: r.action, ref: r.ref, at: r.at })));
  }
  const derived = (parent, build) => {
    if (only && !only.includes(parent)) return [];
    return [build(current), build(state)];
  };
  let pair = derived("products", st => (st.products || []).flatMap(p =>
    (p.sizes || []).map(sz => ({ id: p.id + "::" + sz.size, productId: p.id, size: sz.size, price: sz.price }))));
  if (pair.length) stmts.push(...diffStatements(db, "variants", pair[0], pair[1],
    r => ({ product_id: r.productId, size: r.size, price: r.price })));
  pair = derived("orders", st => (st.orders || []).flatMap(o =>
    (o.items || []).map((it, i) => ({ id: o.id + "::" + i, orderId: o.id, ...it }))));
  if (pair.length) stmts.push(...diffStatements(db, "order_items", pair[0], pair[1],
    r => ({ order_id: r.orderId, product_id: r.productId, size: r.size, qty: r.qty, unit_price: r.unitPrice })));
  pair = derived("chats", st => (st.chats || []).flatMap(c =>
    (c.messages || []).map((m, i) => ({ id: c.id + "::" + i, conversationId: c.id, ...m }))));
  if (pair.length) stmts.push(...diffStatements(db, "messages", pair[0], pair[1],
    r => ({ conversation_id: r.conversationId, sender: r.from })));
  if (JSON.stringify(current.settings || null) !== JSON.stringify(state.settings || null) || !opts.current)
    stmts.push(db.prepare("INSERT INTO settings(id,demo,data,updated_at) VALUES('main',0,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at")
      .bind(JSON.stringify(state.settings || {}), nowIso()));
  const saveNonce = uid("save_");
  const metaWrites = {
    lastSaveNonce: saveNonce,
    seq: JSON.stringify(state.seq || {}),
    today: state.today || istToday(),
    messagingPaused: state.messagingPaused ? "1" : "0",
    ...(opts.metaExtra || {}),
  };
  if (opts.expectedVersion != null) {
    stmts.push(db.prepare("UPDATE meta SET value=? WHERE key='stateVersion' AND value=?")
      .bind(String(opts.expectedVersion + 1), String(opts.expectedVersion)));
  } else if (opts.setVersion != null) {
    metaWrites.stateVersion = String(opts.setVersion);
  }
  for (const [k, v] of Object.entries(metaWrites))
    stmts.push(db.prepare("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(k, String(v)));
  for (const st of opts.extraStmts || []) stmts.push(st);
  if (conds.length) stmts.push(db.prepare("DELETE FROM cas_guard"));
  // Lock heartbeat: extend our lease right before commit; if another
  // writer took over — or our lease already expired — abort before
  // touching anything. The expiry condition matters: an expired
  // holder must not resurrect its lease after a successor may have
  // legitimately taken over (Lane E).
  if (opts.lockToken) {
    const hbNow = Date.now();
    const hb = await db.prepare("UPDATE meta SET value=? WHERE key='writeLock' AND substr(value,1,?)=? AND CAST(substr(value,?) AS INTEGER)>?")
      .bind(opts.lockToken + "|" + (hbNow + 30000), opts.lockToken.length, opts.lockToken,
        opts.lockToken.length + 2, hbNow).run();
    if (!hb.meta || hb.meta.changes !== 1) throw conflictError("Workspace lock was lost. Please retry.");
  }
  try {
    await db.batch(stmts);
  } catch (e) {
    // Batch is transactional: either everything committed or nothing did.
    // The save nonce written inside the batch tells us which: present =
    // committed despite the error (treat as success); absent = definitive
    // rollback, and a moved version / lost lock means the guard aborted us.
    const nonce = await metaGet(db, "lastSaveNonce").catch(() => null);
    if (nonce === saveNonce)
      return { version: opts.expectedVersion != null ? opts.expectedVersion + 1 : (opts.setVersion ?? null), statements: stmts.length, recoveredCommit: true };
    if (opts.expectedVersion != null) {
      const now = parseInt((await metaGet(db, "stateVersion").catch(() => null)) || "-1", 10);
      if (now !== opts.expectedVersion) throw conflictError();
      if (opts.lockToken) {
        const lock = await metaGet(db, "writeLock").catch(() => null);
        if (!lock || !lock.startsWith(opts.lockToken)) throw conflictError();
      }
    }
    e.atomicSaveFailed = true;
    throw e;
  }
  return { version: opts.expectedVersion != null ? opts.expectedVersion + 1 : (opts.setVersion ?? null), statements: stmts.length };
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
        .bind(token + "|" + (now + 30000), cur || "").run();
      if (r.meta && r.meta.changes === 1) break;
    }
    if (Date.now() > deadline) { const e = new Error("Workspace is busy. Please try again in a moment."); e.status = 409; throw e; }
    await new Promise(res => setTimeout(res, 60));
  }
  /* Periodic heartbeat (Lane E): long holds (full-state load, snapshot,
     export) must not silently outlive the 30s lease and let a successor
     in mid-operation. Every 10s extend to now+30s, but ONLY while the
     row still carries our token AND an unexpired lease — an expired
     holder can never resurrect itself. If the heartbeat finds the lock
     gone, it does nothing; the commit-time fencing guards
     (saveStateAtomic / events batch / snapshot insert) then abort the
     stale holder honestly. Interval is always cleared before release;
     a heartbeat already in flight at release cannot match afterwards
     (lock cleared or a successor's different token). */
  const heartbeat = setInterval(() => {
    const hbNow = Date.now();
    db.prepare("UPDATE meta SET value=? WHERE key='writeLock' AND substr(value,1,?)=? AND CAST(substr(value,?) AS INTEGER)>?")
      .bind(token + "|" + (hbNow + 30000), token.length, token, token.length + 2, hbNow)
      .run().catch(() => {});
  }, 10000);
  try { return await fn(token); }
  finally {
    clearInterval(heartbeat);
    await db.prepare("UPDATE meta SET value='' WHERE key='writeLock' AND substr(value,1,?)=?")
      .bind(token.length, token).run().catch(() => {});
  }
}
async function ensureSeed(db) {
  if (await metaGet(db, "seeded")) return;
  await withWriteLock(db, async (lockToken) => {
    if (await metaGet(db, "seeded")) return;
    const res = await fetch(CATALOGUE_URL);
    if (!res.ok) throw new Error("Catalogue fetch failed: " + res.status);
    const catalogue = await res.json();
    const state = Core.seedState(catalogue);
    state.today = istToday();
    await saveStateAtomic(db, state, { current: {}, lockToken, setVersion: 1, metaExtra: { seeded: nowIso() } });
  });
}

/* ---- COD reservation TTL (P0-3) ----
   Unverified website COD orders auto-cancel after 48h and release their
   reservation (via core cancel, so ledger/credit rules stay identical).
   Only orders carrying reservationExpiresAt (placed after this fix) are
   swept — legacy orders are never silently cancelled. Sweep runs before
   order placement / catalogue / admin load when expired orders exist,
   via POST /api/admin/cod-expiry/run, and from scheduled() if a cron
   trigger is configured at deploy. */
const COD_RESERVATION_TTL_MS = 48 * 3600 * 1000;
const COD_MAX_ACTIVE_UNVERIFIED_PER_PHONE = 3;
const COD_ORDERS_PER_PHONE_PER_HOUR = 5;
function isExpiredCod(o, nowMs) {
  return o && !o.demo && o.paymentMethod === "COD" && o.status === "new" &&
    !o.codVerified && o.reservationExpiresAt && Date.parse(o.reservationExpiresAt) < nowMs;
}
async function expiredCodExists(db) {
  const rows = await db.prepare("SELECT data FROM orders WHERE status='new'").all();
  const nowMs = Date.now();
  return rows.results.some(r => { try { return isExpiredCod(JSON.parse(r.data), nowMs); } catch { return false; } });
}
async function sweepExpiredCodLocked(db, lockToken) {
  if (!(await expiredCodExists(db))) return { expired: [] };
  const { state, version } = await loadState(db,
    ["orders", "ledger", "audit", "credits", "payments", "shipments"]);
  const current = clone(state);
  state.today = istToday();
  state.currentActor = "System";
  const nowMs = Date.now();
  const expired = [];
  for (const o of [...state.orders]) {
    if (!isExpiredCod(o, nowMs)) continue;
    const res = Core.transitionOrder(state, o.id, "cancel");
    if (!res.ok) continue;
    o.timeline = o.timeline || [];
    o.timeline.push({ at: state.today, event: "Auto-cancelled — COD not verified within 48 hours; stock reservation released" });
    state.audit.push({ at: state.today, actor: "System", action: "cod_reservation_expired", ref: o.id,
      detail: "Unverified COD reservation expired after 48 hours; order auto-cancelled and stock released" });
    expired.push(o.id);
  }
  if (!expired.length) return { expired };
  await saveStateAtomic(db, state, {
    only: ["orders", "ledger", "audit", "credits", "payments", "shipments"],
    current, expectedVersion: version, lockToken,
  });
  return { expired };
}
async function sweepExpiredCod(db) {
  if (!(await expiredCodExists(db))) return { expired: [] };
  return withWriteLock(db, token => sweepExpiredCodLocked(db, token));
}

/* ---- server-side snapshot/backup (owner-only) ---- */
/* backupLog is server-owned (Phase 2 lane B): client PUTs can never
   append/fabricate entries (stripped to current for every role in the
   PUT handler). Only server flows write entries, always
   verified:true/source:"server". Legacy client-recorded entries are
   preserved untouched and presented as unverified in the admin.
   The id ends in a letter on purpose: core validateState treats a
   trailing "-<digits>" as a seq-backed numeric id and would demand
   seq.backup stay ahead of it. */
function serverBackupEntry(kind, format, actor, extra) {
  return { id: uid("BACKUP-SRV-") + "x", kind, format, date: istToday(),
    at: nowIso(), actor: actor || "owner", verified: true, source: "server",
    ...(extra || {}) };
}
/* Fencing (Lane E): callers hold the write lock and pass its token.
   The insert itself is guarded atomically — it lands only if
   stateVersion is still the loaded version AND the lock row still
   carries our unexpired token at insert time. A holder whose lease
   expired mid-load (successor may have written since) therefore
   cannot store a stale snapshot labelled current; it gets an honest
   409 and no snapshot row. loadState's version-sandwich already
   guarantees the loaded mix is one version. */
async function createSnapshot(db, createdBy, lockToken) {
  await ensureBackendSchema(db);
  const { state, version } = await loadState(db);
  const exportedAt = nowIso();
  const data = JSON.stringify({ exportedAt, version, state });
  const id = uid("SNAP-");
  const sha = await sha256Hex(data);
  const conds = ["COALESCE((SELECT value FROM meta WHERE key='stateVersion'),'0')=?"];
  const condBinds = [String(version)];
  if (lockToken) {
    conds.push("EXISTS(SELECT 1 FROM meta WHERE key='writeLock' AND substr(value,1,?)=? AND CAST(substr(value,?) AS INTEGER)>?)");
    condBinds.push(lockToken.length, lockToken, lockToken.length + 2, Date.now());
  }
  // Verified backupLog entry in the SAME conditional batch: it lands
  // iff the snapshot lands (identical fencing conditions, one D1
  // transaction). No stateVersion bump — a client save loaded before
  // the snapshot still passes CAS and its backupLog is stripped to
  // current server history in PUT, so the entry cannot be lost.
  const backupEntry = serverBackupEntry("export", "snapshot", createdBy,
    { snapshotId: id, sha256: sha, stateVersion: version, bytes: data.length });
  await db.batch([
    db.prepare(
      `INSERT INTO snapshots(id,created_at,created_by,state_version,bytes,sha256,data) SELECT ?,?,?,?,?,?,? WHERE ${conds.join(" AND ")}`)
      .bind(id, exportedAt, createdBy || "owner", version, data.length, sha, data, ...condBinds),
    db.prepare(
      `INSERT INTO backup_log(id,demo,data,updated_at) SELECT ?,0,?,? WHERE ${conds.join(" AND ")}`)
      .bind(backupEntry.id, JSON.stringify(backupEntry), exportedAt, ...condBinds),
  ]);
  const landed = await db.prepare("SELECT id FROM snapshots WHERE id=?").bind(id).first();
  if (!landed)
    throw conflictError("Workspace changed while creating the snapshot. Please retry.");
  // B11 retention: keep newest 30 snapshots. With the daily cron that
  // covers 7 daily + 4 weekly points in-DB (manual snapshots consume
  // slots too); offsite export remains the durable weekly leg.
  await db.prepare("DELETE FROM snapshots WHERE id NOT IN (SELECT id FROM snapshots ORDER BY created_at DESC LIMIT 30)").run()
    .catch(() => {});
  return { id, createdAt: exportedAt, createdBy: createdBy || "owner", version, bytes: data.length, sha256: sha, backupEntry };
}

/* ---- monitoring / alerting (Lane B) ----
   GET /api/admin/monitoring (owner/manager) evaluates the thresholds
   below from live records — counts/ages/bytes only, no PII. scheduled()
   re-evaluates hourly and, ONLY if the owner has set ALERT_WEBHOOK_URL
   (Worker secret/var, https), POSTs active warn/critical alert codes to
   it (throttled: same alert set at most once/hour). Until that env is
   set, owner notification is honestly "not_connected" everywhere it is
   reported — nothing is faked. API 5xx tracking likewise stays
   not_connected until an external monitor/error tracker watches
   /api/health + Worker logs; the structured logEvent lines are its feed. */
const ALERT_THRESHOLDS = {
  backupStaleWarnHours: 25, backupStaleCriticalHours: 48,
  statePayloadWarnBytes: 4_000_000, statePayloadCriticalBytes: 5_500_000,
  loginFailuresWarn15m: 10, loginFailuresCritical60m: 30,
  paymentMismatchCriticalCount: 1, stockInconsistencyCriticalCount: 1,
  codUnverifiedExpiringWarnCount: 1,
};
function alertWebhookUrl(env) {
  const raw = env && env.ALERT_WEBHOOK_URL;
  if (!raw) return null;
  try { const u = new URL(raw); return u.protocol === "https:" ? raw : null; }
  catch { return null; }
}
function ownerNotificationStatus(env) {
  if (alertWebhookUrl(env)) return "connected";
  return env && env.ALERT_WEBHOOK_URL ? "partially_configured" : "not_connected";
}
async function monitoringReport(db, env) {
  await ensureBackendSchema(db);
  const { state, version } = await loadState(db);
  const fullStateBytes = JSON.stringify(state).length;
  const snapRow = await db.prepare(
    "SELECT COUNT(*) AS n, MAX(created_at) AS latest FROM snapshots").first();
  const snapshotAgeHours = snapRow && snapRow.latest
    ? Math.round(((Date.now() - Date.parse(snapRow.latest)) / 3600000) * 10) / 10 : null;
  const loginFail = async (windowMs) => {
    const r = await db.prepare(
      "SELECT COUNT(*) AS n FROM login_attempts WHERE success=0 AND at>?")
      .bind(Date.now() - windowMs).first();
    return r ? r.n : 0;
  };
  const loginFailures15m = await loginFail(15 * 60 * 1000);
  const loginFailures60m = await loginFail(60 * 60 * 1000);
  const orderIds = new Set((state.orders || []).map(o => o.id));
  const orphanPayments = (state.payments || []).filter(p => p.orderId && !orderIds.has(p.orderId)).length;
  const negativeCredits = (state.credits || []).filter(c => (c.balance != null ? c.balance : c.amount) < 0).length;
  let finance = null;
  try { finance = Core.financeSummary(state); } catch { finance = null; }
  const balances = Core.ledgerBalances ? Core.ledgerBalances(state) : {};
  let negativeAvailable = 0, negativeReserved = 0;
  for (const b of Object.values(balances)) {
    if (b.available < 0) negativeAvailable++;
    if (b.reserved < 0) negativeReserved++;
  }
  const codExpiringSoon = (state.orders || []).filter(o =>
    !o.demo && o.paymentMethod === "COD" && o.status === "new" && !o.codVerified &&
    o.reservationExpiresAt && Date.parse(o.reservationExpiresAt) < Date.now() + 24 * 3600 * 1000).length;
  const T = ALERT_THRESHOLDS;
  const alerts = [];
  const add = (code, severity, status, value, threshold) =>
    alerts.push({ code, severity, status, value, threshold });
  add("backup_stale",
    snapshotAgeHours === null || snapshotAgeHours > T.backupStaleCriticalHours ? "critical"
      : snapshotAgeHours > T.backupStaleWarnHours ? "warn" : "ok",
    snapshotAgeHours === null || snapshotAgeHours > T.backupStaleWarnHours ? "alert" : "ok",
    snapshotAgeHours, T.backupStaleWarnHours);
  add("state_payload_large",
    fullStateBytes > T.statePayloadCriticalBytes ? "critical"
      : fullStateBytes > T.statePayloadWarnBytes ? "warn" : "ok",
    fullStateBytes > T.statePayloadWarnBytes ? "alert" : "ok",
    fullStateBytes, T.statePayloadWarnBytes);
  add("suspicious_login",
    loginFailures60m >= T.loginFailuresCritical60m ? "critical"
      : loginFailures15m >= T.loginFailuresWarn15m ? "warn" : "ok",
    loginFailures60m >= T.loginFailuresCritical60m ||
      loginFailures15m >= T.loginFailuresWarn15m ? "alert" : "ok",
    loginFailures15m, T.loginFailuresWarn15m);
  const paymentMismatch = orphanPayments + negativeCredits;
  add("payment_mismatch", paymentMismatch >= T.paymentMismatchCriticalCount ? "critical" : "ok",
    paymentMismatch >= T.paymentMismatchCriticalCount ? "alert" : "ok",
    paymentMismatch, T.paymentMismatchCriticalCount);
  const stockInconsistency = negativeAvailable + negativeReserved;
  add("stock_inconsistency", stockInconsistency >= T.stockInconsistencyCriticalCount ? "critical" : "ok",
    stockInconsistency >= T.stockInconsistencyCriticalCount ? "alert" : "ok",
    stockInconsistency, T.stockInconsistencyCriticalCount);
  add("cod_unverified_expiring", codExpiringSoon >= T.codUnverifiedExpiringWarnCount ? "warn" : "ok",
    codExpiringSoon >= T.codUnverifiedExpiringWarnCount ? "alert" : "ok",
    codExpiringSoon, T.codUnverifiedExpiringWarnCount);
  add("api_errors", "info", "not_connected", null, null);
  add("owner_notification", "info", ownerNotificationStatus(env), null, null);
  return {
    generatedAt: nowIso(), stateVersion: version, fullStateBytes,
    snapshot: { count: snapRow ? snapRow.n : 0, latestAt: snapRow ? snapRow.latest : null,
      ageHours: snapshotAgeHours },
    loginFailures: { last15m: loginFailures15m, last60m: loginFailures60m },
    checks: { orphanPayments, negativeCredits, negativeAvailable, negativeReserved,
      codUnverifiedExpiringSoon: codExpiringSoon,
      refundsPendingCount: finance ? finance.refundsPendingCount : null,
      oldestRefundAgeDays: finance ? finance.oldestRefundAgeDays : null,
      codDeliveredUncollected: finance ? finance.codDeliveredUncollected : null },
    thresholds: T, alerts,
    integrations: { ownerNotification: ownerNotificationStatus(env),
      apiErrorTracking: "not_connected", paymentGateway: "not_connected",
      turnstile: turnstileStatus(env) },
  };
}
async function notifyOwnerAlerts(db, env, activeAlerts) {
  const url = alertWebhookUrl(env);
  if (!url) return { status: ownerNotificationStatus(env), sent: false };
  const active = (activeAlerts || []).filter(a => a.severity === "warn" || a.severity === "critical");
  if (!active.length) return { status: "connected", sent: false };
  const signature = active.map(a => a.code + ":" + a.severity).sort().join(",");
  try {
    const prev = JSON.parse((await metaGet(db, "lastAlertNotify")) || "null");
    if (prev && prev.signature === signature && Date.now() - prev.at < 3600 * 1000)
      return { status: "connected", sent: false, throttled: true };
  } catch { /* throttle record unreadable: still notify */ }
  try {
    const res = await fetchWithTimeout(url, { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ service: "vaanijyam-api", generatedAt: nowIso(),
        alerts: active.map(a => ({ code: a.code, severity: a.severity,
          value: a.value, threshold: a.threshold })) }) });
    if (!res.ok) throw new Error("webhook non-2xx");
    await metaSet(db, "lastAlertNotify", JSON.stringify({ signature, at: Date.now() }));
    return { status: "connected", sent: true };
  } catch {
    logEvent("error", "alert_notify_failed", { code: "webhook_failed" });
    return { status: "connected", sent: false, failed: true };
  }
}

/* ---- idempotency claim reconciliation (P0-1) ----
   A claim is released only when no write was attempted (validation /
   rate-limit failures). Once a save was attempted, failure marks the
   claim unknown — never deleted — so a retry cannot duplicate the
   order. Retry reconciles: if the record landed, its original response
   is rebuilt and returned; if the save definitively rolled back
   (CAS/lock guard) or the pending lease (2 min) expired with no record,
   the claim is taken over atomically and the request proceeds once. */
const IDEMPOTENCY_LEASE_MS = 120 * 1000;
async function reconcileClaim(db, key, rawResponse, stored, table, rebuild) {
  if (stored.__orderId) {
    const row = await db.prepare(`SELECT data FROM ${table} WHERE id=?`).bind(stored.__orderId).first();
    if (row) {
      const response = rebuild(JSON.parse(row.data));
      await db.prepare("UPDATE idempotency_keys SET order_id=?,response=? WHERE key=?")
        .bind(stored.__orderId, JSON.stringify({ __hash: stored.__hash, response }), key).run();
      return { response };
    }
  }
  const age = Date.now() - (stored.__unknownAt || stored.__claimedAt || 0);
  if (stored.__saveFailedDefinitive || age > IDEMPOTENCY_LEASE_MS) {
    const pending = JSON.stringify({ __hash: stored.__hash, __pending: true, __claimedAt: Date.now() });
    const upd = await db.prepare("UPDATE idempotency_keys SET order_id='',response=? WHERE key=? AND response=?")
      .bind(pending, key, rawResponse).run();
    if (upd.meta && upd.meta.changes === 1) return { takeover: true };
  }
  return { busy: true };
}
async function markClaimUnknown(db, key, bodyHash, recordId, definitive) {
  await db.prepare("UPDATE idempotency_keys SET response=? WHERE key=?")
    .bind(JSON.stringify({ __hash: bodyHash, __pending: true, __unknown: true,
      __unknownAt: Date.now(), __orderId: recordId || null,
      __saveFailedDefinitive: !!definitive }), key).run();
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
    // B7: throttle per IP+email pair (plus a higher per-IP cap), never
    // per email alone — distributed failures must not lock the victim
    // out from a fresh IP. A success from this pair clears its window.
    const lastSuccess = await db.prepare("SELECT MAX(at) AS at FROM login_attempts WHERE email=? AND ip=? AND success=1").bind(email, ip).first();
    const failSince = Math.max(since, (lastSuccess && lastSuccess.at) || 0);
    const attempts = await db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE at>? AND success=0 AND ip=? AND email=?")
      .bind(failSince, ip, email).first();
    const ipAttempts = await db.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE at>? AND success=0 AND ip=?")
      .bind(since, ip).first();
    // F8 shared-NAT review: the per-IP cap must not lock out an
    // established IP+email pair (a pair that has signed in successfully
    // from this IP in the last 30 days) because other accounts behind
    // the same NAT address failed. The pair cap above still applies to
    // that pair, and accounts with no successful history from the IP
    // still hit the per-IP cap — credential stuffing across accounts
    // from one IP stays throttled.
    const trustedPair = !!(lastSuccess && lastSuccess.at &&
      lastSuccess.at > Date.now() - 30 * 24 * 3600 * 1000);
    if (attempts.n >= 10 || (ipAttempts.n >= 30 && !trustedPair)) {
      logEvent("warn", "suspicious_login", { method: req.method, path, status: 429, code: "login_throttled" });
      return fail(req, 429, "Too many sign-in attempts. Please wait 15 minutes and try again.");
    }
    const user = await db.prepare("SELECT * FROM users WHERE email=?").bind(email).first();
    let ok = false;
    if (user) {
      const hash = await pbkdf2(password, user.salt, user.iterations);
      ok = timingSafeEqual(hash, user.pass_hash);
    } else {
      await pbkdf2(password, "00".repeat(16), 100000); // equalise timing
    }
    // Disabled account with the correct password is a failed login for
    // audit/throttle (never recorded as success, never clears window).
    const loginOk = ok && !(user && user.disabled);
    await db.prepare("INSERT INTO login_attempts(email,ip,at,success) VALUES(?,?,?,?)").bind(email, ip, Date.now(), loginOk ? 1 : 0).run();
    if (!loginOk) return fail(req, 401, "Email or password is incorrect.");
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
// F9: strict public-input phone validation, mirroring storefront
// validPhone — only the recognised +91/91/0 prefixes are stripped.
// Arbitrary extra digits/letters are rejected, never slice-normalised
// into a different number. Returns the 10-digit core or null.
function validPhoneInput(p) {
  const raw = String(p == null ? "" : p).trim();
  if (!/^\+?[\d\s().-]+$/.test(raw)) return null;
  let d = raw.replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}
async function handleOrder(db, req, env) {
  const idemKey = cap(req.headers.get("Idempotency-Key"), 100);
  if (!idemKey) return fail(req, 422, "Missing Idempotency-Key.");
  const b = await readBody(req, 100000);
  const ts = await verifyTurnstile(env, req, b);
  if (!ts.ok) return fail(req, 422, "Verification failed. Please complete the verification and try again.");
  const bodyHash = await bodyHashOf(b);
  // Claim the idempotency key atomically BEFORE creating anything.
  const claim = await db.prepare(
    "INSERT INTO idempotency_keys(key,order_id,response,created_at) VALUES(?,?,?,?) ON CONFLICT(key) DO NOTHING"
  ).bind(idemKey, "", JSON.stringify({ __hash: bodyHash, __pending: true, __claimedAt: Date.now() }), nowIso()).run();
  if (!claim.meta || claim.meta.changes !== 1) {
    const prior = await db.prepare("SELECT response FROM idempotency_keys WHERE key=?").bind(idemKey).first();
    const stored = prior ? JSON.parse(prior.response) : null;
    if (stored && stored.__hash && stored.__hash !== bodyHash)
      return fail(req, 409, "This order request was already used with different details. Please refresh and try again.");
    if (stored && stored.response) return json(req, 200, stored.response);
    if (stored) {
      const rec = await reconcileClaim(db, idemKey, prior.response, stored, "orders",
        o => ({ ok: true, order: { id: o.id, total: o.total, status: o.status, paymentMethod: "COD", items: o.items } }));
      if (rec.response) return json(req, 200, rec.response);
      if (!rec.takeover)
        return fail(req, 409, "This order is already being processed. Please wait a moment and check before retrying.");
      // takeover: claim is ours again, proceed below
    } else {
      return fail(req, 409, "This order is already being processed. Please wait a moment and check before retrying.");
    }
  }
  let saveAttempted = false, attemptedOrderId = null;
  async function releaseClaim() {
    // Only ever called before a save was attempted (no write can have landed).
    if (!saveAttempted)
      await db.prepare("DELETE FROM idempotency_keys WHERE key=? AND order_id=''").bind(idemKey).run();
  }
  try {
    if (!(await rateLimit(db, req, "order", 30, 3600 * 1000))) { await releaseClaim(); return fail(req, 429, "Too many order attempts. Please wait or message us on WhatsApp."); }
    if (b.paymentMethod && b.paymentMethod !== "COD") { await releaseClaim(); return fail(req, 422, "Online payment is not connected yet. Cash on Delivery is available."); }
    const c = b.customer || {};
    const name = cap(c.name, 80), phone = validPhoneInput(c.phone), city = cap(c.city, 60),
          address = cap(c.address, 300), pin = String(c.pin == null ? "" : c.pin).trim(),
          email = cap(c.email, 120);
    // F9: PIN is validated exactly as supplied — a 7-digit PIN is
    // rejected, never truncated to a different 6-digit PIN.
    if (!name || !phone || !city || !address || !/^[1-9]\d{5}$/.test(pin)) { await releaseClaim(); return fail(req, 422, "Please complete your name, valid 10-digit mobile number, address, city and valid 6-digit PIN code."); }
    if (email && !validEmail(email)) { await releaseClaim(); return fail(req, 422, "Please enter a valid email address, or leave it blank."); }
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 50) { await releaseClaim(); return fail(req, 422, "Your bag is empty."); }
    // Per-phone velocity (P0-3), keyed by a phone hash so the rate-limit
    // table does not store raw phone numbers.
    const phoneKey = "ph:" + (await sha256Hex("phone:" + phone)).slice(0, 32);
    if (!(await rateLimit(db, req, "order_phone", COD_ORDERS_PER_PHONE_PER_HOUR, 3600 * 1000, phoneKey))) {
      await releaseClaim();
      return fail(req, 429, "Too many orders from this mobile number. Please wait or message us on WhatsApp.");
    }
    const items = b.items.map(it => ({ productId: cap(it && it.productId, 60), size: cap(it && it.size, 30), qty: it && it.qty }));
    await ensureSeed(db);
    return await withWriteLock(db, async (lockToken) => {
      await sweepExpiredCodLocked(db, lockToken);
      const { state, version } = await loadState(db, ["products", "ledger", "customers", "orders", "audit"]);
      const current = clone(state);
      state.today = istToday();
      state.currentActor = "Website";
      // Cap active unverified COD reservations per phone so one number
      // cannot lock catalogue stock (P0-3).
      const activeUnverified = state.orders.filter(o => !o.demo && o.paymentMethod === "COD" &&
        o.status === "new" && !o.codVerified && phoneDigits(o.customerPhone) === phone).length;
      if (activeUnverified >= COD_MAX_ACTIVE_UNVERIFIED_PER_PHONE) {
        await releaseClaim();
        return fail(req, 422, "You already have " + activeUnverified + " COD orders awaiting confirmation. Please message us on WhatsApp at +91-7426877067 and we will confirm them first.");
      }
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
      order.createdAtIso = nowIso();
      order.reservationExpiresAt = new Date(Date.now() + COD_RESERVATION_TTL_MS).toISOString();
      order.codVerification = "unverified";
      if (b.note) order.note = cap(b.note, 300);
      const response = { ok: true, order: { id: order.id, total: order.total, status: order.status, paymentMethod: "COD", items: order.items } };
      // Record the intended order id on the claim BEFORE the save, then
      // finalize the claim inside the same atomic batch as the order:
      // either order + reservation + claim-response all commit, or none.
      attemptedOrderId = order.id;
      saveAttempted = true;
      await db.prepare("UPDATE idempotency_keys SET order_id=?,response=? WHERE key=?")
        .bind(order.id, JSON.stringify({ __hash: bodyHash, __pending: true, __claimedAt: Date.now(), __orderId: order.id }), idemKey).run();
      await saveStateAtomic(db, state, {
        only: ["customers", "orders", "audit", "ledger"], current,
        expectedVersion: version, lockToken,
        extraStmts: [db.prepare("UPDATE idempotency_keys SET order_id=?,response=? WHERE key=?")
          .bind(order.id, JSON.stringify({ __hash: bodyHash, response }), idemKey)],
      });
      return json(req, 201, response);
    });
  } catch (e) {
    if (saveAttempted) {
      // Never release a claim once a write may have landed (duplicate
      // order risk). Mark unknown; retry reconciles by order id.
      await markClaimUnknown(db, idemKey, bodyHash, attemptedOrderId, e.definitiveRollback).catch(() => {});
      if (e.code === "state_conflict")
        return fail(req, 409, "Workspace changed while placing the order. Please retry.");
    } else {
      await releaseClaim().catch(() => {});
    }
    throw e;
  }
}

async function handleLead(db, req, env) {
  const b = await readBody(req, 50000);
  const ts = await verifyTurnstile(env, req, b);
  if (!ts.ok) return fail(req, 422, "Verification failed. Please complete the verification and try again.");
  const idemKey = cap(req.headers.get("Idempotency-Key"), 100);
  const bodyHash = await bodyHashOf(b);
  const claimKey = idemKey ? "lead:" + idemKey : null;
  if (idemKey) {
    const claim = await db.prepare(
      "INSERT INTO idempotency_keys(key,order_id,response,created_at) VALUES(?,?,?,?) ON CONFLICT(key) DO NOTHING"
    ).bind(claimKey, "", JSON.stringify({ __hash: bodyHash, __pending: true, __claimedAt: Date.now() }), nowIso()).run();
    if (!claim.meta || claim.meta.changes !== 1) {
      const prior = await db.prepare("SELECT response FROM idempotency_keys WHERE key=?").bind(claimKey).first();
      const stored = prior ? JSON.parse(prior.response) : null;
      if (stored && stored.__hash && stored.__hash !== bodyHash) return fail(req, 409, "This enquiry was already used with different details.");
      if (stored && stored.response) return json(req, 200, stored.response);
      if (stored) {
        const rec = await reconcileClaim(db, claimKey, prior.response, stored, "leads",
          l => ({ ok: true, lead: { id: l.id } }));
        if (rec.response) return json(req, 200, rec.response);
        if (!rec.takeover) return fail(req, 409, "This enquiry is already being processed.");
      } else return fail(req, 409, "This enquiry is already being processed.");
    }
  }
  let saveAttempted = false, attemptedLeadId = null;
  async function releaseLeadClaim() {
    if (idemKey && !saveAttempted) await db.prepare("DELETE FROM idempotency_keys WHERE key=? AND order_id=''").bind(claimKey).run();
  }
  try {
    if (!(await rateLimit(db, req, "lead", 30, 3600 * 1000))) { await releaseLeadClaim(); return fail(req, 429, "Too many enquiries. Please wait or message us on WhatsApp."); }
    const phone = cap(b.phone, 24);
    if (phone && !validPhoneInput(phone)) { await releaseLeadClaim(); return fail(req, 422, "Please enter a valid 10-digit mobile number."); }
    if (b.email && !validEmail(cap(b.email, 120))) { await releaseLeadClaim(); return fail(req, 422, "Please enter a valid email address, or leave it blank."); }
    if (phone) {
      const phoneKey = "ph:" + (await sha256Hex("phone:" + phoneDigits(phone))).slice(0, 32);
      if (!(await rateLimit(db, req, "lead_phone", 10, 3600 * 1000, phoneKey))) {
        await releaseLeadClaim();
        return fail(req, 429, "Too many enquiries from this mobile number. Please wait or message us on WhatsApp.");
      }
    }
    const source = ["website", "whatsapp", "instagram", "google", "referral"].includes(b.source) ? b.source : "website";
    await ensureSeed(db);
    return await withWriteLock(db, async (lockToken) => {
      const { state, version } = await loadState(db, ["products", "leads", "tasks", "audit"]);
      const current = clone(state);
      state.today = istToday();
      state.currentActor = "Website";
      const result = Core.addLead(state, {
        name: cap(b.name, 80), phone, source, medium: "website",
        message: cap(b.message, 500), productId: b.productId ? cap(b.productId, 60) : null,
      });
      if (!result.ok) { await releaseLeadClaim(); return fail(req, 422, result.error); }
      if (b.email) result.lead.email = cap(b.email, 120);
      const response = { ok: true, lead: { id: result.lead.id } };
      const extraStmts = [];
      if (idemKey) {
        attemptedLeadId = result.lead.id;
        saveAttempted = true;
        await db.prepare("UPDATE idempotency_keys SET order_id=?,response=? WHERE key=?")
          .bind(result.lead.id, JSON.stringify({ __hash: bodyHash, __pending: true, __claimedAt: Date.now(), __orderId: result.lead.id }), claimKey).run();
        extraStmts.push(db.prepare("UPDATE idempotency_keys SET order_id=?,response=? WHERE key=?")
          .bind(result.lead.id, JSON.stringify({ __hash: bodyHash, response }), claimKey));
      }
      await saveStateAtomic(db, state, {
        only: ["leads", "tasks", "audit"], current,
        expectedVersion: version, lockToken, extraStmts,
      });
      return json(req, 201, response);
    });
  } catch (e) {
    if (saveAttempted && idemKey) {
      await markClaimUnknown(db, claimKey, bodyHash, attemptedLeadId, e.definitiveRollback).catch(() => {});
      if (e.code === "state_conflict") return fail(req, 409, "Workspace changed. Please retry.");
    } else {
      await releaseLeadClaim().catch(() => {});
    }
    throw e;
  }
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
  await ensureBackendSchema(db);
  return await withWriteLock(db, async (lockToken) => {
  const productIds = new Set((await db.prepare("SELECT id FROM products").all()).results.map(r => r.id));
  const websiteOrders = new Set((await db.prepare("SELECT id FROM orders WHERE channel='Website'").all()).results.map(r => r.id));
  const purchaseSeen = new Set((await db.prepare("SELECT data FROM analytics_events WHERE type='purchase'").all()).results.map(r => { try { return JSON.parse(r.data).orderId; } catch { return null; } }));
  /* Analytics dedup v2 (Phase 2 lane C). dedup_key =
     "v2:" + sha256(canonicalJson({content, identity})) where content is
     the server-normalised event (type/session/source/medium/device/path/
     product/category/searchTerm/results/orderId) and identity is whatever
     the client sent: eventId/clientEventId (validated, <=80), unclamped
     safe-integer seq, and/or safe-integer client ts. Including content
     means a seq/eventId collision with different content is a distinct
     event, never silently discarded; including identity means distinct
     repeats (new seq/ts/eventId) are counted, while an exact replay
     hashes identically and is dropped. No-identity events hash content +
     server date: an exact same-day replay dedupes (a genuinely repeated
     identical no-identity event same day is indistinguishable from a
     replay and counts once — clients needing repeat counting must send
     seq/eventId/ts; see API_CONTRACT.md). Legacy compat: pre-v2 rows carry
     session|type|clampedSeq keys; a candidate whose legacy key exists AND
     whose content matches that row is a replay of it, but different
     content under the same legacy key is accepted. No schema change:
     reuses the dedup_key column + unique index (ON CONFLICT DO NOTHING
     below is the cross-isolate backstop; the write lock serialises
     in-process batches). */
  const today = istToday();
  const validEventId = (v) => {
    const s = v == null ? "" : String(v).trim();
    // Reject (not truncate) over-long ids: truncation would merge
    // distinct ids sharing an 80-char prefix into one identity.
    return s.length <= 80 && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(s) ? s : null;
  };
  const prepared = [];
  for (const e of list) {
    const type = EVENT_TYPE_MAP[e && e.type];
    if (!type) continue;
    if (e.productId && !productIds.has(cap(e.productId, 60))) continue;
    if (type === "purchase" && (!e.orderId || !websiteOrders.has(cap(e.orderId, 40)) || purchaseSeen.has(cap(e.orderId, 40)))) continue;
    if (type === "purchase") purchaseSeen.add(cap(e.orderId, 40));
    const rec = {
      date: today,
      sessionId: cap(e.sessionId, 60) || "unknown", type,
      source: /^[a-z0-9_-]{1,40}$/i.test(cap(e.source, 40)) ? cap(e.source, 40).toLowerCase() : "direct", medium: /^[a-z0-9_-]{0,40}$/i.test(cap(e.medium, 40)) ? cap(e.medium, 40).toLowerCase() : "",
      device: e.device === "desktop" ? "desktop" : "mobile",
      path: cap(e.path, 120).split("?")[0],
    };
    // A-low: dedup identity hashes the FULL sessionId (stored form stays
    // capped at 60) so sessions differing after char 60 never merge.
    const fullSessionId = cap(e.sessionId, 500) || "unknown";
    if (e.productId) rec.productId = cap(e.productId, 60);
    if (e.category && /^[a-z0-9-]{1,60}$/i.test(cap(e.category, 60))) rec.category = cap(e.category, 60);
    let fullSearchTerm = null;
    if (e.query && !/@|\d{4,}/.test(String(e.query))) {
      const coarseFull = cap(e.query, 80).trim().replace(/\s+/g, " ");
      if (/^[a-zA-Z][a-zA-Z\s-]*$/.test(coarseFull)) {
        // Stored form stays privacy-coarse (first 3 words); the dedup
        // hash uses the full coarse query so distinct searches sharing
        // 3 words do not merge. The full query is never stored.
        rec.searchTerm = coarseFull.split(" ").slice(0, 3).join(" ");
        fullSearchTerm = coarseFull.toLowerCase();
      }
    }
    if (Number.isInteger(e.results)) rec.results = Math.max(0, Math.min(10000, e.results));
    // Unclamped, safe integers only: seq 100001 and 200000 (or negatives)
    // are distinct identities; a non-safe seq is absent identity, not a
    // clamped collision, and the event itself is still accepted.
    const clientSeq = Number.isSafeInteger(e.seq) ? e.seq : null;
    if (clientSeq !== null) rec.clientSeq = clientSeq;
    const clientEventId = validEventId(e.eventId) || validEventId(e.clientEventId);
    if (clientEventId) rec.clientEventId = clientEventId;
    if (type === "purchase" && e.orderId) rec.orderId = cap(e.orderId, 40);
    const rawTs = e.ts ?? e.clientTs ?? e.timestamp ?? e.clientTimestamp;
    const clientTs = Number.isSafeInteger(rawTs) && rawTs > 0 ? rawTs : null;
    const content = {
      type: rec.type, sessionId: fullSessionId, source: rec.source,
      medium: rec.medium, device: rec.device, path: rec.path,
      productId: rec.productId || null, category: rec.category || null,
      searchTerm: fullSearchTerm,
      results: rec.results ?? null, orderId: rec.orderId || null,
    };
    // Legacy (pre-v2) rows stored capped session + 3-word searchTerm;
    // compare against that shape so their replays still dedupe.
    const legacyContent = { ...content, sessionId: rec.sessionId,
      searchTerm: rec.searchTerm || null };
    const identity = { eventId: clientEventId, seq: clientSeq, ts: clientTs };
    const hasIdentity = clientEventId !== null || clientSeq !== null || clientTs !== null;
    const legacyKey = Number.isInteger(e.seq)
      ? rec.sessionId + "|" + type + "|" + Math.max(0, Math.min(100000, e.seq))
      : null;
    prepared.push({ rec, content, legacyContent, legacyKey,
      hashInput: hasIdentity ? { v: 2, content, identity } : { v: 2, content, date: today } });
  }
  await Promise.all(prepared.map(async (p) => {
    p.dedupKey = "v2:" + await sha256Hex(canonicalJson(p.hashInput));
  }));
  const candidateKeys = [...new Set(
    prepared.flatMap(p => [p.dedupKey, p.legacyKey]).filter(Boolean))];
  const existing = new Map();
  if (candidateKeys.length) {
    const rows = await db.prepare(
      "SELECT dedup_key,data FROM analytics_events WHERE dedup_key IN (" +
      candidateKeys.map(() => "?").join(",") + ")").bind(...candidateKeys).all();
    for (const r of rows.results) existing.set(r.dedup_key, r.data);
  }
  const legacyContentOf = (data) => {
    try {
      const r = JSON.parse(data);
      return canonicalJson({
        type: r.type || null, sessionId: r.sessionId || "unknown",
        source: String(r.source || "direct").toLowerCase(), medium: String(r.medium || "").toLowerCase(),
        device: r.device === "desktop" ? "desktop" : "mobile",
        path: r.path || "", productId: r.productId || null,
        category: r.category || null, searchTerm: r.searchTerm || null,
        results: r.results ?? null, orderId: r.orderId || null,
      });
    } catch { return null; }
  };
  const seq = JSON.parse((await metaGet(db, "seq")) || "{}");
  const stmts = []; let accepted = 0;
  const seenInBatch = new Set(); const legacyConsumed = new Set();
  for (const p of prepared) {
    if (existing.has(p.dedupKey) || seenInBatch.has(p.dedupKey)) continue; // exact replay
    if (p.legacyKey && existing.has(p.legacyKey) && !legacyConsumed.has(p.legacyKey)
        && legacyContentOf(existing.get(p.legacyKey)) === canonicalJson(p.legacyContent)) {
      legacyConsumed.add(p.legacyKey); // replay of a pre-v2 row, once
      continue;
    }
    seenInBatch.add(p.dedupKey);
    seq.event = (seq.event || 0) + 1;
    const rec = { id: "EVT-" + seq.event, ...p.rec };
    stmts.push(db.prepare(
      "INSERT INTO analytics_events(id,demo,type,date,session_id,source,product_id,data,updated_at,dedup_key) VALUES(?,0,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING"
    ).bind(rec.id, rec.type, rec.date, rec.sessionId, rec.source, rec.productId || null, JSON.stringify(rec), nowIso(), p.dedupKey));
    accepted++;
  }
  if (accepted) {
    /* Atomic + fenced (Lane E): event rows and the seq upsert commit in
       ONE batch, behind the same cas_guard lock check as saveStateAtomic
       (our token, unexpired). Previously seq was written by a separate
       post-batch metaSet: a holder whose lease expired mid-batch could
       clobber a successor's seq (reused EVT ids / lost counters), and a
       crash between batch and metaSet left rows without their seq. Now
       either rows+seq land together under a live lease, or nothing
       lands and the caller gets an honest 409 to retry.
       Events deliberately do NOT bump the admin state version:
       storefront traffic must not conflict with admin saves. */
    await ensureBackendSchema(db);
    const guard = db.prepare(
      "INSERT INTO cas_guard(x) SELECT CASE WHEN EXISTS(SELECT 1 FROM meta WHERE key='writeLock' AND substr(value,1,?)=? AND CAST(substr(value,?) AS INTEGER)>?) THEN 1 ELSE 0 END")
      .bind(lockToken.length, lockToken, lockToken.length + 2, Date.now());
    const seqUpsert = db.prepare(
      "INSERT INTO meta(key,value) VALUES('seq',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .bind(JSON.stringify(seq));
    try {
      const batchResults = await db.batch([guard, ...stmts, seqUpsert, db.prepare("DELETE FROM cas_guard")]);
      // accepted = rows actually inserted, not rows planned: an
      // ON CONFLICT DO NOTHING row (dedup race in another isolate, or an
      // EVT-id collision) reports meta.changes 0 and must not be counted.
      // D1 always reports meta.changes; if a driver omitted it, fall back
      // to the planned count rather than under-reporting.
      const insertResults = Array.isArray(batchResults) ? batchResults.slice(1, 1 + stmts.length) : [];
      if (insertResults.length === stmts.length
          && insertResults.every(r => r && r.meta && Number.isInteger(r.meta.changes)))
        accepted = insertResults.reduce((n, r) => n + (r.meta.changes > 0 ? 1 : 0), 0);
    } catch (e) {
      const lock = await metaGet(db, "writeLock").catch(() => null);
      const lockExpiry = lock && lock.includes("|") ? parseInt(lock.split("|")[1], 10) : 0;
      if (!lock || !lock.startsWith(lockToken) || lockExpiry <= Date.now())
        throw conflictError("Workspace lock was lost. Please retry.");
      throw e;
    }
    await cleanupRetention(db).catch(() => {}); // opportunistic; cron is primary
  }
  return json(req, 200, { ok: true, accepted });
  });
}

/* ---- provider webhooks: contract defined, NOT connected ----
   Payment / WhatsApp / courier accounts are connected by the founder
   later through a separate approved change. Until then every webhook
   delivery is refused honestly with 503 integration_not_connected and
   NO state is read or written: a simulated, replayed or out-of-order
   payload can never move money or stock. The signature / idempotency /
   ordering / retry logic a future handler must use lives in core
   (verifyWebhookSignature, normalizeIntegrationEvent,
   decideIntegrationEvent, integrationRetryDelayMs) and is unit-tested
   with simulated payloads. Connecting a provider means wiring that
   decision to core transitions behind a verified signature — it is
   deliberately not a config-only switch. */
const WEBHOOK_PROVIDERS = ["payment", "whatsapp", "courier"];
async function handleWebhook(db, req, path) {
  const provider = cap(path.slice("/api/webhooks/".length), 30).toLowerCase();
  if (!WEBHOOK_PROVIDERS.includes(provider)) return fail(req, 404, "Not found.");
  if (req.method !== "POST") return fail(req, 405, "Method not allowed.");
  // Drain a bounded body so the connection completes cleanly; the
  // payload is never parsed, trusted or stored while not connected.
  await readBody(req, 100000).catch(() => ({}));
  return json(req, 503, { ok: false, code: "integration_not_connected",
    provider, status: "not_connected",
    error: "The " + provider + " integration is not connected yet. No action was taken." });
}

/* ---------------- admin ---------------- */
/* Server-side permission matrix — the authority for role access.
   Admin UI role definitions (core.js) only control what is shown; this
   matrix controls what data leaves the server. SAFE DEFAULT for
   manager (Lane B, 2026-12-10): finance + customer PII are restricted
   server-side and bulk export/snapshots are owner-only, until the
   founder explicitly decides manager should see finance/PII. Relaxing
   manager is a founder policy decision: flip finance/pii here AND in
   API_CONTRACT.md together, never in the UI alone.
   finance = payments/expenses/credits/dayCloses + revenue figures;
   pii = unmasked customer/lead contact details in state payloads;
   historyPii = unmasked PII inside audit/ledger/event history. */
const ROLE_PERMISSIONS = {
  owner:     { finance: true,  pii: true,  historyPii: true,  export: true,  snapshot: true,  monitoring: true,  history: true,  codExpiry: true,  userAdmin: true,  resetDemo: true },
  manager:   { finance: false, pii: false, historyPii: false, export: false, snapshot: false, monitoring: true,  history: true,  codExpiry: true,  userAdmin: false, resetDemo: false },
  staff:     { finance: false, pii: true,  historyPii: false, export: false, snapshot: false, monitoring: false, history: true,  codExpiry: false, userAdmin: false, resetDemo: false },
  sales:     { finance: false, pii: true,  historyPii: false, export: false, snapshot: false, monitoring: false, history: true,  codExpiry: false, userAdmin: false, resetDemo: false },
  support:   { finance: false, pii: true,  historyPii: false, export: false, snapshot: false, monitoring: false, history: true,  codExpiry: false, userAdmin: false, resetDemo: false },
  warehouse: { finance: false, pii: false, historyPii: false, export: false, snapshot: false, monitoring: false, history: false, codExpiry: false, userAdmin: false, resetDemo: false },
  marketer:  { finance: false, pii: false, historyPii: false, export: false, snapshot: false, monitoring: false, history: false, codExpiry: false, userAdmin: false, resetDemo: false },
  viewer:    { finance: false, pii: false, historyPii: false, export: false, snapshot: false, monitoring: false, history: false, codExpiry: false, userAdmin: false, resetDemo: false },
};
function roleCan(role, permission) {
  const row = ROLE_PERMISSIONS[role];
  return !!(row && row[permission]);
}
const FINANCE_PROTECTED = ["expenses", "payments", "credits", "dayCloses"];
const PROTECTED = {
  owner: [],
  manager: [...FINANCE_PROTECTED, "staff", "backupLog"],
  staff: [...FINANCE_PROTECTED, "settings", "staff", "products", "automations", "messageTemplates", "flows", "sitePages", "siteBanners", "vendors", "purchaseOrders", "backupLog", "campaigns", "contentPosts"],
  sales: [...FINANCE_PROTECTED, "settings", "staff", "products", "automations", "messageTemplates", "flows", "sitePages", "siteBanners", "vendors", "purchaseOrders", "backupLog", "campaigns", "contentPosts"],
  support: [...FINANCE_PROTECTED, "settings", "staff", "products", "automations", "messageTemplates", "flows", "sitePages", "siteBanners", "vendors", "purchaseOrders", "backupLog", "campaigns", "contentPosts", "orders", "shipments", "returns", "ledger"],
  warehouse: [...FINANCE_PROTECTED, "settings", "staff", "products", "automations", "messageTemplates", "flows", "sitePages", "siteBanners", "vendors", "backupLog", "campaigns", "contentPosts", "customers", "leads", "chats", "reviews", "issues"],
  marketer: [...FINANCE_PROTECTED, "settings", "staff", "products", "backupLog", "orders", "shipments", "returns", "ledger", "vendors", "purchaseOrders", "customers", "leads", "chats", "customerNotes", "reviews", "issues", "feedback", "waitlist", "messageTemplates", "flows"],
  viewer: [],
};
const STRIPPED = {
  manager: FINANCE_PROTECTED,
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
  // residual). Alphanumeric boundaries (?<![A-Za-z0-9])/(?![A-Za-z0-9])
  // keep it from matching inside a longer alphanumeric token — random
  // hex record ids can contain 10 consecutive digits starting 6-9, and
  // masking inside an id corrupted it so unchanged manager/warehouse
  // save-backs were refused as deletions (finding H). Known
  // phones/PINs merged into a longer digit string are still removed
  // by scrubPii's literal pass in free text.
  const sep = "[\\s().-]{0,3}";
  // An immediately following 6-digit PIN ("9812345678 302001",
  // "9812345678-302001") is consumed with the phone even when it is
  // not a known customer's PIN; known PINs anywhere else are removed
  // by scrubPii's literal pass.
  const phone = new RegExp(
    "(?<![A-Za-z0-9])(?:\\(\\+91\\)|\\+91|\\(91\\)|91|\\(0\\)|0)?" + sep +
    "\\(?[6-9](?:" + sep + "\\d){9}(?![A-Za-z0-9])" +
    "(?:[\\s,-]{1,3}[1-9]\\d{5}(?!\\d))?", "g");
  return String(v == null ? "" : v)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[masked]")
    .replace(phone, "[masked]")
    // A-low glued forms: "call7000011111" / "70000_11111". The
    // lookbehind excludes hyphen/underscore-joined id tokens
    // (TASK-…, CUST-…), and id/*Id fields are scrub-exempt anyway.
    // F10: single-letter prefix ("a7000011111") and suffix-glued
    // ("7000011111call") forms are masked too; the hyphen/underscore
    // lookbehind still protects id tokens ("TASK-9812345678abcdef"
    // stays verbatim), and masked free text is restored from server
    // state on save-back so masking can never corrupt a record.
    .replace(/(?<![A-Za-z0-9_-])([A-Za-z]+)[6-9]\d{9}(?![0-9])/g, "$1[masked]")
    .replace(/(?<![A-Za-z0-9_-])[6-9]\d{9}(?=[A-Za-z])/g, "[masked]")
    .replace(/(?<![A-Za-z0-9_-])[6-9]\d{4}_\d{5}(?![0-9])/g, "[masked]");
}
// Standalone + glued ("pin302001") PIN masking. ONE definition used by
// filterStateForRole, history and the PUT audit alignment so the three
// copies can never drift (capped-audit alignment depends on it).
// F10: single-letter prefix ("p302001") and suffix-glued ("302001pin")
// forms masked too; hyphen/underscore id tokens stay verbatim.
function maskPinText(v) {
  return typeof v === "string"
    ? v.replace(/(?<![A-Za-z0-9])[1-9]\d{5}(?![A-Za-z0-9])/g, "[masked]")
        .replace(/(?<![A-Za-z0-9_-])([A-Za-z]+)[1-9]\d{5}(?![0-9])/g, "$1[masked]")
        .replace(/(?<![A-Za-z0-9_-])[1-9]\d{5}(?=[A-Za-z])/g, "[masked]")
    : v;
}
function collectPiiStrings(state) {
  // Known customer/lead PII that must not survive anywhere in a
  // manager/warehouse/viewer/marketer payload, including inside free text written by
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
      // and, for phones, an optional +91/91/0 prefix. A known
      // phone/PIN merged against a house number or each other
      // ("9812345678-302001", "+91-9812345678") is still removed,
      // and the match is bounded to exactly those digits so
      // following numbers are not eaten. F10: alphanumeric/hyphen/
      // underscore boundaries keep the literal from masking inside
      // an id token ("TASK-9812345678abcdef" stays verbatim even
      // when the digits are a known phone); glued letter forms are
      // covered by maskText/maskPinText instead.
      const core = digits.length >= 10 ? digits.slice(-10) : digits;
      const body = core.split("").join("[\\s().-]{0,3}");
      const prefix = digits.length >= 10 ? "(?:\\+91|91|0)?[\\s().-]{0,3}" : "";
      return new RegExp("(?<![A-Za-z0-9_-])" + prefix + body + "(?![A-Za-z0-9])", "g");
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
    for (const [k, v] of Object.entries(value)) {
      // Identifiers are not PII and are never scrubbed (finding H):
      // a phone-like digit run inside a random hex id/*Id (or a
      // sha256) must survive verbatim, else the masked payload no
      // longer matches the server record and save-back breaks. This
      // also stops the known-phone/PIN literal pass eating an id
      // that happens to contain a customer's phone digits.
      out[k] = typeof v === "string" && (k === "id" || /Id$/.test(k) || k === "sha256")
        ? v : scrubPii(v, pii);
    }
    return out;
  }
  return value;
}
function restoreMaskedStrings(current, incoming) {
  // PUT save-back guard for masked payloads: any string the server
  // masked ("[masked]") is restored from current state, so a manager/
  // warehouse/marketer save can neither wipe PII nor smuggle a change
  // into a masked field. Appended array items (no current counterpart)
  // pass through untouched.
  if (typeof incoming === "string" && typeof current === "string" &&
      incoming.includes("[masked]")) return current;
  if (Array.isArray(incoming) && Array.isArray(current))
    return incoming.map((v, i) => i < current.length ? restoreMaskedStrings(current[i], v) : v);
  if (incoming && current && typeof incoming === "object" && typeof current === "object") {
    const out = { ...incoming };
    for (const k of Object.keys(out)) if (k in current) out[k] = restoreMaskedStrings(current[k], out[k]);
    return out;
  }
  return incoming;
}
function filterStateForRole(state, role) {
  // Only the owner receives the full unmasked workspace. Manager is
  // finance/PII-restricted by safe default (ROLE_PERMISSIONS above);
  // founder policy decision to relax it is still pending.
  if (roleCan(role, "finance") && roleCan(role, "pii")) return state;
  const out = { ...state };
  for (const k of STRIPPED[role] || []) out[k] = [];
  if (!roleCan(role, "pii")) { // manager/warehouse/viewer/marketer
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
    if (role === "viewer" || role === "marketer" || role === "manager") {
      // Revenue masking: finance collections are already stripped, but
      // order totals / credit applied / COD amounts / item prices would
      // still read out revenue. Zero them (warehouse keeps COD totals —
      // it collects the cash). Viewer is read-only and marketer orders/
      // shipments/returns are protected+restored on save, so the zeros
      // can never be written back over real money. Manager is included
      // under the safe-default finance restriction; its save-back
      // restores totals/amounts server-side (PUT handler).
      out.orders = out.orders.map(o => ({ ...o, total: 0, creditApplied: 0,
        items: (o.items || []).map(it => ({ ...it, unitPrice: 0 })) }));
      out.shipments = (state.shipments || []).map(sh => ({ ...sh, codAmount: 0 }));
      out.returns = out.returns.map(r => ({ ...r, creditAmount: 0, creditRestoreAmount: 0 }));
      out.purchaseOrders = (state.purchaseOrders || []).map(po => ({ ...po, amountPaid: 0 }));
    }
    out.staff = (state.staff || []).map(m => ({ ...m, email: null, phone: null }));
    out.vendors = (state.vendors || []).map(v => ({ ...v, phone: null }));
    const pii = collectPiiStrings(state);
    for (const k of Object.keys(out)) {
      // Products are store-public. Settings stay intact for warehouse/
      // viewer/marketer (store details), but manager settings are
      // scrubbed too: Copilot drafts/saved views inside settings can
      // carry customer PII. Manager save-back restores masked strings.
      if (["products", "seq", "today", "currentActor", "messagingPaused", "version"].includes(k)) continue;
      if (k === "settings" && role !== "manager") continue;
      out[k] = scrubPii(out[k], pii);
    }
    // Free-text fields where a typed PIN has no legitimate use for
    // these roles: mask any standalone 6-digit PIN-like number, known
    // or not (audit detail is the V3-residual leak site). Warehouse
    // save-back restores audit/ledger prefixes and task/issue titles
    // server-side, so this cannot break a legitimate save.
    const maskPin = maskPinText;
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
    "codCollectedAmount", "codShortfall", "codShortfallReason", "stockReserved", "creditRestored",
    "confirmation", "deliveryAddress", "deliveryCity", "deliveryPin", "assignedTo", "assignee", "assignedToId", "assignedAt", "assignedAtIso", "statusChangedAt", "statusChangedAtIso", "timestampPrecision"],
  customers: ["consent", "consentDetail"],
  leads: ["status", "lostReason", "nextFollowUpDate", "firstResponseDate", "owner", "customerId", "orderId", "consent", "assignedTo", "assignee", "assignedToId", "assignedAt", "assignedAtIso", "statusChangedAt", "statusChangedAtIso", "timestampPrecision"],
  shipments: ["status", "packedDate", "dispatchedDate", "deliveredDate", "awb",
    "ndrReason", "ndrAttempts", "codRemittedDate", "ndrLog", "ndrAt", "ndrAtIso",
    "ndrReattemptAt", "alternatePhone", "redeliveryDate", "assignedTo", "assignee", "assignedToId", "assignedAt", "assignedAtIso", "statusChangedAt", "statusChangedAtIso", "timestampPrecision"],
  returns: ["status", "disposition", "creditAmount", "creditRestoreAmount",
    "creditRestored", "reasonCode", "qc", "exchangeHold", "assignedTo", "assignee", "assignedToId", "assignedAt", "assignedAtIso", "statusChangedAt", "statusChangedAtIso", "timestampPrecision"],
  tasks: ["title", "due", "done", "status", "assignedTo", "assignee", "assignedToId", "assignedAt", "assignedAtIso", "statusChangedAt", "statusChangedAtIso", "timestampPrecision"],
  chats: ["messages", "unread", "takeover", "linkedOrderId", "assignedTo", "assignee", "assignedToId", "assignedAt", "assignedAtIso", "statusChangedAt", "statusChangedAtIso", "timestampPrecision"],
  dayCloses: [],
  customerNotes: [],
  waitlist: ["status"],
  issues: ["status", "resolutionNote", "resolvedDate", "reopenCount", "owner", "priority", "linkedTaskId", "assignedTo", "assignee", "assignedToId", "assignedAt", "assignedAtIso", "statusChangedAt", "statusChangedAtIso", "timestampPrecision"],
  reviews: ["status", "responseText", "publishedDate", "rejectionReason"],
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
  "siteBanners", "vendors", "purchaseOrders", "backupLog", "dayCloses"];
/* Order/payment state machines (core transitionOrder), shared by the
   low-role gate and the non-owner gate so manager is held to exactly
   the same tables (F1 — manager previously had no table at all). */
const ORDER_MOVES = { new: ["new", "confirmed", "cancelled"], confirmed: ["confirmed", "packed", "cancelled"],
  packed: ["packed", "shipped", "cancelled"], shipped: ["shipped", "delivered"],
  delivered: ["delivered"], cancelled: ["cancelled"] };
const PAY_MOVES = { pending_cod: ["pending_cod", "collected", "cancelled"],
  pending: ["pending", "paid", "failed", "cancelled"], failed: ["failed", "paid", "cancelled"],
  paid: ["paid", "refund_pending"], collected: ["collected"],
  refund_pending: ["refund_pending", "cancelled"], cancelled: ["cancelled"] };
/* F6: an address fix must land on a deliverable address shape (B8
   rules mirrored) — non-blank address/city and a valid 6-digit PIN.
   Returns an error string or null. */
function addressShapeError(after) {
  if (!String(after.deliveryAddress || "").trim() ||
      !String(after.deliveryCity || "").trim() ||
      !/^[1-9]\d{5}$/.test(String(after.deliveryPin || "").trim()))
    return "Delivery address fix needs a non-blank address, city and valid 6-digit PIN code.";
  return null;
}
/* Ledger appends (shared low-role + manager, B6): each entry must be
   explained by a validated transition in this same save, matching
   product/size/qty exactly, or be a manual adjustment with reason
   note + matching audit entry (warehouse/manager only). No stock is
   minted without that trace. Returns an error string or null. */
function authorizeLedgerAppends(current, incoming, role) {
  const deny = (msg) => msg;
  const byId = (list) => new Map((list || []).filter(r => r && r.id != null).map(r => [r.id, r]));
  const cur = {}, inc = {}, newRecs = {};
  for (const k of ALL_COLLECTIONS) {
    cur[k] = byId(current[k]); inc[k] = byId(incoming[k]);
    newRecs[k] = [...inc[k].values()].filter(r => !cur[k].has(r.id));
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
        before.stockReserved && !isRtoReceive(cur, inc, id)) {
      // RTO receive restocks via the shipment transition below; the
      // reservation was already consumed by the dispatch sale, so no
      // release entry is expected (or wanted) on top of the restock.
      expect("release", id, after.items);
    }
    // Legacy unreserved order reserved at pack/dispatch (core fix):
    // reservation ledger must accompany the transition.
    if (!before.stockReserved && after.stockReserved &&
        ((before.status === "confirmed" && after.status === "packed") ||
         (before.status === "packed" && after.status === "shipped"))) {
      expect("reservation", id, after.items);
    }
  }
  for (const [id, before] of cur.returns) {
    const after = inc.returns.get(id); if (!after) continue;
    if (before.status === "pending_inspection" && after.status === "approved") {
      expect(after.disposition === "quarantine" ? "return_quarantine" : "return_restock", id, after.items);
    }
    const bHold = before.exchangeHold, aHold = after.exchangeHold;
    if (aHold && aHold.status === "held" && !(bHold && bHold.status === "held")) {
      expect("reservation", id, [aHold]);
    }
    if (bHold && bHold.status === "held" && aHold &&
        ["released", "expired"].includes(aHold.status)) {
      expect("release", id, [bHold]);
    }
  }
  for (const r of newRecs.returns) {
    if (r.exchangeHold && r.exchangeHold.status === "held") {
      expect("reservation", r.id, [r.exchangeHold]);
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
  // Warehouse/manager manual stock adjustment (B6: manager needs core adjustStock pattern only —
  // manual ref, reason note, matching audit entry in this save, and
  // outgoing types bounded by current available stock.
  // F4: each manual entry CONSUMES one matching audit trace — one
  // stock_<type> audit entry can no longer cover N ledger entries.
  // The trace must also name the entry's qty (core adjustStock writes
  // "<name> size <size> qty <qty> — <note>"), so a trace for qty 5
  // cannot explain a qty 100000 entry.
  const appendedAudit = (incoming.audit || []).slice((current.audit || []).length);
  const manualOk = (e) => {
    if (role !== "warehouse" && role !== "manager") return false;
    if (!["receiving", "damage", "adjustment_in", "adjustment_out", "quarantine", "release_quarantine"].includes(e.type)) return false;
    if (e.ref !== "manual" || !String(e.note || "").trim()) return false;
    const qtyRe = new RegExp("(?:^|\\s)qty\\s+" + e.qty + "(?:\\s|—|-|$)");
    const traceIdx = appendedAudit.findIndex(a => a.action === "stock_" + e.type &&
      a.ref === e.productId && qtyRe.test(String(a.detail || "")));
    if (traceIdx === -1) return false;
    // Mirror core adjustStock's own cap (100000) server-side so a raw
    // PUT cannot exceed what the legitimate UI flow can produce;
    // incoming types (adjustment_in/receiving) are otherwise unbounded.
    if (!Number.isInteger(e.qty) || e.qty < 1 || e.qty > 100000) return false;
    const bal = Core.balances(current, e.productId, e.size);
    if (["damage", "adjustment_out", "quarantine"].includes(e.type) && e.qty > bal.available) return false;
    if (e.type === "release_quarantine" && e.qty > bal.quarantine) return false;
    appendedAudit.splice(traceIdx, 1); // consume the trace (F4)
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

/* RTO receive is the one legitimate shipped -> cancelled order move
   (core transitionShipment receive_rto): the shipment must move
   rto-initiated -> rto-received in the same save. Money rules still
   apply on top (paid -> refund_pending is a money-role move with
   server replay; manager cannot do it). */
function isRtoReceive(cur, inc, orderId) {
  const shipBefore = [...cur.shipments.values()].find(sh => sh.orderId === orderId);
  if (!shipBefore || shipBefore.status !== "rto-initiated") return false;
  const shipAfter = inc.shipments.get(shipBefore.id);
  return !!shipAfter && shipAfter.status === "rto-received";
}
function authorizeLowRolePut(current, incoming, role) {
  const deny = (msg) => msg;
  if (!!incoming.messagingPaused !== !!current.messagingPaused) {
    // Pausing (kill switch) is safe for marketer; resuming is an
    // owner/manager enable decision (B5).
    if (incoming.messagingPaused && role !== "marketer")
      return deny("Your role cannot pause customer messaging.");
    if (!incoming.messagingPaused)
      return deny("Only the owner or manager can resume customer messaging.");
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
    marketer: ["orders", "shipments", "returns", "ledger", "vendors", "purchaseOrders", "staff", "products", "customers", "chats", "issues", "leads", "customerNotes", "reviews", "feedback", "waitlist", "automationRuns", "messageTemplates", "flows"],
  };
  const newRecs = {};
  for (const k of ALL_COLLECTIONS) {
    newRecs[k] = [...inc[k].values()].filter(r => !cur[k].has(r.id));
    for (const r of newRecs[k]) {
      if (r.demo) return deny("Your role cannot create sample/demo records.");
      if ((NO_CREATE[role] || []).includes(k)) return deny("Your role cannot create " + k + " records.");
    }
  }
  // Order transitions must follow the core state machine
  // (shared ORDER_MOVES/PAY_MOVES tables above).
  for (const [id, before] of cur.orders) {
    const after = inc.orders.get(id); if (!after) continue;
    if (!(ORDER_MOVES[before.status] || []).includes(after.status) &&
        !isRtoReceive(cur, inc, id)) {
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
    // COD Confirmation Desk: attempt history is append-only, and a low
    // role may only flip codVerified with a confirmed attempt logged in
    // this save (no verify-without-calling). Risk >= 3 is manager-only.
    const bAtt = (before.confirmation && before.confirmation.attempts) || [];
    const aAtt = (after.confirmation && after.confirmation.attempts) || [];
    if (aAtt.length < bAtt.length || bAtt.some((t, i) => JSON.stringify(t) !== JSON.stringify(aAtt[i]))) {
      return deny("COD confirmation attempt history cannot be rewritten.");
    }
    if (after.codVerified && !before.codVerified) {
      const appended = aAtt.slice(bAtt.length);
      if (!appended.some(a => a && a.outcome === "confirmed")) {
        return deny("COD can only be confirmed by logging a confirmed customer attempt in the COD desk.");
      }
      if (Core.codRisk) {
        const risk = Core.codRisk(incoming, after);
        if (risk && risk.managerConfirmRequired) {
          return deny("COD risk score " + risk.score + " for " + id +
            " — an owner/manager must confirm this order.");
        }
      }
    }
    if (before.codVerified && !after.codVerified) {
      return deny("COD verification cannot be undone.");
    }
    // Delivery address may only change with an address-fix evidence
    // record in this save (COD desk attempt or NDR contact log).
    if (before.deliveryAddress !== after.deliveryAddress ||
        before.deliveryCity !== after.deliveryCity ||
        before.deliveryPin !== after.deliveryPin) {
      const appendedAtt = aAtt.slice(bAtt.length);
      const shipBefore = [...cur.shipments.values()].find(sh => sh.orderId === id);
      const shipAfter = shipBefore ? inc.shipments.get(shipBefore.id) : null;
      const ndrAppended = shipAfter
        ? (shipAfter.ndrLog || []).slice((shipBefore.ndrLog || []).length) : [];
      if (!appendedAtt.some(a => a && a.outcome === "address-fixed") &&
          !ndrAppended.some(a => a && a.outcome === "address-corrected")) {
        return deny("Delivery address can only change through a logged address fix.");
      }
      const shapeError = addressShapeError(after);
      if (shapeError) return deny(shapeError);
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
  // NDR contact log is append-only.
  for (const [id, before] of cur.shipments) {
    const after = inc.shipments.get(id); if (!after) continue;
    const bl = before.ndrLog || [], al = after.ndrLog || [];
    if (al.length < bl.length || bl.some((t, i) => JSON.stringify(t) !== JSON.stringify(al[i]))) {
      return deny("NDR contact history cannot be rewritten.");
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
  const ledgerError = authorizeLedgerAppends(current, incoming, role);
  if (ledgerError) return ledgerError;
  return null;
}
/* ---- B1/B3/B5/B6/B10: non-owner diff gate + money replay ----
   Least-privilege consistent with ROLE_PERMISSIONS (only owner sees
   finance): staff/sales/warehouse may record COD collection, prepaid
   capture, paid-order cancellation and (warehouse) return approval —
   the server replays those transitions against full finance state so
   no payment/credit record is silently lost, without unmasking
   finance. Manager (finance/PII-restricted, totals masked) may NOT
   make money transitions: collect/capture/cancel-paid/return-approve/
   refund/redeem/day-close/purchase-pay are owner-only for manager
   until the founder relaxes the manager finance default. Support/
   marketer/viewer have no money transitions either. */
const MONEY_ROLES = ["staff", "sales", "warehouse"];
const APPROVER_ROLES = ["manager"]; // + owner (gate not applied to owner)
function authorizeNonOwnerPut(current, incoming, role, userName) {
  const deny = (msg) => msg;
  const byId = (list) => new Map((list || []).filter(r => r && r.id != null).map(r => [r.id, r]));
  const cur = {}, inc = {};
  for (const k of ALL_COLLECTIONS) { cur[k] = byId(current[k]); inc[k] = byId(incoming[k]); }
  const appendedAudit = (incoming.audit || []).slice((current.audit || []).length);
  const today = incoming.today || current.today;
  const isApprover = APPROVER_ROLES.includes(role);

  // Manager ledger: same explained-entry rule as low roles (B6).
  if (role === "manager") {
    const ledgerError = authorizeLedgerAppends(current, incoming, role);
    if (ledgerError) return ledgerError;
    // Manager address change needs the same logged evidence as low roles.
    for (const [id, before] of cur.orders) {
      const after = inc.orders.get(id); if (!after) continue;
      if (before.deliveryAddress !== after.deliveryAddress ||
          before.deliveryCity !== after.deliveryCity ||
          before.deliveryPin !== after.deliveryPin) {
        const bAtt = (before.confirmation && before.confirmation.attempts) || [];
        const aAtt = (after.confirmation && after.confirmation.attempts) || [];
        const shipBefore = [...cur.shipments.values()].find(sh => sh.orderId === id);
        const shipAfter = shipBefore ? inc.shipments.get(shipBefore.id) : null;
        const ndrAppended = shipAfter
          ? (shipAfter.ndrLog || []).slice((shipBefore.ndrLog || []).length) : [];
        if (!aAtt.slice(bAtt.length).some(a => a && a.outcome === "address-fixed") &&
            !ndrAppended.some(a => a && a.outcome === "address-corrected"))
          return deny("Delivery address can only change through a logged address fix.");
        const shapeError = addressShapeError(after);
        if (shapeError) return deny(shapeError);
      }
    }
  }

  // B1/F1 money-transition role gate, for EVERY non-owner role
  // (manager included — it previously had no order transition table
  // and paid -> cancelled slipped past moneyMove, erasing the refund
  // obligation). Order/payment moves must follow the shared core
  // tables, and the only paymentStatus changes a non-owner may make
  // are the explicit list below; everything else (paid -> cancelled,
  // collected -> anything, refund payout, pending -> failed, ...) is
  // owner-only. The one non-money payment change is cancelling an
  // UNPAID order (pending_cod/pending/failed -> cancelled with the
  // order cancelled, no cash captured) — manager/low-role cancel of
  // an unpaid order stays legitimate; applied store credit on such
  // a cancel is restored server-side by replayMoneyTransitions.
  for (const [id, before] of cur.orders) {
    const after = inc.orders.get(id); if (!after) continue;
    if (!(ORDER_MOVES[before.status] || []).includes(after.status) &&
        !isRtoReceive(cur, inc, id))
      return deny("Order " + id + " cannot move from " + before.status + " to " + after.status + ".");
    if (!(PAY_MOVES[before.paymentStatus] || []).includes(after.paymentStatus))
      return deny("Order " + id + " payment cannot move from " + before.paymentStatus + " to " + after.paymentStatus + ".");
    if (after.paymentStatus === "collected" && before.paymentStatus !== "collected" && after.status !== "delivered")
      return deny("COD can be collected only after delivery.");
    if (after.paymentStatus === "paid" && before.paymentStatus !== "paid" && after.paymentMethod !== "Prepaid")
      return deny("Only prepaid orders can be marked paid.");
    if (after.paymentStatus === "refund_pending" && before.paymentStatus !== "refund_pending" && after.status !== "cancelled")
      return deny("Refund-pending requires a cancelled order.");
    // Unpaid prepaid cannot advance towards dispatch (core rule).
    if (before.status !== after.status && after.paymentMethod === "Prepaid" &&
        after.paymentStatus !== "paid" &&
        ["confirmed", "packed", "shipped", "delivered"].includes(after.status))
      return deny("Prepaid payment is not paid for " + id + " — order cannot proceed to dispatch.");
    if (before.paymentStatus !== after.paymentStatus) {
      const unpaidCancel =
        ["pending_cod", "pending", "failed"].includes(before.paymentStatus) &&
        after.paymentStatus === "cancelled" && after.status === "cancelled";
      const moneyMove =
        (before.paymentStatus === "pending_cod" && after.paymentStatus === "collected") ||
        (["pending", "failed"].includes(before.paymentStatus) && after.paymentStatus === "paid") ||
        (before.paymentStatus === "paid" && after.paymentStatus === "refund_pending");
      if (unpaidCancel) {
        if (role !== "manager" && !MONEY_ROLES.includes(role))
          return deny("Your role cannot cancel orders. Ask the owner or manager.");
      } else if (moneyMove) {
        if (!MONEY_ROLES.includes(role))
          return deny("Your role cannot record money transitions (COD collection, prepaid capture, paid-order cancellation or refunds). Ask the owner.");
      } else if (before.paymentStatus === "refund_pending") {
        return deny("Recording a refund payout is owner-only.");
      } else {
        return deny("Order " + id + " payment cannot move from " + before.paymentStatus +
          " to " + after.paymentStatus + " by your role. Ask the owner.");
      }
    }
    if ((after.creditApplied || 0) > (before.creditApplied || 0))
      return deny("Redeeming store credit is owner-only.");
  }
  // New orders/shipments/returns must look core-created for manager
  // too (low roles already checked in authorizeLowRolePut): no
  // delivered/collected/approved records minted in one save.
  for (const o of inc.orders.values()) {
    if (cur.orders.has(o.id)) continue;
    if ((o.creditApplied || 0) > 0)
      return deny("Redeeming store credit is owner-only.");
    if (o.status !== "new") return deny("New orders must start as new.");
    if (!["pending_cod", "pending"].includes(o.paymentStatus))
      return deny("New order payment status is invalid.");
    if (!cur.customers.has(o.customerId) && !inc.customers.has(o.customerId))
      return deny("New order customer does not exist.");
    for (const it of o.items || []) {
      const prod = cur.products.get(it.productId);
      const size = prod && (prod.sizes || []).find(z => String(z.size) === String(it.size));
      const price = size ? (size.price == null ? prod.price : size.price) : null;
      if (price == null || it.unitPrice !== price)
        return deny("New order item price does not match the catalogue.");
    }
    if (o.deliveryPin != null && o.deliveryPin !== "" &&
        !/^[1-9]\d{5}$/.test(String(o.deliveryPin).trim()))
      return deny("New order delivery PIN code is invalid.");
  }
  for (const sh of inc.shipments.values()) {
    if (cur.shipments.has(sh.id)) continue;
    if (!inc.orders.has(sh.orderId)) return deny("New shipment order does not exist.");
    if (!["to-pack", "packed"].includes(sh.status))
      return deny("New shipments must start to-pack/packed.");
  }
  // F2: return status may change ONLY as warehouse
  // pending_inspection -> approved/rejected. Every other non-owner
  // return-status move (manager rejected -> approved, warehouse
  // approved -> rejected, ...) is denied.
  for (const [id, before] of cur.returns) {
    const after = inc.returns.get(id); if (!after) continue;
    if (before.status === after.status) continue;
    if (!(role === "warehouse" && before.status === "pending_inspection" &&
          ["approved", "rejected"].includes(after.status)))
      return deny("Only warehouse (or the owner) can decide return inspections, and only from pending inspection.");
  }
  for (const r of inc.returns.values()) {
    if (cur.returns.has(r.id)) continue;
    const o = inc.orders.get(r.orderId);
    if (!o || o.status !== "delivered")
      return deny("Returns are possible only for delivered orders.");
    if (r.status !== "pending_inspection")
      return deny("New returns must start pending inspection.");
    if (r.customerId !== o.customerId)
      return deny("Return customer does not match the order.");
  }

  // B3 consent: any change needs a recorded-consent evidence entry in
  // this save (appended consent_updated/opt_out audit for the record,
  // restamped to the session user on save), an Admin-OS source and
  // today's date. Fabricated source/date or a bare flip is rejected.
  // Legitimate flow: owner/support/staff/sales/manager use the
  // Record consent / Record opt-out buttons (core recordConsent).
  const CONSENT_SOURCES = ["Recorded in Admin OS", "Opt-out recorded in Admin OS"];
  const consentEvidence = (id) => appendedAudit.some(a =>
    (a.action === "consent_updated" || a.action === "opt_out") && a.ref === id);
  const consentOfRec = (c) => {
    const d = (c && c.consentDetail) || {};
    return { whatsapp: d.whatsapp != null ? !!d.whatsapp : !!(c && c.consent),
             marketing: d.marketing != null ? !!d.marketing : !!(c && c.consent) };
  };
  for (const [id, before] of cur.customers) {
    const after = inc.customers.get(id); if (!after) continue;
    if (JSON.stringify(before.consent ?? null) === JSON.stringify(after.consent ?? null) &&
        JSON.stringify(before.consentDetail ?? null) === JSON.stringify(after.consentDetail ?? null))
      continue;
    const d = after.consentDetail || {};
    if (!consentEvidence(id) || !CONSENT_SOURCES.includes(d.source) || d.date !== today)
      return deny("Customer consent can only change through the recorded-consent action with source and date evidence.");
    if (!!after.consent !== consentOfRec(after).marketing)
      return deny("Customer consent flag does not match consent detail.");
    // F7: withdrawnDate is server-shaped, never client-fabricated —
    // core recordConsent sets it to today on withdrawal (preserving
    // an earlier withdrawal date) and null while marketing is on.
    const prevWithdrawn = (before.consentDetail || {}).withdrawnDate || null;
    const expectedWithdrawn = consentOfRec(after).marketing
      ? null : (prevWithdrawn || today);
    if ((d.withdrawnDate ?? null) !== expectedWithdrawn)
      return deny("Consent withdrawn date can only be set by the recorded-consent action.");
  }
  for (const c of inc.customers.values()) {
    if (cur.customers.has(c.id)) continue;
    const d = c.consentDetail || {};
    if ((c.consent || d.whatsapp || d.marketing) &&
        (!consentEvidence(c.id) || !CONSENT_SOURCES.includes(d.source) || d.date !== today))
      return deny("New customers cannot be created with consent unless it was recorded with source and date evidence.");
    // F7: a new customer cannot carry a fabricated withdrawnDate.
    if (d.withdrawnDate != null &&
        (consentOfRec(c).marketing || d.withdrawnDate !== today ||
         !consentEvidence(c.id) || !CONSENT_SOURCES.includes(d.source) || d.date !== today))
      return deny("New customers cannot be created with a fabricated consent withdrawn date.");
  }
  const leadConsent = (l) => {
    const c = l && l.consent;
    if (c && typeof c === "object") return { whatsapp: !!c.whatsapp, marketing: !!c.marketing, source: c.source, date: c.date, withdrawnDate: c.withdrawnDate ?? null };
    return { whatsapp: !!c, marketing: !!c, source: null, date: null, withdrawnDate: null };
  };
  for (const [id, before] of cur.leads) {
    const after = inc.leads.get(id); if (!after) continue;
    if (JSON.stringify(before.consent ?? null) === JSON.stringify(after.consent ?? null)) continue;
    const a = leadConsent(after);
    if (!consentEvidence(id) || !CONSENT_SOURCES.includes(a.source) || a.date !== today)
      return deny("Lead consent can only change through a recorded-consent action with source and date evidence.");
    // F7: lead withdrawnDate likewise server-shaped (today on
    // withdrawal, earlier date preserved, null while marketing on).
    const prevWithdrawn = leadConsent(before).withdrawnDate;
    const expectedWithdrawn = a.marketing ? null : (prevWithdrawn || today);
    if (a.withdrawnDate !== expectedWithdrawn && a.withdrawnDate !== null)
      return deny("Consent withdrawn date can only be set by the recorded-consent action.");
    if (a.marketing && a.withdrawnDate !== null)
      return deny("Consent withdrawn date can only be set by the recorded-consent action.");
  }
  for (const l of inc.leads.values()) {
    if (cur.leads.has(l.id)) continue;
    const a = leadConsent(l);
    if ((a.whatsapp || a.marketing) &&
        (!consentEvidence(l.id) ||
         !["Recorded in Admin OS", "Recorded when the lead was created"].includes(a.source) ||
         a.date !== today))
      return deny("New leads cannot be created with consent unless it was recorded with source and date evidence.");
    if (a.withdrawnDate != null &&
        (a.marketing || a.withdrawnDate !== today || !consentEvidence(l.id)))
      return deny("New leads cannot be created with a fabricated consent withdrawn date.");
  }

  // B10 reviews: only roles with the reviews module (support/marketer/
  // manager) may moderate, following core moderateReview transitions.
  const REVIEW_ROLES = ["support", "marketer", "manager"];
  for (const [id, before] of cur.reviews) {
    const after = inc.reviews.get(id); if (!after) continue;
    const changed = ["status", "responseText", "publishedDate", "rejectionReason"]
      .some(f => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null));
    if (!changed) continue;
    if (!REVIEW_ROLES.includes(role))
      return deny("Your role cannot moderate reviews.");
    if (before.status !== after.status) {
      const okMove =
        (["received", "approved"].includes(before.status) && after.status === "published") ||
        (["received", "approved"].includes(before.status) && after.status === "rejected" &&
          String(after.rejectionReason || "").trim()) ||
        (["published", "responded"].includes(before.status) && after.status === "responded" &&
          String(after.responseText || "").trim());
      if (!okMove) return deny("Review " + id + " cannot move from " + before.status + " to " + after.status + ".");
    }
  }
  // B10/F5 chats: a new chat must never contain customer-authored
  // messages (fabricated customer words/consent); existing-chat
  // history is append-only for EVERY non-owner role, manager
  // included (prefix equality — masked history is restored from
  // server state before this gate, so legitimate saves align), and
  // appends are staff-only.
  for (const c of inc.chats.values()) {
    const before = cur.chats.get(c.id);
    const msgs = c.messages || [];
    if (!before) {
      if (msgs.some(m => !m || m.from !== "staff"))
        return deny("New chats cannot contain customer-authored messages.");
      if (c.customerId && !inc.customers.has(c.customerId) && !cur.customers.has(c.customerId))
        return deny("New chat customer does not exist.");
    } else {
      const bm = before.messages || [];
      if (msgs.length < bm.length ||
          bm.some((m, i) => JSON.stringify(m) !== JSON.stringify(msgs[i])))
        return deny("Chat history cannot be rewritten.");
      if (msgs.slice(bm.length).some(m => !m || m.from !== "staff"))
        return deny("Appended chat messages must be staff replies.");
    }
  }

  // B5 approval model: transitions follow core tables; approve /
  // schedule / publish / log / enable are owner/manager decisions;
  // approver identity is the session user, never client-supplied;
  // audience/results/metrics are server-computed or owner-only.
  const TRANSITIONS = {
    campaigns: { draft: ["in-review", "cancelled"], "in-review": ["approved", "draft", "cancelled"],
      approved: ["scheduled", "cancelled"], scheduled: ["logged", "cancelled"], logged: [], cancelled: [] },
    contentPosts: { idea: ["draft", "archived"], draft: ["in-review", "archived"],
      "in-review": ["approved", "draft", "archived"], approved: ["scheduled", "draft", "archived"],
      scheduled: ["published", "approved", "archived"], published: ["archived"], archived: ["draft"] },
    sitePages: { draft: ["in-review", "archived"], "in-review": ["approved", "draft", "archived"],
      approved: ["published-demo", "draft", "archived"], "published-demo": ["draft", "archived"],
      archived: ["draft"] },
    siteBanners: { draft: ["active", "archived"], active: ["paused", "archived"],
      paused: ["active", "archived"], archived: ["draft"] },
  };
  const GATED_TO = {
    campaigns: ["approved", "scheduled", "logged"],
    contentPosts: ["approved", "scheduled", "published"],
    sitePages: ["approved", "published-demo"],
    siteBanners: ["active"],
  };
  for (const coll of Object.keys(TRANSITIONS)) {
    for (const [id, before] of cur[coll]) {
      const after = inc[coll].get(id); if (!after) continue;
      if (before.status === after.status) continue;
      if (!(TRANSITIONS[coll][before.status] || []).includes(after.status))
        return deny(coll + " " + id + " cannot move from " + before.status + " to " + after.status + ".");
      if (GATED_TO[coll].includes(after.status) && !isApprover)
        return deny("Only the owner or manager can approve, schedule or publish " + coll + ".");
      // Undoing an approval/publication is also an approver decision.
      if (!isApprover && coll !== "siteBanners" &&
          ["approved", "scheduled", "published", "published-demo", "logged"].includes(before.status))
        return deny("Only the owner or manager can change approved/published " + coll + ".");
      if (coll === "sitePages" && before.kind === "policy" &&
          ["approved", "published-demo"].includes(after.status))
        return deny("Policy pages can only be approved/published by the owner.");
      if (after.status === "approved" && after.approvedBy !== userName)
        return deny("Approval must be recorded under your own name.");
      if (coll === "contentPosts" && after.status === "published" && !after.publishedManually)
        return deny("Content can only be marked published manually (posted outside this system).");
    }
    // New records start as unapproved drafts with no fabricated results.
    for (const r of inc[coll].values()) {
      if (cur[coll].has(r.id)) continue;
      if (coll === "campaigns") {
        if (r.status !== "draft" || r.approvedBy || r.results)
          return deny("New campaigns must start as unapproved drafts with no results.");
        // Audience is server-computed from consent, never client-written.
        const withoutNew = { ...incoming,
          campaigns: (incoming.campaigns || []).filter(c => c.id !== r.id) };
        const audience = Core.campaignAudience(withoutNew, r.segmentKey);
        r.audienceIds = audience.eligible;
        r.audienceSnapshot = { segmentSize: audience.segmentSize,
          eligible: audience.eligibleCount, excludedNoConsent: audience.excludedNoConsent,
          excludedWithdrawn: audience.excludedWithdrawn,
          excludedFrequency: audience.excludedFrequency };
      }
      if (coll === "contentPosts" &&
          (!["idea", "draft"].includes(r.status) || r.approvedBy || r.approvalDate ||
           r.publishedDate || r.publishedManually || r.metrics))
        return deny("New content must start as an unapproved draft with no metrics.");
      if (coll === "sitePages" && (r.status !== "draft" || r.approvedBy || r.approvalDate))
        return deny("New site pages must start as unapproved drafts.");
      if (coll === "siteBanners" && r.status === "active" && !isApprover)
        return deny("Only the owner or manager can activate banners.");
    }
  }
  for (const [id, before] of cur.campaigns) {
    const after = inc.campaigns.get(id); if (!after) continue;
    const audienceChanged = ["audienceIds", "audienceSnapshot", "results"]
      .some(f => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null));
    if (audienceChanged) {
      if (!(before.status === "scheduled" && after.status === "logged" && isApprover))
        return deny("Campaign audience/results are server-computed when the campaign is logged.");
      const audience = Core.campaignAudience(incoming, after.segmentKey);
      after.audienceIds = audience.eligible;
      after.audienceSnapshot = { segmentSize: audience.segmentSize,
        eligible: audience.eligibleCount, excludedNoConsent: audience.excludedNoConsent,
        excludedWithdrawn: audience.excludedWithdrawn,
        excludedFrequency: audience.excludedFrequency };
      after.results = { queued: audience.eligibleCount, note: "Would-send log only — nothing was sent." };
    }
  }
  // F3 attribution/schedule immutability: approvedBy/approvalDate may
  // change ONLY in the approver transition to "approved" in the same
  // save (approver = manager here, identity = session user, date =
  // today) — rewriting approvedBy on an already-approved record, or
  // rescheduling an approved/scheduled/published record, is denied
  // for non-approvers. scheduledDate stays editable while a record
  // is still unapproved (draft planning); publishedDate/
  // publishedManually change only in the approver publish transition.
  for (const coll of ["campaigns", "contentPosts", "sitePages"]) {
    for (const [id, before] of cur[coll]) {
      const after = inc[coll].get(id); if (!after) continue;
      const approving = isApprover && before.status !== "approved" &&
        after.status === "approved";
      if ((before.approvedBy ?? null) !== (after.approvedBy ?? null) &&
          !(approving && after.approvedBy === userName))
        return deny(coll + " approvedBy can only be set by the approver when approving.");
      if ((before.approvalDate ?? null) !== (after.approvalDate ?? null) &&
          !(approving && after.approvalDate === today))
        return deny(coll + " approvalDate can only be set by the approver when approving.");
      if ((before.createdBy ?? null) !== (after.createdBy ?? null))
        return deny(coll + " createdBy cannot be rewritten.");
      if ((before.scheduledDate ?? null) !== (after.scheduledDate ?? null) &&
          !isApprover &&
          ["approved", "scheduled", "published", "logged"].includes(before.status))
        return deny("Only the owner or manager can reschedule approved " + coll + ".");
      if (coll === "contentPosts") {
        const publishing = isApprover && before.status !== "published" &&
          after.status === "published";
        if ((before.publishedDate ?? null) !== (after.publishedDate ?? null) &&
            !(publishing && after.publishedDate === today))
          return deny("Content publishedDate can only be set when publishing.");
        if (!!before.publishedManually !== !!after.publishedManually && !publishing)
          return deny("Content publishedManually can only be set when publishing.");
      }
      if (coll === "sitePages" &&
          ((before.updatedBy ?? null) !== (after.updatedBy ?? null) ||
           (before.updatedDate ?? null) !== (after.updatedDate ?? null)) &&
          !(before.status !== after.status &&
            after.updatedBy === userName && after.updatedDate === today))
        return deny("Site page updatedBy/updatedDate can only be set by a page transition.");
    }
  }
  for (const [id, before] of cur.contentPosts) {
    const after = inc.contentPosts.get(id); if (!after) continue;
    if (JSON.stringify(before.metrics ?? null) !== JSON.stringify(after.metrics ?? null) ||
        before.metricsSource !== after.metricsSource)
      return deny("Content metrics are owner-recorded only (no connected source yet).");
  }
  for (const [id, before] of cur.automations) {
    const after = inc.automations.get(id); if (!after) continue;
    if (before.status !== "on" && after.status === "on" && !isApprover)
      return deny("Only the owner or manager can switch automations on.");
    if (before.lastRunDate !== after.lastRunDate && !isApprover)
      return deny("Automation run history is recorded by owner/manager checks only.");
  }
  return null;
}

/* B1 server replay: create the finance records a stripped role's
   legitimate money transition implies, computed from full server
   state. Runs after authorisation, before validateState. */
function replayMoneyTransitions(current, incoming, role) {
  // Manager may cancel an UNPAID order (gate above); if store credit
  // was applied, the masked client view (creditApplied 0, credits
  // stripped) cannot restore it — replay that restoration here so
  // the customer's credit is never silently lost. Manager money
  // moves themselves remain blocked by the gate.
  if (!MONEY_ROLES.includes(role) && role !== "manager") return null;
  const byId = (list) => new Map((list || []).map(r => [r.id, r]));
  const curOrders = byId(current.orders), curReturns = byId(current.returns);
  incoming.seq = incoming.seq || {};
  const nextSeq = (k) => {
    incoming.seq[k] = Math.max(Number.isInteger(incoming.seq[k]) ? incoming.seq[k] : 0,
      Number.isInteger(current.seq && current.seq[k]) ? current.seq[k] : 0) + 1;
    return incoming.seq[k];
  };
  const addPayment = (order, method, status, amount) => {
    const pay = { id: "PAY-" + nextSeq("payment"), orderId: order.id,
      customerId: order.customerId, amount, method, status,
      at: incoming.today || current.today };
    if (order.demo) pay.demo = true;
    incoming.payments.push(pay);
    return pay;
  };
  for (const after of incoming.orders || []) {
    const before = curOrders.get(after.id); if (!before) continue;
    if (before.paymentStatus !== "collected" && after.paymentStatus === "collected") {
      const due = Math.max(0, before.total - (before.creditApplied || 0));
      const amt = after.codCollectedAmount;
      if (!Number.isInteger(amt) || amt < 0 || amt > due)
        return "COD collected amount must be between Rs 0 and the COD due of Rs " + due + ".";
      if (amt < due && !String(after.codShortfallReason || "").trim())
        return "A shortfall reason is required when collecting less than the COD due.";
      after.codShortfall = due - amt;
      if (amt > 0 && !(incoming.payments || []).some(p =>
          p.orderId === after.id && p.method === "COD" && p.status === "collected"))
        addPayment(after, "COD", "collected", amt);
    }
    if (before.paymentStatus !== "paid" && after.paymentStatus === "paid") {
      const due = Math.max(0, before.total - (before.creditApplied || 0));
      if (due > 0 && !(incoming.payments || []).some(p =>
          p.orderId === after.id && p.method === "Prepaid" && p.status === "paid"))
        addPayment(after, "Prepaid", "paid", due);
    }
    if (before.status !== "cancelled" && after.status === "cancelled") {
      // Restore any store credit applied to the cancelled order.
      if (Core.restoreCreditForOrder) Core.restoreCreditForOrder(incoming, after);
      if (before.paymentStatus === "paid" && after.paymentStatus === "refund_pending") {
        const cash = (incoming.payments || [])
          .filter(p => p.orderId === after.id && p.method === "Prepaid" && p.status === "paid")
          .reduce((n, p) => n + p.amount, 0);
        if (cash > 0 && !(incoming.payments || []).some(p =>
            p.orderId === after.id && ["refund_pending", "refunded"].includes(p.status)))
          addPayment(after, "Refund", "refund_pending", cash);
      }
    }
  }
  for (const ret of incoming.returns || []) {
    const before = curReturns.get(ret.id); if (!before) continue;
    if (before.status !== "pending_inspection") continue;
    if (ret.status === "rejected") { ret.creditAmount = 0; ret.creditRestoreAmount = 0; continue; }
    if (ret.status !== "approved") continue;
    const order = (incoming.orders || []).find(o => o.id === ret.orderId);
    if (!order) return "Order not found for return " + ret.id + ".";
    // Recompute from full finance state: the client's stripped view
    // computed credit from an empty payments list.
    const cap = Core.returnCreditCap(incoming, order, ret.items);
    ret.creditAmount = cap.cashCredit;
    ret.creditRestoreAmount = cap.creditPortion;
    ret.itemsValue = cap.itemsValue;
    ret.creditRestored = cap.creditPortion > 0 && Core.restoreCreditForOrder
      ? Core.restoreCreditForOrder(incoming, order, cap.creditPortion) : 0;
    if (cap.cashCredit > 0 && !(incoming.credits || []).some(c => c.returnId === ret.id)) {
      const credit = { id: "CR-" + nextSeq("credit"), amount: cap.cashCredit,
        balance: cap.cashCredit, redeemedAmount: 0, redemptions: [],
        expiresAt: null, customerId: ret.customerId, returnId: ret.id,
        status: "issued", at: incoming.today || current.today };
      if (ret.demo) credit.demo = true;
      incoming.credits.push(credit);
    }
  }
  return null;
}

/* Sync caps (P0-2): append-only history (events/audit/ledger) rides in
   every state payload and would eventually brick admin saves at the
   6 MB body cap. GET returns the most recent slice with an honest
   truncated flag + totals; full history is paginated via
   GET /api/admin/history. On PUT the server reconstructs the full
   append-only list from the client's slice + its appends, so a capped
   client can never delete history by saving.
   Lane E scale Phase-0: events are already capped here (5000 + payload
   budget shrink), so excluding them from admin GET was evaluated and
   deliberately NOT done — admin analytics/conversion reads state.events
   (core.js), and exclusion would silently zero those views until a
   paginated-events UI exists. The remaining scale wall is orders/
   customers/ledger in the full-state payload (benchmark ~2163 orders);
   that needs the migration plan, not an events cut. */
const SYNC_CAPS = { events: 5000, audit: 3000, ledger: 8000, automationRuns: 2000 };
const SYNC_PAYLOAD_BUDGET = 5_000_000;
function capStateForSync(state) {
  const caps = { ...SYNC_CAPS };
  let capped, bytes;
  while (true) {
    capped = { ...state };
    for (const k of Object.keys(caps)) {
      const list = state[k] || [];
      if (list.length > caps[k]) capped[k] = list.slice(-caps[k]);
    }
    bytes = JSON.stringify(capped).length;
    if (bytes <= SYNC_PAYLOAD_BUDGET || Math.max(...Object.values(caps)) <= 100) break;
    for (const k of Object.keys(caps)) caps[k] = Math.max(100, Math.floor(caps[k] / 4));
  }
  const truncated = {};
  for (const k of Object.keys(caps)) {
    const total = (state[k] || []).length;
    if (total > capped[k].length) truncated[k] = { returned: capped[k].length, total };
  }
  return { state: capped, sync: { truncated, caps, payloadBytesApprox: bytes } };
}
function reconstructAppendOnly(currentList, incomingList, keyFn, currentKeyFn) {
  const cur = currentList || [], inc = incomingList || [];
  if (!Array.isArray(inc) || !cur.length) return inc;
  // currentKeyFn (optional) keys the server copy differently from the
  // client's copy — used for masked audit slices, where the client
  // legitimately carries scrubbed detail: alignment compares against
  // the server-masked form, while the restored prefix is always the
  // unmasked server entries, so a detail rewrite still breaks
  // alignment and is refused by the append-only prefix check below.
  const curKeys = cur.map((x, i) => (currentKeyFn || keyFn)(x, i)), incKeys = inc.map(keyFn);
  // Candidate overlaps: inc[k-1] aligns with cur's last entry.
  for (let k = Math.min(cur.length, inc.length); k >= 1; k--) {
    if (incKeys[k - 1] !== curKeys[cur.length - 1]) continue;
    let match = true;
    for (let i = 0; i < k; i++) {
      if (incKeys[i] !== curKeys[cur.length - k + i]) { match = false; break; }
    }
    if (!match) continue;
    // Accept only a real capped slice (>=100) or a pure slice with no
    // appends; small accidental alignments fall through to the normal
    // prefix/deletion checks instead of inventing appends.
    if (k >= 100 || k === inc.length) return [...cur, ...inc.slice(k)];
    return inc;
  }
  return inc;
}
/* Capped-but-mutable log (automationRuns: queued runs can be cancelled):
   same suffix alignment as reconstructAppendOnly, but the client's slice
   wins for records it carries, so cancellations/appends survive while the
   truncated prefix is restored. A save that cannot be aligned (a run
   deleted from, or reordered within, the capped slice) must never fall
   through to the raw slice — that silently deletes the unseen prefix.
   When the client demonstrably carried only a capped slice (it holds no
   more existing records than the sync slice length, yet the server list
   is longer), return null and the caller refuses the save. A client that
   carried more than a slice (full list / export) may still delete. */
function reconstructCappedMutable(currentList, incomingList, keyFn, cappedSliceLength) {
  const cur = currentList || [], inc = incomingList || [];
  if (!Array.isArray(inc) || !cur.length) return inc;
  const curKeys = cur.map(keyFn), incKeys = inc.map(keyFn);
  for (let k = Math.min(cur.length, inc.length); k >= 1; k--) {
    if (incKeys[k - 1] !== curKeys[cur.length - 1]) continue;
    let match = true;
    for (let i = 0; i < k; i++)
      if (incKeys[i] !== curKeys[cur.length - k + i]) { match = false; break; }
    if (!match) continue;
    if (k >= 100 || k === inc.length) return [...cur.slice(0, cur.length - k), ...inc];
    break; // alignment too small to trust: fall through to the capped check
  }
  const sliceLength = typeof cappedSliceLength === "function"
    ? cappedSliceLength() : cappedSliceLength;
  if (Number.isInteger(sliceLength) && cur.length > sliceLength) {
    const curKeySet = new Set(curKeys);
    const carried = incKeys.filter(key => curKeySet.has(key)).length;
    if (carried <= sliceLength) return null;
  }
  return inc;
}
async function handleAdmin(db, req, path, env) {
  const user = await authUser(db, req);
  if (!user) return fail(req, 401, "Please sign in.");
  // Safe default: a role outside the matrix gets nothing (never the
  // unfiltered workspace a missing STRIPPED/PROTECTED entry would imply).
  if (!ROLE_PERMISSIONS[user.role]) return fail(req, 403, "Your role has no admin access.");
  await ensureSeed(db);
  if (path === "/api/admin/monitoring" && req.method === "GET") {
    if (!roleCan(user.role, "monitoring"))
      return fail(req, 403, "Your role cannot view monitoring.");
    return json(req, 200, { ok: true, monitoring: await monitoringReport(db, env) });
  }
  if (path === "/api/admin/snapshot" && req.method === "POST") {
    if (user.role !== "owner") return fail(req, 403, "Only the owner can create a backup snapshot.");
    const snap = await withWriteLock(db, async (lockToken) => createSnapshot(db, user.name, lockToken));
    return json(req, 201, { ok: true, snapshot: snap });
  }
  if (path === "/api/admin/snapshot" && req.method === "GET") {
    if (user.role !== "owner") return fail(req, 403, "Only the owner can view backup snapshots.");
    await ensureBackendSchema(db);
    const rows = await db.prepare(
      "SELECT id,created_at,created_by,state_version,bytes,sha256 FROM snapshots ORDER BY created_at DESC LIMIT 30").all();
    return json(req, 200, { ok: true, snapshots: rows.results });
  }
  if (path.startsWith("/api/admin/snapshot/") && path.endsWith("/export") && req.method === "GET") {
    /* Offsite copy route (owner-only): returns the stored snapshot bytes
       verbatim as a file download, so sha256(file) == the sha256 in the
       snapshot list / X-Snapshot-Sha256 header. Integrity is re-verified
       before serving; a mismatch is a loud 500, never a silent bad copy.
       id may be "latest". Procedure: RUNBOOK_2026-12-10.md. */
    if (user.role !== "owner") return fail(req, 403, "Only the owner can export a backup snapshot.");
    if (!(await rateLimit(db, req, "snapshot_export", 30, 3600 * 1000)))
      return fail(req, 429, "Too many snapshot exports. Please wait and try again.");
    await ensureBackendSchema(db);
    const id = cap(path.slice("/api/admin/snapshot/".length, -"/export".length), 60);
    const row = id === "latest"
      ? await db.prepare("SELECT id,created_at,bytes,sha256,data FROM snapshots ORDER BY created_at DESC LIMIT 1").first()
      : await db.prepare("SELECT id,created_at,bytes,sha256,data FROM snapshots WHERE id=?").bind(id).first();
    if (!row) return fail(req, 404, "Snapshot not found.");
    if ((await sha256Hex(row.data)) !== row.sha256) {
      logEvent("error", "snapshot_integrity_failed", { method: req.method, path, status: 500, code: "snapshot_integrity_failed" });
      return fail(req, 500, "Snapshot integrity check failed. Do not use this snapshot; create a fresh one and investigate.");
    }
    try { // export audit in meta (no state-version bump); best-effort
      const prev = JSON.parse((await metaGet(db, "snapshotExportAudit")) || "[]");
      prev.push({ at: nowIso(), by: user.name, snapshotId: row.id });
      await metaSet(db, "snapshotExportAudit", JSON.stringify(prev.slice(-200)));
    } catch (e) { /* audit failure must not block the owner's backup */ }
    return new Response(row.data, { status: 200, headers: {
      "Content-Type": "application/json", "Cache-Control": "no-store",
      "Content-Disposition": 'attachment; filename="vaanijyam-snapshot-' + row.id + '.json"',
      "X-Snapshot-Id": row.id, "X-Snapshot-Sha256": row.sha256,
      "X-Snapshot-Created-At": row.created_at,
      "Access-Control-Expose-Headers": "Content-Disposition,X-Snapshot-Id,X-Snapshot-Sha256,X-Snapshot-Created-At",
      "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      ...corsHeaders(req) } });
  }
  if (path.startsWith("/api/admin/snapshot/") && req.method === "GET") {
    if (user.role !== "owner") return fail(req, 403, "Only the owner can download a backup snapshot.");
    await ensureBackendSchema(db);
    const id = cap(path.slice("/api/admin/snapshot/".length), 60);
    const row = await db.prepare("SELECT data FROM snapshots WHERE id=?").bind(id).first();
    if (!row) return fail(req, 404, "Snapshot not found.");
    return json(req, 200, { ok: true, snapshot: JSON.parse(row.data) });
  }
  if (path === "/api/admin/cod-expiry/run" && req.method === "POST") {
    if (!roleCan(user.role, "codExpiry")) return fail(req, 403, "Your role cannot run COD expiry.");
    const out = await sweepExpiredCod(db);
    return json(req, 200, { ok: true, expired: out.expired });
  }
  if (path === "/api/admin/history" && req.method === "GET") {
    if (!roleCan(user.role, "history"))
      return fail(req, 403, "Your role cannot view full history.");
    const q = new URL(req.url).searchParams;
    const tables = { audit: ["audit_log", "seq ASC"], ledger: ["stock_ledger", "rowid ASC"],
      events: ["analytics_events", "rowid ASC"], automationRuns: ["automation_runs", "rowid ASC"],
      backupLog: ["backup_log", "rowid ASC"], messages: ["messages", "rowid ASC"] };
    const collection = q.get("collection") || "";
    const entry = tables[collection];
    if (!entry) return fail(req, 422, "collection must be audit, ledger, events, automationRuns, backupLog or messages.");
    const limit = Math.max(1, Math.min(500, parseInt(q.get("limit") || "100", 10) || 100));
    const offset = Math.max(0, parseInt(q.get("offset") || "0", 10) || 0);
    // messages is the derived per-conversation table: optional exact filter
    // so one chat thread pages without loading every conversation.
    const convId = collection === "messages" ? cap(q.get("conversationId"), 80) : "";
    const where = convId ? " WHERE conversation_id=?" : "";
    const whereBinds = convId ? [convId] : [];
    const totalRow = await db.prepare(`SELECT COUNT(*) AS n FROM ${entry[0]}${where}`).bind(...whereBinds).first();
    const rows = await db.prepare(`SELECT data FROM ${entry[0]}${where} ORDER BY ${entry[1]} LIMIT ? OFFSET ?`)
      .bind(...whereBinds, limit, offset).all();
    let records = rows.results.map(r => JSON.parse(r.data));
    if (!roleCan(user.role, "historyPii")) { // everyone except owner, manager included
      // History is an audit/stock/event log, not a contact book: these
      // roles keep the records (they need order/stock context) but known
      // customer PII and generic phone/email patterns are scrubbed, and
      // standalone PINs in free-text detail/note fields are masked.
      // Only owner history stays unmasked; manager history is masked
      // under the safe-default restriction (see ROLE_PERMISSIONS).
      const { state: fullState } = await loadState(db);
      const pii = collectPiiStrings(fullState);
      const maskPin = maskPinText;
      records = scrubPii(records, pii).map(rec => {
        if (!rec || typeof rec !== "object") return rec;
        const out = { ...rec };
        for (const f of ["detail", "note", "title"]) if (f in out) out[f] = maskPin(out[f]);
        if (collection === "messages" && "text" in out) out.text = "[masked]";
        return out;
      });
    }
    return json(req, 200, { ok: true, collection: q.get("collection"), records,
      total: totalRow.n, limit, offset, hasMore: offset + records.length < totalRow.n });
  }
  if (path === "/api/copilot" && req.method === "POST") {
    if (!(await rateLimit(db, req, "copilot", 60, 3600 * 1000)))
      return fail(req, 429, "Too many Copilot questions. Please wait and try again.");
    const b = await readBody(req, 10000);
    const question = cap(b.question, 300);
    if (!question) return fail(req, 422, "Please ask a question.");
    const { state } = await loadState(db);
    state.today = istToday();
    // Manager Copilot runs on the same finance/PII-filtered state the
    // manager can see, with a non-finance core role, so answers can
    // neither leak revenue/PII nor report masked zeros as real figures.
    const copilotState = user.role === "manager" ? filterStateForRole(state, user.role) : state;
    const copilotRole = user.role === "manager" ? "staff" : user.role;
    const result = Core.copilotAnswer(copilotState, question, copilotRole);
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
    await sweepExpiredCod(db).catch(() => {});
    const { state, version } = await loadState(db);
    const today = istToday();
    if (state.today < today) { state.today = today; await metaSet(db, "today", today); }
    state.currentActor = user.name;
    const capped = capStateForSync(state);
    return json(req, 200, { ok: true, state: filterStateForRole(capped.state, user.role), version, user, sync: capped.sync });
  }
  if (path === "/api/admin/state" && req.method === "PUT") {
    if (user.role === "viewer") return fail(req, 403, "Viewer accounts are read-only.");
    let b;
    try { b = await readBody(req, 6_000_000); }
    catch (e) {
      if (e && e.status === 413) {
        logEvent("warn", "state_too_large", { method: req.method, path, status: 413, code: "state_too_large" });
        return json(req, 413, { ok: false, code: "state_too_large",
          error: "Workspace payload is over the 6 MB save limit. Reload the admin (history is capped and paginated via /api/admin/history) and save again; no data was changed." });
      }
      throw e;
    }
    const incoming = b.state;
    if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return fail(req, 422, "Missing state.");
    return await withWriteLock(db, async (lockToken) => {
      const { state: current, version } = await loadState(db);
      if (b.version !== version)
        return json(req, 409, { ok: false, error: "state_conflict", version });
      // Server-owned collections: analytics events are append-only and are
      // never deleted/rewritten by an admin save. backupLog likewise
      // (lane B): client appends/fabrications, rewrites and deletions
      // are stripped to current server history for EVERY role incl.
      // owner — only server snapshot/export/cron flows write verified
      // entries. Strip (not reject) so capped/legacy saves never brick.
      incoming.events = current.events;
      incoming.backupLog = current.backupLog;
      // Capped-sync reconstruction: a client that loaded a truncated
      // audit/ledger slice saves slice+appends; restore full history so
      // the save cannot delete the truncated prefix.
      // Masked roles (manager/warehouse/marketer) received the audit
      // slice with PII scrubbed from detail (and actor/ref) plus PIN
      // masking, exactly as filterStateForRole does on GET. Key the
      // server copy in that same masked form so an unchanged capped
      // save-back aligns; the restored prefix stays unmasked, and any
      // detail rewrite breaks alignment -> append-only 403 below.
      const auditKey = a => JSON.stringify([a && a.at, a && a.actor, a && a.action, a && a.ref, a && a.detail]);
      let auditCurrentKey = auditKey;
      if ((user.role === "manager" || user.role === "warehouse" || user.role === "marketer") &&
          Array.isArray(incoming.audit) && Array.isArray(current.audit) && current.audit.length) {
        const maskPin = maskPinText;
        // Only the suffix the client could have carried needs masking.
        const start = Math.max(0, current.audit.length - incoming.audit.length);
        const maskedSuffix = scrubPii(current.audit.slice(start), collectPiiStrings(current))
          .map(a => ({ ...a, detail: maskPin(a && a.detail) }));
        auditCurrentKey = (a, i) => auditKey(i >= start ? maskedSuffix[i - start] : a);
      }
      incoming.audit = reconstructAppendOnly(current.audit, incoming.audit,
        auditKey, auditCurrentKey);
      incoming.ledger = reconstructAppendOnly(current.ledger, incoming.ledger,
        e => e && e.id);
      incoming.automationRuns = reconstructCappedMutable(current.automationRuns,
        incoming.automationRuns, r => r && r.id,
        () => capStateForSync(current).state.automationRuns.length);
      if (incoming.automationRuns === null)
        return fail(req, 403, "Automation run history cannot be deleted or reordered from a capped save. Reload the workspace and try again; no data was changed.");
      // Clone stripped finance: server money replay (B1) appends to
      // incoming finance and must never mutate the current snapshot.
      for (const k of STRIPPED[user.role] || []) incoming[k] = clone(current[k]);
      if (user.role === "warehouse" || user.role === "marketer" || user.role === "manager") {
        // Manager/warehouse/marketer GET payload is PII-masked/scrubbed; restore
        // masked data server-side so a legitimate save neither wipes PII
        // nor trips protected-collection checks on scrubbed strings.
        // Protected collections are restored whole (tamper = no-op).
        for (const k of PROTECTED[user.role]) {
          // settings is not restored whole: saved views / notification
          // reads / Copilot draft proposals are authorised by the
          // settings-diff gate below (festival + store settings stay
          // protected there).
          if (k !== "settings") incoming[k] = current[k];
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
        restore("orders", ["customerName", "customerPhone", "note", "items"]);
        // B2: delivery address/city/PIN are FIELD_ALLOW for masked
        // roles — restore only the masked blank, never overwrite a
        // real correction (authorisation still demands logged
        // address-fix evidence for any change).
        incoming.orders = (incoming.orders || []).map(r => {
          const c = (current.orders || []).find(x => x.id === r.id);
          if (!c) return r;
          const out = { ...r };
          for (const f of ["deliveryAddress", "deliveryCity", "deliveryPin"]) {
            if (!out[f] || String(out[f]).includes("[masked]")) out[f] = c[f];
          }
          return out;
        });
        restore("returns", ["note", "items", "creditAmount", "creditRestoreAmount"]);
        restore("vendors", ["phone", "email"]);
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
        // COD attempt / NDR contact logs: same scrubbed-prefix restore.
        incoming.orders = (incoming.orders || []).map(r => {
          const c = curOrders.get(r.id);
          if (!c || !r.confirmation || !c.confirmation ||
              !Array.isArray(r.confirmation.attempts) || !Array.isArray(c.confirmation.attempts)) return r;
          const attempts = r.confirmation.attempts.map((t, i) =>
            i < c.confirmation.attempts.length ? c.confirmation.attempts[i] : t);
          return { ...r, confirmation: { ...r.confirmation, attempts } };
        });
        const curShipments = new Map((current.shipments || []).map(r => [r.id, r]));
        incoming.shipments = (incoming.shipments || []).map(r => {
          const c = curShipments.get(r.id);
          if (!c || !Array.isArray(r.ndrLog) || !Array.isArray(c.ndrLog)) return r;
          const ndrLog = r.ndrLog.map((t, i) => i < c.ndrLog.length ? c.ndrLog[i] : t);
          return { ...r, ndrLog, alternatePhone: c.alternatePhone && r.alternatePhone === c.alternatePhone ? c.alternatePhone : r.alternatePhone };
        });
        // Generic masked-string restore for every existing record
        // (campaigns, content, templates, tasks, ...): scrubbed free
        // text can never overwrite the real text on save-back.
        for (const k of ALL_COLLECTIONS) {
          if (!Array.isArray(incoming[k]) || !Array.isArray(current[k])) continue;
          const curById = new Map(current[k].filter(r => r && r.id != null).map(r => [r.id, r]));
          incoming[k] = incoming[k].map(r =>
            r && curById.has(r.id) ? restoreMaskedStrings(curById.get(r.id), r) : r);
        }
        if (user.role === "manager")
          incoming.settings = restoreMaskedStrings(current.settings, incoming.settings);
      }
      // Settings sub-objects (saved views, notification reads, festival,
      // Copilot drafts) are role-gated by core: low roles may only touch
      // their own views/reads and append unapproved drafts; only the
      // owner can approve/reject a draft. This replaces the blanket
      // "settings" protected-collection check for every non-owner.
      if (user.role !== "owner") {
        const settingsError = Core.authorizeSettingsDiff
          ? Core.authorizeSettingsDiff(current.settings, incoming.settings, user.role, user.name)
          : (JSON.stringify(incoming.settings ?? null) !== JSON.stringify(current.settings ?? null)
              ? "Your role cannot change settings." : null);
        if (settingsError) return fail(req, 403, settingsError);
      }
      for (const key of PROTECTED[user.role] || []) {
        if (key === "settings") continue; // settings-diff check above; backupLog already stripped to current

        if (JSON.stringify(incoming[key] ?? null) !== JSON.stringify(current[key] ?? null))
          return fail(req, 403, "Your role (" + user.role + ") cannot change " + key + ".");
      }
      const prefixOk = (a, bb) => Array.isArray(a) && a.length >= bb.length &&
        bb.every((r, i) => JSON.stringify(r) === JSON.stringify(a[i]));
      // Append-only history is server-enforced for EVERY role, owner
      // included (P1): audit/ledger entries can never be rewritten or
      // deleted via PUT (backupLog is already stripped to current
      // above; it stays in this loop as defence-in-depth). Restoring
      // an older export (its
      // history is a strict prefix of current) retains current history
      // instead of rolling it back; a divergent history is refused.
      // Server-side flows that legitimately prune (reset-demo) do not
      // go through PUT and snapshot first.
      for (const [key, label] of [["backupLog", "Backup log"], ["audit", "Audit"], ["ledger", "Stock ledger"]]) {
        if (prefixOk(incoming[key], current[key])) continue;
        if (user.role === "owner" && prefixOk(current[key], incoming[key])) { incoming[key] = current[key]; continue; }
        return fail(req, 403, label + " history cannot be rewritten.");
      }
      // Demo-flag flip guard (P1), every role: an existing record's demo
      // flag is immutable via PUT, so real records can never be marked
      // sample (and purged by reset-demo) nor samples laundered as real.
      // New demo records from acting on demo parents stay possible for
      // owner/manager; low roles cannot create demo records at all.
      for (const key of ALL_COLLECTIONS) {
        const curById = new Map((current[key] || []).filter(r => r && r.id != null).map(r => [r.id, r]));
        for (const r of incoming[key] || []) {
          const before = r && curById.get(r.id);
          if (before && !!before.demo !== !!r.demo)
            return fail(req, 403, "Sample/real status of existing " + key + " records cannot be changed.");
        }
      }
      // Deletion guard: non-owners cannot delete protected records.
      // Manager boundary is explicit: no deletions of business records
      // at all (products/tasks/content included) — deletion is owner-only.
      if (user.role !== "owner") {
        const noDelete = ["orders", "customers", "leads", "chats", "returns", "credits", "payments", "expenses", "shipments", "vendors", "purchaseOrders", "sitePages", "siteBanners", "campaigns", "issues", "reviews"];
        if (user.role === "manager") noDelete.push(
          "products", "tasks", "customerNotes", "feedback", "waitlist",
          "automations", "automationRuns", "messageTemplates", "flows",
          "contentPosts", "staff");
        for (const key of noDelete) {
          const incIds = new Set((incoming[key] || []).map(r => r && r.id));
          const deleted = (current[key] || []).filter(r => !incIds.has(r.id));
          if (deleted.length) return fail(req, 403, "Your role cannot delete " + key + " records.");
        }
        if (incoming.today !== current.today && incoming.today !== istToday())
          return fail(req, 403, "Workspace date cannot be changed.");
      }
      if (LOW_ROLES.includes(user.role)) {
        const authError = authorizeLowRolePut(current, incoming, user.role);
        if (authError) return fail(req, 403, authError);
      }
      if (user.role !== "owner") {
        const gateError = authorizeNonOwnerPut(current, incoming, user.role, user.name);
        if (gateError) return fail(req, 403, gateError);
        const replayError = replayMoneyTransitions(current, incoming, user.role);
        if (replayError) return fail(req, 422, replayError);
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
      try {
        await saveStateAtomic(db, incoming, { current, expectedVersion: version, lockToken });
      } catch (e) {
        if (e.code === "state_conflict")
          return json(req, 409, { ok: false, error: "state_conflict", version });
        throw e;
      }
      return json(req, 200, { ok: true, version: version + 1, serverAudit, restampedAudit: appended });
    });
  }
  if (path === "/api/admin/reset-demo" && req.method === "POST") {
    if (user.role !== "owner") return fail(req, 403, "Only the owner can reset sample data.");
    const b = await readBody(req, 10000);
    if (b.confirm !== "RESET") return fail(req, 422, "Please confirm the reset.");
    return await withWriteLock(db, async (lockToken) => {
      const { state: current, version } = await loadState(db);
      const currentClone = clone(current);
      // Pre-reset snapshot: if this fails, the reset does not proceed.
      const snapshot = await createSnapshot(db, user.name, lockToken);
      const purged = Core.purgeDemo(current);
      // The pre-reset snapshot just wrote a verified backupLog entry
      // (after `current` was loaded); carry it into the purged state
      // or the save diff would delete it. Verified/legacy non-demo
      // entries are already kept by purgeDemo.
      if (snapshot.backupEntry &&
          !(purged.backupLog || []).some(b => b.id === snapshot.backupEntry.id))
        purged.backupLog = [...(purged.backupLog || []), snapshot.backupEntry];
      purged.today = istToday();
      purged.currentActor = user.name;
      purged.audit = [...(purged.audit || []),
        { at: istToday(), actor: user.name, action: "reset_demo", ref: "workspace", detail: "Sample records removed; real records, settings and price edits preserved" }];
      const check = Core.validateState(purged);
      if (!check.ok) return fail(req, 422, "Reset would produce invalid data and was not applied: " + (check.errors || []).slice(0, 3).join("; "));
      try {
        await saveStateAtomic(db, purged, { current: currentClone, expectedVersion: version, lockToken });
      } catch (e) {
        if (e.code === "state_conflict") return fail(req, 409, "Workspace changed. Please retry.");
        throw e;
      }
      return json(req, 200, { ok: true, version: version + 1, snapshotId: snapshot.id });
    });
  }
  if (path === "/api/admin/export" && req.method === "GET") {
    // Owner-only: export is the full unmasked workspace, so no
    // non-owner role — manager included — may bulk-download it.
    if (!roleCan(user.role, "export")) return fail(req, 403, "Only the owner can export data.");
    return await withWriteLock(db, async (lockToken) => {
      const { state, version } = await loadState(db);
      const current = clone(state);
      state.audit = [...(state.audit || []), { at: istToday(), actor: user.name, action: "export_generated", ref: "workspace", detail: "Full server export by " + user.name }];
      // Server-originated verified backupLog entry (lane B), saved
      // atomically with the audit row; reverted with it on conflict.
      state.backupLog = [...(state.backupLog || []),
        serverBackupEntry("export", "json", user.name)];
      let auditRecorded = true;
      try {
        await saveStateAtomic(db, state, { only: ["audit", "backupLog"], current, expectedVersion: version, lockToken });
      } catch (e) {
        if (e.code !== "state_conflict") throw e;
        auditRecorded = false;
        state.audit = current.audit;
        state.backupLog = current.backupLog;
      }
      return json(req, 200, { ok: true, exportedAt: nowIso(), exportedBy: user.name, auditRecorded, state });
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
        // Public + PII-free. 503 when the DB check fails so an external
        // uptime monitor alerts on status code alone; detail (snapshot
        // age, login failures, money/stock checks) is owner/manager-only
        // at GET /api/admin/monitoring.
        return json(req, dbOk ? 200 : 503, { ok: dbOk, service: "vaanijyam-api",
          status: dbOk ? "ok" : "degraded", db: dbOk, checks: { db: dbOk },
          time: nowIso(),
          integrations: { turnstile: turnstileStatus(env),
            paymentGateway: "not_connected", whatsapp: "not_connected",
            courier: "not_connected",
            ownerNotification: ownerNotificationStatus(env),
            apiErrorTracking: "not_connected" } });
      }
      if (path === "/api/config" && req.method === "GET") {
        /* Public storefront config. The Turnstile site key is public by
           design; the secret never leaves the Worker. status is honest:
           not_connected / partially_configured / connected. */
        return json(req, 200, { ok: true,
          turnstile: { status: turnstileStatus(env), siteKey: turnstileSiteKey(env) } },
          { "Cache-Control": "public, max-age=60" });
      }
      if (path === "/api/catalogue" && req.method === "GET") {
        await ensureSeed(db);
        await sweepExpiredCod(db).catch(() => {});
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
      if (path === "/api/orders" && req.method === "POST") return await handleOrder(db, req, env);
      if (path === "/api/leads" && req.method === "POST") return await handleLead(db, req, env);
      if (path === "/api/events" && req.method === "POST") return await handleEvents(db, req);
      if (path.startsWith("/api/webhooks/")) return await handleWebhook(db, req, path);
      if (path.startsWith("/api/auth/")) return await handleAuth(db, req, path);
      if (path.startsWith("/api/admin/") || path === "/api/copilot") return await handleAdmin(db, req, path, env);
      return fail(req, 404, "Not found.");
    } catch (e) {
      if (e && e.status) {
        if (e.status >= 500)
          logEvent("error", "api_error", { method: req.method, path, status: e.status, code: e.code || "internal_error" });
        return fail(req, e.status, e.message);
      }
      logEvent("error", "api_error", { method: req.method, path, status: 500, code: (e && e.code) || "internal_error" });
      return fail(req, 500, "Server error. Please try again.");
    }
  },
  /* Cron entry point. Trigger is configured at deploy by
     deploy_backend.py (PUT .../schedules, hourly "0 * * * *") and mirrored
     in backend/wrangler.toml [triggers]. Each run expires unverified COD
     reservations and runs retention cleanup (cleanupRetention); a
     snapshot is taken only when the newest is >24h old,
     so snapshots stay daily even on the hourly trigger. If the trigger is
     ever removed this never fires — opportunistic/manual sweeps and manual
     snapshots still work, but daily snapshots stop (see runbook). */
  async scheduled(event, env, ctx) {
    const db = env.DB;
    const run = async () => {
      let stage = "seed";
      try {
        await ensureSeed(db);
        stage = "cod_expiry";
        // A sweep failure must not block the daily snapshot; log + continue.
        await sweepExpiredCod(db).catch(() =>
          logEvent("warn", "cod_expiry_failed", { code: "cod_expiry_failed", stage }));
        stage = "retention";
        // Hourly retention cleanup (rate_limits/login_attempts/sessions/
        // idempotency) — primary driver, independent of storefront
        // traffic. Failure logs and retries next hour; never blocks
        // the daily snapshot below.
        await cleanupRetention(db).catch(() =>
          logEvent("warn", "retention_failed", { code: "retention_failed", stage }));
        stage = "snapshot";
        await ensureBackendSchema(db);
        const last = await db.prepare("SELECT created_at FROM snapshots ORDER BY created_at DESC LIMIT 1").first();
        if (!last || Date.now() - Date.parse(last.created_at) > 24 * 3600 * 1000)
          await withWriteLock(db, async (lockToken) => createSnapshot(db, "scheduled", lockToken));
        stage = "monitoring";
        const report = await monitoringReport(db, env);
        await notifyOwnerAlerts(db, env, report.alerts);
      } catch (e) {
        // Loud, structured, PII-free; notify (if connected) then rethrow
        // so the cron run itself is marked failed, never silently green.
        logEvent("error", stage === "snapshot" ? "backup_failed" : "scheduled_failed",
          { code: stage === "snapshot" ? "backup_failed" : "scheduled_failed", stage });
        await notifyOwnerAlerts(db, env, [{ code: stage === "snapshot" ? "backup_failed" : "scheduled_failed",
          severity: "critical", value: null, threshold: null }]).catch(() => {});
        throw e;
      }
    };
    if (ctx && ctx.waitUntil) ctx.waitUntil(run()); else await run();
  },
};
