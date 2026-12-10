"""Same-origin catalog of reviewed A4G views. Serve only explicitly listed assets."""

from functools import lru_cache
import json
import os
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse

from . import accounts
from .config import settings

PREFIX = "/api/workbench-assets"
MIME = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".png": "image/png",
    ".json": "application/json",
    ".csv": "text/csv",
    ".txt": "text/plain",
}


@lru_cache(maxsize=1)
def manifest():
    rows = json.loads(
        (settings.root / "data/workbench-assets.json").read_text(encoding="utf-8")
    )
    return {item["id"]: item for item in rows}


def allowed(item, request, user):
    if not item.get("project"):
        return True
    readers = {
        s.strip().casefold()
        for s in os.getenv("A4G_ASSET_READERS", "").split(",")
        if s.strip()
    }
    return (
        user["role"] == "admin"
        or user["username"].casefold() in readers
        or (user["username"] in accounts.DEMO and accounts.local_demo(request))
    )


def asset_path(item, name):
    if name not in item.get("files", ()):
        return None
    base = (
        settings.root
        / (
            "data/private/workbench-views"
            if item.get("private")
            else "reference/workbench"
        )
        / item["id"]
    )
    p = base / name
    if not p.is_file() or p.resolve() != p.absolute():
        return None
    return p


def available(item):
    if "files" in item:
        return all(asset_path(item, name) for name in item["files"])
    return all((settings.root / name).is_file() for name in item.get("required", ()))


def build_router(actor):
    router = APIRouter(prefix=PREFIX)

    @router.get("")
    def catalog(request: Request, user=Depends(actor)):
        result = []
        for item in manifest().values():
            if not allowed(item, request, user):
                continue
            ready = available(item)
            row = {
                key: item[key]
                for key in ("id", "title", "group", "kind", "description", "source")
            }
            url = item.get("url") or f"{PREFIX}/content/{item['id']}/{item['entry']}"
            result.append({**row, "ready": ready, "url": url if ready else None})
        return {"items": result}

    @router.get("/content/{asset_id}/{name}")
    def content(asset_id: str, name: str, request: Request, user=Depends(actor)):
        item = manifest().get(asset_id)
        if not item or not allowed(item, request, user):
            raise HTTPException(404, "该资产不存在或当前账号未获授权")
        path = asset_path(item, name)
        if not path:
            raise HTTPException(404, "此资产文件尚未安装")
        # Legacy teaching pages run in the browser; they never need API/network access.
        headers = {
            "Content-Security-Policy": "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; "
            "object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
            "Referrer-Policy": "no-referrer",
        }
        return FileResponse(path, media_type=MIME[path.suffix], headers=headers)

    return router
