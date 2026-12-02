"""Local WSC teaching replay. All actions read fixture data or calculate derived values."""

import hashlib
import json
from functools import lru_cache
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import storage as store
from .config import settings
from .optimization import teaching_bindings

TARGETS = {"space":"空间", "time":"时间", "spacetime":"时空"}
Origin = Literal["manual", "ai_tool", "local_intent"]
Goal = Literal["space", "time", "spacetime", "all"]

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
    scene_id: Literal["line-loading"] = "line-loading"
    target: Goal = "all"
    origin: Origin = "manual"
    axis: Literal["最大限值比","平均限值比","越限占比"] = "平均限值比"
    threshold: float | None = Field(default=None,ge=0,le=150)

class Revision(Strict):
    revision: int = Field(ge=0)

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
        run = new_run({**scene(),"graph_version":2},body.target,body.origin)
        run.update(axis=body.axis,threshold=body.threshold)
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

    def change(run_id, revision, owner, cancel=False):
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
                search = choose(catalog(run["fixture"]),known,{event["action"] for event in run["events"]},run["goals"])
                if search is None:
                    run.update(status="blocked",reason="没有输入齐备且能推进目标的动作")
                else:
                    action, reason = search
                    before = len(known)
                    outputs = execute(action,run)
                    if set(outputs) != set(action["outputs"]):
                        raise HTTPException(422,"输出未通过演示契约")
                    known.update(outputs)
                    run["events"].append({"seq":len(run["events"])+1,"action":action["id"],"label":action["name"],
                                          "reason":reason,"inputs":action["inputs"],"outputs":outputs,
                                          "before":before,"after":len(known)})
                    if all(k in known for k in run["goals"]):
                        threshold=run.get("threshold")
                        if threshold is None:
                            run.update(status="complete",reason="所选指标均已计算")
                        else:
                            values=[next(a["value"] for a in known[k]["axes"] if a["name"]==run["axis"]) for k in run["goals"]]
                            met=all(v >= threshold for v in values)
                            run.update(status="complete" if met else "blocked", reason=f"{run['axis']}目标 ≥ {threshold:g}% · "+("已满足" if met else "未满足，当前观测动作已用尽"))
            run["revision"] += 1
            db.execute("UPDATE local_demo_runs SET body=? WHERE id=? AND owner=?",(store.dumps(run),run_id,owner))
        return view(run)

    @router.post("/{run_id}/step")
    def step(run_id: str,body: Revision,user=Depends(actor)):
        return change(run_id,body.revision,user["id"])

    @router.post("/{run_id}/cancel")
    def cancel(run_id: str,body: Revision,user=Depends(actor)):
        return change(run_id,body.revision,user["id"],cancel=True)

    return router
