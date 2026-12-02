"""Exercise the packaged API with a disposable SQLite database."""
import json
import math
import os
from pathlib import Path
import sys
import tempfile

ROOT = Path(__file__).resolve().parent
(ROOT / 'evidence').mkdir(exist_ok=True)
sys.path.insert(0, str(ROOT / "src/backend"))
for key in tuple(os.environ):
    if key.startswith("AGENT_"):
        os.environ.pop(key)

def verify(client):
    path = "/api/unified/optimization"
    action = "/api/reference/bos_action_dictionary/index.html"
    domain = "/api/reference/bos_domain_dictionary/index.html"

    def get(url, expected=200):
        response = client.get(url)
        assert response.status_code == expected, (url,response.status_code)
        return response

    def post(url, body, expected=200):
        response = client.post(url, json=body)
        assert response.status_code == expected, (url,response.status_code,response.text[:300])
        return response.json()

    def login(username):
        post("/api/auth/login", {"username":username,"password":"Agent2026!"})

    get(path + "/latest",401)
    get(action,401)
    get(domain,401)
    html = get("/?view=unified&tab=optimization").text
    import re
    bundle = re.search(r'src="(/assets/[^"]+\.js)"', html)[1]
    assert "运行自主优化" in get(bundle).text
    login("demo")
    assert get(path + "/latest").json() is None
    assert "接口动作与字段映射" in get(action).text
    assert "实体文件夹图谱" in get(domain).text
    get("/api/reference/unknown/index.html",404)
    baseline = get("/api/unified/data").json()
    payload = {"expected_version":baseline["version"],"max_shift_mw":20,"target_percent":100}
    first = post(path,payload)
    assert first["source"] == "synthetic_teaching"
    assert math.isclose(first["before_percent"],115)
    assert math.isclose(first["after_percent"],425/440*100)
    assert (first["before_over_limit"],first["after_over_limit"],first["target_met"]) == (2,0,True)
    assert {b["layer"] for b in first["bindings"]} == {"L1","L2"}
    assert len(first["rpc_references"]) == 2
    assert all(abs(r["delta_mw"]) <= 20.0000001 for r in first["rows"])
    assert all(r["before_mw"]*r["after_mw"] >= 0 for r in first["rows"])
    for sign in (1,-1):
        assert math.isclose(sum(r["before_mw"] for r in first["rows"] if sign*r["before_mw"]>0),
                            sum(r["after_mw"] for r in first["rows"] if sign*r["after_mw"]>0))
    assert first == get(path + "/latest").json()
    assert baseline == get("/api/unified/data").json()
    capped = post(path,payload | {"max_shift_mw":0})
    assert not capped["target_met"] and capped["before_percent"] == capped["after_percent"]
    assert all(r["delta_mw"] == 0 for r in capped["rows"])
    target = post(path,payload | {"target_percent":90})
    assert not target["target_met"] and math.isclose(target["after_percent"],first["after_percent"])
    post(path,payload | {"max_shift_mw":-1},422)
    post(path,payload | {"expected_version":baseline["version"]+1},409)
    changed = post("/api/unified/data",{"expected_version":baseline["version"],"rows":baseline["rows"]})
    assert changed["version"] == baseline["version"]+1
    post(path,payload,409)
    assert get(path + "/latest").json()["id"] == target["id"]
    login("reviewer")
    assert get(path + "/latest").json() is None
    return first

with tempfile.TemporaryDirectory(prefix="a4g-opt-") as temporary:
    os.environ["AGENT_RUNTIME_DIR"] = temporary
    from fastapi.testclient import TestClient
    from app.main import app
    with TestClient(app) as client:
        result = verify(client)
    evidence = {"scope":"真实 FastAPI / SQLite 请求，隔离教学数据",
        "checks":["鉴权及字典只读入口","默认最优值与达标","方向守恒、符号保持及单线调节上限",
                  "结果留痕与输入快照不变","零调节、不可达目标、错误参数","快照过期检测","跨账号隔离"],
        "result":result}
    (ROOT / "evidence/optimization-20261202.json").write_text(json.dumps(evidence,ensure_ascii=False,indent=2)+"\n", encoding="utf-8")
    print(f"PASS {result['before_percent']:.2f}% → {result['after_percent']:.2f}%，超限 {result['before_over_limit']} → {result['after_over_limit']}")
