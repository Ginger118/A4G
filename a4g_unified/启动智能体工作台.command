#!/bin/zsh
set -eu
cd -- "${0:A:h}"
port=53524
if [[ ! -f src/frontend/dist/index.html ]]; then
  [[ -d src/frontend/node_modules ]] || npm --prefix src/frontend ci
  npm --prefix src/frontend run build
fi
address="http://127.0.0.1:${port}/?view=harness"
if curl --noproxy '*' -fsS --max-time 2 "http://127.0.0.1:${port}/openapi.json" 2>/dev/null | python3 -c 'import json,sys;sys.exit("/api/harness/catalog" not in json.load(sys.stdin)["paths"])' 2>/dev/null; then
  open "$address"
  exit
fi
if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
  print "端口 $port 正由其他服务使用。可用 python3 start.py --port 53525 改用其他端口。"
  exit 1
fi
(
  for attempt in {1..40}; do
    if curl --noproxy '*' -fsS --max-time 1 "http://127.0.0.1:${port}/api/health" >/dev/null 2>&1; then
      open "$address"
      exit
    fi
    sleep 1
  done
) &
exec python3 start.py --port "$port" "$@"

