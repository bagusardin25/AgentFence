#!/usr/bin/env bash
# Runs on the Linux/WSL host with the SDP environment sourced. Builds (or rebuilds)
# the QEMU x86_64 image in ~/af-vm with the AgentFence secpol policy and the user's
# ssh key for root, then starts it headless.
#   ./qnx/scripts/make_image.sh                          # policy compiled in, secpol develop mode
#   SECPOL=no POLICY=none ./qnx/scripts/make_image.sh    # plain image (first boot / uid fallback)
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

command -v mkqnximage >/dev/null || { echo "source ~/qnx800/qnxsdp-env.sh first"; exit 1; }
[ -f "$KEY" ] || { echo "no ssh key at $KEY (ssh-keygen -t ed25519)"; exit 1; }

mkdir -p "$VM" && cd "$VM"
mkqnximage --stop >/dev/null 2>&1 || true
mkqnximage --type=qemu --arch=x86_64 --policy="$POLICY" --secpol="$SECPOL" --ssh-ident="$KEY" --build --run=-h
sleep 5
echo "VM IP: $(mkqnximage --getip)"
