"""Exercise the real FastAPI application against a disposable SQLite workspace."""

import argparse
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import zipfile
from unittest.mock import patch

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "src/backend"))


def fixture_zip(entries):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        for name, text in entries.items():
            z.writestr(name, text)
    return out.getvalue()


def verify():
    from app.main import app
    from app import storage as store, llm
    from app.config import settings
    from app.harness import service
    from app.main import harness_registry, running

    passed = []
    observed_tools = set()
    results = {}

    def check(label, condition):
        assert condition, label
        passed.append(label)

    def login(c, name):
        c.post(
            "/api/auth/login", json={"username": name, "password": "Agent2026!"}
        ).raise_for_status()

    def done(c, key):
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            res = c.get("/api/tasks/" + key)
            res.raise_for_status()
            job = res.json()
            if job["status"] not in ("running", "pending"):
                return job
            time.sleep(0.02)
        raise AssertionError("任务等待超时")

    def run(c, prompt, **args):
        r = c.post("/api/harness/runs", json={"prompt": prompt, **args})
        r.raise_for_status()
        task = done(c, r.json()["id"])
        observed_tools.update(event_tools(task))
        return task

    def event_tools(task):
        return [e["title"] for e in task["events"] if e["type"] == "tool_completed"]

    def upload(c, name, kind, content):
        response = c.post(
            "/api/assets", json={"name": name, "kind": kind, "content": content}
        )
        response.raise_for_status()
        return response.json()["id"]

    with TestClient(app) as c:
        check("未登录访问返回 401", c.get("/api/harness/catalog").status_code == 401)
        login(c, "demo")
        catalog = c.get("/api/harness/catalog").json()
        check(
            "项目技能自动发现",
            {"line-loading", "material-review"}
            <= {s["name"] for s in catalog["skills"]},
        )
        check(
            "目录仅返回技能元数据",
            all("instructions" not in s for s in catalog["skills"]),
        )
        results["tools"] = [t["id"] for t in catalog["tools"]]
        check(
            "构建版可视入口",
            c.get("/?view=harness").status_code == 200
            and any(
                "智能体工作台" in p.read_text()
                for p in (ROOT / "src/frontend/dist/assets").glob("*.js")
            ),
        )
        skill = "---\nname: audit-manual\ndescription: 核对紫砂窑温笔记和炉温记录\n---\n按模板核对原文。"
        package = fixture_zip(
            {
                "audit/SKILL.md": skill,
                "audit/references/template.md": "温度从原文抄录。",
                "audit/scripts/helper.py": 'raise RuntimeError("archive only")',
                "audit/assets/pixel.bin": b"\x00\xff",
            }
        )

        def install(raw, filename):
            return c.post(
                "/api/harness/skills", params={"filename": filename}, content=raw
            )

        check(
            "直接导入 SKILL.md", install(skill.encode(), "SKILL.md").status_code == 201
        )
        check(
            "含参考文件的 ZIP 更新同名技能",
            install(package, "audit.zip").json()["resources"]
            == ["references/template.md"],
        )
        check(
            "含脚本及二进制资产的原包逐字节可下载",
            c.get("/api/harness/skills/audit-manual/download").content == package,
        )
        private_package = fixture_zip(
            {
                "SKILL.md": skill.replace("audit-manual", "explicit-only").replace(
                    "核对紫砂窑温笔记和炉温记录", "测试象牙地图"
                ),
                "agents/openai.yaml": "policy:\n  allow_implicit_invocation: false\n",
            }
        )
        install(private_package, "private.zip").raise_for_status()
        check(
            "显式专用技能遵循包内策略",
            c.post("/api/harness/resolve", json={"prompt": "测试象牙地图"}).json()[
                "skill"
            ]
            is None
            and c.post(
                "/api/harness/resolve", json={"prompt": "$explicit-only"}
            ).json()["skill"]
            == "explicit-only",
        )
        check(
            "异常导入拒绝且旧版本保留",
            install(
                fixture_zip({"SKILL.md": skill, "../bad.txt": "bad"}), "bad.zip"
            ).status_code
            == 422
            and c.get("/api/harness/skills/audit-manual").json()["resources"]
            == ["references/template.md"],
        )
        check(
            "描述命中与普通聊天区分",
            c.post(
                "/api/harness/resolve", json={"prompt": "帮我核对紫砂窑温笔记"}
            ).json()["skill"]
            == "audit-manual"
            and c.post("/api/harness/resolve", json={"prompt": "你好"}).json()["skill"]
            is None,
        )
        check(
            "未知显式技能拒绝",
            c.post("/api/harness/resolve", json={"prompt": "$missing"}).status_code
            == 422,
        )
        check(
            "自定义技能本地模式明确等待模型",
            run(c, "$audit-manual")["status"] == "waiting_input",
        )
        doc = upload(
            c,
            "巡检手册.md",
            "knowledge",
            "紫砂窑温以工单复核。青禾线路巡检依据为负载率超过百分之一百时复核。",
        )
        other = upload(
            c, "另一空间.md", "knowledge", "青禾线路巡检依据为另一空间的独立标记。"
        )
        dataset = upload(
            c,
            "线路样本.csv",
            "dataset",
            "line_id,active_power_mw,limit_mw\nA,-115,100\nB,60,100\n",
        )
        space = c.post(
            "/api/harness/spaces", json={"name": "巡检资料", "file_ids": [doc, dataset]}
        ).json()["id"]
        check(
            "可编辑资料空间",
            c.put(
                "/api/harness/spaces/" + space,
                json={"name": "巡检资料 A", "file_ids": [doc, dataset]},
            ).status_code
            == 200,
        )
        result = run(c, "$line-loading 生成报告", space_id=space)
        check(
            "线路技能完整执行",
            result["status"] == "succeeded"
            and event_tools(result)
            == [
                "load_skill",
                "inspect_power_data",
                "analyze_line_loading",
                "search_knowledge",
                "generate_power_report",
            ],
        )
        report = c.get("/api/assets/" + result["state"]["report_id"]).json()
        check(
            "报告经数据核算且可下载",
            report["metadata"]["verified"]
            and "115.00%" in report["content"]
            and result["state"]["statistics"]["over_limit_count"] == 1
            and c.get("/api/assets/" + report["id"] + "/download").status_code == 200,
        )
        check(
            "知识结果限制在选定空间",
            all(h["document_id"] == doc for h in result["state"]["citations"])
            and bool(result["state"]["citations"]),
        )
        results["report"] = {
            "calls": event_tools(result),
            "percent": [
                r["loading_percent"] for r in result["state"]["statistics"]["items"]
            ],
            "over_limit_count": result["state"]["statistics"]["over_limit_count"],
        }
        conversion = run(c, "$power-units 将 2.5 MW 换算为 kW")
        check(
            "真实独立 MCP 子进程发现、调用和回传",
            conversion["result"] == "2500 kW"
            and event_tools(conversion) == ["load_skill", "mcp_discover", "mcp_call"],
        )
        results["mcp"] = {
            "input": "2.5 MW",
            "result": conversion["result"],
            "calls": event_tools(conversion),
        }
        check(
            "事件流与导出轨迹",
            "event: done" in c.get("/api/tasks/" + result["id"] + "/events").text
            and "tool_completed" in c.get("/api/tasks/" + result["id"] + "/trace").text,
        )
        check(
            "文件列表和空空间边界",
            "另一空间" not in run(c, "列出文件", space_id=space)["result"]
            and "为空" in run(c, "列出文件")["result"],
        )
        check(
            "首页普通附件识别",
            c.post(
                "/api/harness/resolve",
                json={"prompt": "读取文件内容", "file_ids": [doc]},
            ).json()["file_action"],
        )
        check(
            "选中文件可读取原文",
            "紫砂窑温" in run(c, "读取文件原文", file_ids=[doc])["result"],
        )
        q = run(c, "$material-review 摘录青禾线路巡检依据", file_ids=[doc])
        check(
            "只读任务自主结束并引用来源",
            q["status"] == "succeeded" and "巡检手册.md" in q["result"],
        )
        actions = [
            (
                "read_skill_resource",
                {"name": "audit-manual", "path": "references/template.md"},
            ),
            ("read_file", {"file_id": other}),
            ("read_file", {"file_id": doc}),
            ("save_note", {"name": "核对笔记.md", "text": "紫砂窑温以工单复核。"}),
        ]

        async def scripted(messages, tools=None, **kwargs):
            called = sum(m["role"] == "tool" for m in messages) - 1
            if called < len(actions):
                name, args = actions[called]
                return {
                    "role": "assistant",
                    "content": "",
                    "tool_calls": [
                        {
                            "id": "test" + str(called),
                            "type": "function",
                            "function": {"name": name, "arguments": json.dumps(args)},
                        }
                    ],
                }, {}
            assert any(
                m["role"] == "tool" and "紫砂窑温" in m["content"] for m in messages
            )
            return {
                "role": "assistant",
                "content": "巡检手册.md 记载紫砂窑温以工单复核。",
            }, {}

        with (
            patch.object(settings, "api_key", "fixture-only"),
            patch.object(llm, "completion", scripted),
        ):
            q = run(c, "$audit-manual 核对手册", file_ids=[doc], mode="live")
        check(
            "模型替身经执行器读技能引用并从范围错误恢复",
            q["status"] == "succeeded"
            and event_tools(q)
            == ["load_skill", "read_skill_resource", "read_file", "save_note"]
            and any(
                e["type"] == "tool_failed" and "资料范围" in e["payload"]["error"]
                for e in q["events"]
            ),
        )
        note_id = next(iter(q["state"]["generated_files"]))
        check(
            "生成的 Markdown 文件可下载及再次读取",
            c.get("/api/assets/" + note_id + "/download").text == "紫砂窑温以工单复核。"
            and "紫砂窑温" in run(c, "读取文件内容", file_ids=[note_id])["result"],
        )

        async def semantic(*args, **kwargs):
            return {"content": '{"name":"audit-manual"}'}, {}

        with patch.object(llm, "completion", semantic):
            chosen = c.post(
                "/api/harness/resolve", json={"prompt": "看看烧制记录", "mode": "live"}
            ).json()
        check(
            "模型语义选技能（替身）",
            chosen
            == {"skill": "audit-manual", "reason": "model", "file_action": False},
        )
        feedback = upload(
            c,
            "反馈.csv",
            "dataset",
            "id,date,product,feedback\nF1,2026-12-01,A,物流慢\n",
        )
        feedback_task = run(c, "生成反馈报告", file_ids=[feedback])
        check(
            "反馈 CSV 使用原分类统计与报告工具",
            feedback_task["status"] == "succeeded"
            and feedback_task["state"]["report_id"]
            and {
                "inspect_dataset",
                "classify_feedback",
                "aggregate_feedback",
                "generate_report",
            }
            <= set(event_tools(feedback_task)),
        )

        async def tool_sequence(messages, tools=None, **kwargs):
            sequence = [
                ("bos_lookup", {"query": "P"}),
                ("web_lookup", {"query": "公开术语"}),
                ("ask_user", {"question": "需要哪一个单位？"}),
            ]
            idx = sum(m["role"] == "tool" for m in messages)
            tool, arguments = sequence[idx]
            return {
                "role": "assistant",
                "content": "",
                "tool_calls": [
                    {
                        "id": str(idx),
                        "type": "function",
                        "function": {"name": tool, "arguments": json.dumps(arguments)},
                    }
                ],
            }, {}

        async def web_fixture(query):
            return {
                "provider": "fixture",
                "results": [{"title": query, "url": "https://example.org/"}],
            }

        with (
            patch.object(settings, "api_key", "fixture-only"),
            patch.object(llm, "completion", tool_sequence),
            patch("app.tools.web_search.search_web", web_fixture),
        ):
            gated = run(c, "查指定的公共术语", mode="live")
            enabled = run(c, "查指定的公共术语", mode="live", web_enabled=True)
        check(
            "BOS 字段读取与缺条件暂停",
            enabled["status"] == "waiting_input"
            and enabled["result"] == "需要哪一个单位？"
            and any(
                e["type"] == "tool_completed"
                and e["title"] == "bos_lookup"
                and e["payload"]["output"]["total"] > 0
                for e in enabled["events"]
            ),
        )
        check(
            "联网开关约束实际执行器（网页提供方替身）",
            "web_lookup" in event_tools(enabled)
            and "web_lookup" not in event_tools(gated)
            and any(
                e["type"] == "tool_failed" and e["title"] == "web_lookup"
                for e in gated["events"]
            ),
        )
        login(c, "reviewer")
        check(
            "账号隔离覆盖技能、空间、运行与文件",
            c.get("/api/harness/skills/audit-manual").status_code == 404
            and c.get("/api/tasks/" + q["id"]).status_code == 404
            and c.post(
                "/api/harness/runs", json={"prompt": "列出文件", "space_id": space}
            ).status_code
            == 422
            and c.post(
                "/api/harness/spaces", json={"name": "测试", "file_ids": [doc]}
            ).status_code
            == 422,
        )
        login(c, "demo")
        job_id = c.post(
            "/api/harness/schedules",
            json={"prompt": "列出文件", "space_id": space, "minutes": 1},
        ).json()["id"]
        check(
            "定时任务可暂停",
            c.patch(
                "/api/harness/schedules/" + job_id, json={"enabled": False}
            ).status_code
            == 200,
        )
        store.execute(
            "UPDATE harness_schedules SET next_due=? WHERE id=?",
            (time.time() - 365, job_id),
        )
    with TestClient(app) as c:
        login(c, "demo")
        schedule = c.get("/api/harness/schedules").json()[0]
        check(
            "服务重启后暂停状态及导入技能保留",
            not schedule["enabled"]
            and schedule["last_task"] is None
            and c.get("/api/harness/skills/audit-manual").status_code == 200,
        )
        c.patch(
            "/api/harness/schedules/" + job_id, json={"enabled": True}
        ).raise_for_status()
        store.execute(
            "UPDATE harness_schedules SET next_due=? WHERE id=?",
            (time.time() - 365, job_id),
        )
        # Wait for the actual lifespan worker to claim the overdue slot.
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            schedule = c.get("/api/harness/schedules").json()[0]
            if schedule["last_task"]:
                break
            time.sleep(0.15)
        task = done(c, schedule["last_task"])
        check(
            "后台轮询真实触发，错过周期只补一次",
            task["status"] == "succeeded"
            and schedule["next_due"] > time.time()
            and task["state"]["schedule_id"] == job_id,
        )
        c.portal.call(service.tick, harness_registry, running)
        check(
            "重复轮询不重复执行",
            len(
                store.many(
                    "SELECT id FROM tasks WHERE json_extract(state,'$.schedule_id')=?",
                    (job_id,),
                )
            )
            == 1,
        )
        c.delete("/api/harness/schedules/" + job_id).raise_for_status()
        check(
            "计划可移除且历史运行可查",
            not c.get("/api/harness/schedules").json()
            and c.get("/api/tasks/" + task["id"]).status_code == 200,
        )
        from verify_document_delivery import verify as verify_delivery
        verify_delivery(c,run,check,login)
    check("注册的全部工具都有成功执行事件", observed_tools == set(results["tools"]))
    results["observed_tools"] = sorted(observed_tools)
    return {
        "checks": passed,
        "count": len(passed),
        "data": "合成数据；真实 FastAPI ASGI、SQLite 和工具；在线分支使用可控模型替身。",
        **results,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        os.environ.update(
            AGENT_RUNTIME_DIR=tmp,
            AGENT_API_KEY="",
            AGENT_VECTOR_BACKEND="memory",
            AGENT_OBJECT_BACKEND="local",
            AGENT_EMBEDDING_BACKEND="character",
        )
        result = verify()
    text = json.dumps(result, ensure_ascii=False, indent=2)
    if args.json:
        args.json.parent.mkdir(exist_ok=True, parents=True)
        args.json.write_text(text + "\n", encoding="utf-8")
    print(text)
