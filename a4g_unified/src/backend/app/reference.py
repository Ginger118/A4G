"""Authenticated, read-only access to the existing offline BOS dictionaries."""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from .config import settings

PAGES = {"bos_action_dictionary", "bos_domain_dictionary"}

def dictionary_file(relative_path: str):
    """Support both a standalone release and the original multi-project workspace."""
    bundled = settings.root / "reference/dictionaries" / relative_path
    return bundled if bundled.is_file() else settings.root.parent / relative_path


def build_router(actor):
    router = APIRouter(prefix="/api/reference")

    @router.get("/{dictionary}/index.html")
    def page(dictionary: str, user=Depends(actor)):
        if dictionary == "bos_protocol_atlas":
            path = dictionary_file("bos_dual_lens/reference/原协议图谱.html")
        elif dictionary in PAGES:
            path = dictionary_file(f"{dictionary}/index.html")
        else:
            raise HTTPException(404, "字典不存在")
        if not path.is_file():
            raise HTTPException(503, "字典文件不可用，请按操作手册重新生成")
        return FileResponse(path, media_type="text/html; charset=utf-8")

    return router
