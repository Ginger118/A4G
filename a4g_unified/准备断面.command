#!/bin/zsh
cd -P "$(dirname "$0")" || exit 1
for py in "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3" .venv/bin/python python3; do
  if "$py" -c 'import lxml, tkinter' 2>/dev/null; then
    exec "$py" scripts/section_pack.py
  fi
done
echo '需要含 tkinter 和 lxml 的 Python 3.11 或更高版本。'
