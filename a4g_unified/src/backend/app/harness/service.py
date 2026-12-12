"""Persistent materials, task submission and one due occurrence per local schedule."""

import asyncio
import json
import logging
import re
import time
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from .. import llm, sessions, storage as store
from ..agent.runtime import run_task
from ..config import settings
from . import skills, delivery

LOG = logging.getLogger(__name__)


class RunInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    prompt: str = Field(min_length=1, max_length=6000)
    skill_hint: str | None = Field(default=None, max_length=64)
    mode: Literal["demo", "live"] = "demo"
    space_id: str | None = Field(default=None, max_length=100)
    web_enabled: bool = False
    file_ids: list[str] = Field(default_factory=list, max_length=64)
    session_id: str = Field(default="", max_length=100, pattern=r"^[a-zA-Z0-9_-]*$")


class ScheduleInput(RunInput):
    minutes: int = Field(ge=1, le=525600)


def init():
    with store.db() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS harness_skills(owner TEXT,name TEXT,description TEXT,body TEXT,resources TEXT,
            PRIMARY KEY(owner,name));
        CREATE TABLE IF NOT EXISTS harness_skill_sources(owner TEXT,name TEXT,filename TEXT,source BLOB,implicit INTEGER,
            PRIMARY KEY(owner,name));
        CREATE TABLE IF NOT EXISTS harness_export_receipts(owner TEXT,file_id TEXT,receipt TEXT NOT NULL,PRIMARY KEY(owner,file_id));
        CREATE TABLE IF NOT EXISTS harness_spaces(id TEXT PRIMARY KEY,owner TEXT,name TEXT,file_ids TEXT);
        CREATE TABLE IF NOT EXISTS harness_schedules(id TEXT PRIMARY KEY,owner TEXT,payload TEXT,minutes INTEGER,
            next_due REAL,enabled INTEGER,last_task TEXT,last_error TEXT,model TEXT,effort TEXT);
        CREATE INDEX IF NOT EXISTS harness_due ON harness_schedules(enabled,next_due);
        """)


def file_info(owner, ids):
    ids = list(dict.fromkeys(ids))
    if len(ids) > 64:
        raise ValueError("每轮最多 64 个文件")
    if not ids:
        return []
    placeholders = ",".join("?" for _ in ids)
    rows = store.many(
        f"SELECT id,kind,metadata FROM assets WHERE owner=? AND id IN ({placeholders})",
        (owner, *ids),
    )
    info = {r["id"]: {**r, "metadata": json.loads(r["metadata"])} for r in rows}
    if len(info) != len(ids):
        raise ValueError("文件不存在，或当前用户无权访问")
    for a in info.values():
        if (
            a["kind"] not in ("knowledge", "attachment", "dataset", "report")
            or a["metadata"].get("index_status") == "pending"
        ):
            raise ValueError("文件未就绪或类型不可用")
    return [info[key] for key in ids]


def valid_files(owner, ids):
    return [a["id"] for a in file_info(owner, ids)]


def prepare(owner, body):
    if body.mode == "live" and not settings.live:
        raise ValueError("当前实例未配置在线模型")
    sessions.ensure_writable(owner, body.session_id)
    ids = body.file_ids.copy()
    if body.space_id:
        space = store.one(
            "SELECT file_ids FROM harness_spaces WHERE id=? AND owner=?",
            (body.space_id, owner),
        )
        if not space:
            raise ValueError("资料空间不存在")
        ids.extend(json.loads(space["file_ids"]))
    info = file_info(owner, ids)
    ids = [a["id"] for a in info]
    datasets = [a for a in info if a["kind"] == "dataset"]
    available = skills.catalog(owner)
    skill, reason = skills.match(body.prompt, available)
    if reason != "explicit" and body.skill_hint and body.skill_hint != skill:
        if not any(
            s["name"] == body.skill_hint and s.get("implicit", True) for s in available
        ):
            raise ValueError("先前选择的技能已移除")
        skill, reason = body.skill_hint, "model"
    source = next((s["source"] for s in available if s["name"] == skill), None)
    selected = datasets[0] if len(datasets) == 1 else None
    history = (
        store.many(
            "SELECT role,content FROM messages WHERE owner=? AND session_id=? ORDER BY created DESC LIMIT 6",
            (owner, body.session_id),
        )
        if body.session_id
        else []
    )
    return {
        **delivery.setup(owner,body,ids),
        "task_type": "harness",
        "business": "feedback"
        if selected and selected["metadata"].get("domain") != "power"
        else "power",
        "input_id": selected["id"] if selected else None,
        "space_id": body.space_id,
        "file_ids": ids,
        "web_enabled": body.web_enabled,
        "effort": llm.request_effort.get(),
        "skill": skill,
        "skill_reason": reason,
        "skill_source": source,
        "step": 0,
        "needs_report": bool(
            re.search(
                r"(生成|导出|制作|输出|撰写|写).{0,8}报告|generate.{0,10}report",
                body.prompt,
                re.I,
            )
        ),
        "conversation": list(reversed(history)),
    }


def insert(db, owner, body, state):
    task_id, sid, now = (
        store.uid("task"),
        body.session_id or store.uid("session"),
        store.now(),
    )
    db.execute(
        "INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        (
            task_id,
            owner,
            sid,
            body.prompt,
            body.mode,
            "pending",
            store.dumps(state),
            "",
            "",
            now,
            now,
        ),
    )
    db.execute(
        "INSERT INTO messages VALUES(?,?,?,?,?,?)",
        (store.uid("msg"), owner, sid, "user", body.prompt, now),
    )
    return {"id": task_id, "session_id": sid, "status": "pending"}


def start(job, registry, running):
    task_id = job["id"]
    job_task = asyncio.create_task(run_task(task_id, registry))
    running[task_id] = job_task
    job_task.add_done_callback(lambda _: running.pop(task_id, None))


def active(db, owner):
    return db.execute(
        "SELECT 1 FROM tasks WHERE owner=? AND status IN ('pending','running')",
        (owner,),
    ).fetchone()


def submit(owner, body, registry, running):
    state = prepare(owner, body)
    with store.db() as db:
        db.execute("BEGIN IMMEDIATE")
        if active(db, owner):
            raise HTTPException(409, "已有任务运行中")
        job = insert(db, owner, body, state)
    start(job, registry, running)
    return job


def tick(registry, running, now=None):
    now = time.time() if now is None else now
    due = store.many(
        "SELECT id FROM harness_schedules WHERE enabled=1 AND next_due<=? ORDER BY next_due LIMIT 100",
        (now,),
    )
    for item in due:
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute(
                "SELECT * FROM harness_schedules WHERE id=? AND enabled=1 AND next_due<=?",
                (item["id"], now),
            ).fetchone()
            if not row or active(db, row["owner"]):
                continue
            next_due = (
                row["next_due"]
                + (int((now - row["next_due"]) // (row["minutes"] * 60)) + 1)
                * row["minutes"]
                * 60
            )
            try:
                body = RunInput.model_validate_json(row["payload"])
                state = prepare(row["owner"], body)
            except (ValueError, HTTPException) as exc:
                message = exc.detail if isinstance(exc, HTTPException) else str(exc)
                db.execute(
                    "UPDATE harness_schedules SET last_error=?,next_due=? WHERE id=?",
                    (message[:240], next_due, row["id"]),
                )
                continue
            state["schedule_id"] = row["id"]
            state["effort"] = row["effort"]
            job = insert(db, row["owner"], body, state)
            db.execute(
                "UPDATE harness_schedules SET next_due=?,last_task=?,last_error='' WHERE id=?",
                (next_due, job["id"], row["id"]),
            )
        mt = llm.request_model.set(row["model"])
        et = llm.request_effort.set(row["effort"])
        try:
            start(job, registry, running)
        finally:
            llm.request_model.reset(mt)
            llm.request_effort.reset(et)


async def scheduler(registry, running):
    while True:
        try:
            tick(registry, running)
        except Exception:
            LOG.exception("定时任务轮询失败")
        await asyncio.sleep(5)
