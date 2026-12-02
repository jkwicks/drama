#!/usr/bin/env bash
# Development only: start/stop the Next.js dev server in the background.
# The production app is the launchd service (scripts/launchd/, deployed with
# scripts/deploy-local.sh) on port 3000; the dev server uses port 3001 and
# its own log so the two can run side by side.
#
# Usage:
#   scripts/server.sh start      # DEV_PORT overrides the port (default 3001)
#   scripts/server.sh stop
#   scripts/server.sh restart
#   scripts/server.sh status

set -euo pipefail

cd "$(dirname "$0")/.."

RUN_DIR=".run"
PID_FILE="$RUN_DIR/dev.pid"
LOG_FILE="$RUN_DIR/dev.log"
DEV_PORT="${DEV_PORT:-3001}"

is_running() {
  [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null
}

start() {
  if is_running; then
    echo "Dev server already running (PID $(cat "$PID_FILE"))."
    exit 0
  fi

  mkdir -p "$RUN_DIR"
  echo "Starting dev server on port $DEV_PORT..."
  nohup ./node_modules/.bin/next dev -p "$DEV_PORT" > "$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  disown

  sleep 1
  if is_running; then
    echo "Dev server started (PID $(cat "$PID_FILE")) on http://localhost:$DEV_PORT. Logs: $LOG_FILE"
  else
    echo "Server failed to start. Check $LOG_FILE" >&2
    rm -f "$PID_FILE"
    exit 1
  fi
}

stop() {
  if [ ! -f "$PID_FILE" ]; then
    echo "No PID file found; server does not appear to be running."
    exit 0
  fi

  local pid
  pid="$(cat "$PID_FILE")"

  if ! kill -0 "$pid" 2>/dev/null; then
    echo "Process $pid not running; removing stale PID file."
    rm -f "$PID_FILE"
    exit 0
  fi

  echo "Stopping server (PID $pid)..."
  kill "$pid" 2>/dev/null || true

  for _ in $(seq 1 20); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.5
  done

  if kill -0 "$pid" 2>/dev/null; then
    echo "Server did not exit gracefully; killing." >&2
    pkill -P "$pid" 2>/dev/null || true
    kill -9 "$pid" 2>/dev/null || true
  fi

  rm -f "$PID_FILE"
  echo "Server stopped."
}

status() {
  if is_running; then
    echo "Server running (PID $(cat "$PID_FILE"))."
  else
    echo "Server not running."
  fi
}

cmd="${1:-}"
case "$cmd" in
  start)
    start
    ;;
  stop)
    stop
    ;;
  restart)
    stop
    start
    ;;
  status)
    status
    ;;
  *)
    echo "Usage: $0 {start|stop|restart|status}" >&2
    exit 1
    ;;
esac
