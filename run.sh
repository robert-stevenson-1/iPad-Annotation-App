#!/usr/bin/env bash
# Build + serve the app on one port (default) or run hot-reload dev servers.
#
#   ./run.sh          build frontend, serve app on :8000 (iPad/PWA mode)
#   ./run.sh dev      vite on :5173 (proxies /api) + uvicorn on :8000
#   ./run.sh --help   this message
set -euo pipefail
cd "$(dirname "$0")"

case "${1:-}" in
  --help|-h|help)
    sed -n '2,6p' "$0"
    exit 0
    ;;
  dev) MODE=dev ;;
  *)   MODE=prod ;;
esac

echo "==> syncing backend deps"
(cd backend && uv sync --quiet)

echo "==> installing frontend deps"
(cd frontend && [ -d node_modules ] || npm install --silent)

if [ "$MODE" = "dev" ]; then
  (cd backend && uv run uvicorn app.main:app --host 0.0.0.0 --port 8000) &
  trap 'kill 0' EXIT
  sleep 1
  echo "==> dev servers up: app http://localhost:5173 (backend :8000)"
  cd frontend && npm run dev
else
  echo "==> building frontend"
  (cd frontend && npm run build --silent)
  echo "==> serving app on http://localhost:8000"
  cd backend && exec uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
fi
