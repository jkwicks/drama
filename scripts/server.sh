#!/usr/bin/env bash
# Start/stop/restart the Next.js server as a background process.
#
# Usage:
#   scripts/server.sh start [dev|prod]   # default: dev
#   scripts/server.sh stop
#   scripts/server.sh restart [dev|prod]
#   scripts/server.sh status

set -euo pipefail

cd "$(dirname "$0")/.."

RUN_DIR=".run"
PID_FILE="$RUN_DIR/server.pid"
LOG_FILE="$RUN_DIR/server.log"

is_running() {
  [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null
}

start() {
  local mode="${1:-dev}"

  if is_running; then
    echo "Server already running (PID $(cat "$PID_FILE"))."
    exit 0
  fi

  local bin=""
  case "$mode" in
    dev)  bin="./node_modules/.bin/next dev" ;;
    prod) bin="./node_modules/.bin/next start" ;;
    *) echo "Unknown mode '$mode' (use dev|prod)" >&2; exit 1 ;;
  esac

  mkdir -p "$RUN_DIR"
  echo "Starting server ($mode)..."
  nohup $bin > "$LOG_FILE" 2>&1 &
  echo $! > "$PID_FILE"
  disown

  sleep 1
  if is_running; then
    echo "Server started (PID $(cat "$PID_FILE")). Logs: $LOG_FILE"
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
    start "${2:-dev}"
    ;;
  stop)
    stop
    ;;
  restart)
    stop
    start "${2:-dev}"
    ;;
  status)
    status
    ;;
  *)
    echo "Usage: $0 {start|stop|restart|status} [dev|prod]" >&2
    exit 1
    ;;
esac
