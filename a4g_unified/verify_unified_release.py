"""Validate A4G's single-origin product paths and graceful cutover decisions."""

import argparse
import io
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import time
from unittest import mock
from zipfile import ZipFile

from scripts import local_service as manager

ROOT = Path(__file__).resolve().parent


def verify():
    checks = []

    def check(label, ok):
        if not ok:
            raise AssertionError(label)
        checks.append(label)

    testroot = Path("/tmp/A4G verification")
    check(
        "only the actual A4G Python entry point is recognized",
        manager.recognized_command(
            f"/opt/bin/python3 {testroot}/run.py --port 53513", testroot
        )
        and not manager.recognized_command("python other.py run.py", testroot),
    )
    old = manager.Listener(200, 53513, Path("/test/old"), True)
    other = manager.Listener(300, 53513, Path("/test/other"), False)

    class Dummy:
        pid = 400

        def poll(self):
            return 0

    def lifecycle(found, action="start", existing=None, fail=False, portable=False):
        events = []

        def mark(name, result=None):
            def event(*args, **kwargs):
                events.append(name)
                return result

            return event

        with mock.patch.multiple(
            manager,
            require_network=mark("network"),
            listeners=lambda *_: found,
            health=lambda: existing or {},
            build_id=lambda *_: "tested-build",
            is_portable=lambda *_: portable,
            preflight=mark("preflight"),
            choose_runtime=mark("profile", testroot),
            stop_verified=mark("stop"),
            spawn=mark("spawn", Dummy()),
            wait_ready=lambda _, expected, *args: (
                events.append("ready") or (not fail or expected is None)
            ),
        ):
            try:
                manager.manage(testroot, {}, action, "auto", False)
            except manager.LaunchError:
                events.append("error")
        return events

    result = lifecycle([other])
    check("foreign port owner is preserved", result == ["network", "error"])
    with tempfile.TemporaryDirectory() as folder:
        copy = Path(folder)
        (copy / "data").mkdir()
        (copy / "data/bos_catalog_seed.json").write_text("{}")
        profile = copy / "migrated"
        profile.mkdir()
        db = sqlite3.connect(profile / "agent.sqlite3")
        try:
            db.execute("CREATE TABLE bos_catalog_meta (meta_key, value)")
            db.execute("INSERT INTO bos_catalog_meta VALUES ('seed_digest', 'engineering')")
            db.commit()
        finally:
            db.close()
        with mock.patch.object(manager, "choose_runtime", return_value=profile):
            try:
                manager.runtime_for_launch(copy, None, {})
            except manager.LaunchError:
                checks.append("migrated engineering catalogs cannot be replaced by demo seed")
            else:
                raise AssertionError("expected protection for migrated engineering catalog")
    check(
        "portable copy leaves another A4G installation running",
        lifecycle([old], portable=True) == ["network", "error"]
        and lifecycle([old], action="stop", portable=True) == ["error"],
    )
    result = lifecycle([old])
    check(
        "preflight and initial snapshot precede stopping the older service",
        result
        == ["network", "preflight", "profile", "stop", "profile", "spawn", "ready"],
    )
    current = {"service": manager.SERVICE, "status": "ok", "build": "tested-build"}
    result = lifecycle([old], existing=current)
    check(
        "starting a healthy matching instance twice does not spawn another",
        result == ["network"],
    )
    legacy = manager.Listener(250, 53524, testroot, True)
    result = lifecycle([old, legacy], existing=current)
    check(
        "reuse drains the identified second A4G instance", result == ["network", "stop"]
    )
    result = lifecycle([old], fail=True)
    check(
        "failed cutover attempts to restore the prior desktop service",
        result[-5:] == ["spawn", "ready", "spawn", "ready", "error"],
    )
    with (
        mock.patch.object(
            manager, "require_network", side_effect=manager.LaunchError("denied")
        ),
        mock.patch.object(manager, "stop_verified") as stops,
    ):
        try:
            manager.manage(testroot, {}, "start", "auto", False)
        except manager.LaunchError:
            pass
        check("permission failure occurs before any stop signal", not stops.called)

    import sys

    sys.path.insert(0, str(ROOT / "src/backend"))
    from fastapi.testclient import TestClient
    from app.main import app

    with TestClient(app, base_url="http://testserver") as c:
        live = c.get("/api/health")
        check(
            "health distinguishes the unified application",
            live.status_code == 200 and live.json()["service"] == manager.SERVICE,
        )
        check(
            "asset index and agent catalog are protected before login",
            all(
                c.get(p).status_code == 401
                for p in ("/api/workbench-assets", "/api/harness/catalog")
            ),
        )
        c.post(
            "/api/auth/login", json={"username": "demo", "password": "Agent2026!"}
        ).raise_for_status()
        for path in ("/", "/?view=assets", "/?view=harness", "/wave/"):
            r = c.get(path)
            r.raise_for_status()
            check(
                "page " + path + " loads on the same origin",
                r.url.host == "testserver" and "<html" in r.text.lower(),
            )
        shell = c.get("/").text
        assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', shell)
        check(
            "built HTML resolves its scripts and styles",
            len(assets) >= 2 and all(c.get(p).status_code == 200 for p in assets),
        )
        entries = c.get("/api/workbench-assets").json()["items"]
        ready = [i for i in entries if i["ready"]]
        check(
            "every available catalog entry opens on the same origin",
            len(ready) >= 8
            and all(
                e["url"].startswith("/")
                and not e["url"].startswith("//")
                and c.get(e["url"]).status_code == 200
                for e in ready
            ),
        )
        reply = c.post(
            "/api/harness/runs",
            json={
                "prompt": "生成 Word 和 PDF，标题为《交接纪要》，正文：本次验证同一端口交付文档。",
                "session_id": "unified-check",
                "mode": "demo",
            },
        )
        reply.raise_for_status()
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            job = c.get("/api/tasks/" + reply.json()["id"]).json()
            if job["status"] not in ("pending", "running"):
                break
            time.sleep(0.04)
        check(
            "authenticated composer completes document tool chain",
            job["status"] == "succeeded",
        )
        files = job["state"]["documents_by_format"]
        get = lambda key: c.get("/api/assets/" + files[key] + "/download")
        with ZipFile(io.BytesIO(get("docx").content)) as z:
            check(
                "downloaded Word contains the requested text",
                "同一端口" in z.read("word/document.xml").decode(),
            )
        check(
            "PDF original downloads through the same application",
            get("pdf").content.startswith(b"%PDF-"),
        )
        check(
            "conversation restores the two document cards",
            len(
                c.get("/api/sessions/unified-check/turns").json()["turns"][-1][
                    "artifacts"
                ]
            )
            == 2,
        )
        c.post("/api/auth/logout").raise_for_status()
        check(
            "logout revokes access to document originals", get("pdf").status_code == 401
        )
    return {
        "checks": checks,
        "count": len(checks),
        "ready_catalog_entries": len(ready),
        "scope": "Disposable accounts and ASGI requests; lifecycle decisions use controlled process doubles.",
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        os.environ.update(
            AGENT_RUNTIME_DIR=tmp,
            AGENT_API_KEY="",
            AGENT_VECTOR_BACKEND="memory",
            AGENT_OBJECT_BACKEND="local",
            AGENT_EMBEDDING_BACKEND="character",
        )
        for key in ("A4G_PUBLIC_ORIGIN", "A4G_DISABLE_DEMO"):
            os.environ.pop(key, None)
        result = verify()
    if args.json:
        args.json.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print(result["count"], "checks passed")
