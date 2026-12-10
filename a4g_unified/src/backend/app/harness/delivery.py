"""Deterministic routing of requested reads, file generation and explicit exports."""

import json
import re
from ..agent.contracts import PlannerDecision
from ..agent.planners.demo import DemoPlanner
from .. import storage as store
from . import documents, drives, intent


def previous(owner, sid):
    if not sid:
        return {}
    row = store.one(
        "SELECT state FROM tasks WHERE owner=? AND session_id=? AND status IN ('succeeded','waiting_input') ORDER BY created DESC,rowid DESC LIMIT 1",
        (owner, sid),
    )
    return json.loads(row["state"]) if row else {}


def request(owner, text, sid):
    spec = intent.classify(text)
    if not spec and re.fullmatch(
        r"\s*(?:现在呢|再查(?:一遍|一次)|刷新(?:一下)?|更新后呢)[？?。！!\s]*", text
    ):
        old = previous(owner, sid).get("delivery") or {}
        if old.get("database"):
            return {
                **old,
                "document": False,
                "formats": [],
                "drive": False,
                "mode": "retrieval",
            }
    return spec


def setup(owner, body, ids):
    spec = request(owner, body.prompt, body.session_id)
    if not spec:
        return {}
    result = {"delivery": spec}
    if spec["drive"]:
        try:
            result["destination"] = drives.choose(owner, spec["positive"])
        except ValueError:
            result["destination"] = None
        if not spec["document"] and not ids:
            prior = previous(owner, body.session_id)
            outputs = prior.get("generated_files") or {}
            if not outputs and prior.get("report_id"):
                outputs = {prior["report_id"]: "报告"}
            mentioned = [
                k
                for k, n in outputs.items()
                if n in body.prompt
                or n.rsplit(".", 1)[-1].casefold() in body.prompt.casefold()
            ]
            result["prior_files"] = mentioned or list(outputs)
    return result


async def next_step(ctx, call):
    s = ctx.state
    spec = s["delivery"]
    finished = lambda text: PlannerDecision(kind="finish", message=text)
    ask = lambda text: PlannerDecision(kind="ask_user", message=text)
    if s.get("last_ok") is False:
        err = json.loads(ctx.history[-1]["content"]).get("error") or "工具未完成"
        return ask(
            err + ("。已生成的文档仍可下载。" if s.get("generated_files") else "")
        )
    if spec["database"] and "record_answer" not in s:
        return call("query_records", {"query": spec["positive"]})
    if spec["document"]:
        if (
            s.get("input_id")
            and re.search("报告|越限|负载率|巡检", ctx.prompt)
            and not s.get("report_id")
            and not spec["database"]
        ):
            return await DemoPlanner().decide(ctx)
        for fmt in spec["formats"]:
            if fmt not in s.get("documents_by_format", {}):
                draft = s.get("document_draft") or await documents.draft(ctx)
                if not draft:
                    return ask(
                        "请附上要整理的资料，或写下“正文：…”；在线模式也可以按主题起草。"
                    )
                s["document_draft"] = draft
                return call("create_document", {**draft, "format": fmt})
    if spec["drive"]:
        keys = (
            list(s.get("documents_by_format", {}).values())
            or s["file_ids"]
            or s.get("prior_files", [])
        )
        if not keys or (not spec["document"] and len(keys) > 1):
            return ask("请选择要保存的一份文件，或在文档卡片上选择网盘。")
        if not s.get("destination"):
            return ask(
                "请选择文档卡片上的网盘；如无可选项，请先配置当前账号的网盘目的地。"
            )
        for key in keys:
            if key not in s.get("drive_receipts", {}):
                return call(
                    "export_document", {"file_id": key, "destination": s["destination"]}
                )
    parts = []
    if s.get("record_answer"):
        parts.append(s["record_answer"]["answer"])
    if s.get("generated_files"):
        parts.append("已生成 " + "、".join(s["generated_files"].values()) + "。")
    for receipt in s.get("drive_receipts", {}).values():
        parts.append(
            receipt["label"] + " · " + receipt["status"] + " · " + receipt["name"]
        )
    return finished("\n\n".join(parts) or "任务已完成。")
