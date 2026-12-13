#!/usr/bin/env bash
# Run one command on the QNX VM started by run_vm.sh, keeping stdin/stdout attached,
# so the bridge (on Windows) can reach the target through WSL:
#   wsl.exe -d Ubuntu-24.04 -- bash /mnt/d/.../qnx/scripts/vm_exec.sh "<remote command>"
# AF_VM_DIR defaults to the secure AgentFence image.
export AF_VM_DIR="${AF_VM_DIR:-$HOME/af-vm-af}"
exec bash "$(dirname "$0")/run_vm.sh" ssh "$@"
