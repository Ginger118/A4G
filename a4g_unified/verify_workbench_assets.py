"""Exercise the single-origin asset directory with an isolated SQLite and normal auth."""

import argparse
import json
import os
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit, unquote
import sys
import tempfile

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "src/backend"))


class Dependencies(HTMLParser):
    def __init__(self):
        super().__init__()
        self.refs = []

    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if (
                key in ("src", "href", "action", "poster")
                and value
                and not value.startswith(("#", "data:", "blob:"))
            ):
                self.refs.append((tag, key, value))


def verify(expect_project):
    from app.main import app
    from app import accounts, workbench_assets as assets
    from unittest.mock import patch

    checks = []

    def check(name, yes):
        assert yes, name
        checks.append(name)

    api = "/api/workbench-assets"
    with TestClient(app) as client:
        check(
            "匿名用户无法读取资产目录和资产内容",
            client.get(api).status_code == 401
            and client.get(api + "/content/feedback/demo.html").status_code == 401,
        )
        assert (
            client.post(
                "/api/auth/login", json={"username": "demo", "password": "Agent2026!"}
            ).status_code
            == 200
        )
        rows = client.get(api).json()["items"]
        groups = sorted({r["group"] for r in rows})
        check(
            "同一入口覆盖工作台、电力与模型、规划实验、开发与验证",
            set(groups) == {"工作台", "电力与模型", "规划实验", "开发与验证"},
        )
        check(
            "可打开入口使用相对同源地址，缺失项禁用",
            all(
                (row["url"].startswith("/") and not row["url"].startswith("//"))
                if row["ready"]
                else row["url"] is None
                for row in rows
            ),
        )
        if expect_project:
            check("本机所有工程视图均已安装", all(r["ready"] for r in rows))
        listed = set()
        pages = []
        for row in rows:
            if not row["ready"]:
                continue
            r = client.get(row["url"])
            r.raise_for_status()
            listed.add(row["url"])
            item = assets.manifest()[row["id"]]
            for file in item.get("files", []):
                url = f"{api}/content/{row['id']}/{file}"
                res = client.get(url)
                res.raise_for_status()
                listed.add(url)
                if file.endswith(".html"):
                    pages.append((url, res.text))
                assert "no-store" in res.headers["cache-control"]
        check("所有已就绪应用入口及登记依赖返回 HTTP 200", bool(pages))
        local_refs, external_refs = set(), set()
        for url, html in pages:
            parser = Dependencies()
            parser.feed(html)
            for tag, attr, ref in parser.refs:
                target = urlsplit(urljoin("http://testserver" + url, ref))
                if target.hostname == "testserver":
                    relative = unquote(target.path)
                    local_refs.add(relative)
                    if relative not in listed:
                        assert client.get(relative).status_code == 200, (url, ref)
                        listed.add(relative)
                else:
                    assert target.scheme == "https" and tag == "a" and attr == "href", (
                        url,
                        ref,
                    )
                    external_refs.add(ref)
        check(
            "页内本地导航与资源均可达，外部参考仅允许 HTTPS 用户点击", bool(local_refs)
        )
        check(
            "未登记文件不可下载",
            client.get(api + "/content/feedback/private.sqlite3").status_code == 404
            and client.get(api + "/content/missing/index.html").status_code == 404,
        )
        client.post("/api/auth/logout")
        who = "reader@example.invalid"
        pw = "temporary-paper-airplane"

        def proof():
            c = client.get("/api/auth/challenge").json()
            return {"challenge_id": c["id"], "challenge_answer": "123ABC"}

        with patch.object(accounts, "new_code", return_value="123ABC"):
            assert (
                client.post(
                    "/api/auth/register",
                    json={"identifier": who, "password": pw, **proof()},
                ).status_code
                == 201
            )
            assert (
                client.post(
                    "/api/auth/login",
                    json={"identifier": who, "password": pw, **proof()},
                ).status_code
                == 200
            )
        visible = client.get(api).json()["items"]
        check(
            "普通账号可查合成实验，工程视图与工程文件不可见",
            any(v["id"] == "mcts" and v["ready"] for v in visible)
            and not any(v["id"] == "radar" for v in visible)
            and client.get(api + "/content/radar/index.html").status_code == 404,
        )
        with patch.dict(os.environ, {"A4G_ASSET_READERS": who}):
            check(
                "明确授权读者后可见工程资产登记",
                any(v["id"] == "radar" for v in client.get(api).json()["items"]),
            )
        with patch.object(assets, "asset_path", return_value=None):
            missing = client.get(api).json()["items"]
            check(
                "移除选配资产后保留可用产品入口和缺失状态",
                any(r["id"] == "harness" and r["ready"] for r in missing)
                and any(
                    r["id"] == "feedback" and not r["ready"] and r["url"] is None
                    for r in missing
                ),
            )
    return {
        "checks": checks,
        "groups": groups,
        "catalog_entries": len(rows),
        "available": sum(r["ready"] for r in rows),
        "rendered_entrypoints_and_resources": len(listed),
        "html_documents": len(pages),
        "local_dependencies": len(local_refs),
        "external_reference_links": len(external_refs),
        "scope": "FastAPI TestClient, temporary SQLite, full static HTML link checks. Does not start a TCP listener.",
    }


if __name__ == "__main__":
    arg = argparse.ArgumentParser()
    arg.add_argument("--expect-project", action="store_true")
    arg.add_argument("--json", type=Path)
    opts = arg.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        for name in ("A4G_PUBLIC_ORIGIN", "A4G_DISABLE_DEMO", "A4G_ASSET_READERS"):
            os.environ.pop(name, None)
        os.environ["AGENT_RUNTIME_DIR"] = tmp
        result = verify(opts.expect_project)
    out = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    print(out)
    if opts.json:
        opts.json.write_text(out, encoding="utf-8")
