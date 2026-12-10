"""Select a private A4G runtime without replacing either existing SQLite history."""

import argparse
from contextlib import closing, contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile


DATABASES = ("agent.sqlite3", "upstream-checkpoints.sqlite3")
FOLDERS = ("originals", "unified-artifacts", "retrieval-evaluations", "backups")
CONFIGS = ("drives.json", "record-sources.json")
SELECTION = ".profile-selection.json"
SEED_TABLES = {
    "bos_action_contracts",
    "bos_business_categories",
    "bos_catalog_meta",
    "bos_models",
    "bos_operations",
    "bos_rpc_declarations",
    "account_secrets",
    "sqlite_sequence",
}


def _db(path):
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=5)
    db.execute("PRAGMA query_only=ON")
    db.execute("PRAGMA trusted_schema=OFF")
    db.execute("BEGIN")
    return db


def _table(name):
    return '"' + name.replace('"', '""') + '"'


def _digest_file(path):
    with path.open("rb") as reader:
        return hashlib.file_digest(reader, "sha256").hexdigest()


def _digest_db(path):
    """Hash committed rows and schema, including transactions resident in the WAL."""
    result = hashlib.sha256()
    with closing(_db(path)) as db:
        schema = db.execute(
            "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name"
        ).fetchall()
        result.update(repr(schema).encode())
        for kind, name, _, _ in schema:
            if kind == "table":
                result.update(repr(name).encode())
                for row in db.execute("SELECT * FROM " + _table(name)):
                    result.update(repr(row).encode())
                    result.update(b"\n")
    return result.hexdigest()


def _files(folder):
    for name in CONFIGS:
        file = folder / name
        if file.is_symlink():
            raise RuntimeError("档案配置不能是符号链接。")
        if file.exists():
            yield file
    for name in FOLDERS:
        root = folder / name
        if root.is_symlink():
            raise RuntimeError("档案材料目录不能是符号链接。")
        if root.is_dir():
            for file in sorted(root.rglob("*")):
                if file.is_symlink():
                    raise RuntimeError("材料含符号链接，原件仍在源目录。")
                if file.is_file():
                    yield file


def _signature(folder):
    files = {}
    for name in DATABASES:
        p = folder / name
        if p.is_symlink():
            raise RuntimeError("档案库不能是符号链接。")
        if p.is_file():
            files[name] = _digest_db(p)
    for p in _files(folder):
        files[p.relative_to(folder).as_posix()] = _digest_file(p)
    return hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()


def _is_demo_hash(encoded):
    # Existing public teaching credentials, used solely to recognize a pristine installation.
    import hmac

    parts = (encoded or "").split(":")
    if len(parts) == 3 and parts[0] == "scrypt-v2":
        _, salt, check = parts
        n, p = 32768, 3
    elif len(parts) == 2:
        salt, check = parts
        n, p = 16384, 1
    else:
        return False
    try:
        value = hashlib.scrypt(
            b"Agent2026!", salt=bytes.fromhex(salt), n=n, r=8, p=p, maxmem=64 * 1024**2
        )
    except ValueError:
        return False
    return hmac.compare_digest(value.hex(), check)


def _has_history(folder):
    if (folder / "upstream-checkpoints.sqlite3").exists() or any(
        p.relative_to(folder).as_posix() not in CONFIGS for p in _files(folder)
    ):
        return True
    path = folder / "agent.sqlite3"
    if not path.exists():
        return False
    with closing(_db(path)) as db:
        tables = [
            r[0]
            for r in db.execute("SELECT name FROM sqlite_schema WHERE type='table'")
        ]
        for name in tables:
            if name in SEED_TABLES:
                continue
            if name == "users":
                for username, password, role in db.execute(
                    "SELECT username,password,role FROM users"
                ):
                    expected = {
                        "demo": "user",
                        "reviewer": "user",
                        "admin": "admin",
                    }.get(username)
                    if (
                        expected is None
                        or role != expected
                        or not _is_demo_hash(password)
                    ):
                        return True
                continue
            sql = "SELECT 1 FROM " + _table(name)
            if name == "bos_fields":
                sql += " WHERE owner!=''"
            if db.execute(sql + " LIMIT 1").fetchone():
                return True
    return False


def _copy_file(src, dest):
    import shutil

    dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with src.open("rb") as reader, dest.open("xb") as writer:
        os.chmod(dest, 0o600)
        shutil.copyfileobj(reader, writer)
        writer.flush()
        os.fsync(writer.fileno())


def _verify_originals(folder):
    with closing(_db(folder / DATABASES[0])) as db:
        if not db.execute(
            "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='assets'"
        ).fetchone():
            return 0
        if "metadata" not in [r[1] for r in db.execute("PRAGMA table_info(assets)")]:
            return 0
        total = 0
        root = (folder / "originals").resolve()
        for (item,) in db.execute("SELECT metadata FROM assets"):
            meta = json.loads(item or "{}")
            key = meta.get("original_key")
            if not key or meta.get("object_backend", "local") != "local":
                continue
            file = (root / key).resolve()
            if not file.is_relative_to(root) or not file.is_file():
                raise RuntimeError("档案引用的本地原件缺失，已保留原档案。")
            sha = meta.get("original_sha256") or meta.get("sha256")
            if sha and _digest_file(file) != sha:
                raise RuntimeError("本地原件的摘要不匹配，已保留原档案。")
            total += 1
    return total


def _snapshot(source, staging, baseline):
    for name in DATABASES:
        src = source / name
        if src.is_file():
            file = staging / name
            with closing(_db(src)) as reader, closing(sqlite3.connect(file)) as writer:
                os.chmod(file, 0o600)
                reader.backup(writer)
                if writer.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                    raise RuntimeError("SQLite 快照未通过完整性检查。")
    for file in _files(source):
        _copy_file(file, staging / file.relative_to(source))
    if _signature(staging) != baseline or _signature(source) != baseline:
        raise RuntimeError("旧实例仍在更新资料，请先结束旧服务后重试。")
    _verify_originals(staging)


def _write_selection(path, data):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as file:
        name = Path(file.name)
        json.dump(data, file)
        file.flush()
        os.fsync(file.fileno())
    try:
        os.replace(name, path)
    finally:
        name.unlink(missing_ok=True)


@contextmanager
def _lock(runtime):
    fd = os.open(runtime / ".profile.lock", os.O_RDWR | os.O_CREAT, 0o600)
    with os.fdopen(fd, "r+b") as file:
        if os.name == "nt":
            import msvcrt

            if not os.fstat(file.fileno()).st_size:
                file.write(b"0")
                file.flush()
            file.seek(0)
            msvcrt.locking(file.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl

            fcntl.flock(file.fileno(), fcntl.LOCK_EX)
        yield


def _select(runtime, source):
    record = runtime / SELECTION
    active = None
    if record.exists():
        info = json.loads(record.read_text())
        rel = info.get("active", "")
        if not re.fullmatch(
            r"unified-profile|profile-revisions/[a-f0-9]{64}(?:-[a-f0-9]{8})?", rel
        ):
            raise RuntimeError("档案选择记录异常，请核对私有备份。")
        active = runtime / rel
        if (
            not active.resolve().is_relative_to(runtime.resolve())
            or not (active / DATABASES[0]).is_file()
        ):
            raise RuntimeError("已登记的档案无法读取，请恢复原挂载。")
        legacy_sig = _signature(runtime)
        if "legacy" not in info:
            # Add the marker for an already prepared but unused earlier profile.
            if _has_history(runtime):
                raise RuntimeError("旧发行目录已有独立业务数据，请先核对原档案。")
            info["legacy"] = legacy_sig
            _write_selection(record, info)
        elif info["legacy"] != legacy_sig and _has_history(runtime):
            raise RuntimeError(
                "旧发行 .runtime 在切换后又写入独立业务数据，现有三方档案均已保留，请核对。"
            )
        _verify_originals(active)
    if not (source / DATABASES[0]).is_file() or source == runtime:
        return active or runtime
    source_sig = _signature(source)
    if active:
        if info["source"] == source_sig:
            return active
        active_changed = _signature(active) != info["baseline"]
    else:
        active_changed = _has_history(runtime) and _signature(runtime) != source_sig
    # A candidate is immutable until selected. Preserve old generations for rollback.
    with tempfile.TemporaryDirectory(dir=runtime, prefix=".profile-stage-") as stage:
        staging = Path(stage) / "profile"
        staging.mkdir(mode=0o700)
        _snapshot(source, staging, source_sig)
        for name in CONFIGS:
            inherited = runtime / name
            if inherited.is_file():
                target = staging / name
                if target.exists() and _digest_file(target) != _digest_file(inherited):
                    raise RuntimeError(
                        "旧版和发行版的存储配置不同，两个原配置均已保留。"
                    )
                if not target.exists():
                    _copy_file(inherited, target)
        baseline = _signature(staging)
        target = runtime / "unified-profile"
        if active or target.exists() or active_changed:
            revisions = runtime / "profile-revisions"
            if revisions.is_symlink():
                raise RuntimeError("档案版本目录不能是符号链接。")
            revisions.mkdir(mode=0o700, exist_ok=True)
            target = revisions / baseline
            if target.exists() and (_signature(target) != baseline or target == active):
                from secrets import token_hex

                target = revisions / (baseline + "-" + token_hex(4))
        if not target.exists():
            os.replace(staging, target)
        if active_changed:
            raise RuntimeError(
                "两个实例均有独立数据。已保留当前档案和候选快照 "
                + str(target.relative_to(runtime))
                + "，请核对后选择。"
            )
        _write_selection(
            record,
            {
                "version": 1,
                "active": target.relative_to(runtime).as_posix(),
                "source": source_sig,
                "legacy": _signature(runtime),
                "baseline": baseline,
            },
        )
        return target


def choose_runtime(app_root: Path, desktop_root: Path | None = None) -> Path:
    """Return the runtime to pass to the server. Call after draining prior A4G processes."""
    runtime = Path(app_root).resolve() / ".runtime"
    source = (
        Path(desktop_root)
        if desktop_root is not None
        else Path.home() / "Desktop" / "A4G" / "a4g_unified"
    ).resolve() / ".runtime"
    runtime.mkdir(mode=0o700, parents=True, exist_ok=True)
    with _lock(runtime):
        return _select(runtime, source)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="选择 A4G 的可恢复本机数据档案")
    parser.add_argument(
        "--app-root", type=Path, default=Path(__file__).resolve().parents[1]
    )
    parser.add_argument("--desktop-root", type=Path)
    args = parser.parse_args()
    print(choose_runtime(args.app_root, args.desktop_root))
