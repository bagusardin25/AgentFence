#!/usr/bin/env bash
# Runs on the Linux/WSL host with the SDP environment sourced. Builds (or rebuilds)
# the QEMU x86_64 image in ~/af-vm with the AgentFence secpol policy and the user's
# ssh key for root, then starts it headless.
#   ./qnx/scripts/make_image.sh                          # policy compiled in, secpol develop mode
#   SECPOL=no POLICY=none ./qnx/scripts/make_image.sh    # plain image (first boot / uid fallback)
#   AF_VM_DIR=~/af-vm-af SECPOL=secure POLICY=~/af-policy/agentfence_secure.pol \
#     RAM=4G DATA_SIZE=3000 RUN=no ./qnx/scripts/make_image.sh
#                                    # the secure image with room for scenario 6b's model:
#                                    # 4 GB RAM, a 3000 MB /data; boot it with run_vm.sh
# mkqnximage 8.0 (checked 13 Dec with --help): --policy=<path> only compiles the policy
# into /proc/boot/secpol.bin; it is used only when --secpol=develop|open|secure.
# Whether our policy must cover the whole system is checked in spike E; note the
# answer in evidence/secpol_proof.log.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
VM="${AF_VM_DIR:-$HOME/af-vm}"
KEY="${SSH_PUBKEY:-$HOME/.ssh/id_ed25519.pub}"
POLICY="${POLICY:-$ROOT/qnx/secpol/agentfence.pol}"
SECPOL="${SECPOL:-develop}"   # no | develop | open | secure
RAM="${RAM:-}"                # e.g. 4G (mkqnximage default 1G)
DATA_SIZE="${DATA_SIZE:-}"    # /data partition in MB (mkqnximage default 60)
RUN="${RUN:-yes}"             # no: build only, then start it with qnx/scripts/run_vm.sh

command -v mkqnximage >/dev/null || { echo "source ~/qnx800/qnxsdp-env.sh first"; exit 1; }
[ -f "$KEY" ] || { echo "no ssh key at $KEY (ssh-keygen -t ed25519)"; exit 1; }

mkdir -p "$VM" && cd "$VM"
mkqnximage --stop >/dev/null 2>&1 || true
OPTS=(--type=qemu --arch=x86_64 --policy="$POLICY" --secpol="$SECPOL" --ssh-ident="$KEY")
[ -n "$RAM" ] && OPTS+=(--ram="$RAM")
[ -n "$DATA_SIZE" ] && OPTS+=(--data-size="$DATA_SIZE")
if [ "$RUN" = no ]; then
  mkqnximage "${OPTS[@]}" --build
  exit 0
fi
mkqnximage "${OPTS[@]}" --build --run=-h
sleep 5
echo "VM IP: $(mkqnximage --getip)"
