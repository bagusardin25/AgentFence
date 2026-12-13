#!/usr/bin/env bash
# Runs on the Linux/WSL host. Copies the spike binaries (and the portable core's
# test runner) to the QNX VM started by run_vm.sh and runs spike checks B, C, D
# plus the core unit tests ON QNX. Output goes, unedited, to:
#   evidence/spike.log          (checks B-D; A/E/F are appended by later runs)
#   evidence/core_test_qnx.log  (qnx/core tests on QNX 8.0)
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VMRUN="$ROOT/qnx/scripts/run_vm.sh"
PORT="${AF_SSH_PORT:-2222}"
VM="${AF_VM_DIR:-$HOME/af-vm}"
SSHO=(-P "$PORT" -i "$HOME/.ssh/id_ed25519" -o BatchMode=yes -o UserKnownHostsFile="$VM/known_hosts" -o StrictHostKeyChecking=yes)
D=/tmp/spike
mkdir -p "$ROOT/evidence"
LOG="$ROOT/evidence/spike.log"
CORE_LOG="$ROOT/evidence/core_test_qnx.log"

on_vm() { "$VMRUN" ssh "$@"; }

on_vm "mkdir -p $D" || { echo "VM not reachable: start it with run_vm.sh"; exit 1; }
scp -q "${SSHO[@]}" "$ROOT"/qnx/spike/build/x86_64/* "$ROOT"/qnx/build/x86_64/test_core \
    "$ROOT"/qnx/data/vault_seed.tsv "$ROOT"/qnx/core/tests/golden_queries.tsv "$ROOT"/qnx/core/tests/golden_cosine.tsv \
    "root@127.0.0.1:$D/"

{
  echo "# AgentFence spike — run on QNX 8.0 (QEMU x86_64, KVM), $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "# target: $(on_vm uname -a)"
  echo "# image: mkqnximage --type=qemu --arch=x86_64 (no security policy: --secpol=no) — checks E/F need the policy image"
  echo "# binaries: qcc gcc 12.2.0 gcc_ntox86_64, see evidence/qcc_build.log"
  echo
  echo "## B — caller identity from the kernel (iofunc_client_info_ext + _NTO_CLIENTINFO_GETTYPEID)"
  echo "## C — priority inheritance: handler_prio follows the client's priority (10, then 30)"
  on_vm "cd $D && chmod +x * && (./spike_resmgr /dev/af_spike > resmgr.out 2>&1 &) && sleep 1 \
         && ./spike_client /dev/af_spike && ./spike_client /dev/af_spike 10 && ./spike_client /dev/af_spike 30; \
         sleep 1; slay -f -Q spike_resmgr; echo '--- spike_resmgr output'; cat resmgr.out"
  echo
  echo "## D — SCHED_SPORADIC budget + per-thread CPU time (ClockId/ClockTime); internal check, not a performance claim"
  on_vm "cd $D && ./spike_sporadic 2 2>&1"
} > "$LOG" 2>&1
cat "$LOG"

{
  echo "# qnx/core unit tests on QNX 8.0 (QEMU x86_64), $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "# target: $(on_vm uname -a)"
  on_vm "cd $D && ./test_core vault_seed.tsv golden_queries.tsv golden_cosine.tsv 2>&1; echo exit=\$?"
} > "$CORE_LOG" 2>&1
echo
cat "$CORE_LOG"
