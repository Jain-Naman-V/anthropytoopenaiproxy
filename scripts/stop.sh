#!/usr/bin/env bash
DIR="$(cd "$(dirname "$0")/.." && pwd)"
PIDFILE="$DIR/.proxy.pid"

if [ ! -f "$PIDFILE" ]; then
  # fallback: kill by port
  PID=$(lsof -ti:9876 2>/dev/null)
  if [ -n "$PID" ]; then
    kill "$PID" 2>/dev/null
    echo "forge-proxy stopped (PID $PID)"
  else
    echo "forge-proxy not running"
  fi
  exit 0
fi

PID=$(cat "$PIDFILE")
kill "$PID" 2>/dev/null && echo "forge-proxy stopped (PID $PID)" || echo "forge-proxy not running"
rm -f "$PIDFILE"
