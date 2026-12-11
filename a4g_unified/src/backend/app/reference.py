"""Authenticated, read-only access to the existing offline BOS dictionaries."""
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from .config import settings
from .bos.installation import private_directory
from .workbench_assets import allowed

PAGES = {"bos_action_dictionary", "bos_domain_dictionary"}

def dictionary_file(relative_path: str):
    """Resolve the standalone schema and portable teaching files."""
    bundled = settings.root / "reference/dictionaries" / relative_path
    return bundled if bundled.is_file() else settings.root.parent / relative_path


def dictionary_page(relative_path: str, request, user):
    private = private_directory()
    if private:
        original = private / "dictionaries" / relative_path
        if original.is_file():
            if not allowed({"project": True}, request, user):
                raise HTTPException(403, "当前账号没有工程字典访问权限")
            return original
    return dictionary_file(relative_path)


def build_router(actor):
    router = APIRouter(prefix="/api/reference")

    @router.get("/{dictionary}/index.html")
    def page(dictionary: str, request: Request, user=Depends(actor)):
        if dictionary == "bos_protocol_atlas":
            path = dictionary_page("bos_dual_lens/reference/原协议图谱.html", request, user)
        elif dictionary in PAGES:
            path = dictionary_page(f"{dictionary}/index.html", request, user)
        else:
            raise HTTPException(404, "字典不存在")
        if not path.is_file():
            raise HTTPException(503, "字典文件不可用，请按操作手册重新生成")
        return FileResponse(path, media_type="text/html; charset=utf-8")

    return router
