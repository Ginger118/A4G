"""Read current application records in one owner-scoped SQLite snapshot."""

import hashlib
import json
import re
from .. import storage as store
from ..bos import repository as bos
from ..bos.installation import business_path, private_directory
from . import record_sources


def names(q):
    quoted = re.findall(r'[`“「"]([^`”」"]{1,120})[`”」"]', q)
    ids = re.findall(r"[A-Za-z][A-Za-z0-9_.-]{2,}", q)
    return list(
        dict.fromkeys(
            quoted
            + [
                v
                for v in ids
                if v.lower()
                not in {
                    "bos",
                    "rpc",
                    "pdf",
                    "word",
                    "docx",
                    "markdown",
                    "txt",
                    "webdav",
                    "nextcloud",
                    "onedrive",
                    "icloud",
                    "dropbox",
                }
            ]
        )
    )


def match_rows(q, rows, keys, terms):
    def searchable(row):
        return " ".join(str(row.get(k) or "") for k in keys).casefold()

    if terms:
        return [r for r in rows if all(t.casefold() in searchable(r) for t in terms)]
    scored = []
    for r in rows:
        vals = [str(r.get(k) or "") for k in keys]
        hits = [len(v) for v in vals if len(v) > 1 and v.casefold() in q.casefold()]
        if hits:
            scored.append((max(hits), r))
    if scored:
        top = max(s for s, _ in scored)
        return [r for s, r in scored if s == top]
    if re.search(
        "多少|数量|几[种条类个项]|所有|全部|哪些|列出|清单|目录|列表|最近|最新", q
    ):
        return rows
    return []


def lookup(owner, q, task_id=None):
    # Keep delivery clauses out of search terms.
    query = re.split(
        r"[，,；;。]\s*(?:然后|再|并|请)?(?:导出|生成|保存|存到|整理成|写成|制作)", q
    )[0]
    if record_sources.MARKER.search(query) and not re.search(
        "数据库(?:有哪些|接入了哪些)数据源", query
    ):
        return record_sources.lookup(owner, query)
    terms = names(query)
    source = ""
    lines = []
    count = 0
    revision = ""
    with store.db() as db:
        db.execute("BEGIN")
        if re.search("业务目录|业务分类|业务子项", query):
            path = business_path()
            has_business_catalog = path.is_file()
            if has_business_catalog:
                source = "本机 BOS 目录/section_business.json" if private_directory() else "data/section_business.json"
                raw = path.read_bytes()
                rows = json.loads(raw)["categories"]
            else:
                source = "bos_business_categories"
                definitions = bos.definitions(source, db)
                rows = [
                    {"code": r["id"], "label": r["label"], "sub": []}
                    for r in definitions
                ]
                raw = store.dumps(definitions).encode()
            chosen = [
                r for r in rows if any(v in query for v in [r["label"], *r["sub"]])
            ]
            chosen = chosen or ([] if terms else rows)
            count = len(chosen)
            revision = hashlib.sha256(raw).hexdigest()[:12]
            lines = [f"{r['code']} {r['label']}：{'、'.join(r['sub'])}" for r in chosen]
            if chosen and has_business_catalog:
                lines.insert(
                    0, f"共 {count} 类、{sum(len(r['sub']) for r in chosen)} 个子项。"
                )
        elif re.search("观测|读数|最新值", query):
            source = "bos_observations"
            filters = ["owner=?"]
            args = [owner]
            for word, col in [
                ("项目", "project"),
                ("场景", "scene"),
                ("断面", "snapshot"),
                ("设备", "device"),
                ("字段", "field_key"),
            ]:
                m = re.search(word + r"\s*[=:：]\s*([^\s，,;；。?？]+)", query)
                if m:
                    filters.append(col + "=? COLLATE NOCASE")
                    args.append(m[1])
                    terms = [t for t in terms if t.casefold() != m[1].casefold()]
            for t in terms:
                filters.append(
                    "(field_key=? COLLATE NOCASE OR device=? COLLATE NOCASE OR scene=? COLLATE NOCASE OR project=? COLLATE NOCASE OR snapshot=? COLLATE NOCASE)"
                )
                args.extend([t] * 5)
            # Natural Chinese field labels also resolve to their declared keys.
            if "field_key=? COLLATE NOCASE" not in filters and not terms:
                fields = bos.fields(owner, db)
                matches = [
                    (len(v), r["key"])
                    for r in fields
                    for v in (r.get("label"), *(r.get("aliases") or []))
                    if isinstance(v, str) and len(v) > 1 and v in query
                ]
                if matches:
                    keys = sorted(
                        {k for n, k in matches if n == max(a for a, _ in matches)}
                    )
                    filters.append("field_key IN (" + ",".join("?" for _ in keys) + ")")
                    args.extend(keys)
            where = " AND ".join(filters)
            base = " FROM bos_observations WHERE " + where
            count = db.execute("SELECT count(*)" + base, args).fetchone()[0]
            rows = db.execute(
                "SELECT *" + base + " ORDER BY recorded_at DESC,id DESC LIMIT 8", args
            )
            lines = [
                f"#{r['id']} {r['project']} / {r['scene']} / {r['snapshot']} / {r['device']} · {r['field_key']} = {json.loads(r['value'])} {r['unit'] or ''}（{r['recorded_at']}，{r['source']}）"
                for r in rows
            ]
        elif re.search("执行记录|任务记录|文件记录", query):
            assets = "文件记录" in query
            source = "assets" if assets else "tasks"
            select = "id,name,kind,created" if assets else "id,prompt,status,updated"
            where = (
                "owner=? AND kind IN ('dataset','knowledge','attachment','report')"
                if assets
                else "owner=? AND id!=?"
            )
            args = [owner] if assets else [owner, task_id or ""]
            for t in terms:
                where += (
                    " AND instr(lower("
                    + ("name" if assets else "prompt")
                    + "),lower(?))>0"
                )
                args.append(t)
            base = f" FROM {source} WHERE {where}"
            count = db.execute("SELECT count(*)" + base, args).fetchone()[0]
            lines = [
                " · ".join(str(v)[:180] for v in row)
                for row in db.execute(
                    "SELECT "
                    + select
                    + base
                    + " ORDER BY "
                    + ("created" if assets else "updated")
                    + " DESC LIMIT 8",
                    args,
                )
            ]
        elif re.search("接口|rpc|动作字典|字段", query, re.I):
            if re.search("接口|rpc", query, re.I):
                source = "bos_rpc_declarations"
                rows = bos.operations(db)
                keys = ["name", "service", "label", "business", "domain"]
                detail = ["name", "label", "request", "response"]
            elif "动作字典" in query:
                source = "bos_action_contracts"
                rows = bos.actions(db)
                keys = ["id", "name", "label"]
                detail = ["id", "name", "label"]
            else:
                source = "bos_fields"
                rows = bos.fields(owner, db)
                keys = ["key", "label", "device_type", "json_path"]
                detail = ["key", "label", "unit", "description"]
            found = match_rows(query, rows, keys, terms)
            count = len(found)
            lines = [
                " · ".join(str(r[k])[:160] for k in detail if r.get(k))
                for r in found[:12]
            ]
            revision = bos.revision(owner, db)["catalog_revision"][-20:]
        elif re.search("有哪些表|哪些数据|什么表|有什么|数据源|已接入", query):
            source = "A4G 已接入的数据源"
            lines = [
                "BOS 字段字典 · " + str(len(bos.fields(owner, db))) + " 个可见字段",
                "RPC 接口 · " + str(len(bos.operations(db))) + " 项",
                "动作字典 · " + str(len(bos.actions(db))) + " 项",
            ]
            for table, label in [
                ("bos_observations", "观测"),
                ("assets", "文件"),
                ("tasks", "任务"),
            ]:
                where = {
                    "assets": " AND kind IN ('dataset','knowledge','attachment','report')",
                    "tasks": " AND id!=?",
                }.get(table, "")
                args = (owner, task_id or "") if table == "tasks" else (owner,)
                n = db.execute(
                    f"SELECT count(*) FROM {table} WHERE owner=?" + where, args
                ).fetchone()[0]
                lines.append(f"{label} · {n} 条本账号记录")
            count = len(lines)
        else:
            return {
                "answer": "请指定要查的记录，例如 BOS 字段、最新观测、RPC 接口、两级业务目录、文件记录或任务记录。",
                "source": "",
                "count": 0,
                "read_at": store.now(),
            }
    now = store.now()
    head = (
        f"匹配 {count} 条"
        + (f"，展示前 {len(lines)} 条" if count > len(lines) else "")
        + "。"
    )
    body = "\n".join(lines) if lines else "未找到符合条件的记录。"
    answer = f"{head}\n{body}\n\n来源：{source} · 查询时间 {now}" + (
        f" · 版本 {revision}" if revision else ""
    )
    return {
        "answer": answer,
        "source": source,
        "count": count,
        "read_at": now,
        "revision": revision,
    }


async def query_records(args, ctx):
    result = lookup(ctx.owner, args.query, ctx.task_id)
    ctx.state["record_answer"] = result
    return result
