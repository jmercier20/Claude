#!/usr/bin/env sh
cd "$(dirname "$0")"
( sleep 1.5; (xdg-open http://localhost:${PORT:-9000} || open http://localhost:${PORT:-9000}) >/dev/null 2>&1 ) &
exec python3 server.py
