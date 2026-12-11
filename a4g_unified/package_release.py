"""Build and audit the redistributable A4G application with its public teaching data."""

import argparse
from hashlib import sha256
from html.parser import HTMLParser
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT / "dist-release" / "A4G-macOS.zip"
PUBLIC_FILES = {
    "": (
        "package_release.py",
        "start.py",
        "run.py",
        "requirements.txt",
        "uv.lock",
        "pyproject.toml",
        "verify_identity.py",
        "verify_document_delivery.py",
        "verify_harness.py",
        "verify_chat_web.py",
        "verify_search_providers.py",
        "verify_workbench_assets.py",
        "verify_runtime_profile.py",
        "verify_unified_release.py",
    ),
    "scripts": (
        "local_service.py",
        "runtime_profile.py",
        "bundle_research_assets.py",
        "import_sections.py",
        "requirements-section-import.txt",
        "verify_sections.py",
        "verify_bos_bundle.py",
        "run_section_study.py",
    ),
    "packaging": ("public-data.json",),
    "docs/unified-release": (
        "操作手册.md",
        "系统架构图.html",
        "验证报告.pdf",
        "EXPERIMENT_ASSET.json",
        "asset-verification.json",
        "asset-ui.json",
        "bos-verification.json",
        "product-verification.json",
        "regression-verification.json",
        "runtime-verification.json",
    ),
    "docs/search-retry": ("操作手册.md", "系统架构图.html", "验证报告.pdf", "核验记录.json"),
    "config": ("harness-mcp.json",),
    "mcp_servers": ("power_units.py",),
    "data": (
        "composer-intent.json",
        "bos_catalog_seed.json",
        "left_graph_demo.json",
        "section_business.json",
        "unified_model.json",
        "workbench-assets.json",
    ),
    "data/demo-sections": ("sections.json",),
    "data/测试数据": ("线路运行样例.csv",),
    "data/知识库": ("电力分析入门与数据说明.md",),
    "data/evaluation": (
        "conversation_routes.json",
        "portable.json",
        "recall_demo.json",
    ),
    "data/evaluation/portable": ("报告复核.md", "断面统计.md", "线路限值.md"),
    "wave": (
        "model.html", "model-entry.js", "node-exports.js", "node-exports.css", "layers.html", "layers.css", "layers.js", "layer-source.js", "layer-scene.js",
        "layer-network.js", "layer-type-fields.js",
        "ocean.css", "ocean-data.js", "ocean-graph.js", "ocean.js",
        "index.html",
        "action-space.css",
        "action-space.js",
        "device-branches.js",
        "exploration-ui.js",
        "exploration.json",
        "graph.json",
        "inspector-host.css",
        "inspector-host.js",
        "known-arrivals.js",
        "layer-inspector.js",
        "layer-model.js",
        "map-controls.css",
        "modeling-catalog.json",
        "section-browser.js",
        "strategy-view.js",
        "survey-terrain.js",
        "survey-theme.css",
        "system-catalog.json",
        "system-graph.js",
        "topology.css",
        "topology.js",
        "wave.css",
        "wave.js",
        "workspace.css",
    ),
    "src/frontend": (
        "index.html",
        "package.json",
        "package-lock.json",
        "tsconfig.json",
        "vite.config.ts",
    ),
    ".agents/skills/line-loading": ("SKILL.md",),
    ".agents/skills/material-review": ("SKILL.md",),
    ".agents/skills/power-units": ("SKILL.md",),
    "reference/workbench/feedback": (
        "index.html",
        "demo.html",
        "advanced.html",
        "continuous.html",
        "advanced_report.html",
        "continuous_report.html",
        "architecture.html",
        "seven.html",
    ),
    "reference/workbench/orchestration": (
        "index.html",
        "experiment.html",
        "protocol.html",
        "readme.html",
        "sources.html",
    ),
    "reference/workbench/hierarchy": ("index.html",),
    "reference/workbench/mcts": ("index.html", "overview.png"),
    "reference/workbench/feasibility": (
        "index.html",
        "notes.txt",
        "contracts.json",
        "http-demo.txt",
        "tests.txt",
        "runs.csv",
        "traces.json",
    ),
}

# Some installations have engineering originals with the same names as teaching resources.
PUBLIC_DATA = json.loads(
    (ROOT / "packaging/public-data.json").read_text(encoding="utf-8")
)

COPIES = {
    "启动智能体工作台.command": "packaging/开始使用.command",
    "使用说明.md": "packaging/使用说明.md",
    "scripts/check_dependencies.py": "packaging/check_dependencies.py",
}
SOURCE_TREES = {
    "src/backend/app": {".py"},
    "src/frontend/src": {".ts", ".tsx", ".css"},
    "src/frontend/tests": {".cjs", ".jsx"},
}
EXPLICIT = {
    str(PurePosixPath(folder) / filename)
    for folder, filenames in PUBLIC_FILES.items()
    for filename in filenames
}
EXPLICIT.update(PUBLIC_DATA)
EXPLICIT.update(COPIES)
EXPLICIT.update(("src/frontend/dist/index.html", "requirements-portable.lock"))
FORBIDDEN_PARTS = {
    ".runtime",
    ".git",
    ".venv",
    "__pycache__",
    "node_modules",
    "private",
    ".env",
    ".vendor",
}
BUILT_ASSET = re.compile(
    r"src/frontend/dist/assets/[\w.-]+-[A-Za-z0-9_-]{8,16}\.(?:js|css)"
)
SECRET_TEXT = re.compile(
    rb"-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|"
    rb"(?:sk-(?:proj-)?[A-Za-z0-9_-]{30,}|gh[pousr]_[A-Za-z0-9]{35,})|"
    rb"https?://[^/\s]+:[^/@\s]+@|https?://workbuddy-space-static\.codebuddy\.work/page/|"
    rb"/Users/[^/\s]+/(?:Desktop|\.codex|Documents)/"
)


class EntryLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        url = (
            attrs.get("src")
            if tag == "script"
            else attrs.get("href")
            if tag == "link"
            else ""
        )
        if url and url.startswith("/assets/"):
            self.paths.add("src/frontend/dist" + url)


def accepted(name):
    p = PurePosixPath(name)
    if (
        p.is_absolute()
        or "\\" in name
        or p.as_posix() != name
        or ".." in p.parts
        or any(part in FORBIDDEN_PARTS or part.startswith(".env") for part in p.parts)
    ):
        return False
    if name in EXPLICIT or BUILT_ASSET.fullmatch(name):
        return True
    if any(part.startswith(".") for part in p.parts):
        return False
    return any(
        p.is_relative_to(folder) and p.suffix in extensions
        for folder, extensions in SOURCE_TREES.items()
    )


def read_project(relative):
    path = ROOT / relative
    if path.resolve() != path or not path.is_file():
        raise ValueError(f"缺少要交付的本地普通文件 {relative}")
    return path.read_bytes()


def check_file(name, raw):
    if not accepted(name):
        raise ValueError(f"文件未在分发清单内：{name}")
    if name in PUBLIC_DATA and sha256(raw).hexdigest() != PUBLIC_DATA[name]:
        raise ValueError(f"公开样例未通过指纹校验：{name}")
    if Path(name).suffix != ".png" and SECRET_TEXT.search(raw):
        raise ValueError(f"分发文件含凭据形态或私有地址，已中止打包：{name}")


def contents():
    output = {}
    # An unpacked distribution already contains the final launcher and the quick-start guide.
    unpacked = (ROOT / "manifest.json").is_file() and json.loads(
        read_project("manifest.json")
    ).get("bundle_type") == "portable"
    for name in sorted(EXPLICIT - {"requirements-portable.lock"}):
        output[name] = read_project(name if unpacked else COPIES.get(name, name))
    for folder, extensions in SOURCE_TREES.items():
        for path in (ROOT / folder).rglob("*"):
            if path.suffix in extensions and path.is_file():
                name = path.relative_to(ROOT).as_posix()
                output[name] = read_project(name)
    for path in (ROOT / "src/frontend/dist/assets").iterdir():
        if path.is_file():
            name = path.relative_to(ROOT).as_posix()
            output[name] = read_project(name)
    output["requirements-portable.lock"] = subprocess.check_output(
        [
            "uv",
            "export",
            "--no-cache",
            "--offline",
            "--frozen",
            "--no-default-groups",
            "--no-emit-project",
            "--format",
            "requirements.txt",
            "--no-header",
            "--no-annotate",
        ],
        cwd=ROOT,
    )
    for name, raw in output.items():
        check_file(name, raw)
    return output


def verify(path):
    with ZipFile(path) as z:
        if z.testzip() is not None:
            raise ValueError("ZIP 校验失败")
        names = z.namelist()
        if len(set(names)) != len(names) or any(
            not name.startswith("A4G/") for name in names
        ):
            raise ValueError("ZIP 含重复或非预期路径")
        inventory = json.loads(z.read("A4G/manifest.json"))
        if (
            inventory.get("bundle_type") != "portable"
            or inventory.get("port") != 53513
            or inventory.get("entry") != "启动智能体工作台.command"
        ):
            raise ValueError("软件包标记、产品端口或启动入口不一致")
        if not stat.S_ISREG(z.getinfo("A4G/manifest.json").external_attr >> 16):
            raise ValueError("ZIP 清单必须是普通文件")
        declared = inventory["files"]
        actual = {name.removeprefix("A4G/") for name in names} - {"manifest.json"}
        if actual != set(declared) or not EXPLICIT.issubset(actual):
            raise ValueError("包内文件与必备清单不一致")
        for name in sorted(actual):
            entry = z.getinfo("A4G/" + name)
            if not stat.S_ISREG(entry.external_attr >> 16):
                raise ValueError(f"ZIP 的非常规文件：{name}")
            data = z.read(entry)
            check_file(name, data)
            if sha256(data).hexdigest() != declared[name]:
                raise ValueError(f"文件摘要不符：{name}")
            if name.endswith(".command") and not (
                entry.external_attr >> 16 & stat.S_IXUSR
            ):
                raise ValueError("启动入口缺少执行权限")
        bundle = EntryLinks()
        bundle.feed(z.read("A4G/src/frontend/dist/index.html").decode())
        if not bundle.paths or not bundle.paths <= actual:
            raise ValueError("前端构建缺少入口引用的资源")
        return {
            "files": len(actual),
            "static_entries": len(bundle.paths),
            "archive_sha256": sha256(path.read_bytes()).hexdigest(),
            "size_bytes": path.stat().st_size,
        }


def build():
    subprocess.run(
        ["npm", "--prefix", "src/frontend", "run", "build"], cwd=ROOT, check=True
    )
    files = contents()
    files["manifest.json"] = (
        json.dumps(
            {
                "product": "序流 A4G",
                "bundle_type": "portable",
                "port": 53513,
                "entry": "启动智能体工作台.command",
                "files": {
                    name: sha256(data).hexdigest()
                    for name, data in sorted(files.items())
                },
            },
            indent=2,
            ensure_ascii=False,
        )
        + "\n"
    ).encode()
    OUTPUT.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT.parent) as temp:
        archive = Path(temp) / OUTPUT.name
        with ZipFile(archive, "w") as out:
            for name, data in sorted(files.items()):
                entry = ZipInfo("A4G/" + name, date_time=(2026, 1, 1, 0, 0, 0))
                entry.create_system = 3
                entry.external_attr = (
                    0o100755 if name.endswith(".command") else 0o100644
                ) << 16
                out.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=8)
        result = verify(archive)
        checksum = Path(temp) / (OUTPUT.name + ".sha256")
        checksum.write_text(result["archive_sha256"] + "  " + OUTPUT.name + "\n")
        os.replace(archive, OUTPUT)
        os.replace(checksum, OUTPUT.parent / checksum.name)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", type=Path, help="验证现有 ZIP，无需重新构建")
    args = parser.parse_args()
    result = verify(args.verify) if args.verify else build()
    print(json.dumps(result, ensure_ascii=False, indent=2))
