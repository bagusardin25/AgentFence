#!/usr/bin/env bash
# Fresh start before a demo recording: reboot the secure QNX 8.0 VM (so the slog2 buffers and
# the fence's counters start empty), copy the built bundle to /tmp/agentfence and start
# hw_devices + agentfence with their secpol types. Writes nothing to evidence/.
#
#   bash qnx/scripts/demo_up.sh          # Linux/WSL host, VM dir in AF_VM_DIR (default ~/af-vm-af)
#
# Build first if qnx/build/bundle is missing or stale: bash qnx/scripts/build_all.sh
# Then start the Studio stack on Windows: node --experimental-strip-types scripts/live_demo.mjs
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
S="$ROOT/qnx/scripts"
export AF_VM_DIR="${AF_VM_DIR:-$HOME/af-vm-af}"
PORT="${AF_SSH_PORT:-2222}"
D=/tmp/agentfence
SSHO=(-P "$PORT" -i "$HOME/.ssh/id_ed25519" -o BatchMode=yes -o UserKnownHostsFile="$AF_VM_DIR/known_hosts" -o StrictHostKeyChecking=yes)

[ -d "$ROOT/qnx/build/bundle" ] || { echo "no qnx/build/bundle: run qnx/scripts/build_all.sh first"; exit 1; }

echo "== reboot the secure VM ($AF_VM_DIR)"
bash "$S/run_vm.sh" stop >/dev/null 2>&1
sleep 2
bash "$S/run_vm.sh" start 2>&1 | tail -1
bash "$S/run_vm.sh" ssh true >/dev/null 2>&1 || { echo "VM did not come up"; exit 1; }

echo "== deploy the bundle to $D and start the drivers and the fence"
bash "$S/run_vm.sh" ssh "mkdir -p $D" || exit 1
scp -q "${SSHO[@]}" "$ROOT"/qnx/build/bundle/* "root@127.0.0.1:$D/" || exit 1
bash "$S/run_vm.sh" ssh "chmod +x $D/* && MODE=secpol sh $D/start_agentfence.sh" || exit 1

echo
echo "== ready: start the Studio stack (scripts/live_demo.mjs), then qnx/scripts/demo_terminal.sh"
