#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

BIN="./bl_mod_ide"
PORT="${BL_PORT:-8765}"
HOST="${BL_HOST:-127.0.0.1}"

needs_build() {
  [ ! -x "$BIN" ] && return 0
  for f in *.go go.mod go.sum; do
    [ -f "$f" ] && [ "$f" -nt "$BIN" ] && return 0
  done
  return 1
}

if needs_build; then
  echo "Собираю BL Mod IDE (Go backend)..."
  go build -o "$BIN" .
fi

ELECTRON_BIN="${ELECTRON_BIN:-}"
if [ -z "$ELECTRON_BIN" ]; then
  if [ -x /usr/lib/electron43/electron ]; then
    ELECTRON_BIN=/usr/lib/electron43/electron
  elif command -v electron >/dev/null 2>&1; then
    ELECTRON_BIN="$(command -v electron)"
  else
    echo "Electron не найден. Установи electron или задай ELECTRON_BIN=/path/to/electron" >&2
    exit 1
  fi
fi

export BL_HOST="$HOST"
export BL_PORT="$PORT"
exec "$ELECTRON_BIN" desktop/electron
