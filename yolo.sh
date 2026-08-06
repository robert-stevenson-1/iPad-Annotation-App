#!/usr/bin/env bash
# Toggle the YOLO inference server (yolo-server submodule) on :8001.
# See yolo-server/yolo.sh for the implementation and env vars.
set -euo pipefail
exec "$(dirname "$0")/yolo-server/yolo.sh" "$@"
