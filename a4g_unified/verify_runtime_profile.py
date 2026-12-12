"""Exercise local profile selection and migration with disposable SQLite databases."""

import hashlib
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from scripts.runtime_profile import SELECTION, choose_runtime


def create_database(runtime, username):
    runtime.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(runtime / "agent.sqlite3")) as db, db:
        db.executescript(
            """
            CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT UNIQUE, password TEXT, role TEXT);
            CREATE TABLE assets(id TEXT PRIMARY KEY, owner TEXT, name TEXT, kind TEXT,
                               content TEXT, metadata TEXT, created TEXT);
            CREATE TABLE messages(id TEXT PRIMARY KEY, owner TEXT, session_id TEXT, role TEXT,
                                  content TEXT, created TEXT);
            CREATE TABLE tasks(id TEXT PRIMARY KEY, owner TEXT, session_id TEXT, prompt TEXT,
                               mode TEXT, status TEXT, state TEXT, result TEXT, error TEXT,
                               created TEXT, updated TEXT);
            """
        )
        db.execute(
            "INSERT INTO users VALUES(?, ?, NULL, 'user')",
            ("owner-" + username, username),
        )


def append_message(runtime, username, content):
    with closing(sqlite3.connect(runtime / "agent.sqlite3")) as db, db:
        db.execute(
            "INSERT INTO messages VALUES(?,?,?,?,?,?)",
            (
                content,
                "owner-" + username,
                "session-1",
                "user",
                content,
                "2026-12-10T00:00:00Z",
            ),
        )


def messages(database):
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        return [
            row[0] for row in db.execute("SELECT content FROM messages ORDER BY rowid")
        ]


class RuntimeProfileTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.application = self.root / "new-app"
        self.application.mkdir()
        self.release_runtime = self.application / ".runtime"
        self.desktop = self.root / "old-app"
        self.old_runtime = self.desktop / ".runtime"
        self.username = "owner@example.invalid"

    def choose(self):
        return choose_runtime(self.application, self.desktop)

    def seed_desktop(self):
        create_database(self.old_runtime, self.username)
        append_message(self.old_runtime, self.username, "original message")

    def test_new_machine_uses_its_local_runtime(self):
        self.assertEqual(self.choose(), self.release_runtime)

    def test_existing_local_runtime_without_desktop_preserves_its_history(self):
        create_database(self.release_runtime, self.username)
        append_message(self.release_runtime, self.username, "local history")
        self.assertEqual(self.choose(), self.release_runtime)
        self.assertEqual(
            messages(self.release_runtime / "agent.sqlite3"), ["local history"]
        )

    def test_copy_preserves_identifiers_originals_and_checkpoints(self):
        self.seed_desktop()
        owner = "owner-" + self.username
        raw = b"synthetic user document"
        digest = hashlib.sha256(raw).hexdigest()
        key = f"{owner}/{digest}.txt"
        original = self.old_runtime / "originals" / key
        original.parent.mkdir(parents=True)
        original.write_bytes(raw)
        with closing(sqlite3.connect(self.old_runtime / "agent.sqlite3")) as db, db:
            db.execute(
                "INSERT INTO assets VALUES (?,?,?,?,?,?,?)",
                (
                    "asset-1",
                    owner,
                    "fixture.txt",
                    "attachment",
                    "",
                    json.dumps(
                        {
                            "original_key": key,
                            "original_sha256": digest,
                            "object_backend": "local",
                        }
                    ),
                    "",
                ),
            )
        checkpoints = "upstream-checkpoints.sqlite3"
        with closing(sqlite3.connect(self.old_runtime / checkpoints)) as db, db:
            db.execute("CREATE TABLE checkpoints(id TEXT PRIMARY KEY)")
            db.execute("INSERT INTO checkpoints VALUES ('checkpoint-1')")
        output = self.choose()
        self.assertEqual(output, self.release_runtime / "unified-profile")
        self.assertEqual(self.choose(), output)
        self.assertEqual(messages(output / "agent.sqlite3"), ["original message"])
        self.assertEqual((output / "originals" / key).read_bytes(), raw)
        self.assertEqual(original.read_bytes(), raw)
        with closing(sqlite3.connect(output / "agent.sqlite3")) as db:
            self.assertEqual(
                db.execute("SELECT owner FROM assets WHERE id='asset-1'").fetchone(),
                (owner,),
            )
            self.assertEqual(db.execute("PRAGMA quick_check").fetchone(), ("ok",))
        with closing(sqlite3.connect(output / checkpoints)) as db:
            self.assertEqual(
                db.execute("SELECT id FROM checkpoints").fetchall(), [("checkpoint-1",)]
            )

    def test_wal_commits_are_included(self):
        self.seed_desktop()
        with closing(sqlite3.connect(self.old_runtime / "agent.sqlite3")) as writer:
            writer.execute("PRAGMA journal_mode=WAL")
            writer.execute("PRAGMA wal_autocheckpoint=0")
            with writer:
                writer.execute(
                    "INSERT INTO messages VALUES(?,?,?,?,?,?)",
                    (
                        "wal-only",
                        "owner-" + self.username,
                        "session-1",
                        "user",
                        "committed WAL message",
                        "",
                    ),
                )
            self.assertGreater(
                (self.old_runtime / "agent.sqlite3-wal").stat().st_size, 0
            )
            output = self.choose()
            self.assertIn("committed WAL message", messages(output / "agent.sqlite3"))

    def test_old_profile_only_changes_refresh_the_snapshot(self):
        self.seed_desktop()
        self.choose()
        append_message(self.old_runtime, self.username, "new source row")
        refreshed = self.choose()
        self.assertEqual(self.choose(), refreshed)
        self.assertEqual(
            messages(refreshed / "agent.sqlite3"),
            ["original message", "new source row"],
        )

    def test_file_only_updates_do_not_leave_results_stale(self):
        self.seed_desktop()
        self.choose()
        artifact = Path("unified-artifacts") / "example" / "result.csv"
        source = self.old_runtime / artifact
        source.parent.mkdir(parents=True)
        source.write_bytes(b"metric,value\ncoverage,3\n")
        refreshed = self.choose()
        self.assertEqual((refreshed / artifact).read_bytes(), source.read_bytes())
        self.assertEqual(self.choose(), refreshed)

    def test_local_changes_survive_repeat_starts_and_missing_desktop(self):
        self.seed_desktop()
        output = self.choose()
        append_message(output, self.username, "new local row")
        self.assertEqual(self.choose(), output)
        self.desktop.rename(self.root / "old-app-offline")
        self.assertEqual(self.choose(), output)
        self.assertEqual(
            messages(output / "agent.sqlite3"), ["original message", "new local row"]
        )

    def test_divergent_profiles_preserve_both_histories_and_candidate(self):
        self.seed_desktop()
        output = self.choose()
        append_message(output, self.username, "new local row")
        append_message(self.old_runtime, self.username, "new source row")
        with self.assertRaises(RuntimeError):
            self.choose()
        self.assertEqual(
            messages(output / "agent.sqlite3"), ["original message", "new local row"]
        )
        self.assertEqual(
            messages(self.old_runtime / "agent.sqlite3"),
            ["original message", "new source row"],
        )
        databases = self.release_runtime.rglob("agent.sqlite3")
        self.assertTrue(
            any(
                messages(p) == ["original message", "new source row"] for p in databases
            )
        )

    def test_post_migration_write_to_old_release_keeps_both_profiles(self):
        self.seed_desktop()
        active = self.choose()
        append_message(active, self.username, "workbench history")
        later = "separate@example.invalid"
        create_database(self.release_runtime, later)
        append_message(self.release_runtime, later, "late release history")
        with self.assertRaises(RuntimeError):
            self.choose()
        self.assertEqual(
            messages(self.release_runtime / "agent.sqlite3"), ["late release history"]
        )
        self.assertEqual(
            messages(active / "agent.sqlite3"),
            ["original message", "workbench history"],
        )
        self.assertEqual(
            messages(self.old_runtime / "agent.sqlite3"), ["original message"]
        )

    def test_missing_or_corrupt_original_cannot_become_the_active_profile(self):
        self.seed_desktop()
        owner = "owner-" + self.username
        digest = hashlib.sha256(b"original").hexdigest()
        key = f"{owner}/{digest}.txt"
        path = self.old_runtime / "originals" / key
        metadata = json.dumps(
            {"object_backend": "local", "original_key": key, "original_sha256": digest}
        )
        with closing(sqlite3.connect(self.old_runtime / "agent.sqlite3")) as db, db:
            db.execute(
                "INSERT INTO assets VALUES(?,?,?,?,?,?,?)",
                ("asset-1", owner, "fixture.txt", "attachment", "", metadata, ""),
            )
        for scenario in ("missing", "corrupt"):
            with self.subTest(scenario=scenario):
                if scenario == "corrupt":
                    path.parent.mkdir(parents=True)
                    path.write_bytes(b"changed")
                with self.assertRaises(RuntimeError):
                    self.choose()
                self.assertFalse((self.release_runtime / SELECTION).exists())
                self.assertEqual(
                    messages(self.old_runtime / "agent.sqlite3"), ["original message"]
                )

    def test_first_migration_keeps_two_existing_real_accounts_separate(self):
        self.seed_desktop()
        create_database(self.release_runtime, "independent@example.invalid")
        append_message(
            self.release_runtime, "independent@example.invalid", "independent history"
        )
        with self.assertRaises(RuntimeError):
            self.choose()
        self.assertEqual(
            messages(self.release_runtime / "agent.sqlite3"), ["independent history"]
        )
        self.assertEqual(
            messages(self.old_runtime / "agent.sqlite3"), ["original message"]
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
