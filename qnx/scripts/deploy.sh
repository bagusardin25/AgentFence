#!/usr/bin/env bash
# Runs on the Linux/WSL host. Copies qnx/build/bundle to the QNX VM and starts it.
#   ./qnx/scripts/deploy.sh <vm-ip>          (IP from `mkqnximage --getip`)
# Needs key-based root ssh into the image: build it with
#   mkqnximage ... --ssh-ident=$HOME/.ssh/id_ed25519.pub
set -euo pipefail

IP="${1:?usage: deploy.sh <vm-ip>}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BUNDLE="$ROOT/qnx/build/bundle"
DIR="${QNX_AF_DIR:-/tmp/agentfence}"

[ -d "$BUNDLE" ] || { echo "no bundle: run 'make -C qnx bundle' first"; exit 1; }

ssh -o BatchMode=yes "root@$IP" "mkdir -p $DIR"
scp -o BatchMode=yes -q "$BUNDLE"/* "root@$IP:$DIR/"
ssh -o BatchMode=yes "root@$IP" "chmod +x $DIR/* && MODE=${MODE:-secpol} sh $DIR/start_agentfence.sh" | tee "$ROOT/evidence/qnx_boot.log"
echo "deployed to root@$IP:$DIR — boot log saved to evidence/qnx_boot.log"
