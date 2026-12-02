#!/usr/bin/env sh
# Ollama Studio - start on http://localhost:9000 (macOS / Linux)
cd "$(dirname "$0")"
PY=python3; [ -x .venv/bin/python ] && PY=.venv/bin/python
( sleep 2; (xdg-open "http://localhost:${PORT:-9000}" || open "http://localhost:${PORT:-9000}") >/dev/null 2>&1 ) &
exec $PY server.py
