"""Explicit per-account export destinations. Remote credentials never enter task history."""

import asyncio
import hashlib
import json
import os
import re
import tempfile
from pathlib import Path
from urllib.parse import quote, urlsplit
import httpx
from pydantic import Field
from ..agent.contracts import ToolArguments
from ..config import settings
from ..documents import read_original
from .. import storage as store


class ExportRequest(ToolArguments):
    file_id: str
    destination: str = Field(max_length=80)


def available(owner):
    path = settings.runtime / "drives.json"
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf8"))
        user = store.one("SELECT username FROM users WHERE id=?", (owner,))
        result = {}
        for item in data["destinations"]:
            members = item["users"]
            if not isinstance(members, list) or not all(
                isinstance(member, str) for member in members
            ):
                raise ValueError("users must be a list of account identifiers")
            if not user or user["username"] not in members:
                continue
            key = item["id"]
            if (
                not re.fullmatch("[a-zA-Z0-9_-]{1,64}", key)
                or key in result
                or item["type"] not in ("sync", "webdav")
                or not isinstance(item["label"], str)
            ):
                raise ValueError()
            result[key] = item
        return result
    except (OSError, TypeError, ValueError, KeyError) as e:
        raise ValueError("网盘配置无法读取，请检查 drives.json。") from e


def choices(owner):
    return [
        {"id": k, "label": c["label"], "type": c["type"]}
        for k, c in available(owner).items()
    ]


def choose(owner, text):
    found = [
        k
        for k, c in available(owner).items()
        if any(
            s and s.casefold() in text.casefold()
            for s in (k, c["label"], *c.get("aliases", []))
        )
    ]
    return found[0] if len(found) == 1 else None


def local_put(folder, name, raw, digest):
    base = Path(folder).expanduser()
    if not base.is_absolute() or not base.is_dir():
        raise ValueError("同步目录未挂载或不存在")
    target = base / name
    temp = None
    try:
        with tempfile.NamedTemporaryFile(
            dir=base, prefix=".a4g-", delete=False
        ) as stream:
            temp = Path(stream.name)
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            os.link(temp, target)
        except FileExistsError:
            if (
                target.is_symlink()
                or not target.is_file()
                or target.stat().st_size != len(raw)
                or hashlib.sha256(target.read_bytes()).hexdigest() != digest
            ):
                raise ValueError("目标文件已存在且内容不一致，已保留原文件")
    finally:
        if temp:
            temp.unlink(missing_ok=True)
    return "已写入同步目录，云端进度由网盘客户端管理"


async def dav_put(cfg, name, raw, digest):
    base = cfg["url"]
    parts = urlsplit(base)
    if (
        parts.scheme != "https"
        or not parts.hostname
        or parts.username
        or parts.password
        or parts.query
        or parts.fragment
    ):
        raise ValueError("WebDAV 需要已配置的 HTTPS 文件夹地址")
    secret = os.environ.get(cfg.get("password_env", ""), "")
    if not secret:
        raise ValueError("WebDAV 应用密码尚未配置")
    addr = base.rstrip("/") + "/" + quote(name, safe="")
    async with httpx.AsyncClient(
        auth=(cfg["username"], secret), timeout=18, follow_redirects=False
    ) as client:
        for attempt in range(2):
            try:
                r = await client.put(
                    addr,
                    content=raw,
                    headers={
                        "If-None-Match": "*",
                        "Content-Type": "application/octet-stream",
                    },
                )
                if r.status_code in (200, 201, 204):
                    return "WebDAV 已确认接收"
                if r.status_code == 412:
                    h = hashlib.sha256()
                    n = 0
                    async with client.stream("GET", addr) as remote:
                        if remote.status_code == 200:
                            async for chunk in remote.aiter_bytes():
                                n += len(chunk)
                                if n > len(raw):
                                    break
                                h.update(chunk)
                            if n == len(raw) and h.hexdigest() == digest:
                                return "WebDAV 已核对已有副本"
                    raise ValueError("远端同名文件与本次内容不一致，已保留原文件")
                if attempt == 0 and r.status_code in (429, 502, 503, 504):
                    await asyncio.sleep(0.25)
                    continue
                raise ValueError(
                    f"WebDAV 返回 HTTP {r.status_code}，请检查目录、凭据或空间配额"
                )
            except httpx.TransportError:
                if attempt:
                    raise ValueError("WebDAV 暂时不可达；本地文档仍可下载")
                await asyncio.sleep(0.25)


async def export(owner, file_id, key):
    cfg = available(owner).get(key)
    if not cfg:
        raise ValueError("此账号尚未连接所选网盘")
    asset = store.get_asset(file_id, owner)
    if asset["kind"] not in ("report", "attachment", "dataset", "knowledge"):
        raise ValueError("不支持导出此类型")
    raw = (
        await asyncio.to_thread(read_original, asset)
        if asset["metadata"].get("original_key")
        else asset["content"].encode()
    )
    digest = hashlib.sha256(raw).hexdigest()
    original = Path(asset["name"]).name
    stem = re.sub(r"[^\w一-鿿 .-]", "_", Path(original).stem).strip(" .")[:38] or "文档"
    ext = re.sub("[^a-zA-Z0-9.]", "", Path(original).suffix)[:10]
    name = f"{stem}-{digest[:16]}{ext}"
    try:
        status = (
            await asyncio.to_thread(local_put, cfg["path"], name, raw, digest)
            if cfg["type"] == "sync"
            else await dav_put(cfg, name, raw, digest)
        )
    except (KeyError, OSError) as exc:
        raise ValueError("网盘配置或写入失败，本地文件仍可下载") from exc
    receipt = {
        "file_id": file_id,
        "destination": key,
        "label": cfg["label"],
        "name": name,
        "status": status,
        "saved_at": store.now(),
    }
    store.execute(
        "INSERT INTO harness_export_receipts VALUES(?,?,?) ON CONFLICT(owner,file_id) DO UPDATE SET receipt=excluded.receipt",
        (owner, file_id, store.dumps(receipt)),
    )
    return receipt


async def export_tool(args, ctx):
    intent = ctx.state.get("delivery", {})
    if not intent.get("drive") or args.destination != ctx.state.get("destination"):
        raise ValueError("本轮未指定这个网盘")
    permitted = (
        set(ctx.state.get("generated_files") or {})
        | set(ctx.state.get("file_ids") or [])
        | set(ctx.state.get("prior_files") or [])
    )
    if args.file_id not in permitted:
        raise ValueError("请先选择本轮要保存的文件")
    result = await export(ctx.owner, args.file_id, args.destination)
    ctx.state.setdefault("drive_receipts", {})[args.file_id] = result
    return result
