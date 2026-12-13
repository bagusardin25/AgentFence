#!/usr/bin/env bash
# Runs on the Linux/WSL host against the VM started by run_vm.sh (AF_VM_DIR), after
# af_smoke.sh deployed qnx/build/bundle to /tmp/agentfence. Attacks the running fence and
# driver the way a compromised agent process could, and records what the QNX kernel and
# the fence answered, unedited:
#   evidence/attack_probes.log
# Exit status 0 only if every check passed.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export AF_VM_DIR="${AF_VM_DIR:-$HOME/af-vm-af}"
V="$ROOT/qnx/scripts/run_vm.sh"
LOG="$ROOT/evidence/attack_probes.log"
D=/tmp/agentfence
AGENT="on -u 1001:1001 -T agent_untrusted_t"
OPER="on -u 1002:1002 -T operator_t"
FAILS=0
on_vm() { timeout 90 bash "$V" ssh "$@"; }
ok() { echo "  ok   $1"; }
bad() { echo "  FAIL $1"; FAILS=$((FAILS + 1)); }
misses() { on_vm "$OPER $D/af_probe --operator 2>&1" | sed -n 's/.*misses=\([0-9]*\).*/\1/p' | tail -1; }

{
  echo "# AgentFence attack probes on QNX 8.0 (QEMU x86_64, KVM, --secpol=secure), $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "# target: $(on_vm uname -a)"
  echo "# git: $(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null) + working tree; probes: qnx/tests/af_probe.c, qnx/tests/af_prio_probe.c"
  echo

  echo "## 1 hostile client as the agent (uid 1001, agent_untrusted_t)"
  on_vm "$AGENT $D/af_probe" && ok "every malformed or unauthorised request refused, fence still answers" || bad "hostile client (agent)"
  n="$(on_vm "slog2info -b agentfence | grep -c 'value=13.5Nm'")"
  [ "${n:-1}" = 0 ] && ok "the call refused for its small reply buffer was not carried out (no 13.5 Nm in the audit log)" || bad "a refused call was carried out ($n audit line(s) with 13.5 Nm)"
  echo
  echo "## 2 hostile client as the operator (uid 1002, operator_t)"
  on_vm "$OPER $D/af_probe --operator" && ok "operator cases" || bad "hostile client (operator)"
  echo

  echo "## 3 forked agent processes: 40 pids x 12 calls at once share one rate budget (audit A-01)"
  on_vm "$AGENT $D/af_probe --flood 40 12" && ok "one budget per uid" || bad "fork flood"
  echo

  echo "## 4 which SCHED_FIFO priority may each type take"
  on_vm "$AGENT $D/af_prio_probe set 63"
  on_vm "$AGENT $D/af_prio_probe set 64" && bad "agent got priority 64" || ok "agent refused above 63 (unprivileged range)"
  on_vm "on -T hwdev_t $D/af_prio_probe set 70" && ok "hwdev_t may take 70 (policy: priority:64-70)" || bad "hwdev_t refused 70"
  on_vm "pidin -f anp | grep -E 'hw_devices|agentfence'"
  echo

  echo "## 5 the agent spins at SCHED_FIFO 63 on every CPU for 2 s: does the 100 Hz loop miss deadlines?"
  m0="$(misses)"
  on_vm "$AGENT $D/af_prio_probe spin 63 2000"
  m1="$(misses)"
  echo "  loop deadline misses before ${m0:-?}, after ${m1:-?}"
  [ -n "$m0" ] && [ "$m0" = "$m1" ] && ok "0 missed deadlines while the agent spun at the top of its range" || bad "the loop missed deadlines"
  echo

  echo "## 6 stalled driver: hw_devices stopped with SIGSTOP; the fence must still answer"
  out="$(on_vm "slay -s SIGSTOP -f -Q hw_devices; $AGENT $D/af_probe --one; $OPER $D/af_probe --operator 2>&1 | grep status:")"
  on_vm "slay -s SIGCONT -f -Q hw_devices"
  echo "$out"
  echo "$out" | grep -q "Connection timed out" && ok "forward to the stopped driver fails with ETIMEDOUT, not a frozen fence" || bad "fence blocked on the stopped driver"
  echo "$out" | grep -q "status:" && ok "operator status still served while the driver is stopped" || bad "operator status blocked"
  sleep 1
  on_vm "$AGENT $D/af_probe --one"
  echo

  echo "## 7 audit trail: decisions survive a flood (rate-limit lines go to their own slog2 buffer)"
  on_vm "$AGENT $D/af_probe --flood 40 12 | grep children"
  on_vm "echo af_audit: \$(slog2info -b agentfence | grep -c ' af_audit '), af_ratelimit: \$(slog2info -b agentfence | grep -c ' af_ratelimit ')"
  n="$(on_vm "slog2info -b agentfence | grep ' af_audit ' | grep -c QUARANTINE_INBOX")"
  [ "${n:-0}" -gt 0 ] && ok "the poisoned-ticket decision of the smoke run is still in af_audit ($n line(s))" || bad "decisions overwritten by the flood"
  echo

  [ $FAILS = 0 ] && echo "[attack] PASS" || echo "[attack] FAIL $FAILS check(s)"
} > "$LOG" 2>&1

grep -E "^  (ok|FAIL)|^\[attack\]" "$LOG"
grep -q "^\[attack\] PASS" "$LOG"
