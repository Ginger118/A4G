"""Run the local teaching workflow against isolated ASGI or a local HTTP preview."""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import sys
import tempfile

ROOT = Path(__file__).resolve().parent


def check_search():
    from app.local_demo import choose_kes
    def action(name, inputs, outputs):
        return {"id":name, "inputs":inputs, "outputs":outputs}

    # The duplicate producer and the dead end expose errors hidden by the
    # small line-scene fixture, which has a single producer per output.
    actions = [
        action("unused", ["scene"], ["unrelated"]),
        action("long", ["scene"], ["p"]),
        action("longer", ["p"], ["q"]),
        action("from_q", ["q"], ["goal"]),
        action("shortcut", ["scene"], ["a", "b"]),
        action("from_ab", ["a", "b"], ["goal"]),
        action("dead_end", ["unavailable"], ["goal"]),
    ]
    chosen, _, info = choose_kes(actions, {"scene":object()}, set(), ["goal"])
    assert chosen["id"] == "shortcut" and info["plan"] == ["shortcut","from_ab"]
    # A fresh observation changes the next decision without changing the catalog.
    chosen, _, info = choose_kes(actions, {"scene","q"}, set(), ["goal"])
    assert chosen["id"] == "from_q" and info["plan"] == ["from_q"]
    chosen, _, info = choose_kes(actions, {"scene"}, {"shortcut"}, ["goal"])
    assert info["plan"] == ["long","longer","from_q"]
    chosen, _, info = choose_kes(actions, {"scene"}, set(), ["no_producer"])
    assert chosen is None and info["mode"] == "unreachable"
    chosen, _, info = choose_kes(actions, {"scene"}, set(), ["goal"], max_states=1)
    assert chosen["id"] in {"long","shortcut"} and info["mode"] == "frontier" and info["explored_states"] == 1

def check(client):
    prefix = "/api/unified/local-demo"

    def response(method, path, payload=None, status=200):
        call = client.get(path) if method == "GET" else client.post(path,json=payload)
        assert call.status_code == status,(path,call.status_code,call.text[:160])
        return call

    def get(path,status=200):
        return response("GET",path,status=status).json()

    def post(path,payload,status=200):
        return response("POST",path,payload,status).json()

    def login(user):
        post("/api/auth/login",{"username":user,"password":"Agent2026!"})

    def advance(run):
        return post(f"{prefix}/{run['id']}/step",{"revision":run["revision"]})

    def finish(run):
        while run["status"]=="running":
            run = advance(run)
            assert len(run["events"]) <= 8
        assert run["status"]=="complete",run["reason"]
        return run

    get(prefix+"/scene",401)
    login("demo")
    preview = get(prefix+"/scene")
    assert preview["status"]=="idle" and len(preview["known"])==4
    assert all("power_mw" not in e for e in preview["entities"])
    assert preview["scene"]["sha256"] == hashlib.sha256((ROOT/"data/left_graph_demo.json").read_bytes()).hexdigest()
    assert {b["layer"] for b in preview["bindings"]}=={"L1","L2"}
    for binding in preview["bindings"]:
        assert "#" in binding["link"]
        assert "text/html" in response("GET",binding["link"].split("#")[0]).headers["Content-Type"]
    invalid = {"scene_id":"unknown","target":"space","origin":"manual"}
    post(prefix+"/start",invalid,422)
    manual = post(prefix+"/start",{"target":"all","origin":"manual","session_id":"mixed-turns-test"})
    assert get(prefix+"/"+manual["id"])["session_id"] == "mixed-turns-test"
    assert not any(k.startswith("power:") for k in manual["known"])
    post(prefix+"/start",{"target":"all","origin":"manual"},409)
    first = advance(manual)
    assert set(first["events"][0]["outputs"])=={"window"}
    assert len(first["known"])==5 and not any(k.startswith("metric:") for k in first["known"])
    post(f"{prefix}/{manual['id']}/step",{"revision":0},409)
    done = finish(first)
    assert len(done["events"])==8 and len(done["known"])==20
    assert all(event["before"] < event["after"] for event in done["events"])
    fixture = json.loads((ROOT/"data/left_graph_demo.json").read_text(encoding="utf-8"))
    ratios = [[abs(power)/e["limit_mw"]*100 for power in e["power_mw"]] for e in fixture["entities"]]
    groups = {"space":[r[-1] for r in ratios],
              "time":ratios[1],
              "spacetime":[r for entity in ratios for r in entity]}
    for kind, data in groups.items():
        metric = done["known"]["metric:"+kind]
        expected = [max(data),sum(data)/len(data),100*sum(r>100 for r in data)/len(data)]
        assert metric["samples"]==len(data)
        assert all(math.isclose(axis["value"],value) for axis,value in zip(metric["axes"],expected))
        assert all(key in done["known"] for key in metric["sources"])
    assert get(prefix+"/latest")["id"]==done["id"]
    tool = finish(post(prefix+"/start",{"target":"all","origin":"ai_tool"}))
    assert tool["known"]==done["known"] and tool["events"]==done["events"]
    local = finish(post(prefix+"/start",{"target":"space","origin":"local_intent"}))
    assert [e["action"] for e in local["events"]]==["window","observe-0","observe-1","observe-2","entity","space"]
    assert "metric:time" not in local["known"]
    threshold = post(prefix+"/start",{"target":"space","threshold":150.0,"axis":"平均限值比"})
    while threshold["status"]=="running":
        threshold=advance(threshold)
    assert threshold["status"]=="blocked" and "未满足" in threshold["reason"]
    assert get(prefix+"/history")[0]["id"]==threshold["id"]
    reset = post(prefix+"/start",{"target":"time","origin":"manual"})
    cancelled = post(f"{prefix}/{reset['id']}/cancel",{"revision":0})
    assert cancelled["status"]=="cancelled"
    post(f"{prefix}/{reset['id']}/step",{"revision":1},409)

    old = post(prefix+"/start",{"target":"all","origin":"manual"})
    old = advance(old)
    assert "planner" not in old and "search" not in old["events"][0]
    step_url = f"{prefix}/{old['id']}/step"
    post(step_url,{"revision":0,"planner":"kes"},409)
    post(step_url,{"revision":old["revision"],"planner":"ai"},422)
    assert get(prefix+"/latest")==old
    upgraded = post(step_url,{"revision":old["revision"],"planner":"kes"})
    assert upgraded["id"]==old["id"] and upgraded["planner"]=="kes"
    assert upgraded["events"][:-1]==old["events"] and upgraded["events"][-1]["search"]["mode"]=="bfs"
    assert all(upgraded["known"][key]==value for key,value in old["known"].items())
    post(step_url,{"revision":old["revision"],"planner":"kes"},409)
    assert get(prefix+"/latest")==upgraded
    resumed = finish(upgraded)
    assert resumed["known"]==done["known"] and resumed["origin"]=="manual"
    assert all(e["search"]["plan"][0]==e["action"] for e in resumed["events"][1:])
    assert get(prefix+"/history")[0]==resumed

    for target,axis,op,threshold,expected in [
        ("space","最大限值比","eq",110,True),
        ("space","最大限值比","gt",110,False),
        ("time","最大限值比","gte",115,True),
        ("time","平均限值比","lte",100,False),
        ("spacetime","越限占比","lt",23,True),
        ("all","平均限值比","lte",100,False),
    ]:
        goal_text = f"核验 {target} 的{axis}（{op} {threshold}%）"
        run = post(prefix+"/start",{"target":target,"axis":axis,"op":op,"threshold":threshold,
                                    "goal_text":goal_text,"planner":"kes","origin":"local_intent"})
        while run["status"]=="running":
            old_known = set(run["known"])
            run = advance(run)
            event = run["events"][-1]
            assert set(event["inputs"]) <= old_known and set(event["outputs"])-old_known
            assert event["search"]["plan"][0] == event["action"]
            assert 1 <= event["search"]["explored_states"] <= 5000
        assert run["evaluation"]["met"] is expected and run["status"]==("complete" if expected else "blocked")
        assert run["evaluation"]["values"] == {
            key:next(a["value"] for a in run["known"][key]["axes"] if a["name"]==axis)
            for key in run["goals"]}
        assert run["goal_text"] == goal_text and run["op"]==op
        assert len(run["events"]) == (6 if target in ("space","time") else 8)
        assert run["scene"]["sha256"] == preview["scene"]["sha256"]
        if target=="all":
            assert run["events"][0]["search"]["mode"]=="frontier"
            assert run["events"][1]["search"]["mode"]=="bfs"
        if target=="space":
            assert "metric:time" not in run["known"]
    post(prefix+"/start",{"op":"between","planner":"kes"},422)
    post(prefix+"/start",{"planner":"ai"},422)
    login("reviewer")
    assert get(prefix+"/latest") is None
    post(f"{prefix}/{done['id']}/step",{"revision":done["revision"]},404)
    return {
        "actions":[event["action"] for event in done["events"]],
        "k_progress":[len(manual["known"]),*(event["after"] for event in done["events"])],
        "metric_peak":{kind:done["known"]["metric:"+kind]["axes"][0]["value"] for kind in groups},
        "checks":["鉴权及账号隔离","静态值初始可用且动态值按步释放","达标停止",
                  "三类指标独立重算","手动与工具同轨迹","本地意图单一目标","冲突与重置","字段来源链接",
                  "KES 搜索与逐步重规划","五种阈值比较与真实观测判定","旧任务原地切换与 KES 轨迹续存"],
    }

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url",help="Use a fresh local isolated HTTP teaching instance")
    args = parser.parse_args()
    if args.url:
        import httpx
        with httpx.Client(base_url=args.url,timeout=12,trust_env=False) as client:
            results = check(client)
    else:
        from fastapi.testclient import TestClient
        for key in tuple(os.environ):
            if key.startswith("AGENT_"):
                os.environ.pop(key)
        sys.path.insert(0,str(ROOT/"src/backend"))
        with tempfile.TemporaryDirectory(prefix="a4g-left-graph-") as tmp:
            os.environ["AGENT_RUNTIME_DIR"] = tmp
            from app.main import app
            check_search()
            with TestClient(app) as client:
                results = check(client)
    print(json.dumps(results,ensure_ascii=False,indent=2))

if __name__ == "__main__":
    main()
