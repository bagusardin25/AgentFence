#!/usr/bin/env bash
# vm.sh - start, stop and reach the codelab's QNX 8.0 QEMU image without sudo.
#
#   ./vm.sh start             boot the image that mkqnximage built in $GUARD_VM
#   ./vm.sh stop
#   ./vm.sh ssh [command]     ssh to root on the image
#   ./vm.sh push <file>...    copy files to /tmp/guard on the image
#
# mkqnximage --run connects QEMU to a host bridge, which needs sudo to set up.
# This script boots the same kernel, disk, CPUs and RAM with QEMU user-mode
# networking instead, and forwards the image's ssh port to 127.0.0.1:$GUARD_PORT.
set -euo pipefail

VM="${GUARD_VM:-$HOME/guard-vm}"
PORT="${GUARD_PORT:-2240}"
KEY="${GUARD_KEY:-$HOME/.ssh/id_ed25519}"
KNOWN="$VM/known_hosts"
SSH_OPTS=(-i "$KEY" -o BatchMode=yes -o UserKnownHostsFile="$KNOWN"
          -o StrictHostKeyChecking=yes -o ConnectTimeout=5)

vm_ssh() { ssh -p "$PORT" "${SSH_OPTS[@]}" root@127.0.0.1 "$@"; }

case "${1:-}" in
  stop)
    cd "$VM"
    if [ -f output/qemu.pid ]; then kill "$(cat output/qemu.pid)" 2>/dev/null || true; rm -f output/qemu.pid; fi
    echo "stopped"; exit 0 ;;
  ssh)
    shift; vm_ssh "$@"; exit $? ;;
  push)
    shift; vm_ssh "mkdir -p /tmp/guard"
    scp -q -P "$PORT" "${SSH_OPTS[@]}" "$@" root@127.0.0.1:/tmp/guard/; exit $? ;;
  start) cd "$VM" ;;
  *) echo "usage: vm.sh start | stop | ssh [command] | push <file>..."; exit 2 ;;
esac

[ -f output/ifs.bin ] && [ -f output/disk-qemu.vmdk ] || { echo "no image in $VM: run mkqnximage there first"; exit 1; }
if [ -f output/qemu.pid ] && kill -0 "$(cat output/qemu.pid)" 2>/dev/null; then
  echo "already running (pid $(cat output/qemu.pid))"; exit 0
fi

# Trust exactly the host key that mkqnximage generated for this image.
echo "[127.0.0.1]:$PORT $(cut -d' ' -f1,2 local/misc_files/ssh_host_ed25519_key.pub)" > "$KNOWN"

# OPT_CPU, OPT_RAM, OPT_MACADDR: the values mkqnximage recorded for this image.
# shellcheck disable=SC1091
source output/options
CPU=(-cpu max)
[ -w /dev/kvm ] && CPU=(-enable-kvm -cpu host)
rm -f output/qemu.out
setsid nohup qemu-system-x86_64 \
  -smp "${OPT_CPU:-2}" "${CPU[@]}" -m "${OPT_RAM:-1G}" \
  -drive file=output/disk-qemu.vmdk,if=ide,id=drv0 \
  -netdev "user,id=net0,hostfwd=tcp:127.0.0.1:${PORT}-:22" \
  -device "virtio-net-pci,netdev=net0${OPT_MACADDR:+,mac=$OPT_MACADDR}" \
  -object rng-random,filename=/dev/urandom,id=rng0 -device virtio-rng-pci,rng=rng0 \
  -pidfile output/qemu.pid -nographic -kernel output/ifs.bin \
  -serial file:output/qemu.out >/dev/null 2>output/qemu.err </dev/null &

echo "QEMU started; waiting for sshd on 127.0.0.1:$PORT ..."
for _ in $(seq 1 60); do
  if vm_ssh true 2>/dev/null; then echo "VM up: $(vm_ssh uname -a)"; exit 0; fi
  sleep 2
done
echo "sshd did not answer within 120 s; the console says:"; tail -20 output/qemu.out
exit 1
