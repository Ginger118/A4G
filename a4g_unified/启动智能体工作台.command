#!/bin/zsh
set -eu
cd -- "${0:A:h}"
if [[ ! -x .venv/bin/python ]]; then
  print '首次运行需要 Python 3.12 和项目依赖，正在建立本地环境。'
  if command -v python3.12 >/dev/null; then
    python3.12 -m venv .venv
  elif command -v uv >/dev/null; then
    uv venv --python 3.12 --seed .venv
  else
    print '请先安装 Python 3.12，或使用软件包内的安装启动器。'
    exit 1
  fi
  .venv/bin/python -m pip install -r requirements.txt
fi
if [[ ! -f src/frontend/dist/index.html ]]; then
  [[ -d src/frontend/node_modules ]] || npm --prefix src/frontend ci
  npm --prefix src/frontend run build
fi
exec .venv/bin/python start.py --open "$@"
