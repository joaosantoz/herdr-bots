#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
command -v sqlite3 >/dev/null || { printf "%s\n" "sqlite3 was not found." >&2; exit 1; }
files=$(printf '%s\n' tests/*.test.mjs)
case "${1:-}" in
  --part=*) files=$(node tests/support/parts.mjs "${1#--part=}"); shift ;;
esac
exec node --test --test-timeout=120000 "$@" $files
