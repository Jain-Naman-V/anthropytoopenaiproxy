#!/usr/bin/env bash
DIR="$(cd "$(dirname "$0")/.." && pwd)"
PIDFILE="$DIR/.proxy.pid"

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
  echo "forge-proxy is RUNNING (PID $(cat "$PIDFILE"))"
  curl -sS http://127.0.0.1:9876 2>/dev/null | python3 -m json.tool 2>/dev/null || echo "  (no response on :9876)"
else
  echo "forge-proxy is STOPPED"
fi
