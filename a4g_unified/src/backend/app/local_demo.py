"""Local WSC planning. Actions observe a fixed scene or calculate derived values."""

import hashlib
import json
import math
import operator
from collections import defaultdict, deque
from functools import lru_cache
from typing import Literal

from .sessions import ensure_writable
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import storage as store
from .config import settings
from .optimization import teaching_bindings

TARGETS = {"space":"空间", "time":"时间", "spacetime":"时空"}
Origin = Literal["manual", "ai_tool", "local_intent"]
Goal = Literal["space", "time", "spacetime", "all"]
Comparison = Literal["gte", "lte", "gt", "lt", "eq"]
COMPARISONS = {
    "gte": ("≥", operator.ge), "lte": ("≤", operator.le),
    "gt": (">", operator.gt), "lt": ("<", operator.lt), "eq": ("=", operator.eq),
}

def init():
    store.execute("""CREATE TABLE IF NOT EXISTS local_demo_runs (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, body TEXT NOT NULL
    )""")

@lru_cache(maxsize=1)
def scene():
    raw = (settings.root / "data/left_graph_demo.json").read_bytes()
    payload = json.loads(raw)
    payload["sha256"] = hashlib.sha256(raw).hexdigest()
    return payload

def legacy_catalog(fixture):
    entities = fixture["entities"]
    ticks = fixture["observed_at"]
    limits = [f"limit:{e['id']}" for e in entities]
    observations = [[f"power:{e['id']}:{i}" for e in entities] for i in range(len(ticks))]
    actions = [
        {"id":"window", "name":"绑定演示断面", "inputs":["scene"], "outputs":["window"]},
        *({"id":f"observe-{i}", "name":f"读取 {ticks[i][11:16]} 观测",
           "inputs":["window"], "outputs":fields}
          for i,fields in enumerate(observations)),
        {"id":"space", "name":"计算空间指标", "inputs":[*limits,*observations[-1]], "outputs":["metric:space"]},
        {"id":"time", "name":"计算时间指标", "inputs":[f"limit:{fixture['time_entity']}",
         *(f"power:{fixture['time_entity']}:{i}" for i in range(len(ticks)))], "outputs":["metric:time"]},
        {"id":"spacetime", "name":"计算时空指标",
         "inputs":[*limits,*(key for fields in observations for key in fields)], "outputs":["metric:spacetime"]},
    ]
    return actions

def catalog(fixture):
    actions = legacy_catalog(fixture)
    if fixture.get("graph_version") != 2:
        return actions
    measures = [f"samples:{e['id']}" for e in fixture["entities"]]
    ticks = range(len(fixture["observed_at"]))
    return actions[:1+len(fixture["observed_at"])] + [
        {"id":"entity", "name":"计算各线路断面指标", "inputs":[
            k for e in fixture["entities"] for k in
            [f"limit:{e['id']}",*(f"power:{e['id']}:{i}" for i in ticks)]], "outputs":measures},
        *({"id":k,"name":f"按{label}聚合线路指标","inputs":measures,"outputs":["metric:"+k]}
          for k,label in [("space","空间"),("time","时间")]),
        {"id":"spacetime","name":"合并时空统计","inputs":["metric:space","metric:time"],"outputs":["metric:spacetime"]},
    ]

def summarize(samples, action):
    values = list(samples.values())
    exceeded = sum(v > 100 for v in values)
    axes = [{"name":n,"value":v,"scale":scale,"formula":formula} for n,v,scale,formula in [
        ("最大限值比",max(values),150,"max(r)"),("平均限值比",sum(values)/len(values),150,"mean(r)"),
        ("越限占比",100*exceeded/len(values),100,"count(r > 100) / count(r) × 100")]]
    return {"axes":axes,"samples":len(values),"exceeded":exceeded,"sources":action["inputs"],
            "action":action["id"],"unit":"%","values":samples}

def choose(actions, known, used, goals):
    """Trace missing fields back to producers, then rank ready actions."""
    missing = {key for key in goals if key not in known}
    wanted = set(missing)
    relevant = set()
    queue = sorted(missing)
    producers = {key:action for action in actions for key in action["outputs"]}
    for key in queue:
        action = producers.get(key)
        if not action or action["id"] in relevant:
            continue
        relevant.add(action["id"])
        for field in action["inputs"]:
            if field not in wanted and field not in known:
                wanted.add(field)
                queue.append(field)
    candidates = []
    for index, action in enumerate(actions):
        if action["id"] not in relevant or action["id"] in used or not all(k in known for k in action["inputs"]):
            continue
        produced = set(action["outputs"])-known.keys()
        if not produced:
            continue
        ready = sum(
            (set(other["inputs"])-known.keys()) <= produced
            for other in actions if other["id"] in relevant
            and (set(other["inputs"])-known.keys()) & produced
        )
        gain = len(produced & missing)
        candidates.append(((-gain,-ready,index),action,
                           f"直接产出 {gain} 个目标指标" if gain else f"补齐前置数据，可解锁 {ready} 个动作"))
    if not candidates:
        return None
    _, action, reason = min(candidates)
    return action, reason

def choose_kes(actions, known, used, goals, max_depth=7, max_states=5000):
    """Adapt V0.7 relevantApis / bfsPlan / searchCandidate to unknown measurements.

    Plan over available keys; the executor alone reads the observations. A
    route predicts how to obtain goal metrics, never their numerical values.
    Monotone action signatures allow deduplication by the known field set.
    """
    initial = frozenset(known)
    missing = frozenset(goals) - initial
    info = {"mode":"unreachable", "explored_states":0, "plan":[]}
    if not missing:
        return None, "所需指标均已取得", info
    specs = [(action, frozenset(action["inputs"]), frozenset(action["outputs"]))
             for action in actions if action["id"] not in used]
    producers = defaultdict(list)
    for index, (_, _, outputs) in enumerate(specs):
        for key in outputs:
            producers[key].append(index)
    needed = set(missing)
    pending = list(missing)
    relevant = set()
    while pending:
        for index in producers[pending.pop()]:
            if index in relevant:
                continue
            relevant.add(index)
            prereqs = specs[index][1] - initial - needed
            pending.extend(prereqs)
            needed.update(prereqs)
    ordered = [spec for index, spec in enumerate(specs) if index in relevant]
    queue = deque([(initial, ())])
    visited = {initial}
    limited = False
    by_id = {a["id"]:a for a, _, _ in ordered}
    while queue:
        keys, path = queue.popleft()
        info["explored_states"] += 1
        if missing <= keys:
            info.update(mode="bfs", plan=list(path))
            reason = f"KES 搜索了 {info['explored_states']} 个知识状态，预计 {len(path)} 步取得目标指标。本次只执行首步。"
            return by_id[path[0]], reason, info
        for action, inputs, outputs in ordered:
            if not inputs <= keys or outputs <= keys:
                continue
            next_keys = keys | outputs
            if next_keys in visited:
                continue
            if len(path) >= max_depth or len(visited) >= max_states:
                limited = True
                continue
            visited.add(next_keys)
            queue.append((next_keys, (*path, action["id"])))
    if limited:
        # Rank ready actions by direct goal gains, unlocked actions, then
        # newly acquired relevant fields. Equal ranks retain catalog order.
        ready = []
        for action, inputs, outputs in ordered:
            if inputs <= initial and not outputs <= initial:
                gains = outputs - initial
                unlocked = sum(bool(required - initial) and required - initial <= gains
                               for _, required, _ in ordered)
                ready.append(((len(gains & missing), unlocked, len(gains & needed)), action))
        if ready:
            (direct, unlocked, _), action = max(ready, key=lambda pair: pair[0])
            info.update(mode="frontier", plan=[action["id"]])
            reason = f"KES 有限搜索暂未覆盖完整路径。本步可获得 {direct} 个目标字段，解锁 {unlocked} 个相关动作。"
            return action, reason, info
    return None, "目标依赖无法从当前已知字段和可执行动作取得", info

def finish_goal(run):
    threshold = run.get("threshold")
    if threshold is None:
        run.update(status="complete", reason="所选指标均已计算")
        return
    op = run.get("op", "gte")
    symbol, compare = COMPARISONS[op]
    values = {}
    matches = []
    for key in run["goals"]:
        value = next(a["value"] for a in run["known"][key]["axes"] if a["name"] == run["axis"])
        values[key] = value
        # Tolerate only arithmetic roundoff. Never compare rounded UI labels.
        at_boundary = math.isclose(value, threshold, rel_tol=1e-12, abs_tol=1e-12)
        matches.append(compare(threshold if at_boundary else value, threshold))
    matched = all(matches)
    readings = "、".join(f"{TARGETS[k.split(':')[1]]} {v:.6g}%" for k,v in values.items())
    run["evaluation"] = {"axis":run["axis"], "op":op, "threshold":threshold, "values":values, "met":matched}
    reason = f"{run['axis']} {symbol} {threshold:g}% · {readings} · "
    run.update(status="complete" if matched else "blocked",
               reason=reason + ("快照观测已满足" if matched else "未满足，现有动作仅能读取和计算此快照"))

def metric(action, known):
    ratios = []
    for field in action["inputs"]:
        if field.startswith("power:"):
            entity = field.split(":")[1]
            ratios.append(100*abs(known[field])/known[f"limit:{entity}"])
    maximum, mean = max(ratios), sum(ratios)/len(ratios)
    exceeded = sum(value>100 for value in ratios)
    return {
        "axes":[
            {"name":"最大限值比","value":maximum,"formula":"max(|P| / L) × 100","scale":150},
            {"name":"平均限值比","value":mean,"formula":"mean(|P| / L) × 100","scale":150},
            {"name":"越限占比","value":100*exceeded/len(ratios),"formula":"count(|P| > L) / 样本数 × 100","scale":100},
        ],
        "unit":"%", "samples":len(ratios), "exceeded":exceeded,
        "sources":action["inputs"], "action":action["id"],
    }

def execute(action, run):
    fixture = run["fixture"]
    action_id = action["id"]
    if action_id == "window":
        return {"window":fixture["observed_at"]}
    if action_id.startswith("observe-"):
        index = int(action_id.removeprefix("observe-"))
        return {f"power:{entity['id']}:{index}":entity["power_mw"][index] for entity in fixture["entities"]}
    if fixture.get("graph_version") == 2:
        known = run["known"]
        if action_id == "entity":
            return {f"samples:{e['id']}":{f"{e['id']}:{i}":100*abs(known[f"power:{e['id']}:{i}"])/known[f"limit:{e['id']}"]
                    for i in range(len(fixture["observed_at"]))} for e in fixture["entities"]}
        if action_id == "spacetime":
            samples = known["metric:time"]["values"]
            if samples != known["metric:space"]["values"]:
                raise ValueError("时空分组样本范围不一致")
            result = summarize(samples,action)
        else:
            samples = {k:v for key in action["inputs"] for k,v in known[key].items()}
            groups = {}
            for key,value in samples.items():
                entity,tick = key.split(":")
                groups.setdefault(tick if action_id=="space" else entity,{})[key]=value
            summaries = {k:summarize(v,action) for k,v in groups.items()}
            selected = str(len(fixture["observed_at"])-1) if action_id=="space" else fixture["time_entity"]
            result = {**summaries[selected],"scope":selected,"groups":summaries,"values":samples}
        return {"metric:"+action_id:result}
    return {f"metric:{action_id}":metric(action,run["known"])}

def view(run):
    # Fixture observations are released only as their read steps complete.
    fixture = run["fixture"]
    return {**{k:v for k,v in run.items() if k != "fixture"},
            "scene":{k:fixture[k] for k in ("id","version","sha256","observed_at","time_entity")},
            "entities":[{k:e[k] for k in ("id","name","limit_mw")} for e in fixture["entities"]],
            "actions":catalog(fixture),"bindings":teaching_bindings()}

class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

class Start(Strict):
    session_id: str = Field(default="",max_length=100,pattern=r"^[A-Za-z0-9_-]*$")
    scene_id: Literal["line-loading"] = "line-loading"
    target: Goal = "all"
    origin: Origin = "manual"
    axis: Literal["最大限值比","平均限值比","越限占比"] = "平均限值比"
    threshold: float | None = Field(default=None,ge=0,le=150)
    op: Comparison = "gte"
    goal_text: str = Field(default="", max_length=6000)
    planner: Literal["kes"] | None = None

class Revision(Strict):
    revision: int = Field(ge=0)

class Step(Revision):
    planner: Literal["kes"] | None = None

def new_run(fixture, target, origin, status="running"):
    goals = [f"metric:{k}" for k in (TARGETS if target=="all" else (target,))]
    known = {"scene":fixture["id"],**{f"limit:{e['id']}":e["limit_mw"] for e in fixture["entities"]}}
    return {"id":store.uid("demo") if status=="running" else "", "fixture":fixture,
            "target":target,"origin":origin,"goals":goals,"initial":known,"known":dict(known),
            "events":[],"revision":0,"status":status,"reason":"","created":store.now()}

def build_router(actor):
    router = APIRouter(prefix="/api/unified/local-demo")

    @router.get("/scene")
    def preview(user=Depends(actor)):
        return view(new_run({**scene(),"graph_version":2},"all","manual",status="idle"))

    @router.get("/latest")
    def latest(user=Depends(actor)):
        row = store.one("SELECT body FROM local_demo_runs WHERE owner=? ORDER BY rowid DESC LIMIT 1",(user["id"],))
        return view(json.loads(row["body"])) if row else None

    @router.get("/history")
    def history(user=Depends(actor)):
        return [view(json.loads(row["body"])) for row in store.many(
            "SELECT body FROM local_demo_runs WHERE owner=? ORDER BY rowid DESC LIMIT 60",(user["id"],))]

    @router.post("/start",operation_id="start_local_demo")
    def start(body: Start,user=Depends(actor)):
        ensure_writable(user['id'],body.session_id)
        run = new_run({**scene(),"graph_version":2},body.target,body.origin)
        run.update(session_id=body.session_id or store.uid("session"), axis=body.axis, threshold=body.threshold, op=body.op, goal_text=body.goal_text)
        if body.planner:
            run["planner"] = body.planner
        response = view(run)
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            previous = db.execute("SELECT body FROM local_demo_runs WHERE owner=? ORDER BY rowid DESC LIMIT 1",(user["id"],)).fetchone()
            if previous:
                old = json.loads(previous["body"])
                if old["status"] == "running":
                    raise HTTPException(409,"已有演示，请继续播放或重置后再启动")
            db.execute("INSERT INTO local_demo_runs VALUES (?,?,?)",(run["id"],user["id"],store.dumps(run)))
        return response

    def change(run_id, revision, owner, cancel=False, planner=None):
        with store.db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT body FROM local_demo_runs WHERE id=? AND owner=?",(run_id,owner)).fetchone()
            if not row:
                raise HTTPException(404,"演示不存在")
            run = json.loads(row["body"])
            if run["revision"] != revision or run["status"] != "running":
                raise HTTPException(409,"演示状态已更新，请读取最新记录")
            if cancel:
                run.update(status="cancelled",reason="用户重置")
            elif len(run["events"]) >= 12:
                run.update(status="blocked",reason="步数预算已用尽")
            else:
                known = run["known"]
                if planner is not None:
                    run["planner"] = planner
                actions = catalog(run["fixture"])
                used = {event["action"] for event in run["events"]}
                search_info = None
                if run.get("planner") == "kes":
                    action, reason, search_info = choose_kes(actions, known, used, run["goals"])
                else:
                    action, reason = choose(actions, known, used, run["goals"]) or (None, "没有输入齐备且能推进目标的动作")
                if action is None:
                    run.update(status="blocked", reason=reason)
                else:
                    before = len(known)
                    outputs = execute(action,run)
                    if set(outputs) != set(action["outputs"]):
                        raise HTTPException(422,"输出未通过演示契约")
                    known.update(outputs)
                    event = {"seq":len(run["events"])+1,"action":action["id"],"label":action["name"],"reason":reason,
                             "inputs":action["inputs"],"outputs":outputs,"before":before,"after":len(known)}
                    if search_info is not None:
                        event["search"] = search_info
                    run["events"].append(event)
                    if all(k in known for k in run["goals"]):
                        finish_goal(run)
            run["revision"] += 1
            run["updated"] = store.now()
            db.execute("UPDATE local_demo_runs SET body=? WHERE id=? AND owner=?",(store.dumps(run),run_id,owner))
        return view(run)

    @router.get("/{run_id}")
    def get_run(run_id: str,user=Depends(actor)):
        row = store.one("SELECT body FROM local_demo_runs WHERE id=? AND owner=?",(run_id,user["id"]))
        if not row:
            raise HTTPException(404,"演示不存在")
        return view(json.loads(row["body"]))

    @router.post("/{run_id}/step")
    def step(run_id: str,body: Step,user=Depends(actor)):
        return change(run_id,body.revision,user["id"],planner=body.planner)

    @router.post("/{run_id}/cancel")
    def cancel(run_id: str,body: Revision,user=Depends(actor)):
        return change(run_id,body.revision,user["id"],cancel=True)

    return router
