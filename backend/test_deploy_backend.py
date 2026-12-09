#!/usr/bin/env python3
"""Local tests for deploy_backend.py schema migration (no network, no D1).

Simulates the D1 query API over an in-memory SQLite DB and runs the real
apply_schema() + real schema.sql statements against:
  1. an existing analytics_events table WITHOUT dedup_key (the live
     pre-migration shape that used to fail the deploy at
     CREATE UNIQUE INDEX idx_events_dedup_key),
  2. a fresh empty DB,
  3. a re-run over the already-migrated DB (idempotency).

Run: python3 -m unittest backend/test_deploy_backend.py
     (from vaanijyam-build/) or python3 backend/test_deploy_backend.py
"""
import sqlite3
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import deploy_backend  # noqa: E402

# analytics_events as it first shipped live: no dedup_key column.
OLD_ANALYTICS_EVENTS = (
    "CREATE TABLE analytics_events (id TEXT PRIMARY KEY, "
    "demo INTEGER DEFAULT 0, type TEXT, date TEXT, session_id TEXT, "
    "source TEXT, product_id TEXT, data TEXT NOT NULL, updated_at TEXT)"
)


class FakeD1:
    """Stand-in for deploy_backend.call: executes SQL on local SQLite and
    returns the D1 query API payload shape."""

    def __init__(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.statements = []

    def call(self, method, path, body=None, **kwargs):
        assert method == "POST" and path.endswith("/query"), (method, path)
        sql = body["sql"]
        self.statements.append(sql)
        cur = self.db.execute(sql)
        rows = [dict(r) for r in cur.fetchall()] if cur.description else []
        self.db.commit()
        return {"success": True,
                "result": [{"success": True, "results": rows}]}

    def columns(self, table):
        return [r[1] for r in
                self.db.execute(f"PRAGMA table_info({table})").fetchall()]

    def indexes(self, table):
        return [r[1] for r in
                self.db.execute(f"PRAGMA index_list({table})").fetchall()]


class DeployMigrationTest(unittest.TestCase):
    def setUp(self):
        self.fake = FakeD1()
        self._real_call = deploy_backend.call
        deploy_backend.call = self.fake.call
        self.statements = deploy_backend.load_schema_statements()

    def tearDown(self):
        deploy_backend.call = self._real_call

    def apply(self):
        deploy_backend.apply_schema("acct", "db", self.statements)

    def test_existing_table_without_dedup_key(self):
        self.fake.db.execute(OLD_ANALYTICS_EVENTS)
        self.fake.db.execute(
            "INSERT INTO analytics_events(id,data) VALUES('e1','{}')")
        self.fake.db.commit()
        self.assertNotIn("dedup_key", self.fake.columns("analytics_events"))

        self.apply()  # used to die at CREATE UNIQUE INDEX ... (dedup_key)

        self.assertIn("dedup_key", self.fake.columns("analytics_events"))
        self.assertIn("idx_events_dedup_key",
                      self.fake.indexes("analytics_events"))
        # Existing row preserved, new column NULL.
        row = self.fake.db.execute(
            "SELECT dedup_key FROM analytics_events WHERE id='e1'"
        ).fetchone()
        self.assertEqual(row[0], None)
        # Unique index is real: duplicate non-NULL dedup_key rejected,
        # multiple NULLs allowed.
        self.fake.db.execute(
            "INSERT INTO analytics_events(id,data,dedup_key) "
            "VALUES('e2','{}','s|view|1')")
        with self.assertRaises(sqlite3.IntegrityError):
            self.fake.db.execute(
                "INSERT INTO analytics_events(id,data,dedup_key) "
                "VALUES('e3','{}','s|view|1')")
        self.fake.db.execute(
            "INSERT INTO analytics_events(id,data) VALUES('e4','{}')")
        # ALTER ran exactly once, before the index statement.
        alters = [s for s in self.fake.statements
                  if s.startswith("ALTER TABLE analytics_events")]
        self.assertEqual(len(alters), 1)
        idx_pos = next(i for i, s in enumerate(self.fake.statements)
                       if "idx_events_dedup_key" in s
                       and s.lstrip().upper().startswith("CREATE"))
        self.assertLess(self.fake.statements.index(alters[0]), idx_pos)

    def test_fresh_db(self):
        self.apply()
        self.assertIn("dedup_key", self.fake.columns("analytics_events"))
        self.assertIn("idx_events_dedup_key",
                      self.fake.indexes("analytics_events"))
        # No ALTER needed: schema.sql created the table with the column.
        self.assertFalse([s for s in self.fake.statements
                          if s.startswith("ALTER TABLE")])

    def test_rerun_is_idempotent(self):
        self.fake.db.execute(OLD_ANALYTICS_EVENTS)
        self.fake.db.commit()
        self.apply()
        self.fake.statements.clear()
        self.apply()  # second deploy over migrated DB: no error, no ALTER
        self.assertFalse([s for s in self.fake.statements
                          if s.startswith("ALTER TABLE")])
        self.assertIn("dedup_key", self.fake.columns("analytics_events"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
