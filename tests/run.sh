#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
command -v sqlite3 >/dev/null || { printf "%s\n" "sqlite3 was not found." >&2; exit 1; }
exec node --test --test-timeout=120000 "$@" tests/*.test.mjs
