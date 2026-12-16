#!/bin/zsh
set -e
cd "${0:A:h}"
if curl --fail --silent --max-time 2 'http://127.0.0.1:8787/api/config' > /dev/null; then
  open 'http://127.0.0.1:8787'
  exit 0
fi
if [[ ! -x scanner/.venv/bin/python ]]; then
  python3 -m venv scanner/.venv
fi
if ! scanner/.venv/bin/python -c 'import flask, cv2, PIL' > /dev/null 2>&1; then
  scanner/.venv/bin/python -m pip install -r scanner/requirements.txt
fi
scanner/.venv/bin/python scanner/app.py &
studio_pid=$!
trap 'kill "$studio_pid" 2>/dev/null || true' EXIT INT TERM
for attempt in {1..60}; do
  if curl --fail --silent --max-time 1 'http://127.0.0.1:8787/api/config' > /dev/null; then
    open 'http://127.0.0.1:8787'
    break
  fi
  sleep 0.25
done
wait "$studio_pid"
