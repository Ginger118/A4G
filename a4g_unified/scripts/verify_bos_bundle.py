"""Verify the installed BOS interface without a listener or network dependency."""
import argparse
import asyncio
import hashlib
from html.parser import HTMLParser
import json
import os
import re
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
ROUTES = (
    "/api/bos/space",
    "/api/bos/sections",
    "/api/bos/section-trials",
    "/api/bos/wave-catalogs/system-catalog",
    "/api/bos/wave-catalogs/modeling-catalog",
)


class WavePage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.assets = []

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "script" and values.get("src"):
            self.assets.append(values["src"])
        if tag == "link" and values.get("rel") == "stylesheet":
            self.assets.append(values["href"])


def verify_chat_catalog(owner, mode, private, temporary):
    from app.main import harness_registry

    tool = harness_registry.get("query_records")
    context = SimpleNamespace(owner=owner, task_id="verification", state={})
    arguments = tool.input_model(query="列出全部两级业务目录及业务子项")
    def query():
        return asyncio.run(tool.execute(arguments, context))

    path = private / "section_business.json" if mode == "local" else ROOT / "data/section_business.json"
    raw = path.read_bytes()
    categories = json.loads(raw)["categories"]
    answer = query()
    assert answer["count"] == len(categories)
    assert answer["revision"] == hashlib.sha256(raw).hexdigest()[:12]
    assert all(category["label"] in answer["answer"] for category in categories)
    expected_source = "本机 BOS 目录/section_business.json" if mode == "local" else "data/section_business.json"
    assert answer["source"] == expected_source

    copy = Path(temporary) / "business-fixture"
    copy.mkdir()
    with patch.dict(os.environ, A4G_BOS_PRIVATE_DIR=str(copy)):
        for label in ("教学分类甲", "教学分类乙"):
            sample = {"categories": [{"code": "DEMO", "label": label, "sub": ["教学子项"]}]}
            (copy / "section_business.json").write_text(json.dumps(sample, ensure_ascii=False))
            refreshed = query()
            assert refreshed["count"] == 1 and label in refreshed["answer"]
    return {"source_matches_profile": True, "revision_matches_file": True,
            "categories": len(categories), "subcategories": sum(len(row["sub"]) for row in categories),
            "updated_catalog_visible_on_next_query": True}


def verify_profile(mode, private):
    from fastapi.testclient import TestClient

    with TemporaryDirectory(prefix="a4g-bos-") as temp:
        os.environ.update(AGENT_RUNTIME_DIR=temp, AGENT_API_KEY="", AGENT_VECTOR_BACKEND="memory",
                          AGENT_OBJECT_BACKEND="local", AGENT_EMBEDDING_BACKEND="character",
                          A4G_BOS_PRIVATE_DIR=str(private) if mode == "local" else "",
                          A4G_PUBLIC_ORIGIN="", A4G_DISABLE_DEMO="0")
        sys.path.insert(0, str(ROOT / "src/backend"))
        from app.main import app

        with TestClient(app) as client:
            for endpoint in ROUTES:
                assert client.get(endpoint).status_code == 401, endpoint
            assert client.post("/api/bos/section-trials/run", json={}).status_code == 401
            response = client.get("/wave/")
            response.raise_for_status()
            page = WavePage()
            page.feed(response.text)
            for url in page.assets:
                parts = urlsplit(url)
                assert not parts.scheme and not parts.netloc and not parts.path.startswith("/")
                result = client.get("/wave/" + url)
                result.raise_for_status()
                assert "text/html" not in result.headers["content-type"], url
                if parts.path.endswith(".js"):
                    subprocess.run(["node", "--check", str(ROOT / "wave" / parts.path)], check=True)
            static = client.get("/wave/modeling-catalog.json").json()
            assert static["dataMode"] == "demo"
            client.post("/api/auth/login", json={"username": "demo", "password": "Agent2026!"}).raise_for_status()
            chat = verify_chat_catalog(client.get("/api/auth/me").json()["id"], mode, private, temp)
            responses = [client.get(endpoint) for endpoint in ROUTES]
            for response in responses:
                response.raise_for_status()
            for response in responses[1:]:
                assert "no-store" in response.headers["cache-control"]
            space, section, study, system, model = [res.json() for res in responses]
            assert study["dataMode"] == mode
            assert hashlib.sha256(responses[1].content).hexdigest() == study["digest"]
            assert client.get("/api/bos/wave-catalogs/unknown").status_code == 404
            counts = {}
            for task in study["tasks"]:
                trial = client.post("/api/bos/section-trials/run", json={"task": task})
                trial.raise_for_status()
                result = trial.json()
                assert result["digest"] == study["digest"] and result["events"], task
                assert result["status"] == ("missing" if task == "limit_ratio" else "complete"), task
                counts[task] = result["status"]
                if mode == "demo" and task == "residual":
                    assert result["result"]["value"] == 50 and result["result"]["period"] == 24
            invalid = client.post("/api/bos/section-trials/run", json={"start": study["periods"] + 1})
            assert invalid.status_code == 422
            missing = client.post("/api/bos/section-trials/run", json={"condition": "wind_off"}).json()
            assert missing["status"] == "missing" and missing["result"] is None
            retry = client.post("/api/bos/section-trials/run", json={"condition": "batch_off"}).json()
            assert retry["status"] == "complete" and len(retry["events"]) >= 4

            # Run the actual renderer's graph construction, checking every edge endpoint.
            node_script = """
                const fs=require('fs'), vm=require('vm');
                const data=JSON.parse(fs.readFileSync(0,'utf8'));
                const ctx=vm.createContext(data);
                for(const file of ['system-graph.js','layer-model.js']){
                    vm.runInContext(fs.readFileSync('wave/'+file,'utf8'),ctx);
                }
                const atlas=ctx.buildAtlas(ctx.space,ctx.catalog);
                for(const e of atlas.edges){
                    if(!atlas.nodes.has(e.from)||!atlas.nodes.has(e.to))throw Error('missing endpoint');
                }
                process.stdout.write(JSON.stringify({nodes:atlas.nodes.size,edges:atlas.edges.length,sites:atlas.sites.length}));
            """
            node = subprocess.run(["node", "-e", node_script], cwd=ROOT, check=True, capture_output=True,
                                  text=True, input=json.dumps({"space": space, "catalog": {**system, **model}}))
            graph = json.loads(node.stdout)
            assert min(graph.values()) > 0
            if mode == "local":
                assert study["summary"]["holdout"] and study["review"]
                assert responses[3].content == (private / "system-catalog.json").read_bytes()
            else:
                assert "summary" not in study and model == static
            return dict(authorized=True, unauthorized_denials=6, static_dependencies=len(page.assets), chat_business_catalog=chat,
                        field_definitions=len(space["fields"]), device_models=len(space["devices"]),
                        rpc_declarations=len(model["protocolRows"]), graph=graph,
                        source_workbooks=len(section["sources"]) if mode == "local" else 0,
                        tables=len(section["tables"]), table_entity_records=sum(len(t["records"]) for t in section["tables"]),
                        export_rows=sum(len(row.get("series", [None])) for t in section["tables"] for row in t["records"]),
                        periods=study["periods"], study_digest_matches=True,
                        live_tasks=counts, missing_field=True, batch_recovery=True, invalid_window_denied=True)


def workbook_verification(args):
    result = subprocess.run([args.workbook_python, str(ROOT / "scripts/verify_sections.py"),
                             str(args.workbooks), str(args.domain), str(args.private / "sections.json")],
                            check=True, capture_output=True, text=True)
    match = re.fullmatch(r"(\d+) sheets, (\d+) exported rows, (\d+) time slots, (\d+) independently checked cells\.", result.stdout.strip())
    if not match:
        raise ValueError("Unrecognized workbook verification report")
    return dict(zip(("sheets", "exported_rows", "time_slots", "independently_checked_cells"), map(int, match.groups())))


def repeat_study(private):
    with TemporaryDirectory(prefix="a4g-study-verify-") as temp:
        folder = Path(temp)
        output = folder / "study.json"
        subprocess.run([sys.executable, str(ROOT / "scripts/run_section_study.py"), "--summary", str(output),
                        "--evidence", str(folder)], env={**os.environ, "A4G_BOS_PRIVATE_DIR": str(private)},
                       stdout=subprocess.DEVNULL, check=True)
        actual = json.loads(output.read_bytes())
        reference = json.loads((private / "section-study.json").read_bytes())
        assert actual == reference, "Recomputed study differs from the installed report"
        return {"same_as_installed": True, "examples": len(actual["examples"]), "best_policy": actual["selected"]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--private", type=Path,
                        default=Path(os.environ.get("A4G_BOS_PRIVATE_DIR") or ROOT / "data/private"))
    parser.add_argument("--workbooks", type=Path, help="Optional source XLSX directory")
    parser.add_argument("--domain", type=Path, help="Matching Domain ZIP for source validation")
    parser.add_argument("--workbook-python", default=sys.executable, help="Python environment containing openpyxl")
    parser.add_argument("--repeat-study", action="store_true", help="Recompute and compare the complete local study")
    parser.add_argument("--profile", choices=("demo", "local"), help=argparse.SUPPRESS)
    args = parser.parse_args()
    if bool(args.workbooks) != bool(args.domain):
        parser.error("--workbooks and --domain must be supplied together")
    args.private = args.private.resolve()
    if args.profile:
        print(json.dumps(verify_profile(args.profile, args.private), ensure_ascii=False))
        return
    report = {"method": "FastAPI TestClient + Node graph evaluation", "profiles": {}}
    profiles = ["demo", "local"] if (args.private / "sections.json").is_file() else ["demo"]
    for mode in profiles:
        child = subprocess.run([sys.executable, __file__, "--profile", mode, "--private", str(args.private.resolve())],
                               capture_output=True, text=True)
        if child.returncode:
            raise SystemExit(child.stderr)
        report["profiles"][mode] = json.loads(child.stdout)
    if args.workbooks:
        report["source_verification"] = workbook_verification(args)
    if args.repeat_study:
        report["study_recomputation"] = repeat_study(args.private)
    result = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(result)
    print(result, end="")


if __name__ == "__main__":
    main()
