#!/usr/bin/env bash
# Start the mkqnximage QEMU image WITHOUT sudo: same kernel, disk, CPU, RAM and
# devices as mkqnximage's runimage, but QEMU user-mode networking instead of a host
# bridge (which needs a setuid bridge helper + libvirt). SSH is forwarded to
# 127.0.0.1:${AF_SSH_PORT:-2222}. The QNX guest still gets its address by DHCP
# through io-sock; only the host side of the link differs.
#
#   ./qnx/scripts/run_vm.sh            # start (headless, console -> output/qemu.out)
#   ./qnx/scripts/run_vm.sh stop
#   ./qnx/scripts/run_vm.sh ssh [cmd]  # ssh root@VM with the image's own host key pinned
set -euo pipefail

VM="${AF_VM_DIR:-$HOME/af-vm}"
PORT="${AF_SSH_PORT:-2222}"
KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519}"
KNOWN="$VM/known_hosts"
cd "$VM"

pin_host_key() {
  # Trust exactly the host key mkqnximage generated for this image (no accept-new).
  local pub="$VM/local/misc_files/ssh_host_ed25519_key.pub"
  [ -f "$pub" ] || { echo "no $pub (build the image first)"; exit 1; }
  echo "[127.0.0.1]:$PORT $(cut -d' ' -f1,2 "$pub")" > "$KNOWN"
}

vm_ssh() {
  ssh -p "$PORT" -i "$KEY" -o BatchMode=yes -o UserKnownHostsFile="$KNOWN" \
      -o StrictHostKeyChecking=yes -o ConnectTimeout=5 root@127.0.0.1 "$@"
}

case "${1:-start}" in
  stop)
    if [ -f output/qemu.pid ]; then kill "$(cat output/qemu.pid)" 2>/dev/null || true; rm -f output/qemu.pid; fi
    echo "stopped"; exit 0 ;;
  ssh)
    shift; vm_ssh "$@"; exit $? ;;
  start) ;;
  *) echo "usage: run_vm.sh [start|stop|ssh [cmd]]"; exit 2 ;;
esac

[ -f output/ifs.bin ] && [ -f output/disk-qemu.vmdk ] || { echo "no image in $VM (mkqnximage --build first)"; exit 1; }
if [ -f output/qemu.pid ] && kill -0 "$(cat output/qemu.pid)" 2>/dev/null; then
  echo "already running (pid $(cat output/qemu.pid))"; exit 0
fi

# OPT_CPU, OPT_RAM, OPT_MACADDR, ... exactly as mkqnximage recorded them
# shellcheck disable=SC1091
source output/options
CPU_ARGS=(--cpu max)
[ -w /dev/kvm ] && CPU_ARGS=(--enable-kvm --cpu host)

pin_host_key
rm -f output/qemu.out
setsid nohup qemu-system-x86_64 \
  -smp "${OPT_CPU:-2}" "${CPU_ARGS[@]}" -m "${OPT_RAM:-1G}" \
  -drive file=output/disk-qemu.vmdk,if=ide,id=drv0 \
  -netdev "user,id=net0,hostfwd=tcp:127.0.0.1:${PORT}-:22" \
  -device "virtio-net-pci,netdev=net0${OPT_MACADDR:+,mac=$OPT_MACADDR}" \
  -object rng-random,filename=/dev/urandom,id=rng0 -device virtio-rng-pci,rng=rng0 \
  -pidfile output/qemu.pid -nographic -kernel output/ifs.bin \
  -serial file:output/qemu.out $(cat output/build/qemu_options 2>/dev/null) \
  >/dev/null 2>output/qemu.err </dev/null &

echo "QEMU started (kvm: $([ -w /dev/kvm ] && echo yes || echo no)); waiting for sshd on 127.0.0.1:$PORT ..."
for _ in $(seq 1 60); do
  if vm_ssh true 2>/dev/null; then
    echo "VM up: $(vm_ssh uname -a)"
    exit 0
  fi
  sleep 2
done
echo "sshd not reachable after 120 s; console tail:"; tail -20 output/qemu.out; cat output/qemu.err
exit 1
