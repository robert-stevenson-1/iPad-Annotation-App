#!/usr/bin/env bash
# Toggle the YOLO inference server (yolo-server submodule) on :8001.
#
#   ./yolo.sh            start the server (default)
#   ./yolo.sh start      start the server
#   ./yolo.sh stop       stop the server
#   ./yolo.sh restart    stop + start
#   ./yolo.sh status     health check
#   ./yolo.sh --help     this message
#
# Model config passes through env vars (DETECT_MODEL, SEGMENT_MODEL, DEVICE,
# CONF) — see yolo-server/README.md. First start runs `uv sync`, which
# downloads torch + ultralytics weights.
set -euo pipefail
cd "$(dirname "$0")"

PORT="${YOLO_PORT:-8001}"
URL="http://127.0.0.1:$PORT/health"
LOG=/tmp/yolo-server.log

case "${1:-start}" in
  --help|-h|help) sed -n '2,9p' "$0"; exit 0 ;;
  start|stop|restart|status) CMD="${1:-start}" ;;
  *) echo "unknown command: $1" >&2; sed -n '2,9p' "$0" >&2; exit 2 ;;
esac

up() { curl -sf --max-time 2 "$URL" > /dev/null; }

case "$CMD" in
  status)
    if up; then echo "yolo server up on :$PORT"; else echo "yolo server not responding on :$PORT"; exit 1; fi
    exit 0
    ;;
  stop)
    if up; then
      echo "==> stopping yolo server on :$PORT"
      # [u]vicorn bracket trick: the pattern must not match this script's own
      # command line, or pkill -f kills the script itself.
      pkill -f "[u]vicorn app:app --host 0.0.0.0 --port $PORT" || true
      for _ in $(seq 1 20); do up || break; sleep 0.5; done
      up && { echo "server still up — force kill:"; pkill -9 -f "[u]vicorn app:app" || true; }
    else
      echo "yolo server not running"
    fi
    exit 0
    ;;
esac

if up; then
  echo "==> yolo server already running on :$PORT"
  exit 0
fi

echo "==> syncing yolo-server deps (first run downloads torch — be patient)"
(cd yolo-server && uv sync --quiet)

echo "==> starting yolo server on :$PORT"
(cd yolo-server && nohup uv run uvicorn app:app --host 0.0.0.0 --port "$PORT" > "$LOG" 2>&1 &)
if curl -sf --retry 30 --retry-delay 1 --retry-connrefused --max-time 5 "$URL" > /dev/null; then
  echo "yolo server up on :$PORT (log: $LOG, stop: $0 stop)"
else
  echo "yolo server failed to start — check $LOG" >&2
  exit 1
fi
