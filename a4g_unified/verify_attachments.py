"""Exercise account-scoped attachment and document routes with disposable fixtures."""
import base64
import hashlib
import os
from pathlib import Path
import sys
import tempfile
from urllib.parse import unquote

from fastapi.testclient import TestClient
import pymupdf


def verify(client):
    def upload(name, raw):
        return client.post("/api/assets/attachments", params={"name": name}, content=raw,
                           headers={"Content-Type": "application/octet-stream"})

    def login(name):
        response = client.post("/api/auth/login", json={"username": name, "password": "Agent2026!"})
        response.raise_for_status()

    assert upload("sample", b"").status_code == 401
    login("demo")
    saved = {}
    for name, raw in [("说明 λ.html", b"<h1>opaque test</h1>"), ("no-extension", b"\x00\xff\x80"),
                      (".empty", b""), ("backup.tar.xyz", b"\xaf\x00")]:
        added = upload(name, raw)
        assert added.status_code == 201, added.text
        a = added.json()
        assert a["kind"] == "attachment" and a["metadata"]["processing_status"] == "archived_only"
        assert a["metadata"]["sha256"] == hashlib.sha256(raw).hexdigest() and a["metadata"]["size_bytes"] == len(raw)
        assert upload(name, raw).json()["id"] == a["id"]
        assert client.get("/api/assets/" + a["id"]).json()["content"] == ""
        for path in (f"/api/assets/{a['id']}/download", f"/api/documents/{a['id']}/original"):
            response = client.get(path)
            assert response.status_code == 200 and response.content == raw
            assert response.headers["content-type"] == "application/octet-stream"
            assert response.headers["x-content-type-options"] == "nosniff"
            assert unquote(response.headers["content-disposition"]) == "attachment; filename*=UTF-8''" + name
        saved[name] = a["id"]

    assert {a["id"] for a in client.get("/api/assets").json()} == set(saved.values())
    assert upload("no-extension", b"new revision").json()["id"] != saved["no-extension"]
    assert upload("../outside", b"").status_code == 422 and upload("n\r\nx", b"x").status_code == 422
    limit = b"x" * 10_000_000
    assert upload("limit", limit).status_code == 201
    assert upload("oversize", limit + b"x").status_code == 413
    assert upload("oversize-stream", iter([limit, b"x"])).status_code == 413
    answer = client.post("/api/knowledge/ask", json={"question": "opaque test", "mode": "demo"})
    assert answer.status_code == 200 and not answer.json()["citations"]

    for name, content in [("notes.md", "# 线路说明\n线路方案使用合成数据。"), ("readme.txt", "公开说明文本。")]:
        r = client.post("/api/assets", json={"kind": "knowledge", "name": name, "content": content})
        assert r.status_code == 201 and r.json()["metadata"]["chunk_count"] >= 1
        assert client.get(f"/api/assets/{r.json()['id']}/download").content == content.encode()
    csv = Path(__file__).resolve().parent / "data/测试数据/线路运行样例.csv"
    r = client.post("/api/assets", json={"kind": "dataset", "name": "lines.csv", "content": csv.read_text(encoding="utf-8")})
    assert r.status_code == 201 and r.json()["metadata"]["domain"] == "power"

    with pymupdf.open() as pdf:
        pdf.new_page().insert_text((35, 35), "Synthetic sample for attachment verification")
        raw_pdf = pdf.tobytes()
    doc = client.post("/api/documents/pdf", json={"name": "notes.pdf", "content_base64": base64.b64encode(raw_pdf).decode()})
    assert doc.status_code == 201, doc.text
    assert doc.json()["kind"] == "knowledge" and doc.json()["metadata"]["pages"] == 1
    assert client.get(f"/api/assets/{doc.json()['id']}/download").content == raw_pdf
    assert client.get(f"/api/documents/{doc.json()['id']}/original").headers["content-disposition"].startswith("inline;")

    login("reviewer")
    assert not client.get("/api/assets").json()
    for asset in saved.values():
        assert client.get(f"/api/assets/{asset}/download").status_code == 404
        assert client.get(f"/api/documents/{asset}/original").status_code == 404
        assert client.get(f"/api/assets/{asset}").status_code == 404
    assert upload("no-extension", b"\x00\xff\x80").json()["id"] != saved["no-extension"]
    print("PASS  原始字节与文件名回读、重复上传、大小边界、账号隔离、仅归档与原有知识库/CSV/PDF 流程")


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent / "src/backend"))
    for key in list(os.environ):
        if key.startswith("AGENT_"):
            del os.environ[key]
    with tempfile.TemporaryDirectory(prefix="a4g-attachments-") as tmp:
        os.environ.update(AGENT_RUNTIME_DIR=tmp, PYTHON_DOTENV_DISABLED="1")
        from app.main import app
        with TestClient(app) as client:
            verify(client)
