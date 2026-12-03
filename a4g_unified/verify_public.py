"""Verify the sample workbench end to end in a disposable local database."""
from html.parser import HTMLParser
from io import BytesIO
import math
import os
from pathlib import Path
import sys
import tempfile
from urllib.parse import parse_qs, urljoin, urlsplit

from fastapi.testclient import TestClient
from PIL import Image
import pymupdf

from verify_local_demo import check as check_local_demo

ROOT = Path(__file__).resolve().parent
DICTIONARIES = ("bos_domain_dictionary", "bos_action_dictionary", "bos_protocol_atlas")


class WaveAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.files = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "script" and attributes.get("src"):
            self.files.append((attributes["src"], "javascript"))
        if tag == "link" and "stylesheet" in (attributes.get("rel") or "").split() and attributes.get("href"):
            self.files.append((attributes["href"], "text/css"))


def verify_wave_assets(get):
    assets = WaveAssets()
    assets.feed(get("/wave/").text)
    types = {kind for _, kind in assets.files}
    assert types == {"javascript", "text/css"}, "三维页面应加载脚本和样式"
    for href, kind in assets.files:
        target = urlsplit(urljoin("/wave/", href))
        assert not target.scheme and not target.netloc and target.path.startswith("/wave/"), href
        response = get(target.geturl())
        assert response.content and kind in response.headers["content-type"].lower(), href


def verify_marked_inputs():
    from app.optimization import resolve_references

    rows = [
        {"adapter_input": key, "layer": layer, "table": "sample", "field": field,
         "source": "example.json", "pointer": f"/{field}"}
        for key, layer, field in (("limit_mw", "L1", "limit"), ("active_power_mw", "L2", "power"))
    ]
    rpcs = [{"adapter_input": row["adapter_input"], "id": "example." + row["field"]} for row in rows]
    bindings, ids = resolve_references(rows, rpcs)
    assert {b["input"]: b["domain_field"] for b in bindings} == {
        "limit_mw": "sample.limit", "active_power_mw": "sample.power",
    }
    assert set(ids) == {"example.limit", "example.power"}
    for domain, actions in ((rows[:1], rpcs), (rows, rpcs[:1]), (rows + rows[:1], rpcs), (rows, rpcs + rpcs[:1])):
        try:
            resolve_references(domain, actions)
        except ValueError:
            continue
        raise AssertionError("残缺或重复的映射应被拒绝")


def verify(client):
    def get(path):
        result = client.get(path)
        result.raise_for_status()
        return result

    def post(path, payload):
        result = client.post(path, json=payload)
        result.raise_for_status()
        return result.json()

    assert get("/api/health").json()["status"] == "ok"
    verify_wave_assets(get)
    for name in DICTIONARIES:
        assert client.get(f"/api/reference/{name}/index.html").status_code == 401
    playback = check_local_demo(client)
    get("/api/auth/me")
    for name in DICTIONARIES:
        page = get(f"/api/reference/{name}/index.html")
        assert "text/html" in page.headers["content-type"] and "<html" in page.text.lower()
    expected_k = [4, 5, 8, 11, 14, 17, 18, 19, 20]
    assert playback["k_progress"] == expected_k
    print("PASS  登录、三份字典、八步演示 K =", " → ".join(map(str, expected_k)))

    scene = get("/api/unified/local-demo/scene").json()
    bindings = scene["bindings"]
    assert len(bindings) == 2 and {b["input"]: b["layer"] for b in bindings} == {
        "limit_mw": "L1", "active_power_mw": "L2",
    }
    assert len({b["domain_field"] for b in bindings}) == 2
    for item in bindings:
        assert item["unit"] == "MW" and item["domain_field"]
        target = urlsplit(item["link"])
        assert target.path == "/api/reference/bos_domain_dictionary/index.html"
        params = parse_qs(target.fragment)
        assert params.get("source") and params.get("pointer")

    baseline = get("/api/unified/data").json()
    optimized = post("/api/unified/optimization", {
        "expected_version": baseline["version"], "max_shift_mw": 20, "target_percent": 100,
    })
    assert optimized["bindings"] == bindings
    assert math.isclose(optimized["before_percent"], 115)
    assert math.isclose(optimized["after_percent"], 425 / 440 * 100)
    assert (optimized["before_over_limit"], optimized["after_over_limit"]) == (2, 0)
    rpc_items = optimized["rpc_references"]
    assert len(rpc_items) == 2 and len({r["id"] for r in rpc_items}) == 2
    for item in rpc_items:
        target = urlsplit(item["link"])
        assert target.path == "/api/reference/bos_action_dictionary/index.html"
        assert parse_qs(target.fragment).get("rpc") == [item["id"]]
    assert get("/api/unified/data").json() == baseline
    print(f"PASS  两个字段、两个接口、本地快照优化 {optimized['before_percent']:.2f}% → {optimized['after_percent']:.2f}%")

    run = post("/api/unified/runs", {"prompt": "为样例线路生成分析图表和 PDF", "strategy": "special"})
    path = "/api/unified/runs/" + run["id"]
    for revision in range(5):
        run = post(path + "/step", {"expected_revision": revision})
    assert run["status"] == "complete"
    assert run["completed"] == ["read_power", "read_limit", "calculate", "chart", "pdf"]
    archive = next(row for row in get("/api/unified/artifacts").json() if row["id"] == run["id"])
    assert {item["url"] for item in archive["artifacts"]} == {path + "/artifact/chart", path + "/artifact/pdf"}
    chart = get(path + "/artifact/chart")
    assert chart.headers["content-type"] == "image/png"
    with Image.open(BytesIO(chart.content)) as image:
        assert image.format == "PNG"
        image.verify()
    pdf = get(path + "/artifact/pdf")
    assert pdf.headers["content-type"] == "application/pdf"
    with pymupdf.open(stream=pdf.content, filetype="pdf") as doc:
        assert len(doc) == 1 and doc[0].get_images() and "115.00" in doc[0].get_text()
    print("PASS  五步任务完成，归档中的 PNG 和 PDF 均可打开")


def main():
    if not __debug__:
        sys.exit("请直接运行 verify_public.py，并移除 Python 的 -O 优化选项。")
    sys.path.insert(0, str(ROOT / "src/backend"))
    with tempfile.TemporaryDirectory(prefix="a4g-public-check-") as temp:
        for key in list(os.environ):
            if key.startswith('AGENT_'):
                del os.environ[key]
        os.environ.update(
            AGENT_RUNTIME_DIR=temp, AGENT_API_KEY="", AGENT_VECTOR_BACKEND="memory",
            AGENT_OBJECT_BACKEND="local", AGENT_EMBEDDING_BACKEND="character",
            PYTHON_DOTENV_DISABLED="1",
        )
        from app.main import app
        verify_marked_inputs()
        with TestClient(app) as client:
            verify(client)
    print("PASS  验收完成，临时数据库与测试产物已清理。")


if __name__ == "__main__":
    main()
