"""Manage the A4G loopback service and hand over verified older instances."""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
import webbrowser
from dataclasses import dataclass

from .runtime_profile import choose_runtime

PORT = 53513
LEGACY_PORTS = {53514, 53522, 53524, 53525}
URL = f"http://127.0.0.1:{PORT}"
SERVICE = "a4g-unified"
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class LaunchError(Exception):
    pass


def health():
    try:
        with HTTP.open(URL + "/api/health", timeout=1.2) as response:
            result = json.loads(response.read(2048))
        return result if isinstance(result, dict) else {}
    except (OSError, ValueError):
        return {}


def build_id(root):
    digest = hashlib.sha256(str(root.resolve()).encode())
    for path in sorted((root / "src/backend/app").rglob("*.py")):
        digest.update(str(path.relative_to(root)).encode())
        digest.update(path.read_bytes())
    for path in (
        root / "src/frontend/dist/index.html",
        root / "data/composer-intent.json",
    ):
        if path.is_file():
            digest.update(path.read_bytes())
    return digest.hexdigest()[:20]


@dataclass(frozen=True)
class Listener:
    pid: int
    port: int
    cwd: Path | None
    owned: bool


def output(cmd):
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=6)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return proc.stdout if proc.returncode in (0, 1) else ""


def recognized_command(command, root):
    # Match the entry script itself, even when the Python or project path contains spaces.
    executable = re.match(
        r'^"?(?:[^\n]*?[/\\])?pythonw?(?:\d+(?:\.\d+)*)?(?:\.exe)?"?\s+',
        command.strip(),
        re.I,
    )
    if executable is None:
        return False
    argv = command.strip()[executable.end() :]
    return any(
        argv == name or argv.startswith(name + " ")
        for name in (
            str(root / "run.py"),
            '"' + str(root / "run.py") + '"',
            "./run.py",
            "run.py",
        )
    )


def listeners(root):
    """A port number or a process name alone never authorizes a signal."""
    lsof = shutil.which("lsof") or (
        "/usr/sbin/lsof" if Path("/usr/sbin/lsof").exists() else None
    )
    if not lsof:
        return []
    fields = output([lsof, "-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"])
    seen = set()
    pid = 0
    for field in fields.splitlines():
        if field.startswith("p"):
            pid = int(field[1:])
        if field.startswith("n") and ":" in field:
            port = field.rsplit(":", 1)[-1]
            if port.isdecimal() and int(port) in LEGACY_PORTS | {PORT}:
                seen.add((pid, int(port)))
    allowed = {root.resolve(), (Path.home() / "Desktop/A4G/a4g_unified").resolve()}
    result = []
    for pid, port in sorted(seen):
        info = output([lsof, "-a", "-p", str(pid), "-d", "cwd", "-Fn"])
        cwd = next(
            (Path(v[1:]).resolve() for v in info.splitlines() if v.startswith("n/")),
            None,
        )
        command = (
            output(["ps", "-ww", "-p", str(pid), "-o", "command="])
            if cwd in allowed
            else ""
        )
        result.append(
            Listener(
                pid,
                port,
                cwd,
                bool(cwd in allowed and recognized_command(command, cwd)),
            )
        )
    return result


def stop_verified(root, original):
    if not original.owned:
        raise LaunchError("该进程的身份未经确认，已保留。")
    if original not in listeners(root):
        return
    try:
        os.kill(original.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        try:
            os.kill(original.pid, 0)
        except ProcessLookupError:
            return
        if original not in listeners(root):
            # Wait for the original process to finish draining and committing its final writes.
            state = output(["ps", "-p", str(original.pid), "-o", "stat="]).strip()
            if not state or state.startswith("Z"):
                return
        time.sleep(0.25)
    raise LaunchError("旧 A4G 正在排空请求，未强行结束。请稍后重试。")


def require_network():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.bind(("127.0.0.1", 0))
    except PermissionError as exc:
        raise LaunchError(
            "当前执行环境无权监听本机端口。请在 Mac 访达双击启动器，旧服务仍可使用。"
        ) from exc


@contextlib.contextmanager
def handover_lock():
    name = f"a4g-service-{getattr(os, 'getuid', lambda: 'user')()}-{PORT}"
    directory = Path(tempfile.gettempdir()) / name
    directory.mkdir(mode=0o700, exist_ok=True)
    if directory.is_symlink() or (
        hasattr(os, "getuid") and directory.stat().st_uid != os.getuid()
    ):
        raise LaunchError("无法验证本机启动锁目录。")
    with (directory / "launch.lock").open("a+b") as lock:
        if os.name == "nt":
            import msvcrt

            lock.seek(0)
            if not lock.read(1):
                lock.write(b"0")
                lock.flush()
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl

            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise LaunchError("另一次 A4G 切换正在进行，请稍候。") from exc
        yield


def preflight(root, env):
    # Probe the actual ASGI entry point in a disposable DB. User schedules never run here.
    probe = """
import os,sys,tempfile
from pathlib import Path
with tempfile.TemporaryDirectory() as t:
    os.environ.update(AGENT_RUNTIME_DIR=t,AGENT_API_KEY='',AGENT_OBJECT_BACKEND='local',AGENT_VECTOR_BACKEND='memory')
    sys.path.insert(0,str(Path('src/backend').resolve()))
    from fastapi.testclient import TestClient
    from app.main import app
    with TestClient(app) as client:
        assert client.get('/api/health').json()['service']=='a4g-unified'
        assert client.get('/').status_code==200
        assert client.get('/api/auth/options').status_code==200
        assert client.get('/api/harness/catalog').status_code==401
"""
    if not (root / "src/frontend/dist/index.html").is_file():
        raise LaunchError(
            "缺少构建后的前端，请运行 npm --prefix src/frontend run build。"
        )
    subprocess.run(
        [sys.executable, "-c", probe], cwd=root, env=env, check=True, timeout=90
    )


def spawn(root, env, logfile):
    logpath = Path(logfile)
    logpath.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(str(logpath), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    python = (
        root / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    )
    if not python.is_file():
        python = Path(sys.executable)
    with os.fdopen(fd, "ab") as log:
        return subprocess.Popen(
            [str(python), str(root / "run.py"), "--port", str(PORT)],
            cwd=root,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=log,
            start_new_session=os.name != "nt",
        )


def wait_ready(child, expected, timeout=50):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if child.poll() is not None:
            break
        current = health()
        if current.get("status") == "ok" and (
            expected is None
            or (current.get("service") == SERVICE and current.get("build") == expected)
        ):
            return True
        time.sleep(0.25)
    return False


def is_portable(root):
    manifest = root / "manifest.json"
    if not manifest.exists():
        return False
    if json.loads(manifest.read_text(encoding="utf-8")).get("bundle_type") != "portable":
        raise LaunchError("软件包清单的发行类型无效，请重新解压完整软件包。")
    return True


def runtime_for_launch(root, source_root, env):
    profile = choose_runtime(root, source_root)
    database = profile / "agent.sqlite3"
    if profile == root / ".runtime" or env.get("A4G_BOS_PRIVATE_DIR") or not database.is_file():
        return profile
    # A migrated engineering database must never be silently reseeded with the demo catalog.
    with contextlib.closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        has_catalog = db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='bos_catalog_meta'"
        ).fetchone()
        if has_catalog:
            saved = db.execute("SELECT value FROM bos_catalog_meta WHERE meta_key='seed_digest'").fetchone()
            public_digest = hashlib.sha256((root / "data/bos_catalog_seed.json").read_bytes()).hexdigest()
            if saved and saved[0] != public_digest:
                raise LaunchError("原档案使用另一套 BOS 目录。请从已安装工程资料的目录启动，或配置 A4G_BOS_PRIVATE_DIR。")
    return profile


def manage(root, env, action, mode, open_page):
    root = Path(root).resolve()
    if action == "status":
        current = health()
        observed = listeners(root)
        print(
            "统一工作台"
            if current.get("service") == SERVICE
            else "旧版 A4G 或尚未启动",
            URL,
        )
        print("健康检查", current.get("status", "当前不可达"))
        for item in observed:
            print(f"端口 {item.port} · PID {item.pid} · {item.cwd or '路径不可见'}")
        return
    with handover_lock():
        if action != "stop":
            require_network()
        portable = is_portable(root)
        found = listeners(root)
        if portable:
            # A portable installation only manages processes launched from this copy.
            if any(r.port == PORT and r.cwd != root for r in found):
                raise LaunchError("53513 正由其他安装使用。请从原安装打开工作台或先将其停止。")
            found = [r for r in found if r.cwd == root]
        current = health()
        desired = build_id(root)
        match = current.get("service") == SERVICE and current.get("build") == desired
        matches_mode = mode == "auto" or current.get("live") == (mode == "live")
        if action == "stop":
            known = [r for r in found if r.owned]
            for item in known:
                stop_verified(root, item)
            if any(r.port == PORT and not r.owned for r in found):
                raise LaunchError("53513 的进程身份无法核实，已保留。")
            if not known and current:
                raise LaunchError("当前平台无法核实监听进程，请在原服务所在窗口停止。")
            print("已停止本机 A4G 服务。" if known else "当前未发现可确认的 A4G 监听。")
            return
        if match and matches_mode and action != "restart":
            for item in found:
                if item.owned and item.port != PORT:
                    stop_verified(root, item)
            print("统一工作台已就绪", URL)
            if open_page:
                webbrowser.open(URL + "/")
            return
        canonical = next((r for r in found if r.port == PORT), None)
        if any(r.port == PORT and not r.owned for r in found) or (
            current and not canonical
        ):
            raise LaunchError("53513 已占用，进程身份无法确认。已保留现有服务。")
        preflight(root, env)
        source_root = root if portable else None
        runtime_for_launch(root, source_root, env)
        old_canonical = canonical if canonical and canonical.owned else None
        child = None
        logfile = root / ".runtime/service.log"
        stopped = False
        try:
            for item in sorted(
                (r for r in found if r.owned), key=lambda r: r.port == PORT
            ):
                stop_verified(root, item)
                if item == old_canonical:
                    stopped = True
            profile = runtime_for_launch(root, source_root, env)
            actual = {
                **env,
                "AGENT_RUNTIME_DIR": str(profile),
                "A4G_SERVICE_BUILD": desired,
            }
            child = spawn(root, actual, logfile)
            if not wait_ready(child, desired):
                raise LaunchError(f"新版启动未通过健康检查，日志位于 {logfile}")
        except (
            OSError,
            sqlite3.Error,
            RuntimeError,
            LaunchError,
            KeyboardInterrupt,
            subprocess.SubprocessError,
        ):
            if child and child.poll() is None:
                child.terminate()
                child.wait(timeout=20)
            if stopped and old_canonical.cwd != root and not health():
                original = old_canonical.cwd
                restored = {
                    k: v
                    for k, v in env.items()
                    if k
                    not in (
                        "A4G_SERVICE_BUILD",
                        "A4G_BOS_PRIVATE_DIR",
                        "AGENT_RUNTIME_DIR",
                    )
                }
                restored["AGENT_RUNTIME_DIR"] = str(original / ".runtime")
                fallback = spawn(original, restored, logfile)
                if wait_ready(fallback, None, 30):
                    print("新版切换中断，原 A4G 已恢复。", file=sys.stderr)
            raise
        print("统一工作台已通过 HTTP 健康检查", URL, "· PID", child.pid, flush=True)
        if open_page:
            webbrowser.open(URL + "/")
