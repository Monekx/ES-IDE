#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"

ARGS=()
if [ "${BL_NO_WINDOW:-0}" = "1" ]; then
  ARGS=()
fi

exec python3 ide_server.py "${ARGS[@]}" "$@"
