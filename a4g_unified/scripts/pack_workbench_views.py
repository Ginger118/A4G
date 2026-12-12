"""Package the three offline reference views from an A4G research workspace.

Run `python3 scripts/pack_workbench_views.py /path/to/project-root`. Only the
reviewed outputs below are generated. The original source libraries, credentials,
working databases, and machine-specific document paths are excluded.
"""
import argparse
import json
import re
from pathlib import Path


PROTOCOL = "/api/reference/bos_protocol_atlas/index.html"
RADAR_SOURCE = """function sourceExcerpt(path,line) {
 const f=D.fields.find(x=>x.source===path&&x.line===line);
 if(f)return f.schema+'.'+f.go_field+' · '+f.go_type+' · '+f.json_path;
 const rpc=D.rpcs.find(x=>x.source===path&&x.line===line);
 if(rpc)return rpc.service+'.'+rpc.name+' · '+rpc.req+' → '+rpc.resp;
 const fn=D.functions.find(x=>x.source===path&&x.line===line);
 if(fn)return fn.signature;
 const structure=D.structs.find(x=>'public-library/'+x.file===path&&x.line===line);
 if(structure)return structure.name+' · '+structure.fields.length+' 个成员';
 const message=Object.values(D.messages).find(x=>x.source===path&&x.line===line);
 return message?message.scope+' · '+message.fields.length+' 个字段':path+' · L'+line;
}
function inspectSource(path,line) {
 openInspector(`<span class="eyebrow">来源定位</span><h2>${esc(path.split('/').pop())}</h2>
 <p class="code">${esc(path)} · L${esc(line)}</p><h3>声明摘要</h3><pre>${esc(sourceExcerpt(path,line))}</pre>`);
}
"""
DUAL_SOURCE = """function sourceCode(file,line=1) {
 const f=D.fields.find(row=>row.source===file&&row.line===line);
 const r=D.rpcs.find(row=>row.source===file&&row.line===line);
 const label=f?f.schema+'.'+f.go_field+' · '+f.go_type:r?r.service+'.'+r.name+' · '+r.req+' → '+r.resp:'在本地源码中按相对路径定位';
 return `<div class="source-path">来源定位 · ${esc(file)} · L${esc(line)}</div><pre class="source-code">${esc(label)}</pre>`;
}
"""


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def replace_one(text, before, after):
    if text.count(before) != 1:
        raise ValueError(f"Upstream view has changed: {before[:65]}")
    return text.replace(before, after, 1)


def replace_region(text, start, end, replacement):
    left = text.index(start)
    right = text.index(end, left + len(start))
    return text[:left] + replacement + text[right:]


def write_radar(root, target):
    folder = root / "bos_radar"
    html = (folder / "index.html").read_text()
    catalog = json.loads((folder / "data/catalog.json").read_text())
    contents = {}
    for name, body in catalog["sources"].items():
        if name.endswith(".md"):
            headings = [line.strip("# ") for line in body.splitlines() if re.match(r"^#{1,3} +", line)]
            contents[name] = "章节目录\n" + "\n".join(headings[:24])
    script = '<script type="application/json" id="catalog-sources">'
    html = replace_region(html, script, "</script>", script + encode(contents))
    html = replace_region(html, "function sourceExcerpt(", "function importSnapshot(", RADAR_SOURCE)
    html = replace_one(html, '<summary>文档 ↗</summary>'+''.join([
        '<a href="docs/操作手册.md" target="_blank">操作手册</a>',
        '<a href="docs/验证报告.pdf" target="_blank">验证报告</a>',
        '<a href="docs/系统架构图.html" target="_blank">源码架构</a>',
        '<a href="reference/radar-v07.html" target="_blank">原始 V0.7</a>',
    ]), '<summary>相关资料</summary><a href="../dual/index.html">双视角学习台</a>'
        '<a href="/api/reference/bos_domain_dictionary/index.html">BOS 字段字典</a>'
        '<a href="../atlas/index.html">开发者导览</a>')
    html = html.replace("原文与函数", "来源与函数").replace("原始说明与结构索引", "文档章节与结构索引")
    html = html.replace(">操作说明</button>", ">文档目录</button>")
    html = html.replace(">原文 ${esc(path.split", ">定位 ${esc(path.split").replace("<h3>原文</h3>", "<h3>声明定位</h3>")
    (target / "index.html").write_text(html)


def write_dual(root, target):
    folder = root / "bos_dual_lens"
    source = (folder / "data.js").read_text()
    parsed = json.loads(source[source.index("{"):source.rindex("}") + 1])
    data = {key: parsed[key] for key in ("stats", "doc", "devices", "fields", "rpcs", "messages", "domains")}
    data["audit"] = {key: parsed["audit"][key] for key in
                     ("date", "kind", "stats", "go_catalog_verified_files", "html_verified_files",
                      "html_hash_mismatches", "scope_notes")}
    # This is an object-schema dictionary. Carry only field identifiers and their
    # existing section/table coordinates instead of reproducing the Word tables.
    for table in data["doc"]["tables"]:
        rows = table["rows"]
        index = rows[0].index("字段名")
        fields = [row[index].strip() for row in rows[1:] if index < len(row)]
        table["rows"] = [["字段名"]] + [[name] for name in fields if name]
    (target / "data.js").write_text("window.BOS_DATA=" + encode(data) + ";\n")
    for name in ("style.css", "content.js", "model.js"):
        (target / name).write_bytes((folder / name).read_bytes())
    html = (folder / "index.html").read_text().replace("reference/原协议图谱.html", PROTOCOL)
    html = re.sub(r'<a href="docs/操作手册.md"[^>]*>[^<]*</a>', '<a href="../radar/index.html">递归雷达 ↗</a>', html)
    html = re.sub(r'<a href="docs/系统架构图.html"[^>]*>[^<]*</a>', '<a href="../atlas/index.html">开发者导览 ↗</a>', html)
    (target / "index.html").write_text(html)
    app = (folder / "app.js").read_text().replace("reference/原协议图谱.html", PROTOCOL)
    app = replace_region(app, "function sourceCode(", "function docTable(", DUAL_SOURCE)
    for before, after in (
        ("保留原文内容；表名、字段或说明存在歧义时，按章节及当前源码核对。", "字段名按源表顺序排列，可据表号和章节在本地原件中定位。"),
        ("行记录 ↗", "个字段 ↗"), ("查阅原文", "查阅声明"), ("查看原始代码", "查看字段声明"),
        ("查看相关原文", "查看相关声明"), ("带着问题查原文", "查字段与接口"),
        ("字段 · 点选看原文", "字段 · 点选看声明"), ("查看原文", "查看声明与定位"),
        ("带着问题查，原文就更容易读。", "查询字段与接口"),
        ("机器可读证据：evidence/source-audit.json", "同一对象名称可按章节和源表号区分。")
    ):
        app = app.replace(before, after)
    (target / "app.js").write_text(app)


def write_atlas(root, target):
    html = (root / "developer_atlas/A4G开发者导览.html").read_text()
    # Symbol line numbers and old entry paths refer to the original walkthrough.
    html = re.sub(r"""          '<a class="btn btn-primary" target="_blank" rel="noopener" href="\.\./a4g_unified/[^\n]*?\n""", "", html)
    html = replace_one(html, "3 分钟快速上手</h2>", "开发走读 · 历史版本</h2>")
    html = replace_one(html, "在 <code>a4g_unified/</code> 源码根目录按顺序执行，立即跑通本地工作台", "原版模块与行号按 2026 年 12 月初的快照保留。当前应用的账号、文档和工具入口可从工作台打开。")
    html = html.replace("自动使用项目 <code>.venv</code> 并在回环端口 <code>53513</code> 启动。如需接入在线模型，追加 <code>--live</code> 参数。", "启动方式见当前发行版手册，已启动时可直接<a href='/' target='_top'>进入 A4G</a>。".replace("'", '"'))
    (target / "index.html").write_text(html)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=Path)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "data/private/workbench-views")
    args = parser.parse_args()
    for name, build in (("radar", write_radar), ("dual", write_dual), ("atlas", write_atlas)):
        folder = args.output / name
        folder.mkdir(parents=True, exist_ok=True)
        build(args.workspace, folder)


if __name__ == "__main__":
    main()
