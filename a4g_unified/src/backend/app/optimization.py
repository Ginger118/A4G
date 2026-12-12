"""Minimax allocation on a versioned, synthetic transferable-load snapshot."""
from __future__ import annotations
from functools import lru_cache
import json
import math
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import storage as store, unified
from .reference import dictionary_file

TOLERANCE = 1e-7
DOMAIN_BINDINGS = {
    "active_power_mw": ("interplant_ac_line_state", "bus1_p", "L2"),
    "limit_mw": ("interplant_ac_line_para", "line_static_active_power_limit", "L1"),
}
RPC_REFERENCES = (
    "graph_model_api.GraphModelService.QueryElementState",
    "graph_model_api.GraphModelService.QueryElementStatic",
)

def marked_inputs(rows):
    indexed = {}
    for row in rows:
        if "adapter_input" not in row:
            continue
        key = row["adapter_input"]
        if key not in DOMAIN_BINDINGS or key in indexed:
            raise ValueError("演示字典含未知或重复的输入映射")
        indexed[key] = row
    return indexed


def resolve_references(domain, actions):
    fields = marked_inputs(domain)
    methods = marked_inputs(actions)
    if fields or methods:
        if fields.keys() != DOMAIN_BINDINGS.keys() or methods.keys() != fields.keys():
            raise ValueError("两个演示输入均须各自对应一个字段和一个接口")
        rpc_ids = tuple(methods[key].get("id") for key in DOMAIN_BINDINGS)
    else:
        rpc_ids = RPC_REFERENCES
        for key, (table, field, layer) in DOMAIN_BINDINGS.items():
            matches = [row for row in domain if (row["table"], row["field"], row["layer"]) == (table, field, layer)]
            if len(matches) != 1:
                raise ValueError(f"字典中的演示字段发生变化：{table}.{field}")
            fields[key] = matches[0]

    registered = {row["id"] for row in actions}
    if not all(rpc_ids) or len(set(rpc_ids)) != len(rpc_ids) or not set(rpc_ids) <= registered:
        raise ValueError("演示接口引用无效")

    bindings = []
    for key, (_, _, expected_layer) in DOMAIN_BINDINGS.items():
        row = fields[key]
        if row.get("layer") != expected_layer or not all(row.get(name) for name in ("source", "pointer", "table", "field")):
            raise ValueError(f"演示字段的层级或来源不完整：{key}")
        fragment = urlencode({"source": row["source"], "pointer": row["pointer"]})
        bindings.append({"input":key, "domain_field":f"{row['table']}.{row['field']}", "layer":expected_layer, "unit":"MW",
                         "link":f"/api/reference/bos_domain_dictionary/index.html#{fragment}"})
    if len({binding["domain_field"] for binding in bindings}) != len(bindings):
        raise ValueError("演示输入映射到了相同字段")
    return bindings, rpc_ids


@lru_cache(maxsize=1)
def adapter_references():
    domain = json.loads(dictionary_file("bos_domain_dictionary/dictionary.json").read_text(encoding="utf-8"))
    actions = json.loads(dictionary_file("bos_action_dictionary/actions.json").read_text(encoding="utf-8"))
    return resolve_references(domain, actions)


def teaching_bindings():
    return adapter_references()[0]


def init():
    store.execute("""CREATE TABLE IF NOT EXISTS unified_optimizations (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, body TEXT NOT NULL
    )""")

def minimize_group(rows, max_shift):
    """Return allocations and the least feasible worst ratio for one direction."""
    initial = [abs(row["active_power_mw"]) for row in rows]
    limits = [row["limit_mw"] for row in rows]
    lower = [max(0., value-max_shift) for value in initial]
    upper = [value+max_shift for value in initial]
    demand = math.fsum(initial)
    low = max(value/limit for value, limit in zip(lower, limits))
    high = max(value/limit for value, limit in zip(initial, limits))

    def capacity(ratio):
        return [min(bound, ratio*limit) for bound, limit in zip(upper, limits)]

    # Feasibility is monotone in the maximum permitted ratio.
    for _ in range(50):
        mid = (low+high)/2
        if math.fsum(capacity(mid)) >= demand:
            high = mid
        else:
            low = mid
    ceilings = capacity(high)
    values = [max(floor, min(old, ceiling)) for floor, old, ceiling in zip(lower, initial, ceilings)]
    remaining = demand-math.fsum(values)
    for index, ceiling in enumerate(ceilings):
        addition = max(0., min(remaining, ceiling-values[index]))
        values[index] += addition
        remaining -= addition
    if abs(remaining) > TOLERANCE:
        raise ValueError("无法保持当前方向有功总量")
    return values, high

def optimize(rows, max_shift, target_percent):
    results = {}
    groups = (
        [row for row in rows if row["active_power_mw"] >= 0],
        [row for row in rows if row["active_power_mw"] < 0],
    )
    for sign, group in zip((1,-1), groups):
        if not group:
            continue
        allocation, bound = minimize_group(group, max_shift)
        if abs(math.fsum(allocation)-math.fsum(abs(r["active_power_mw"]) for r in group)) > TOLERANCE:
            raise ValueError("方向总有功校验失败")
        for row, magnitude in zip(group, allocation):
            old, limit = row["active_power_mw"], row["limit_mw"]
            new = sign*magnitude
            if abs(new-old) > max_shift+TOLERANCE or magnitude/limit > bound+TOLERANCE:
                raise ValueError("调节上限或比值校验失败")
            results[row["line_id"]] = {"line_id":row["line_id"], "limit_mw":limit,
                "before_mw":old, "after_mw":new, "delta_mw":new-old,
                "before_percent":abs(old)/limit*100, "after_percent":magnitude/limit*100}

    ordered = [results[row["line_id"]] for row in rows]
    before = max(row["before_percent"] for row in ordered)
    after = max(row["after_percent"] for row in ordered)
    if after > before+TOLERANCE:
        raise ValueError("优化后的最大比值超过基线")
    return {"rows":ordered, "before_percent":before, "after_percent":after,
            "target_met":after<=target_percent+TOLERANCE,
            "before_over_limit":sum(row["before_percent"]>100+TOLERANCE for row in ordered),
            "after_over_limit":sum(row["after_percent"]>100+TOLERANCE for row in ordered)}

class OptimizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, strict=True)
    expected_version: int = Field(ge=1)
    max_shift_mw: float = Field(ge=0, le=1000, default=20)
    target_percent: float = Field(gt=0, le=100, default=100)

def build_router(actor):
    router = APIRouter(prefix="/api/unified/optimization")

    @router.get("/latest")
    def latest(user=Depends(actor)):
        row = store.one("SELECT body FROM unified_optimizations WHERE owner=? ORDER BY rowid DESC LIMIT 1", (user["id"],))
        return json.loads(row["body"]) if row else None

    @router.post("")
    def run(body: OptimizeRequest, user=Depends(actor)):
        owner = user["id"]
        snapshot = unified.latest(owner)
        if snapshot["version"] != body.expected_version:
            raise HTTPException(409, "演示快照已更新，请刷新数据后运行")
        try:
            bindings, rpc_ids = adapter_references()
        except (OSError, ValueError) as exc:
            raise HTTPException(503, "演示字段字典不可用或版本不匹配") from exc
        try:
            rows = unified.clean_rows(snapshot["rows"])
            result = optimize(rows, body.max_shift_mw, body.target_percent)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        record = {
            **result, "id":store.uid("opt"), "created":store.now(),
            "snapshot_version":snapshot["version"], "source":snapshot["source"],
            "objective":"minimize_max_active_power_ratio",
            "max_shift_mw":body.max_shift_mw, "target_percent":body.target_percent,
            "bindings":bindings,
            "rpc_references":[{"id":rpc_id,"link":f"/api/reference/bos_action_dictionary/index.html#{urlencode({'rpc':rpc_id})}"}
                              for rpc_id in rpc_ids],
            "steps":["读取并校验演示快照","计算方向内最小最大比值分配","校验总量、调节上限与目标"],
        }
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            current = db.execute("SELECT max(version) FROM unified_versions WHERE owner=?", (owner,)).fetchone()[0]
            if current != snapshot["version"]:
                raise HTTPException(409, "计算期间演示快照已更新，请刷新数据")
            db.execute("INSERT INTO unified_optimizations(id,owner,body) VALUES(?,?,?)",
                       (record["id"],owner,store.dumps(record)))
        return record

    return router
