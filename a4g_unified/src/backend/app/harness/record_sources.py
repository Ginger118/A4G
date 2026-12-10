"""Named, read-only SQLite datasets with explicit projection and account scope."""

import json
import re
import sqlite3
import time
from pathlib import Path

from .. import storage
from ..config import settings

IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,63}")
MARKER = re.compile(r"(?:外部数据源|业务数据源|数据源)")


def quoted_identifier(name):
    if not isinstance(name, str) or not IDENTIFIER.fullmatch(name):
        raise ValueError("数据源配置含无效列名或表名")
    return '"' + name + '"'


def configured(owner):
    path = settings.runtime / "record-sources.json"
    if not path.is_file():
        return []
    try:
        sources = json.loads(path.read_bytes())["sources"]
        if not isinstance(sources, list):
            raise ValueError()
        user = storage.one("SELECT username FROM users WHERE id=?", (owner,))
        return [
            s
            for s in sources
            if isinstance(s, dict)
            and isinstance(s.get("users"), list)
            and user
            and user["username"] in s["users"]
        ]
    except (OSError, ValueError, TypeError, KeyError) as exc:
        raise ValueError("无法读取业务数据源配置") from exc


def reply(answer, source="", count=0):
    now = storage.now()
    if source:
        answer += f"\n\n来源：{source} · 查询时间 {now}"
    return {
        "answer": answer,
        "source": source,
        "count": count,
        "read_at": now,
        "revision": "",
    }


def read(source, owner, query):
    columns = source["columns"]
    if not isinstance(columns, list) or not 1 <= len(columns) <= 16:
        raise ValueError("请选择 1 至 16 列")
    projection = [quoted_identifier(c) for c in columns]
    table = quoted_identifier(source["table"])
    order = source["order_by"]
    if order not in columns:
        raise ValueError("排序列须包含在公开列内")
    condition = []
    args = []
    if source.get("scope") == "owner":
        condition.append(quoted_identifier(source["owner_column"]) + "=?")
        args.append(owner)
    elif source.get("scope") != "shared":
        raise ValueError("请显式选择按账号过滤或共享数据源")
    keyword = re.search(
        r"(?:关键词|关键字|包含|筛选)\s*[=:：]?\s*([^，,。；;\n]{1,100})", query
    )
    if keyword:
        condition.append(
            "("
            + " OR ".join(
                "instr(lower(CAST(" + c + " AS TEXT)),lower(?))>0" for c in projection
            )
            + ")"
        )
        args.extend([keyword[1].strip()] * len(columns))
    path = Path(source["path"]).expanduser()
    if not path.is_absolute() or not path.is_file():
        raise ValueError("数据文件未挂载")
    if path.resolve() == (settings.runtime / "agent.sqlite3").resolve():
        raise ValueError("内置账号库只由专用业务查询访问")
    where = " WHERE " + " AND ".join(condition) if condition else ""
    base = " FROM " + table + where
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)
    try:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA trusted_schema=OFF")
        deadline = time.monotonic() + 2
        db.set_progress_handler(lambda: int(time.monotonic() > deadline), 2500)
        db.execute("BEGIN")
        if not db.execute(
            "SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?",
            (source["table"],),
        ).fetchone():
            raise ValueError("登记的表不可用")
        actual = {r[1] for r in db.execute("PRAGMA table_info(" + table + ")")}
        if not set(columns).issubset(actual) or (
            source["scope"] == "owner" and source["owner_column"] not in actual
        ):
            raise ValueError("数据表结构已更新，请核对登记列")
        count = db.execute("SELECT count(*)" + base, args).fetchone()[0]
        # Truncate text inside SQLite, never materialize BLOB columns in the response.
        small = [
            "CASE WHEN typeof("
            + c
            + ")='blob' THEN '[二进制]' ELSE substr(CAST("
            + c
            + " AS TEXT),1,160) END"
            for c in projection
        ]
        rows = db.execute(
            "SELECT "
            + ",".join(small)
            + base
            + " ORDER BY "
            + quoted_identifier(order)
            + " DESC LIMIT 8",
            args,
        ).fetchall()
    finally:
        db.close()
    label = source["label"] + " / " + source["table"]
    lines = [f"匹配 {count} 条，显示 {len(rows)} 条。"]
    lines.extend(
        " · ".join(f"{k}={v if v is not None else '空'}" for k, v in zip(columns, r))
        for r in rows
    )
    if not rows:
        lines.append("未找到符合条件的记录。")
    return reply("\n".join(lines), label, count)


def lookup(owner, query):
    try:
        sources = configured(owner)
        if not sources:
            return reply("当前账号尚未配置外部业务数据源。")
        selected = [
            s
            for s in sources
            if any(
                isinstance(v, str) and v and v.casefold() in query.casefold()
                for v in (s["id"], s["label"])
            )
        ]
        if len(selected) != 1:
            labels = "、".join(s["label"] for s in sources)
            return reply(
                "请指定一个可见数据源：" + labels + "。可附加“关键词=…”筛选记录。"
            )
        return read(selected[0], owner, query)
    except (OSError, KeyError, TypeError, ValueError, sqlite3.Error):
        return reply("本次未取得数据。请检查数据源挂载、表字段配置，或稍后重试。")
