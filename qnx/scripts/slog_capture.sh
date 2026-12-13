#!/usr/bin/env bash
# Runs on the Linux/WSL host against the VM started by run_vm.sh (AF_VM_DIR).
# Saves the slog2 audit trail of the running image to evidence/slog2_audit.log.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export AF_VM_DIR="${AF_VM_DIR:-$HOME/af-vm-af}"
V="$ROOT/qnx/scripts/run_vm.sh"
OUT="$ROOT/evidence/slog2_audit.log"
{
  echo "# slog2 on QNX 8.0 secure image after the end-to-end run, $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "# buffer sets: agentfence (af_audit) and hw_devices (hw). slog2 keeps buffers for the whole boot, so each"
  echo "# end-to-end run on this boot appears with its own agentfence pid; every hw_set comes from one of them."
  echo; echo "## agentfence"; bash "$V" ssh "slog2info -b agentfence"
  echo; echo "## hw_devices"; bash "$V" ssh "slog2info -b hw_devices"
  echo; echo "## pids"; bash "$V" ssh "pidin -f anp | grep -E 'agentfence|hw_devices'"
} > "$OUT" 2>&1
echo "slog2: $(grep -c hw_set "$OUT") hw_set lines, $(grep -c FORWARD_FAILED "$OUT") FORWARD_FAILED"
