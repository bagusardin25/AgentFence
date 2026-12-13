#!/usr/bin/env bash
# Apply the QNX 8.0 patches to the sqlite-vec amalgamation in third_party/sqlite-vec.
# Idempotent: already-applied patches are skipped. Run after fetch_third_party.sh.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
TARGET="${1:-$HERE/../../third_party/sqlite-vec/sqlite-vec.c}"
[ -f "$TARGET" ] || { echo "no $TARGET (run qnx/spike/fetch_third_party.sh first)"; exit 1; }

for p in "$HERE"/patches/*.patch; do
  if patch --dry-run --forward --silent "$TARGET" < "$p" >/dev/null 2>&1; then
    patch --forward --silent "$TARGET" < "$p"
    echo "applied  $(basename "$p")"
  elif patch --dry-run --reverse --silent "$TARGET" < "$p" >/dev/null 2>&1; then
    echo "already  $(basename "$p")"
  else
    echo "FAILED   $(basename "$p") does not apply to $TARGET"; exit 1
  fi
done
