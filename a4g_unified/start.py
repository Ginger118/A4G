"""Launch, reuse or gracefully stop the unified local A4G application."""

from __future__ import annotations
import argparse
import getpass
import os
import sqlite3
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent


def environment(mode):
    from dotenv import dotenv_values

    saved = {k: v for k, v in dotenv_values(ROOT / ".env").items() if v is not None}
    env = {**saved, **os.environ, "PYTHONUTF8": "1"}
    # Only reuse a compatibility credential when it was configured for DeepSeek.
    key = env.get("AGENT_API_KEY") or env.get("DEEPSEEK_API_KEY")
    if (
        not key
        and urlsplit(env.get("ANTHROPIC_BASE_URL", "")).hostname == "api.deepseek.com"
    ):
        key = env.get("ANTHROPIC_API_KEY")
    if mode == "live" and not key:
        if not sys.stdin.isatty():
            raise ValueError(
                "在线模式需要后端模型凭据。请设置 DEEPSEEK_API_KEY 或使用 --demo。"
            )
        key = getpass.getpass("DeepSeek API Key（本次进程使用）：").strip()
        if not key:
            raise ValueError("未填写在线模型凭据。")
    if not env.get("AGENT_API_KEY"):
        env["AGENT_API_BASE"] = "https://api.deepseek.com"
    env["AGENT_API_KEY"] = "" if mode == "demo" else (key or "")
    env.setdefault("AGENT_MODEL", "deepseek-flash")
    if (ROOT / "data/private/bos_catalog_seed.json").is_file():
        env.setdefault("A4G_BOS_PRIVATE_DIR", str(ROOT / "data/private"))
    if all(env.get(k) or env.get(k.lower()) for k in ("HTTP_PROXY", "HTTPS_PROXY")):
        for k in ("ALL_PROXY", "all_proxy"):
            if env.get(k, "").startswith(("socks5://", "socks5h://")):
                env.pop(k)
    return env


def main():
    from scripts.local_service import PORT, LEGACY_PORTS, LaunchError, manage

    parser = argparse.ArgumentParser(description="序流 A4G · 本机单端口工作台")
    parser.add_argument(
        "--port", type=int, default=PORT, help="产品端口 53513，旧版端口参数自动迁移"
    )
    parser.add_argument("--open", action="store_true", help="就绪后打开对话首页")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument(
        "--live",
        action="store_const",
        const="live",
        dest="mode",
        help="启用已授权的在线模型",
    )
    modes.add_argument(
        "--demo",
        action="store_const",
        const="demo",
        dest="mode",
        help="仅使用离线教学模式",
    )
    actions = parser.add_mutually_exclusive_group()
    for name, label in [
        ("status", "查看当前实例"),
        ("stop", "优雅停止已确认的 A4G 实例"),
        ("restart", "重新启动统一服务"),
    ]:
        actions.add_argument(
            "--" + name, action="store_const", const=name, dest="action", help=label
        )
    parser.set_defaults(mode="auto", action="start")
    args = parser.parse_args()
    if args.port in LEGACY_PORTS:
        print(f"旧入口 {args.port} 已合并到 {PORT}。")
    elif args.port != PORT:
        parser.error("统一工作台使用 53513。")
    try:
        env = environment(args.mode) if args.action in ("start", "restart") else {}
        manage(ROOT, env, args.action, args.mode, args.open)
    except (
        LaunchError,
        RuntimeError,
        OSError,
        sqlite3.Error,
        ValueError,
        subprocess.SubprocessError,
    ) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    venv = ROOT / ".venv"
    python = venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if python.is_file() and Path(sys.prefix).resolve() != venv.resolve():
        os.execv(
            str(python), [str(python), str(Path(__file__).resolve()), *sys.argv[1:]]
        )
    if sys.version_info[:2] != (3, 12):
        sys.exit(
            "需要 Python 3.12 项目环境。请使用包内安装启动器，或按 README 创建 .venv。"
        )
    sys.exit(main())
