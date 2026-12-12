"""Bring reviewed research views into A4G. No symlinks or live services are needed."""

import argparse
from html import escape
import json
import re
import shutil
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
RESEARCH = {
    "feedback": (
        "feedback_runtime_lab",
        {
            name: name
            for name in (
                "index.html",
                "demo.html",
                "advanced.html",
                "continuous.html",
                "advanced_report.html",
                "continuous_report.html",
                "architecture.html",
            )
        },
    ),
    "orchestration": (
        "llm_orchestration_lab",
        {
            name: name
            for name in (
                "index.html",
                "experiment.html",
                "protocol.html",
                "readme.html",
                "sources.html",
            )
        },
    ),
    "mcts": (
        "mcts_lab",
        {"report.html": "index.html", "results/main/overview.png": "overview.png"},
    ),
    "feasibility": (
        "feasibility_lab",
        {
            "results/report.html": "index.html",
            "REPORT.md": "notes.txt",
            "contracts.json": "contracts.json",
            "results/go_http_demo.log": "http-demo.txt",
            "results/test_results.log": "tests.txt",
            "results/runs.csv": "runs.csv",
            "results/traces.json": "traces.json",
        },
    ),
}
# The detailed dictionaries contain project metadata. Install them only into the local private directory.
PROJECT = {
    "domain": ("bos_domain_dictionary", {"index.html": "index.html"}),
    "actions": ("bos_action_dictionary", {"index.html": "index.html"}),
    "pilot": (
        "pilot_readiness",
        {
            "index.html": "index.html",
            "REPORT.md": "report.txt",
            "20项任务审核表.md": "tasks.txt",
            "接入申请与专家审核.md": "review.txt",
            "benchmark_review.json": "benchmark_review.json",
        },
    ),
}


def rewrite(group, source, text):
    if group == "feedback" and source == "index.html":
        text = text.replace(
            '<a href="http://127.0.0.1:53487/">新实验 · 分层节点与 API ↗</a>',
            '<a href="seven.html">七层字段读写演示 ↗</a>',
        )
    elif group == "pilot" and source == "index.html":
        for old, new in PROJECT["pilot"][1].items():
            text = text.replace(f'href="{old}"', f'href="{new}"')
    elif group == "mcts":
        text = text.replace('src="results/main/overview.png"', 'src="overview.png"')
    elif group == "actions":
        text = text.replace(
            "../bos_domain_dictionary/index.html", "../domain/index.html"
        )
    elif group == "feasibility" and source.endswith(".html"):
        for a, b in {
            "../REPORT.md": "notes.txt",
            "../contracts.json": "contracts.json",
            "go_http_demo.log": "http-demo.txt",
            "test_results.log": "tests.txt",
        }.items():
            text = text.replace('href="' + a + '"', 'href="' + b + '"')
    return text


def build_comparisons(workspace):
    root = workspace / "feedback_runtime_lab/hierarchy_lab"
    tables = [
        (
            "稀疏字段与宏动作",
            "benchmark_results",
            "fields:字段数 nodes:节点数 mode:模式 pool:动作池 ms:毫秒 action_checks:动作检查 field_reads:字段读取 relevant_actions:相关动作",
        ),
        (
            "强组与跨组弱约束",
            "coupling_results",
            "groups:组数 fields:组内字段 topology:拓扑 seed:种子 dimensions:维度 clusters:识别簇数 strong:强约束 weak:弱约束",
        ),
        (
            "异步阶段与 API 粒度",
            "staged_actions_results",
            "nodes:节点数 fields:字段数 dimensions:维度 dependency:依赖 block_size:分块大小 graph_ms:建图毫秒 gap:间距 repetitions:重复次数",
        ),
        (
            "全域分组与操作图",
            "layer_map_results",
            "nodes:节点数 fields:字段数 dimensions:维度 topology:拓扑 weak_edges:弱边 calls:调用数 candidates:候选数 remaining:保留数 accepted:通过",
        ),
        (
            "七层字段读写",
            "seven_results",
            "nodes:节点数 dimensions:维度 seed:种子 calls:调用数 groups:逐层组数 operations:逐层操作数 accepted:通过",
        ),
    ]
    parts = [
        """<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>分层规划历史数值实验</title>
    <style>*{box-sizing:border-box}body{margin:0;background:#f4f5f3;color:#273b36;font:16px/1.6 system-ui,sans-serif}main{max-width:1040px;margin:auto;padding:clamp(20px,5vw,60px) 20px}h1{font-size:clamp(27px,4vw,44px);margin:0}a{color:#126353}p{max-width:48em;margin:12px 0 24px}details{border:1px solid #cbd8d0;border-radius:12px;margin:10px 0;background:#fff;padding:12px 18px}summary{cursor:pointer;font-weight:650;display:list-item}small{font-weight:400;color:#49635a}section{overflow:auto}table{border-collapse:collapse;width:100%;font-size:14px;margin:12px 0}td,th{padding:7px 10px;border-bottom:1px solid #dde7e1;text-align:right;white-space:nowrap}th{color:#526c60}footer{margin-top:24px}</style>
    <main><h1>分层规划历史数值实验</h1><p>五组结果取自合成实验保存的运行记录。展开表格可对照节点、字段、约束和调用量；耗时为当时运行环境的观测值。</p>"""
    ]
    for index, (title, file, spec) in enumerate(tables):
        data = json.loads((root / (file + ".json")).read_text(encoding="utf-8"))
        rows = data if isinstance(data, list) else data.get("suite", data)["rows"]
        columns = [item.split(":", 1) for item in spec.split()]
        parts.append(
            f"<details{' open' if index == 0 else ''}><summary>{title} <small>· {len(rows)} 条</small></summary><section><table><thead><tr>"
        )
        parts.extend(f"<th scope='col'>{label}</th>" for _, label in columns)
        parts.append("</tr></thead><tbody>")
        for row in rows:
            parts.append("<tr>")
            for key, _ in columns:
                value = row[key]
                if isinstance(value, bool):
                    cell = "是" if value else "否"
                elif isinstance(value, float):
                    cell = f"{value:.3f}"
                elif isinstance(value, list):
                    cell = json.dumps(value, ensure_ascii=False)
                else:
                    cell = str(value)
                parts.append(f"<td>{escape(cell)}</td>")
            parts.append("</tr>")
        parts.append("</tbody></table></section></details>")
    parts.append(
        '<footer><a href="../feedback/seven.html">打开七层换组动画</a> · <a href="../feedback/demo.html">运行反馈步进演示</a></footer></main></html>'
    )
    dest = APP / "reference/workbench/hierarchy/index.html"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text("".join(parts), encoding="utf-8")


def build(workspace, include_project):
    if include_project:
        for name in ("bos_domain_dictionary/index.html", "bos_action_dictionary/index.html",
                     "bos_dual_lens/reference/原协议图谱.html"):
            target = APP / "data/private/dictionaries" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(workspace / name, target)
            target.chmod(0o600)
    build_comparisons(workspace)
    groups = {**RESEARCH, **(PROJECT if include_project else {})}
    for group, (base, files) in groups.items():
        prefix = APP / (
            "data/private/workbench-views"
            if group in PROJECT
            else "reference/workbench"
        )
        for source, target in files.items():
            src = workspace / base / source
            dest = prefix / group / target
            dest.parent.mkdir(parents=True, exist_ok=True)
            if src.suffix in (".html", ".md"):
                dest.write_text(
                    rewrite(group, source, src.read_text(encoding="utf-8")),
                    encoding="utf-8",
                )
            else:
                shutil.copyfile(src, dest)
    # This animation replays a fixed teaching trace entirely in the browser.
    # Its former navigation pointed at a second process with its own writeable database.
    sample = (
        workspace / "feedback_runtime_lab/hierarchy_lab/walkthrough.html"
    ).read_text(encoding="utf-8")
    sample = re.sub(
        r'<p class="intro"><a href="http://127\.0\.0\.1:53487/validation.html">.*?</p>',
        '<p class="intro"><a href="index.html">返回反馈规划实验</a></p>',
        sample,
        count=1,
    )
    sample = sample.replace(
        '<a href="layer-map.html">完整节点实验 ↗</a>',
        '<a href="../hierarchy/index.html">查看分层实验数值 ↗</a>',
    )
    (APP / "reference/workbench/feedback/seven.html").write_text(
        sample, encoding="utf-8"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="从项目工作区重新打包白名单历史研究视图。"
    )
    parser.add_argument("workspace", type=Path)
    parser.add_argument(
        "--with-project",
        action="store_true",
        help="同时生成仅本机可用的工程字典与试点资料。",
    )
    args = parser.parse_args()
    build(args.workspace.resolve(), args.with_project)
