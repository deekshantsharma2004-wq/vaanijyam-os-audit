#!/usr/bin/env python3
"""Deploy the Vaanijyam backend (D1 + Worker) to Cloudflare, in one bunch.

Steps (idempotent, re-runnable, no upload retry loops):
  1. Resolve account id via the custom.cloudflare surrogate credential.
  2. Ensure D1 database "vaanijyam-db" exists; capture its database id.
  3. Apply backend/schema.sql via the D1 query API (idempotent DDL only:
     CREATE TABLE/INDEX IF NOT EXISTS). Before the schema statements, run
     COLUMN_MIGRATIONS: for each (table, column) added after a table first
     shipped, PRAGMA table_info(<table>) is checked and the column is
     ALTERed in if the existing table lacks it. Without this, CREATE TABLE
     IF NOT EXISTS is a no-op on the live table and a later CREATE INDEX
     on the new column (analytics_events.dedup_key) fails the deploy.
     On a fresh DB the table does not exist yet, the check is a no-op, and
     schema.sql creates the table with the column included.
  4. Build the Worker bundle: backend/worker.js with the marker
     /*__CORE_JS__*/ replaced by ../copy/admin/core.js (if present).
  5. Upload Worker "vaanijyam-api" (PUT multipart, D1 binding "DB"),
     preserving existing plain-text vars (e.g. TURNSTILE_SITE_KEY) and
     secret bindings (keep_bindings: secret_text, e.g.
     TURNSTILE_SECRET_KEY) so a redeploy never disconnects Turnstile,
     then enable its workers.dev route.
  6. Set the cron trigger (PUT .../schedules): hourly, driving the
     worker scheduled() handler — COD-reservation expiry every run and
     a snapshot when the newest is >24h old (daily snapshots). Without
     this step scheduled() never fires. Verified by reading schedules
     back; deploy fails loudly if the trigger is not present.
  7. Verify GET https://vaanijyam-api.vaanijyam.workers.dev/api/health
     (a few attempts while the route propagates; this is verification,
     not an upload retry).

Credential: custom.cloudflare surrogate only — the token is never read,
printed, or stored by this script. Run with the project venv:
  ~/workspace/.venv-cf/bin/python deploy_backend.py [--dry-run]

--dry-run prints the plan and input-file status; it makes no network
calls and no writes.
"""
import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request  # noqa: E402

API = "https://api.cloudflare.com/client/v4"
BACKEND_DIR = Path(__file__).resolve().parent
WORKER_JS = BACKEND_DIR / "worker.js"
SCHEMA_SQL = BACKEND_DIR / "schema.sql"
CORE_JS = BACKEND_DIR.parent / "copy" / "admin" / "core.js"
CORE_MARKER = "/*__CORE_JS__*/"

DB_NAME = "vaanijyam-db"
WORKER_NAME = "vaanijyam-api"
WORKER_URL = "https://vaanijyam-api.vaanijyam.workers.dev"
HEALTH_URL = WORKER_URL + "/api/health"
COMPATIBILITY_DATE = "2025-01-01"
# Hourly: scheduled() expires unverified COD reservations each run and
# snapshots only when the newest snapshot is >24h old (daily snapshot).
CRON_EXPRESSIONS = ["0 * * * *"]
# Columns added to a table after that table first shipped live. schema.sql
# carries them in CREATE TABLE (fresh DBs), but CREATE TABLE IF NOT EXISTS
# never adds them to an existing table, so the deploy adds them first
# (see ensure_column_migrations). (table, column, type) — hardcoded only,
# never user input. Add future post-launch columns here AND in schema.sql.
COLUMN_MIGRATIONS = [
    ("analytics_events", "dedup_key", "TEXT"),
]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused")


OPENER = urllib.request.build_opener(NoRedirect())


def fail(message):
    print(f"ERROR: {message}", file=sys.stderr)
    raise SystemExit(1)


def call(method, path, body=None, raw=None, ctype=None, not_found_ok=False):
    """One Cloudflare API call via surrogate auth. No retries.

    On any failure, prints the API error body (never credentials) and
    exits non-zero.
    """
    data = raw
    headers = {}
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    if ctype:
        headers["Content-Type"] = ctype
    req = urllib.request.Request(API + path, data=data, headers=headers,
                                 method=method)
    add_surrogate_to_request(req, "custom.cloudflare",
                             allowed_hosts=["api.cloudflare.com"])
    try:
        with OPENER.open(req, timeout=120) as resp:
            payload = json.loads(resp.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        txt = e.read().decode(errors="replace")
        if not_found_ok and e.code == 404:
            return None
        fail(f"HTTP {e.code} {method} {path}: {txt[:2000]}")
    except urllib.error.URLError as e:
        fail(f"network error {method} {path}: {e.reason}")
    if payload.get("success") is False:
        fail(f"API error {method} {path}: "
             f"{json.dumps(payload.get('errors') or payload)[:2000]}")
    return payload


def split_sql_statements(sql):
    """Split SQL on top-level semicolons.

    Respects single-quoted strings ('' escape), double-quoted and
    backtick-quoted identifiers, and -- / /* */ comments, so a semicolon
    inside any of those does not split a statement.
    """
    statements = []
    buf = []
    i, n = 0, len(sql)
    while i < n:
        ch = sql[i]
        nxt = sql[i + 1] if i + 1 < n else ""
        if ch == "-" and nxt == "-":  # line comment
            end = sql.find("\n", i)
            end = n if end == -1 else end
            buf.append(sql[i:end])
            i = end
        elif ch == "/" and nxt == "*":  # block comment
            end = sql.find("*/", i + 2)
            end = n if end == -1 else end + 2
            buf.append(sql[i:end])
            i = end
        elif ch in ("'", '"', "`"):  # quoted string / identifier
            j = i + 1
            while j < n:
                if sql[j] == ch:
                    if ch == "'" and j + 1 < n and sql[j + 1] == "'":
                        j += 2  # escaped '' inside a string
                        continue
                    j += 1
                    break
                j += 1
            buf.append(sql[i:j])
            i = j
        elif ch == ";":
            stmt = "".join(buf).strip()
            if stmt:
                statements.append(stmt)
            buf = []
            i += 1
        else:
            buf.append(ch)
            i += 1
    tail = "".join(buf).strip()
    if tail:
        statements.append(tail)
    # Drop comment-only fragments.
    return [s for s in statements
            if any(not line.strip().startswith("--")
                   for line in s.splitlines() if line.strip())]


def build_bundle():
    """Return (bundle_text, marker_count). Fails if inputs are missing."""
    if not WORKER_JS.is_file():
        fail(f"missing {WORKER_JS} (integrator writes worker.js)")
    source = WORKER_JS.read_text(encoding="utf-8")
    count = source.count(CORE_MARKER)
    if count:
        if not CORE_JS.is_file():
            fail(f"worker.js contains {CORE_MARKER} but {CORE_JS} is missing")
        core = CORE_JS.read_text(encoding="utf-8")
        source = source.replace(CORE_MARKER, core)
    if not source.strip():
        fail("worker bundle is empty")
    return source, count


def load_schema_statements():
    if not SCHEMA_SQL.is_file():
        fail(f"missing {SCHEMA_SQL} (integrator writes schema.sql)")
    statements = split_sql_statements(SCHEMA_SQL.read_text(encoding="utf-8"))
    if not statements:
        fail("schema.sql contains no statements")
    for stmt in statements:
        body = stmt
        while True:  # strip leading comments before checking the verb
            body = body.lstrip()
            if body.startswith("--"):
                body = body.split("\n", 1)[-1] if "\n" in body else ""
            elif body.startswith("/*") and "*/" in body:
                body = body.split("*/", 1)[1]
            else:
                break
        head = " ".join(body.split()[:6]).upper()
        if not (head.startswith("CREATE TABLE IF NOT EXISTS")
                or head.startswith("CREATE INDEX IF NOT EXISTS")
                or head.startswith("CREATE UNIQUE INDEX IF NOT EXISTS")):
            print(f"WARNING: non-idempotent-looking statement: {head} ...")
    return statements


def ensure_database(account_id):
    listing = call("GET", f"/accounts/{account_id}/d1/database?per_page=100")
    for db in listing.get("result") or []:
        if db.get("name") == DB_NAME:
            db_id = db.get("uuid") or db.get("id") or db.get("database_id")
            print(f"D1 database exists: {DB_NAME} ({db_id})")
            return db_id
    created = call("POST", f"/accounts/{account_id}/d1/database",
                   {"name": DB_NAME})
    result = created.get("result") or {}
    db_id = result.get("uuid") or result.get("id") or result.get("database_id")
    if not db_id:
        fail(f"D1 create returned no database id: {json.dumps(created)[:1000]}")
    print(f"D1 database created: {DB_NAME} ({db_id})")
    return db_id


def d1_query(account_id, db_id, sql):
    """Run one SQL statement via the D1 query API; return result rows."""
    resp = call("POST",
                f"/accounts/{account_id}/d1/database/{db_id}/query",
                {"sql": sql})
    rows = []
    for part in resp.get("result") or []:
        if isinstance(part, dict) and part.get("success") is False:
            fail(f"D1 query failed: {sql[:200]} :: "
                 f"{json.dumps(part)[:1000]}")
        if isinstance(part, dict):
            rows.extend(part.get("results") or [])
    return rows


def ensure_column_migrations(account_id, db_id):
    """Add post-launch columns to existing tables, before schema.sql runs.

    Idempotent: a missing table (fresh DB — schema.sql creates it with the
    column) and an already-present column are both no-ops. A newly added
    column is all-NULL, so the unique index schema.sql creates on it
    (idx_events_dedup_key) cannot conflict with existing rows.
    """
    for table, column, col_type in COLUMN_MIGRATIONS:
        if not all(re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", ident)
                   for ident in (table, column, col_type)):
            fail(f"bad COLUMN_MIGRATIONS entry: {(table, column, col_type)}")
        rows = d1_query(account_id, db_id, f"PRAGMA table_info({table})")
        if not rows:
            print(f"migration: {table} does not exist yet; schema.sql "
                  f"creates it with {column}")
            continue
        if column in {row.get("name") for row in rows}:
            print(f"migration: {table}.{column} already present")
            continue
        d1_query(account_id, db_id,
                 f"ALTER TABLE {table} ADD COLUMN {column} {col_type}")
        print(f"migration: added {table}.{column} {col_type} "
              "(existing table predates the column)")


def apply_schema(account_id, db_id, statements):
    # Column migrations first: schema.sql indexes dedup_key, which an
    # existing analytics_events table does not have until this runs.
    ensure_column_migrations(account_id, db_id)
    for idx, stmt in enumerate(statements, 1):
        try:
            d1_query(account_id, db_id, stmt)
        except SystemExit:
            print(f"schema statement {idx}/{len(statements)} failed",
                  file=sys.stderr)
            raise
    print(f"schema applied: {len(statements)} statement(s)")


def existing_plain_text_bindings(account_id):
    """Plain-text vars already on the worker (e.g. TURNSTILE_SITE_KEY).

    A script PUT replaces bindings, so carry them over explicitly.
    First deploy (no script yet) returns []. Secrets are NOT read here;
    they are preserved server-side via keep_bindings below.
    """
    resp = call("GET",
                f"/accounts/{account_id}/workers/scripts/{WORKER_NAME}/settings",
                not_found_ok=True)
    if resp is None:
        print("no existing worker settings (first deploy); "
              "no plain-text vars to preserve")
        return []
    bindings = (resp.get("result") or {}).get("bindings") or []
    kept = [{"type": "plain_text", "name": b["name"], "text": b.get("text", "")}
            for b in bindings if b.get("type") == "plain_text" and b.get("name")]
    if kept:
        print("preserving plain-text vars: "
              + ", ".join(b["name"] for b in kept))
    return kept


def upload_worker(account_id, db_id, bundle):
    metadata = {
        "main_module": "worker.js",
        "compatibility_date": COMPATIBILITY_DATE,
        "bindings": [{"type": "d1", "name": "DB", "id": db_id}]
        + existing_plain_text_bindings(account_id),
        # Never wipe Worker secrets (TURNSTILE_SECRET_KEY) on redeploy.
        "keep_bindings": ["secret_text"],
    }
    boundary = "----vaanijyam" + uuid.uuid4().hex
    parts = [
        (f"--{boundary}\r\n"
         'Content-Disposition: form-data; name="metadata"\r\n'
         "Content-Type: application/json\r\n\r\n"
         f"{json.dumps(metadata)}\r\n").encode(),
        (f"--{boundary}\r\n"
         'Content-Disposition: form-data; name="worker.js"; '
         'filename="worker.js"\r\n'
         "Content-Type: application/javascript+module\r\n\r\n").encode(),
        bundle.encode("utf-8"),
        f"\r\n--{boundary}--\r\n".encode(),
    ]
    resp = call("PUT", f"/accounts/{account_id}/workers/scripts/{WORKER_NAME}",
                raw=b"".join(parts),
                ctype=f"multipart/form-data; boundary={boundary}")
    print(f"worker uploaded: {WORKER_NAME} "
          f"({len(bundle.encode('utf-8'))} bytes, success={resp.get('success')})")
    call("POST",
         f"/accounts/{account_id}/workers/scripts/{WORKER_NAME}/subdomain",
         {"enabled": True})
    print("workers.dev route enabled")


def ensure_cron_triggers(account_id):
    """Set + read back the cron trigger(s) for scheduled().

    PUT .../schedules replaces the full schedule list. If this fails the
    deploy must fail loudly: without a trigger, daily snapshots and the
    scheduled COD sweep silently never run.
    """
    call("PUT",
         f"/accounts/{account_id}/workers/scripts/{WORKER_NAME}/schedules",
         [{"cron": expr} for expr in CRON_EXPRESSIONS])
    resp = call("GET",
                f"/accounts/{account_id}/workers/scripts/{WORKER_NAME}/schedules")
    schedules = resp.get("result") or []
    if isinstance(schedules, dict):
        schedules = schedules.get("schedules") or []
    present = {s.get("cron") for s in schedules if isinstance(s, dict)}
    missing = [e for e in CRON_EXPRESSIONS if e not in present]
    if missing:
        fail(f"cron trigger(s) {missing} not present after PUT; "
             f"schedules read back: {json.dumps(schedules)[:1000]}")
    print(f"cron trigger(s) verified: {sorted(present)} "
          "(hourly scheduled(): COD expiry + daily snapshot)")


def verify_health():
    """Poll /api/health up to 6 times while the route propagates."""
    last = "no attempt made"
    for attempt in range(1, 7):
        try:
            req = urllib.request.Request(HEALTH_URL, method="GET", headers={"User-Agent": "Mozilla/5.0 (vaanijyam-deploy health check)"})
            with OPENER.open(req, timeout=30) as resp:
                payload = json.loads(resp.read().decode() or "{}")
            if payload.get("ok") is True and payload.get("db") is True:
                print(f"health OK (attempt {attempt}): {json.dumps(payload)}")
                return payload
            last = f"unexpected health payload: {json.dumps(payload)[:500]}"
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}: {e.read().decode(errors='replace')[:500]}"
        except (urllib.error.URLError, ValueError, ConnectionError, OSError) as e:
            last = str(e)
        print(f"health attempt {attempt}/6 not ready: {last}")
        if attempt < 6:
            time.sleep(5)
    fail(f"health check failed after 6 attempts: {last}")


def dry_run():
    print("DRY RUN — plan only, no network calls, no writes")
    print(f" 1. GET {API}/accounts (surrogate) -> account id")
    print(f" 2. Ensure D1 database {DB_NAME!r} "
          f"(GET list, POST create if absent)")
    print(f" 3. Column migrations {COLUMN_MIGRATIONS} (PRAGMA table_info "
          "check, ALTER TABLE ADD COLUMN if an existing table lacks it), "
          f"then apply {SCHEMA_SQL} via D1 query API, statement by statement")
    print(f" 4. Bundle {WORKER_JS}, replacing {CORE_MARKER} with {CORE_JS}")
    print(f" 5. PUT {API}/accounts/{{id}}/workers/scripts/{WORKER_NAME} "
          f"(multipart, D1 binding DB, compatibility {COMPATIBILITY_DATE}, "
          "existing plain-text vars preserved, keep_bindings secret_text)")
    print(f" 6. POST .../workers/scripts/{WORKER_NAME}/subdomain "
          f'{{"enabled": true}}')
    print(f" 7. PUT+GET .../workers/scripts/{WORKER_NAME}/schedules "
          f"{CRON_EXPRESSIONS} (cron trigger for scheduled(): hourly COD "
          "expiry + daily snapshot; deploy fails if not read back)")
    print(f" 8. Verify GET {HEALTH_URL} (max 6 attempts)")
    for label, path in (("worker.js", WORKER_JS), ("schema.sql", SCHEMA_SQL),
                        ("core.js", CORE_JS)):
        if path.is_file():
            print(f" input {label}: present, {path.stat().st_size} bytes ({path})")
        else:
            print(f" input {label}: MISSING ({path}) — required for a real run")
    if WORKER_JS.is_file():
        count = WORKER_JS.read_text(encoding="utf-8").count(CORE_MARKER)
        print(f" core marker occurrences in worker.js: {count}")
        if count and CORE_JS.is_file():
            bundle, _ = build_bundle()
            print(f" bundle would be {len(bundle.encode('utf-8'))} bytes")
    if SCHEMA_SQL.is_file():
        print(f" schema statements: {len(load_schema_statements())}")
    print(f" worker URL: {WORKER_URL}")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true",
                        help="print the plan; no network calls, no writes")
    args = parser.parse_args()
    if args.dry_run:
        return dry_run()

    # Preflight local inputs before any remote write.
    statements = load_schema_statements()
    bundle, marker_count = build_bundle()
    print(f"bundle ready: {len(bundle.encode('utf-8'))} bytes "
          f"(core marker replaced x{marker_count})")

    accounts = call("GET", "/accounts")
    results = accounts.get("result") or []
    if not results:
        fail("no accounts visible to the surrogate credential")
    account_id = results[0]["id"]
    print(f"account: {results[0].get('name')} ({account_id})")

    db_id = ensure_database(account_id)
    apply_schema(account_id, db_id, statements)
    upload_worker(account_id, db_id, bundle)
    ensure_cron_triggers(account_id)
    verify_health()

    print(f"database_id: {db_id}")
    print(f"worker URL: {WORKER_URL}")
    print("deploy complete")
    return 0


if __name__ == "__main__":
    sys.exit(main())
