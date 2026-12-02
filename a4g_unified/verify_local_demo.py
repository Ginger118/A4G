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
    manual = post(prefix+"/start",{"target":"all","origin":"manual"})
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
    login("reviewer")
    assert get(prefix+"/latest") is None
    post(f"{prefix}/{done['id']}/step",{"revision":done["revision"]},404)
    return {
        "actions":[event["action"] for event in done["events"]],
        "k_progress":[len(manual["known"]),*(event["after"] for event in done["events"])],
        "metric_peak":{kind:done["known"]["metric:"+kind]["axes"][0]["value"] for kind in groups},
        "checks":["鉴权及账号隔离","静态值初始可用且动态值按步释放","达标停止",
                  "三类指标独立重算","手动与工具同轨迹","本地意图单一目标","冲突与重置","字段来源链接"],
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
            with TestClient(app) as client:
                results = check(client)
    print(json.dumps(results,ensure_ascii=False,indent=2))

if __name__ == "__main__":
    main()
