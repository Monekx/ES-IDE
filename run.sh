#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

BIN="./bl_mod_ide"
PORT="${BL_PORT:-8765}"
HOST="${BL_HOST:-127.0.0.1}"
NO_WINDOW="${BL_NO_WINDOW:-0}"

needs_build() {
  [ ! -x "$BIN" ] && return 0
  for f in *.go go.mod go.sum; do
    [ -f "$f" ] && [ "$f" -nt "$BIN" ] && return 0
  done
  return 1
}

if needs_build; then
  echo "Собираю BL Mod IDE (Go)..."
  go build -o "$BIN" .
fi

args=(--host "$HOST" --port "$PORT")
if [ "$NO_WINDOW" != "1" ]; then
  # Web UI in browser app-window mode (separate window, no tabs/address bar when supported).
  args+=(--window)
else
  args+=(--server)
fi

exec "$BIN" "${args[@]}"
