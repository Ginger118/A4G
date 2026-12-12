"""Instruction-only skills. Discover metadata first and read resources on demand."""

import hashlib
import io
import json
import re
import zipfile
from pathlib import Path, PurePosixPath

import yaml

from .. import storage as store
from ..config import settings

NAME = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
MENTION = re.compile(r"(?<![A-Za-z0-9_])\$([a-z0-9][a-z0-9-]*)\b")
MAX_PACKAGE = 512 * 1024
MAX_TEXT = 32 * 1024
RESOURCE_EXT = {".md", ".txt", ".csv", ".json", ".yaml", ".yml"}


def parse(text):
    lines = text.lstrip("\ufeff").splitlines()
    if not lines or lines[0].strip() != "---":
        raise ValueError("SKILL.md 需要 YAML 元数据")
    try:
        end = lines.index("---", 1)
        meta = yaml.safe_load("\n".join(lines[1:end]))
    except (ValueError, yaml.YAMLError, RecursionError) as exc:
        raise ValueError("技能 YAML 无效") from exc
    meta = meta if isinstance(meta, dict) else {}
    name, desc = meta.get("name"), meta.get("description")
    body = "\n".join(lines[end + 1 :]).strip()
    if not isinstance(name, str) or len(name) > 64 or not NAME.fullmatch(name):
        raise ValueError("技能名须为 1–64 位小写字母、数字或连字符")
    if not isinstance(desc, str) or not 1 <= len(desc.strip()) <= 1024 or not body:
        raise ValueError("请填写技能描述（最多 1024 字）和正文")
    return {"name": name, "description": desc.strip()}, body


def safe_resource(path):
    p = PurePosixPath(path)
    return (
        not p.is_absolute()
        and len(p.parts) >= 2
        and p.parts[0] in ("references", "assets")
        and p.suffix.lower() in RESOURCE_EXT
        and ".." not in p.parts
        and "\\" not in path
    )


def unpack(raw, zipped):
    if len(raw) > MAX_PACKAGE:
        raise ValueError("技能包最大 512 KiB")
    resources = {}
    implicit = True
    try:
        if zipped:
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                files = [
                    i
                    for i in z.infolist()
                    if not i.is_dir() and not i.filename.startswith("__MACOSX/")
                ]
                if len(files) > 64 or sum(f.file_size for f in files) > MAX_PACKAGE:
                    raise ValueError("技能包展开后超出容量限制")
                for f in files:
                    p = PurePosixPath(f.filename)
                    if (
                        p.is_absolute()
                        or ".." in p.parts
                        or "\\" in f.filename
                        or f.flag_bits & 1
                    ):
                        raise ValueError("技能包路径或加密方式不受支持")
                roots = [
                    f for f in files if PurePosixPath(f.filename).name == "SKILL.md"
                ]
                if len(roots) != 1 or roots[0].file_size > MAX_TEXT:
                    raise ValueError("每个包须包含一份至多 32 KiB 的 SKILL.md")
                root = roots[0]
                prefix = root.filename[: -len("SKILL.md")]
                text = z.read(root).decode("utf-8-sig")
                paths = set()
                for f in files:
                    if f == root:
                        continue
                    path = f.filename.removeprefix(prefix)
                    if not f.filename.startswith(prefix) or path in paths:
                        raise ValueError("技能包包含根目录外或重复的文件")
                    paths.add(path)
                    if path == "agents/openai.yaml" and f.file_size <= MAX_TEXT:
                        try:
                            cfg = yaml.safe_load(z.read(f))
                            if isinstance(cfg, dict) and isinstance(
                                cfg.get("policy"), dict
                            ):
                                implicit = (
                                    cfg["policy"].get("allow_implicit_invocation")
                                    is not False
                                )
                        except yaml.YAMLError as exc:
                            raise ValueError("agents/openai.yaml 无效") from exc
                    if safe_resource(path) and f.file_size <= MAX_TEXT:
                        try:
                            resources[path] = z.read(f).decode("utf-8-sig")
                        except UnicodeDecodeError:
                            pass
        else:
            if len(raw) > MAX_TEXT:
                raise ValueError("SKILL.md 最大 32 KiB")
            text = raw.decode("utf-8-sig")
    except (
        UnicodeDecodeError,
        zipfile.BadZipFile,
        NotImplementedError,
        RuntimeError,
    ) as exc:
        raise ValueError("无法读取 UTF-8 技能文件或 ZIP") from exc
    meta, body = parse(text)
    return {**meta, "implicit": implicit}, body, resources


def project_entries():
    root = settings.root / ".agents" / "skills"
    if root.is_symlink() or root.parent.is_symlink():
        return
    for path in sorted(root.glob("*/SKILL.md")):
        if (
            path.is_symlink()
            or path.parent.is_symlink()
            or path.stat().st_size > MAX_TEXT
        ):
            continue
        try:
            with path.open(encoding="utf-8-sig") as stream:
                header = []
                for line in stream:
                    header.append(line)
                    if len(header) > 1 and line.strip() == "---":
                        break
            meta, _ = parse("".join(header) + "\nbody")
            if meta["name"] == path.parent.name:
                yield meta, path
        except (UnicodeError, ValueError, OSError):
            continue


def catalog(owner):
    items = {m["name"]: {**m, "source": "project"} for m, _ in project_entries()}
    for row in store.many(
        "SELECT s.name,s.description,COALESCE(p.implicit,1) AS implicit FROM harness_skills s "
        "LEFT JOIN harness_skill_sources p ON p.owner=s.owner AND p.name=s.name WHERE s.owner=?",
        (owner,),
    ):
        items[row["name"]] = {
            **row,
            "implicit": bool(row["implicit"]),
            "source": "import",
        }
    return sorted(items.values(), key=lambda s: s["name"])


def load(owner, name, resource=None):
    row = store.one(
        "SELECT body,resources FROM harness_skills WHERE owner=? AND name=?",
        (owner, name),
    )
    if row:
        resources = json.loads(row["resources"])
        body = row["body"]
    else:
        path = next((p for m, p in project_entries() if m["name"] == name), None)
        if not path:
            raise ValueError("技能不存在")
        _, body = parse(path.read_text(encoding="utf-8-sig"))
        resources = {}
        for folder in ("references", "assets"):
            for p in (path.parent / folder).rglob("*"):
                key = p.relative_to(path.parent).as_posix()
                if (
                    safe_resource(key)
                    and p.resolve().is_relative_to(path.parent.resolve())
                    and p.is_file()
                    and p.stat().st_size <= MAX_TEXT
                ):
                    resources[key] = p
    if resource is not None:
        if resource not in resources:
            raise ValueError("技能资料不存在")
        value = resources[resource]
        return {
            "path": resource,
            "text": value.read_text(encoding="utf-8")
            if isinstance(value, Path)
            else value,
        }
    return {
        "name": name,
        "instructions": body,
        "resources": sorted(resources),
        "sha256": hashlib.sha256(body.encode()).hexdigest(),
    }


def tokens(text):
    words = set(re.findall(r"[a-z0-9][a-z0-9_-]+", text.lower()))
    for block in re.findall(r"[\u3400-\u9fff]+", text):
        words.update(block[i : i + 2] for i in range(len(block) - 1))
    return words - {
        "请问",
        "可以",
        "一下",
        "如何",
        "这个",
        "一个",
        "帮助",
        "使用",
        "需要",
        "根据",
        "生成",
        "报告",
        "输出",
        "文件",
        "步骤",
        "执行",
        "任务",
        "数据",
        "进行",
    }


def prompt_catalog(items, prompt, budget=8000):
    words = tokens(prompt)
    ordered = sorted(
        items, key=lambda s: -len(words & tokens(s["description"] + " " + s["name"]))
    )
    result = []
    for item in ordered:
        meta = {"name": item["name"], "description": item["description"][:320]}
        size = len(meta["name"]) + len(meta["description"]) + 35
        if budget < size:
            break
        result.append(meta)
        budget -= size
    return result


def match(prompt, items):
    named = MENTION.findall(prompt)
    if named:
        if len(set(named)) > 1:
            raise ValueError("每轮可指定一项技能")
        if not any(s["name"] == named[0] for s in items):
            raise ValueError("未找到技能 $" + named[0])
        return named[0], "explicit"
    if re.search(r"(读取|打开|列出).{0,4}文件|文件(清单|列表|内容)", prompt):
        return None, None
    words = tokens(prompt)
    items = [s for s in items if s.get("implicit", True)]
    scores = [
        (len(words & tokens(s["description"] + " " + s["name"])), s["name"])
        for s in items
    ]
    scores.sort(reverse=True)
    if (
        scores
        and scores[0][0] >= 2
        and (len(scores) == 1 or scores[0][0] > scores[1][0])
    ):
        return scores[0][1], "description"
    return None, None
