"""Start the loopback A4G demo, optionally using DeepSeek for model requests."""
import argparse
import getpass
import os
from pathlib import Path
import subprocess
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent


def main():
    parser = argparse.ArgumentParser(description="启动本机 A4G 工作台")
    parser.add_argument("--live", action="store_true", help="启用 DeepSeek 在线模型")
    parser.add_argument("--port", type=int, default=53513, help="回环端口（默认 53513）")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("端口应为 1 到 65535")

    venv_python = ROOT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    python = str(venv_python) if venv_python.is_file() else sys.executable
    env = {k: v for k, v in os.environ.items() if not k.startswith("AGENT_")}
    env.update(AGENT_RUNTIME_DIR=str(ROOT / ".runtime"), AGENT_API_KEY="", PYTHONUTF8="1")
    if os.environ.get('AGENT_RERANK_MODEL_DIR'):
        env['AGENT_RERANK_MODEL_DIR']=os.environ['AGENT_RERANK_MODEL_DIR']
    if os.environ.get('AGENT_MINERU_KIT'):
        env['AGENT_MINERU_KIT']=os.environ['AGENT_MINERU_KIT']
    if args.live:
        key = os.environ.get("AGENT_API_KEY") or env.get("DEEPSEEK_API_KEY")
        if not key and urlsplit(env.get("ANTHROPIC_BASE_URL", "")).hostname == "api.deepseek.com":
            key = env.get("ANTHROPIC_API_KEY")
        if not key:
            if not sys.stdin.isatty():
                parser.error("请在本机终端输入 DeepSeek 密钥，或设置 DEEPSEEK_API_KEY。")
            key = getpass.getpass("DeepSeek API Key（输入不回显，仅本次进程使用）：").strip()
        if not key:
            parser.error("请提供 DeepSeek 密钥，或移除 --live 进入本地演示。")
        env.update(AGENT_API_KEY=key, AGENT_API_BASE="https://api.deepseek.com", AGENT_MODEL="deepseek-flash")
    # An explicit HTTP/HTTPS proxy already covers model and web search traffic.
    if all(env.get(k) or env.get(k.lower()) for k in ("HTTP_PROXY", "HTTPS_PROXY")):
        for k in ("ALL_PROXY", "all_proxy"):
            if env.get(k, "").startswith(("socks5://", "socks5h://")):
                env.pop(k)
    command = [python, str(ROOT / "run.py"), "--port", str(args.port)]
    if os.name == "nt":
        try:
            return subprocess.run(command, env=env, cwd=ROOT, check=False).returncode
        except KeyboardInterrupt:
            return 130
    os.chdir(ROOT)
    os.execve(python, command, env)


if __name__ == "__main__":
    sys.exit(main())
