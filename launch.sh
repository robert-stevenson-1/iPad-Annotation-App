#!/usr/bin/env bash
# Build the app, serve it on :8000, and open it in the default browser.
set -euo pipefail
cd "$(dirname "$0")"

if command -v xdg-open >/dev/null; then OPEN=xdg-open
elif command -v open >/dev/null; then OPEN=open
else OPEN=""
fi

# Stop a previous instance of this script's server on exit.
SERVER_PID=""
cleanup() { [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

echo "==> syncing backend deps"
(cd backend && uv sync --quiet)

echo "==> installing frontend deps"
(cd frontend && [ -d node_modules ] || npm install --silent)

echo "==> building frontend"
(cd frontend && npm run build --silent)

echo "==> starting app on http://localhost:8000"
(cd backend && exec uv run uvicorn app.main:app --host 0.0.0.0 --port 8000) &
SERVER_PID=$!

# Wait for the health endpoint before opening the browser.
for _ in $(seq 1 60); do
  curl -fsS http://localhost:8000/api/health >/dev/null 2>&1 && break
  sleep 1
done

if [ -n "$OPEN" ]; then
  "$OPEN" http://localhost:8000 >/dev/null 2>&1 &
else
  echo "open http://localhost:8000 in your browser"
fi

echo "==> serving on http://localhost:8000 (Ctrl-C to stop)"
wait "$SERVER_PID"
