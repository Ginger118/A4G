"""Integration scenarios invoked by verify_harness.py using its isolated runtime."""

import hashlib
import io
import json
import os
import zipfile
from unittest.mock import patch
from xml.etree import ElementTree as ET
import httpx
import pymupdf


def verify(c, run, check, login):
    from app import storage as db
    from app.config import settings
    from app.harness import drives
    from app.harness.intent import classify

    owner = db.one("SELECT id FROM users WHERE username='demo'")["id"]
    root = settings.runtime
    folder = root / "sync-fixture"
    folder.mkdir()
    import sqlite3

    external = root / "fixture-business.sqlite3"
    with sqlite3.connect(external) as con:
        con.execute(
            "CREATE TABLE equipment(owner TEXT,device TEXT,load INTEGER,updated INTEGER)"
        )
        con.executemany(
            "INSERT INTO equipment VALUES(?,?,?,?)",
            [(owner, "逆变器-A", 30, 1), ("another", "逆变器-B", 90, 1)],
        )
    config_file = root / "record-sources.json"
    source = {
        "id": "equipment",
        "label": "设备台账",
        "path": str(external),
        "table": "equipment",
        "columns": ["device", "load", "updated"],
        "order_by": "updated",
        "scope": "owner",
        "owner_column": "owner",
        "users": ["demo"],
    }
    config_file.write_text(json.dumps({"sources": [source]}))
    q = "查询数据源 设备台账，关键词=逆变器"
    first = run(c, q, session_id="external-db")
    check(
        "命名只读数据源按账号和关键词读取指定列",
        first["status"] == "succeeded"
        and "load=30" in first["result"]
        and "逆变器-B" not in first["result"]
        and "设备台账 / equipment" in first["result"],
    )
    with sqlite3.connect(external) as con:
        con.execute("UPDATE equipment SET load=32,updated=2 WHERE owner=?", (owner,))
    check(
        "数据源提交更新后同一对话再次查到新值",
        "load=32" in run(c, "再查一次", session_id="external-db")["result"],
    )
    login(c, "reviewer")
    check("未授权账号看不到外部数据源", "尚未配置" in run(c, q)["result"])
    login(c, "demo")
    config_file.write_text(
        json.dumps(
            {
                "sources": [
                    {**source, "columns": ["device", "outdated"], "order_by": "device"}
                ]
            }
        )
    )
    check("表结构不匹配时明确查询失败", "未取得数据" in run(c, q)["result"])
    config_file.write_text(json.dumps({"sources": [source]}))
    config = {
        "destinations": [
            {
                "id": "fixture-sync",
                "type": "sync",
                "label": "演示网盘",
                "path": str(folder),
                "users": ["demo"],
            },
            {
                "id": "nextcloud",
                "type": "webdav",
                "label": "Nextcloud",
                "url": "https://drive.example.invalid/root",
                "username": "demo",
                "password_env": "A4G_TEST_DRIVE_PASSWORD",
                "users": ["demo"],
            },
        ]
    }
    (root / "drives.json").write_text(json.dumps(config), encoding="utf8")

    def observe(value, who=owner, device="SYN1"):
        db.execute(
            "INSERT INTO bos_observations(owner,field_key,project,scene,snapshot,device,value,unit,recorded_at,source) VALUES(?,?,?,?,?,?,?,?,?,?)",
            (
                who,
                "probe_load",
                "教学",
                "工况A",
                "T1",
                device,
                json.dumps(value),
                "MW",
                db.now(),
                "synthetic",
            ),
        )

    observe(15)
    sid = "document_retrieval_test"
    q = "查询数据库最新观测 probe_load 设备=SYN1"
    first = run(c, q, session_id=sid)
    check(
        "观测回答包含行号、读数、单位和来源",
        first["status"] == "succeeded"
        and "15 MW" in first["result"]
        and "bos_observations" in first["result"],
    )
    observe(24)
    second = run(c, "再查一次", session_id=sid)
    check(
        "追问重新读取数据库提交值",
        second["result"].index("24 MW") < second["result"].index("15 MW"),
    )
    no = run(c, "查询最新观测 missing_reading")
    check("缺少观测返回零命中", no["state"]["record_answer"]["count"] == 0)
    login(c, "reviewer")
    check(
        "观测与网盘目录按账号隔离",
        run(c, q)["state"]["record_answer"]["count"] == 0
        and c.get("/api/harness/drives").json() == [],
    )
    login(c, "demo")
    q = "查询数据库最新观测 probe_load 设备=SYN1，然后导出 Word 和 PDF，保存到演示网盘"
    job = run(c, q, session_id=sid)
    check(
        "复合意图依次查询、生成两种文档、写入目标网盘",
        job["status"] == "succeeded"
        and len(job["state"].get("drive_receipts", {})) == 2,
    )
    outputs = job["state"]["documents_by_format"]

    def download(k):
        r = c.get("/api/assets/" + k + "/download")
        r.raise_for_status()
        return r.content

    word = download(outputs["docx"])
    pdf = download(outputs["pdf"])
    with zipfile.ZipFile(io.BytesIO(word)) as z:
        content = " ".join(ET.fromstring(z.read("word/document.xml")).itertext())
        check(
            "Word 为原生可编辑 OOXML 且正文来自查询",
            z.testzip() is None
            and "24 MW" in content
            and "bos_observations" in content,
        )
    check(
        "对话卡片可展开当前账号的文档正文",
        "24 MW" in c.get("/api/assets/" + outputs["docx"]).json()["content"],
    )
    with pymupdf.open(stream=pdf, filetype="pdf") as d:
        content = "".join(p.get_text() for p in d)
        check(
            "PDF 可解析并有中文正文",
            len(d) >= 1
            and "24 MW" in " ".join(content.split())
            and "数据库查询结果" in content,
        )
    check(
        "同步目录文件字节与对话下载一致",
        sorted(hashlib.sha256(p.read_bytes()).hexdigest() for p in folder.iterdir())
        == sorted(hashlib.sha256(x).hexdigest() for x in (word, pdf)),
    )
    ep = "/api/harness/exports"
    payload = {"file_id": outputs["docx"], "destination": "fixture-sync"}
    check(
        "重复保存保持相同副本",
        c.post(ep, json=payload).status_code == 200
        and len(list(folder.iterdir())) == 2,
    )
    turn = c.get("/api/sessions/" + sid + "/turns").json()["turns"][-1]
    check(
        "重开会话恢复卡片与运行时网盘回执",
        len(turn["artifacts"]) == 2 and len(turn["drive_receipts"]) == 2,
    )
    raw = c.get("/api/tasks/" + job["id"] + "/events").text
    check(
        "完成事件向当前对话传递文档 ID",
        outputs["docx"] in raw and '"generated_files"' in raw,
    )
    before = len(list(folder.iterdir()))
    negative = run(c, "生成 PDF，正文：阶段成果。不要上传到演示网盘")
    check(
        "否定上传保留文档、没有外部写入",
        negative["status"] == "succeeded"
        and not negative["state"].get("drive_receipts")
        and len(list(folder.iterdir())) == before,
    )
    single = run(c, "导出 Word，正文：这是一份交接文档。", session_id="save_again")
    followup = run(c, "把刚才的文档保存到演示网盘", session_id="save_again")
    check(
        "下一轮可保存上一份生成文件",
        followup["status"] == "succeeded"
        and list(followup["state"]["drive_receipts"])
        == list(single["state"]["generated_files"]),
    )
    wrong = run(c, "将刚才的文档保存到未配置云盘", session_id=sid)
    check(
        "目的地不明确时等待选择",
        wrong["status"] == "waiting_input" and not wrong["state"].get("drive_receipts"),
    )
    login(c, "reviewer")
    check(
        "跨账号不能下载或导出文档",
        c.get("/api/assets/" + outputs["docx"] + "/download").status_code == 404
        and c.post(ep, json=payload).status_code == 422,
    )
    login(c, "demo")
    transport_data = {}
    calls = []

    def server(req):
        calls.append(req.method)
        if len(calls) == 1:
            return httpx.Response(503)
        if req.method == "PUT":
            assert req.headers["If-None-Match"] == "*"
            if str(req.url) in transport_data:
                return httpx.Response(412)
            transport_data[str(req.url)] = req.read()
            return httpx.Response(201)
        return httpx.Response(200, content=transport_data[str(req.url)])

    client_class = httpx.AsyncClient

    def client(**kw):
        return client_class(transport=httpx.MockTransport(server), **kw)

    remote = {"file_id": outputs["docx"], "destination": "nextcloud"}
    with (
        patch.dict(os.environ, {"A4G_TEST_DRIVE_PASSWORD": "test-only"}),
        patch.object(drives.httpx, "AsyncClient", client),
    ):
        saved = c.post(ep, json=remote)
        again = c.post(ep, json=remote)
        check(
            "WebDAV 协议替身验证 503 重试、条件写入和哈希回读",
            saved.status_code == again.status_code == 200
            and calls == ["PUT", "PUT", "PUT", "GET"]
            and list(transport_data.values()) == [word],
        )
        transport_data[next(iter(transport_data))] = b"changed"
        check(
            "远端同名内容冲突不覆盖",
            c.post(ep, json=remote).status_code == 422
            and list(transport_data.values()) == [b"changed"],
        )
    history = c.get("/api/sessions/" + sid + "/turns").json()["turns"]
    saved_card = next(t for t in history if outputs["docx"] in t.get("artifacts", {}))
    check(
        "文档卡片另存后可恢复最新网盘回执",
        saved_card["drive_receipts"][outputs["docx"]]["destination"] == "nextcloud",
    )
    check(
        "下载使用 Word 与 PDF 对应类型",
        "wordprocessingml"
        in c.get("/api/assets/" + outputs["docx"] + "/download").headers["content-type"]
        and c.get("/api/assets/" + outputs["pdf"] + "/download").headers["content-type"]
        == "application/pdf",
    )
    check(
        "概念问答与云端操作区分",
        not classify("怎么把 PDF 保存到网盘？") and not classify("不要导出 Word"),
    )
