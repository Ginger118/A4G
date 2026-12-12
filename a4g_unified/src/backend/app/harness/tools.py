"""Scoped adapters for the existing A4G executor."""

import asyncio
import hashlib
from pathlib import Path

from pydantic import Field
from .. import storage as store
from ..agent.contracts import ToolArguments, ToolSpec
from ..documents import read_original
from ..tools.business import build_registry
from ..tools.power import build_power_registry
from . import skills, mcp, records, documents, drives


class SkillName(ToolArguments):
    name: str = Field(max_length=64)


class Resource(SkillName):
    path: str = Field(max_length=220)


class FilePage(ToolArguments):
    file_id: str
    offset: int = Field(default=0, ge=0)


class RecordQuery(ToolArguments):
    query: str = Field(min_length=1,max_length=6000)


class Lookup(ToolArguments):
    query: str = Field(min_length=1, max_length=180)


async def bos_lookup(args, context):
    from ..bos.repository import fields

    needle = args.query.casefold()
    rows = [
        f
        for f in fields(context.owner)
        if any(
            needle in str(f.get(k, "")).casefold() for k in ("key", "label", "aliases")
        )
    ]
    return {
        "total": len(rows),
        "fields": [
            {
                k: f.get(k)
                for k in ("key", "label", "unit", "description", "metadata_status")
            }
            for f in rows[:12]
        ],
    }


async def web_lookup(args, context):
    from ..tools.web_search import search_web

    return await search_web(args.query)


class Note(ToolArguments):
    name: str = Field(min_length=1, max_length=120)
    text: str = Field(min_length=1, max_length=32000)


async def save_note(args, context):
    name = args.name.strip()
    if (
        Path(name).suffix.lower() not in (".md", ".txt")
        or "/" in name
        or chr(92) in name
        or any(ord(c) < 32 for c in name)
    ):
        raise ValueError("生成文件需要 .md 或 .txt 文件名")
    digest = hashlib.sha256(args.text.encode()).hexdigest()
    key = (
        "note_"
        + hashlib.sha256(
            (context.task_id + "\u0000" + name + "\u0000" + digest).encode()
        ).hexdigest()
    )
    metadata = {
        "sha256": digest,
        "task_id": context.task_id,
        "size_bytes": len(args.text.encode()),
        "processing_status": "generated",
    }
    store.execute(
        "INSERT OR IGNORE INTO assets VALUES(?,?,?,?,?,?,?)",
        (
            key,
            context.owner,
            name,
            "attachment",
            args.text,
            store.dumps(metadata),
            store.now(),
        ),
    )
    outputs = context.state.setdefault("generated_files", {})
    outputs[key] = name
    return {"file_id": key, "name": name, "sha256": digest}


class Clarify(ToolArguments):
    question: str = Field(min_length=1, max_length=1000)


async def load_skill(args, context):
    allowed = [s for s in skills.catalog(context.owner) if s["name"] == args.name]
    if (
        allowed
        and not allowed[0].get("implicit", True)
        and not (
            context.state.get("skill_reason") == "explicit"
            and context.state.get("skill") == args.name
        )
    ):
        raise ValueError("此技能需要用 $名称 显式指定")
    result = skills.load(context.owner, args.name)
    context.state.setdefault("loaded_skills", {})[args.name] = result["sha256"]
    return result


async def read_resource(args, context):
    if args.name not in context.state.get("loaded_skills", {}):
        raise ValueError("请先加载这项技能")
    return skills.load(context.owner, args.name, args.path)


def files(owner, ids):
    if not ids:
        return []
    placeholders = ",".join("?" for _ in ids)
    return store.many(
        f"SELECT id,name,kind FROM assets WHERE owner=? AND id IN ({placeholders}) ORDER BY name,id",
        (owner, *ids),
    )


async def list_files(args, context):
    return {"files": files(context.owner, context.state["file_ids"])}


async def read_file(args, context):
    a = store.get_asset(args.file_id, context.owner)
    content = a["content"]
    if a["kind"] == "attachment" and a["metadata"].get("original_key") and not a["metadata"].get("generated_format"):
        if Path(a["name"]).suffix.lower() not in (
            ".md",
            ".txt",
            ".json",
            ".csv",
            ".yaml",
            ".yml",
            ".log",
        ):
            raise ValueError("原件已归档；此类型尚无文本解析器")
        try:
            content = (await asyncio.to_thread(read_original, a)).decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValueError("附件不是 UTF-8 文本") from exc
    end = min(len(content), args.offset + 4000)
    return {
        "file_id": a["id"],
        "name": a["name"],
        "offset": args.offset,
        "text": content[args.offset : end],
        "next_offset": end if end < len(content) else None,
    }


async def ask_user(args, context):
    context.state["clarification"] = args.question
    return {"question": args.question}


def validate_scope(call, state):
    allowed = set(state["file_ids"]) | set(state.get("generated_files", {})) | set(state.get("prior_files",[]))
    allowed.update(
        state[k]
        for k in ("classified_id", "statistics_id", "evidence_id", "report_id")
        if state.get(k)
    )
    for key in ("file_id", "dataset_id", "statistics_id", "evidence_id"):
        if key in call.arguments and call.arguments[key] not in allowed:
            raise ValueError("工具输入不在本轮资料范围内")


def registry():
    result = build_power_registry()
    for t in build_registry().available_specs():
        if t.tool_id not in result.tools:
            result.register(t)
    for name, label, description, schema, fn in [
        ("query_records","查询当前数据库","按本账号和查询词读取 BOS 观测、字段、接口、任务或业务目录，返回来源和读取时间。",RecordQuery,records.query_records),
        ("create_document","生成可下载文档","将正文保存为 DOCX、PDF、Markdown 或 TXT。",documents.DocumentRequest,documents.create_document),
        ("export_document","保存到网盘","把本轮授权文件保存到用户明确指定的网盘。",drives.ExportRequest,drives.export_tool),
        (
            "mcp_discover",
            "发现 MCP 工具",
            "列出可用 MCP 服务；指定服务名可获取工具和输入契约。",
            mcp.Discover,
            mcp.discover,
        ),
        (
            "mcp_call",
            "调用 MCP 工具",
            "在配置的服务上调用获准工具，参数须符合发现的 schema。",
            mcp.Invoke,
            mcp.invoke,
        ),
        (
            "bos_lookup",
            "查 BOS 字段",
            "查找本账号可见的 BOS 字段定义、单位及核对状态。",
            Lookup,
            bos_lookup,
        ),
        (
            "web_lookup",
            "搜索网页",
            "本轮允许联网时，用公开查询检索网页来源。",
            Lookup,
            web_lookup,
        ),
        (
            "load_skill",
            "加载技能",
            "按名称读取技能的操作说明和资源目录。",
            SkillName,
            load_skill,
        ),
        (
            "read_skill_resource",
            "读取技能资料",
            "按已加载技能的资源目录读取模板或参考资料。",
            Resource,
            read_resource,
        ),
        (
            "list_files",
            "列出本轮文件",
            "查看本轮文件的名称、类型和 ID。",
            ToolArguments,
            list_files,
        ),
        (
            "save_note",
            "保存任务文件",
            "根据已获取材料新建可下载的 Markdown 或 TXT 文件，返回本轮文件 ID。",
            Note,
            save_note,
        ),
        (
            "read_file",
            "读取文件",
            "分页读取本轮文件的原文，每页最多 4000 字。",
            FilePage,
            read_file,
        ),
        (
            "ask_user",
            "请求补充",
            "条件缺失时记录一个具体问题并暂停任务。",
            Clarify,
            ask_user,
        ),
    ]:
        result.register(ToolSpec(name, label, description, schema, fn))
    return result
