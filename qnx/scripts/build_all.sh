#!/usr/bin/env bash
# Runs on the Linux/WSL host with QNX SDP 8.0. Clean qcc build of every target binary,
# the deployable bundle, and the build evidence:
#   evidence/qcc_build.log   full build output (third-party warnings filtered)
#   evidence/build_meta.json BuildMeta shown on the Studio's Proof page
#   ./qnx/scripts/build_all.sh
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck disable=SC1090
source "${QNX_ENV:-$HOME/qnx800/qnxsdp-env.sh}" >/dev/null 2>&1 || { echo "QNX SDP environment not found"; exit 1; }
mkdir -p "$ROOT/evidence"
LOG="$ROOT/evidence/qcc_build.log"
"$ROOT/ports/sqlite-vec-qnx/apply.sh" >/dev/null

QCC_VER="$(qcc --version 2>&1 | head -1 | sed 's/[[:space:]]\+/ /g; s/ $//')"
SDP_VER="$(grep -h -o -E 'qnx800/?[^ ]*|8\.0\.[0-9]+' "$HOME/qnx800/.qnx/"* 2>/dev/null | head -1)"
COMMIT="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null)"
# core.autocrlf=true: a Windows checkout seen from WSL has CRLF files that are not changes.
DIRTY="$(git -C "$ROOT" -c core.autocrlf=true status --porcelain 2>/dev/null | wc -l | tr -d ' ')"
[ "$DIRTY" = 0 ] && DIRTY=""
BUILT_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

{
  echo "# AgentFence — qcc build log (QNX SDP 8.0)"
  echo "# date (UTC): $BUILT_AT"
  echo "# host: $(uname -srm) / $(. /etc/os-release && echo "$PRETTY_NAME")"
  echo "# git: $COMMIT (working tree: $DIRTY changed paths)"
  echo "# QNX_HOST=$QNX_HOST"
  echo "# QNX_TARGET=$QNX_TARGET"
  echo "# qcc: $QCC_VER, default $(qcc -V 2>&1 | grep default | xargs)"
  echo
  echo "## spike (qnx/spike)"
  make -C "$ROOT/qnx/spike" clean >/dev/null 2>&1
  make -C "$ROOT/qnx/spike" all vec 2>&1 | grep -v -E "third_party/(sqlite|sqlite-vec)/.*warning|^ *[0-9]+ \||^ *\| |In function|note:"
  echo "exit=${PIPESTATUS[0]}"
  echo
  echo "## agentfence (qnx/Makefile: SECPOL=1, VAULT=sqlite)"
  make -C "$ROOT/qnx" clean >/dev/null 2>&1
  make -C "$ROOT/qnx" all bundle 2>&1 | grep -v -E "third_party/(sqlite|sqlite-vec)/.*warning|^ *[0-9]+ \||^ *\| |In function|note:"
  echo "exit=${PIPESTATUS[0]}"
  echo
  echo "## artifacts (sha256 prefix, type, name)"
  for f in "$ROOT"/qnx/spike/build/x86_64/* "$ROOT"/qnx/build/x86_64/*; do
    case "$f" in *.o) continue ;; esac
    printf '%s  %s  %s\n' "$(sha256sum "$f" | cut -c1-16)" "$(file -b "$f" | cut -d, -f1-2)" "$(basename "$f")"
  done
} > "$LOG" 2>&1

cat > "$ROOT/evidence/build_meta.json" <<EOF
{
  "qnx_sdp": "QNX SDP 8.0 (QNX Everywhere, non-commercial)${SDP_VER:+ — $SDP_VER}",
  "qcc_version": "$QCC_VER (qcc -Vgcc_ntox86_64)",
  "target": "x86_64 · QEMU via mkqnximage · --secpol=secure with qnx/secpol/agentfence_secure.pol",
  "git_commit": "$COMMIT${DIRTY:+ + $DIRTY uncommitted paths}",
  "built_at": "$BUILT_AT"
}
EOF
grep -E "^exit=|^## " "$LOG"
cat "$ROOT/evidence/build_meta.json"
