#!/bin/zsh
set -eu
cd -- "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.pyenv/shims:$PATH"
python_path=".venv/bin/python"

ready() {
  [[ -x "$python_path" ]] && "$python_path" scripts/check_dependencies.py >/dev/null 2>&1
}

if [[ -e .venv ]] && { [[ ! -x "$python_path" ]] || ! "$python_path" -c 'import sys; raise SystemExit(sys.version_info[:2] != (3,12))'; }; then
  print -u2 "当前文件夹已有其他 Python 环境，请将软件包解压到一个新的文件夹。"
  exit 1
fi
if ! ready; then
  print "首次启动：正在安装 A4G 的 Python 3.12 运行依赖……"
  if command -v uv >/dev/null 2>&1; then
    UV_PROJECT_ENVIRONMENT="$PWD/.venv" uv sync --frozen --no-default-groups --no-install-project --inexact --python 3.12
  else
    interpreter=""
    for candidate in python3.12 /Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12 python3; do
      if command -v "$candidate" >/dev/null 2>&1 && "$candidate" -c 'import sys; raise SystemExit(sys.version_info[:2] != (3,12))' 2>/dev/null; then
        interpreter="$candidate"
        break
      fi
    done
    if [[ -z "$interpreter" ]]; then
      print -u2 "请先安装 Python 3.12（https://www.python.org/downloads/）或 uv（https://docs.astral.sh/uv/），再双击本文件。"
      exit 1
    fi
    if [[ ! -e .venv ]]; then
      "$interpreter" -m venv .venv
    fi
    "$python_path" -m pip install --require-hashes -r requirements-portable.lock
  fi
  "$python_path" scripts/check_dependencies.py
fi
if [[ "${1:-}" == "--check" ]]; then
  print "A4G 的依赖可用。"
  exit 0
fi
exec "$python_path" start.py --open "$@"
