#!/usr/bin/env bash
# Build llama.cpp v1.1.1 (CPU only) and af_llm for QNX SDP 8.0 x86_64 on a Linux/WSL host.
#
#   ./ports/llama-cpp-qnx/build.sh            # objects in ~/llama-qnx-build (Linux fs: fast)
#   SIMD=sse42 ./ports/llama-cpp-qnx/build.sh # no AVX
#
# Needs the source tarball, which is NOT in git (third_party/ is gitignored):
#   third_party/dl/llama.cpp-v1.1.1.tar.gz from
#   https://github.com/ggml-org/llama.cpp/archive/refs/tags/v1.1.1.tar.gz (MIT)
# This script never downloads anything: it checks the tarball's sha256, unpacks it to
# third_party/llama.cpp if needed, applies patches/ (if any) and runs make.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
TARBALL="$ROOT/third_party/dl/llama.cpp-v1.1.1.tar.gz"
SHA256=fc070bab744397dba8bff7caf1b14346ff6305418da6a456ac5b74e293e4ed7b
SRC="$ROOT/third_party/llama.cpp"
OUT="${OUT:-$HOME/llama-qnx-build}"

# shellcheck disable=SC1090
source "${QNX_ENV:-$HOME/qnx800/qnxsdp-env.sh}" >/dev/null 2>&1 || { echo "QNX SDP environment not found"; exit 1; }

if [ ! -f "$SRC/include/llama.h" ]; then
  [ -f "$TARBALL" ] || { echo "no $TARBALL (see the header of this script)"; exit 1; }
  echo "$SHA256  $TARBALL" | sha256sum -c --quiet || { echo "sha256 mismatch: $TARBALL"; exit 1; }
  mkdir -p "$SRC" && tar -xzf "$TARBALL" -C "$SRC" --strip-components=1
fi
for p in "$HERE"/patches/*.patch; do
  [ -f "$p" ] || continue
  if patch -d "$SRC" -p1 --dry-run --forward --silent < "$p" >/dev/null 2>&1; then
    patch -d "$SRC" -p1 --forward --silent < "$p" && echo "applied  $(basename "$p")"
  elif patch -d "$SRC" -p1 --dry-run --reverse --silent < "$p" >/dev/null 2>&1; then
    echo "already  $(basename "$p")"
  else
    echo "FAILED   $(basename "$p")"; exit 1
  fi
done

make -C "$HERE" SRC="$SRC" OUT="$OUT" SIMD="${SIMD:-avx2}" -j"$(nproc)" all
echo "built: $OUT/af_llm"
file "$OUT/af_llm"
