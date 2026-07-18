#!/usr/bin/env bash
set -e
DIR="$(cd "$(dirname "$0")/.." && pwd)"
PIDFILE="$DIR/.proxy.pid"

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
  echo "forge-proxy already running (PID $(cat "$PIDFILE"))"
  exit 0
fi

# Load .env if present
if [ -f "$DIR/.env" ]; then
  set -a
  source "$DIR/.env"
  set +a
fi

nohup node "$DIR/src/proxy.js" > "$DIR/proxy.log" 2>&1 &
echo $! > "$PIDFILE"
echo "forge-proxy started (PID $(cat "$PIDFILE"))"
echo "  log:  tail -f $DIR/proxy.log"
echo "  test: curl http://127.0.0.1:9876"
