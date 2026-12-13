#!/usr/bin/env bash
# Download the SQLite amalgamation and the sqlite-vec amalgamation into third_party/.
# Run on the Linux/WSL host. Versions are pinned; bump them deliberately and record
# the printed sha256 values in evidence/spike.log.
set -euo pipefail

SQLITE_YEAR="${SQLITE_YEAR:-2025}"
SQLITE_VER="${SQLITE_VER:-3500400}"          # 3.50.4 — check https://www.sqlite.org/download.html
SQLITE_VEC_VER="${SQLITE_VEC_VER:-0.1.6}"    # check https://github.com/asg017/sqlite-vec/releases

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEST="$ROOT/third_party"
mkdir -p "$DEST/sqlite" "$DEST/sqlite-vec"
cd "$DEST"

sqlite_zip="sqlite-amalgamation-${SQLITE_VER}.zip"
vec_zip="sqlite-vec-${SQLITE_VEC_VER}-amalgamation.zip"

curl -fL -o "$sqlite_zip" "https://www.sqlite.org/${SQLITE_YEAR}/${sqlite_zip}"
curl -fL -o "$vec_zip" "https://github.com/asg017/sqlite-vec/releases/download/v${SQLITE_VEC_VER}/${vec_zip}"

sha256sum "$sqlite_zip" "$vec_zip"

unzip -o -j "$sqlite_zip" "*/sqlite3.c" "*/sqlite3.h" "*/sqlite3ext.h" -d sqlite
unzip -o "$vec_zip" -d sqlite-vec

ls -l sqlite sqlite-vec
"$ROOT/ports/sqlite-vec-qnx/apply.sh"   # QNX 8.0 port of sqlite-vec
echo "third_party ready"
