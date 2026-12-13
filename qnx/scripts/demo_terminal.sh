#!/usr/bin/env bash
# Terminal walk-through for the demo video: real commands on the running QNX 8.0 secure VM,
# one step at a time, each with a one-line caption. Nothing is faked or replayed; every
# line of output comes from the target. Read-only for the fence: it starts no fence and
# changes no state (the priority probe only sets its own thread's priority and exits).
#
#   bash qnx/scripts/demo_terminal.sh            # pause 3 s between steps
#   bash qnx/scripts/demo_terminal.sh --step     # wait for Enter between steps
#
# Needs the VM up with the fence started (qnx/scripts/run_vm.sh start, then
# qnx/scripts/start_agentfence.sh or qnx/scripts/qnx_verify.sh).
set -uo pipefail

S="$(cd "$(dirname "$0")" && pwd)"
export AF_VM_DIR="${AF_VM_DIR:-$HOME/af-vm-af}"
D=/tmp/agentfence
AGENT="on -u 1001:1001 -T agent_untrusted_t"
STEP=0; [ "${1:-}" = "--step" ] && STEP=1

B=$'\e[1m'; C=$'\e[36m'; G=$'\e[90m'; R=$'\e[0m'
vm() { bash "$S/run_vm.sh" ssh "$1" 2>&1; }
show() {   # caption, command shown on screen, command run on the target
  echo
  echo "${B}${C}# $1${R}"
  echo "${G}qnx\$ $2${R}"
  vm "$3"
  if [ "$STEP" = 1 ]; then read -r -p "" _; else sleep 3; fi
}

bash "$S/run_vm.sh" ssh true >/dev/null 2>&1 || { echo "QNX VM in $AF_VM_DIR is not reachable: start it with qnx/scripts/run_vm.sh start"; exit 1; }

show "The target: QNX 8.0 on QEMU x86_64, booted with --secpol=secure" \
  "uname -a" "uname -a"

show "The drivers and the fence are ordinary processes. The motor loop thread runs SCHED_FIFO at priority 70" \
  "pidin -F '%a %b %N %p %J' | grep -E 'hw_devices|agentfence'" \
  "pidin -F '%a %b %N %p %J' | grep -E 'hw_devices|agentfence'"

show "The AI agent's security type is refused by the kernel: it cannot even look the motor up" \
  "$AGENT ls -l /dev/hw_motor" "$AGENT ls -l /dev/hw_motor"

show "An ssh root login is refused too (user_root_t has no channel to hwdev_t)" \
  "ls -l /dev/hw_motor" "ls -l /dev/hw_motor"

show "Only the fence's type, agentfence_t, may connect to the driver" \
  "on -T agentfence_t ls -l /dev/hw_motor" "on -T agentfence_t ls -l /dev/hw_motor"

show "The agent may raise itself to priority 63, but not to 64: the policy keeps 64-70 for the driver" \
  "$AGENT $D/af_prio_probe set 63; $AGENT $D/af_prio_probe set 64" \
  "$AGENT $D/af_prio_probe set 63; $AGENT $D/af_prio_probe set 64"

SLOG_COUNT="slog2info -b agentfence | grep ' af_audit ' | sed 's/.* af_audit  *//' | cut -d' ' -f1 | sort | uniq -c"
SLOG_LAST="for v in ALLOW QUARANTINE_INBOX BLOCK_TAINTED ALLOW_AFTER_ACK BLOCK_ENVELOPE BLOCK_RATELIMIT; do slog2info -b agentfence | grep \" af_audit  \$v \" | tail -1 | sed 's/^\(.\{15\}\).* af_audit  */\1  /'; done"
show "Every verdict the fence makes goes to the QNX system log (slog2): how many of each kind" \
  "slog2info -b agentfence | ... | uniq -c" "$SLOG_COUNT"
show "...and the latest line of each kind, with the caller's pid and kernel-supplied security type" \
  "slog2info -b agentfence | grep <verdict> | tail -1" "$SLOG_LAST"

echo
echo "${B}${C}# Done: all output above came from the running QNX 8.0 target.${R}"
