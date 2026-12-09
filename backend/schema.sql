-- Vaanijyam OS backend schema (Cloudflare D1 / SQLite)
-- One row per business record. `data` holds the full record JSON exactly as
-- AdminCore uses it; key columns are extracted for querying/indexing.
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, iterations INTEGER NOT NULL, created_at TEXT NOT NULL, last_login_at TEXT);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS login_attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, ip TEXT, at INTEGER NOT NULL, success INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS idempotency_keys (key TEXT PRIMARY KEY, order_id TEXT NOT NULL, response TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, slug TEXT, name TEXT, category TEXT, price INTEGER, visible INTEGER DEFAULT 1, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS variants (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, product_id TEXT NOT NULL, size TEXT NOT NULL, price INTEGER, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS stock_ledger (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, product_id TEXT, size TEXT, type TEXT, qty INTEGER, ref TEXT, at TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, customer_id TEXT, status TEXT, payment_method TEXT, payment_status TEXT, total INTEGER, channel TEXT, created_at TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS order_items (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, order_id TEXT NOT NULL, product_id TEXT, size TEXT, qty INTEGER, unit_price INTEGER, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, name TEXT, phone TEXT, city TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, source TEXT, status TEXT, phone TEXT, created_date TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, customer_id TEXT, channel TEXT, unread INTEGER DEFAULT 0, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, conversation_id TEXT NOT NULL, sender TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS returns (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, order_id TEXT, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS store_credit (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, customer_id TEXT, amount INTEGER, balance INTEGER, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS finance_entries (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, kind TEXT NOT NULL, order_id TEXT, amount INTEGER, status TEXT, at TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, status TEXT, due TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS automations (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, key_name TEXT, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS automation_runs (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, automation_id TEXT, date TEXT, data TEXT NOT NULL, updated_at TEXT);
-- dedup_key was added after analytics_events first shipped: fresh DBs get it
-- here; existing DBs get it from deploy_backend.py COLUMN_MIGRATIONS (PRAGMA
-- check + ALTER) BEFORE this file's idx_events_dedup_key index is applied.
-- Applying this file alone to a pre-dedup_key DB fails at that index.
CREATE TABLE IF NOT EXISTS analytics_events (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, type TEXT, date TEXT, session_id TEXT, source TEXT, product_id TEXT, data TEXT NOT NULL, updated_at TEXT, dedup_key TEXT);
CREATE TABLE IF NOT EXISTS audit_log (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, seq INTEGER, actor TEXT, action TEXT, ref TEXT, at TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, product_id TEXT, rating INTEGER, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, score INTEGER, date TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS support_issues (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, status TEXT, category TEXT, customer_id TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS social_posts (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, platform TEXT, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, status TEXT, channel TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS purchases (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, vendor_id TEXT, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS vendors (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, name TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS shipments (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, order_id TEXT, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS staff (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, role_key TEXT, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS customer_notes (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, customer_id TEXT, date TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS message_templates (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, category TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS flows (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, trigger_name TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS waitlist (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, product_id TEXT, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS site_pages (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, slug TEXT, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS site_banners (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS backup_log (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, data TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS day_closes (id TEXT PRIMARY KEY, demo INTEGER DEFAULT 0, date TEXT, status TEXT, data TEXT NOT NULL, updated_at TEXT);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_ledger_product ON stock_ledger(product_id, size);
CREATE INDEX IF NOT EXISTS idx_events_type_date ON analytics_events(type, date);
CREATE INDEX IF NOT EXISTS idx_events_session ON analytics_events(session_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_dedup_key ON analytics_events(dedup_key);
CREATE INDEX IF NOT EXISTS idx_leads_source_status ON leads(source, status);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_audit_seq ON audit_log(seq);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS rate_limits (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, ip TEXT, at INTEGER);
CREATE INDEX IF NOT EXISTS idx_login_attempts_at_ip ON login_attempts(at, ip);
CREATE INDEX IF NOT EXISTS idx_login_attempts_email_at ON login_attempts(email, at);
CREATE INDEX IF NOT EXISTS idx_rate_limits_kind_ip_at ON rate_limits(kind, ip, at);
-- Retention sweep deletes by age only (scheduled cleanupRetention, 7d).
CREATE INDEX IF NOT EXISTS idx_rate_limits_at ON rate_limits(at);

CREATE TABLE IF NOT EXISTS cas_guard (x INTEGER CHECK(x=1));
CREATE TABLE IF NOT EXISTS snapshots (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, created_by TEXT, state_version INTEGER, bytes INTEGER, sha256 TEXT, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_snapshots_created ON snapshots(created_at);
CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_keys(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_status_channel ON orders(status, channel);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
