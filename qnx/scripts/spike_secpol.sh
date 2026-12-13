#!/usr/bin/env bash
# Runs on the Linux/WSL host. Boots the secpol image (~/af-vm-secpol, built with
# --policy=qnx/spike/spike.pol --secpol=develop) and runs spike checks E and F:
#   E  the policy is loaded and secpol_resmgr_attach() succeeds for spike_server_t
#   F  the kernel tells the server each caller's type; spike_operator_t may connect,
#      spike_agent_t has no rule and must be refused (exact errno recorded)
# Output, unedited: evidence/secpol_proof.log (and appended to evidence/spike.log).
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export AF_VM_DIR="${AF_VM_DIR:-$HOME/af-vm-secpol}"
PORT="${AF_SSH_PORT:-2222}"
VMRUN="$ROOT/qnx/scripts/run_vm.sh"
SSHO=(-P "$PORT" -i "$HOME/.ssh/id_ed25519" -o BatchMode=yes -o UserKnownHostsFile="$AF_VM_DIR/known_hosts" -o StrictHostKeyChecking=yes)
D=/tmp/spike
LOG="$ROOT/evidence/${SPIKE_LOG:-secpol_proof.log}"
on_vm() { "$VMRUN" ssh "$@"; }

"$VMRUN" start || exit 1
on_vm "mkdir -p $D"
scp -q "${SSHO[@]}" "$ROOT"/qnx/spike/build/x86_64/* "$ROOT"/qnx/spike/spike.pol "root@127.0.0.1:$D/"

{
  echo "# AgentFence spike E/F — secpol on QNX 8.0 (QEMU x86_64, KVM), $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "# target: $(on_vm uname -a)"
  echo "# image: mkqnximage --type=qemu --arch=x86_64 --policy=${SPIKE_POLICY:-spike.pol} --secpol=${SPIKE_SECPOL:-develop} ($AF_VM_DIR)"
  echo
  echo "## policy source (qnx/spike/${SPIKE_POLICY:-spike.pol})"
  cat "$ROOT/qnx/spike/${SPIKE_POLICY:-spike.pol}"
  echo
  echo "## E — policy in the image"
  on_vm "ls -l /proc/boot/secpol.bin /var/secpol 2>&1; echo; secpol -Q; for t in spike_server_t spike_operator_t spike_agent_t; do echo \"type \$t id=\$(secpol -t \$t)\"; done; pidin -f an 2>/dev/null | grep -i -E 'secpol|procnto' | head"
  echo
  echo "## F — server with its type, then an operator-type client and an agent-type client"
  on_vm "cd $D && chmod +x * && (on -T spike_server_t ./spike_resmgr_secpol /dev/af_spike > resmgr.out 2>&1 &) ; sleep 1; \
         echo '--- client as spike_operator_t'; on -T spike_operator_t ./spike_client /dev/af_spike; echo \"exit=\$?\"; \
         echo '--- client as spike_agent_t';    on -T spike_agent_t    ./spike_client /dev/af_spike; echo \"exit=\$?\"; \
         echo '--- client with no type (root)';                         ./spike_client /dev/af_spike; echo \"exit=\$?\"; \
         sleep 1; slay -f -Q spike_resmgr_secpol; echo '--- spike_resmgr_secpol output'; cat resmgr.out"
} > "$LOG" 2>&1
cat "$LOG"
{ echo; echo "## E/F — see evidence/secpol_proof.log"; sed -n '/## E —/,$p' "$LOG"; } >> "$ROOT/evidence/spike.log"
