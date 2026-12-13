#!/usr/bin/env bash
# Runs on the Linux/WSL host against the VM started by run_vm.sh (AF_VM_DIR).
# Copies the unit-test binaries built by build_all.sh to the target and runs them there:
#   evidence/core_test_qnx.log    qnx/core tests (decision core, TS parity) on QNX 8.0
#   evidence/sqlite_vec_test.log  spike A (sqlite-vec loads) + the sqlite-vec vault vs the reference
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export AF_VM_DIR="${AF_VM_DIR:-$HOME/af-vm-af}"
V="$ROOT/qnx/scripts/run_vm.sh"
SSHO=(-P "${AF_SSH_PORT:-2222}" -i "$HOME/.ssh/id_ed25519" -o BatchMode=yes -o UserKnownHostsFile="$AF_VM_DIR/known_hosts" -o StrictHostKeyChecking=yes)
B="$ROOT/qnx/build/x86_64"
T="$ROOT/qnx/core/tests"
for f in "$B/test_core" "$B/test_vault_sqlite" "$ROOT/qnx/spike/build/x86_64/sqlite_vec_smoke"; do
  [ -f "$f" ] || { echo "missing $f (run qnx/scripts/build_all.sh)"; exit 1; }
done

bash "$V" ssh "rm -rf /tmp/aftests && mkdir -p /tmp/aftests" || exit 1
scp -q "${SSHO[@]}" "$B/test_core" "$B/test_vault_sqlite" "$ROOT/qnx/spike/build/x86_64/sqlite_vec_smoke" \
  "$ROOT/qnx/data/vault_seed.tsv" "$T/golden_queries.tsv" "$T/golden_cosine.tsv" "$T/golden_tokens.tsv" "$T/golden_windows.tsv" \
  root@127.0.0.1:/tmp/aftests/ || exit 1
TARGET="$(bash "$V" ssh uname -a)"
NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

{
  echo "# qnx/core unit tests on QNX 8.0 (QEMU x86_64, KVM, --secpol=secure image), $NOW"
  echo "# target: $TARGET"
  echo "# binary: qnx/build/x86_64/test_core, see evidence/qcc_build.log"
  bash "$V" ssh "cd /tmp/aftests && chmod +x test_core test_vault_sqlite sqlite_vec_smoke && ./test_core vault_seed.tsv golden_queries.tsv golden_cosine.tsv golden_tokens.tsv golden_windows.tsv 2>&1; echo exit=\$?"
} > "$ROOT/evidence/core_test_qnx.log" 2>&1

{
  echo "# sqlite-vec on QNX 8.0 (QEMU x86_64, KVM, secure-policy image), $NOW"
  echo "# target: $TARGET"
  echo "# third_party (fetched by qnx/spike/fetch_third_party.sh, sha256):"
  (cd "$ROOT/third_party" 2>/dev/null && sha256sum ./*.zip 2>/dev/null | sed 's#  \./#  #; s/^/#   /')
  echo "# build: qcc -Vgcc_ntox86_64, portable C (no SIMD flags), see evidence/qcc_build.log"
  echo
  echo "## spike A — sqlite_vec_smoke"
  bash "$V" ssh "cd /tmp/aftests && ./sqlite_vec_smoke 2>&1; echo exit=\$?"
  echo
  echo "## sqlite-vec vault (af_vault_sqlite.c) vs brute-force reference, all golden queries"
  bash "$V" ssh "cd /tmp/aftests && ./test_vault_sqlite vault_seed.tsv golden_queries.tsv 2>&1; echo exit=\$?"
} > "$ROOT/evidence/sqlite_vec_test.log" 2>&1

grep -h -E "^\[(core|vec|vault-sqlite)\]|^  (parity|tokens|windows):|^exit=" "$ROOT/evidence/core_test_qnx.log" "$ROOT/evidence/sqlite_vec_test.log"
grep -q "^\[core\] PASS" "$ROOT/evidence/core_test_qnx.log" &&
  grep -q "^\[vec\] PASS" "$ROOT/evidence/sqlite_vec_test.log" &&
  grep -q "^\[vault-sqlite\] PASS" "$ROOT/evidence/sqlite_vec_test.log"
