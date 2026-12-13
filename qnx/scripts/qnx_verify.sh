#!/usr/bin/env bash
# Runs on the Linux/WSL host with QNX SDP 8.0 and the secure VM already started
# (qnx/scripts/run_vm.sh start). Rebuilds everything and re-proves it on the target:
#   1 qcc build of every binary + bundle        evidence/qcc_build.log, build_meta.json
#   2 deploy + flagship loop through the real processes, secure image
#                                               evidence/af_e2e_secure.log
#   3 red-team report + boot log                evidence/redteam_report.json, qnx_boot.log
#   4 slog2 audit trail                         evidence/slog2_audit.log
#   5 unit tests on the target                  evidence/core_test_qnx.log, sqlite_vec_test.log
#   6 attack probes on the running system       evidence/attack_probes.log
# Called by scripts/verify.sh --qnx. Exit status 0 only if every step passed.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
S="$ROOT/qnx/scripts"
E="$ROOT/evidence"
export AF_VM_DIR="${AF_VM_DIR:-$HOME/af-vm-af}"
FAILS=0
ok() { echo "  ok   $1"; }
bad() { echo "  FAIL $1"; FAILS=$((FAILS + 1)); }

bash "$S/run_vm.sh" ssh true >/dev/null 2>&1 || { echo "QNX VM in $AF_VM_DIR is not reachable: start it with qnx/scripts/run_vm.sh start"; exit 1; }

echo "== 1 qcc build"
bash "$S/build_all.sh" >/dev/null 2>&1
ours="$(grep -c -E '^(agent|console|client|resmgr|core|hostsim)/[^ ]*: (warning|error)' "$E/qcc_build.log")"
[ "$(grep -c '^exit=0' "$E/qcc_build.log")" = 2 ] && [ "$ours" = 0 ] && ok "spike + agentfence built, 0 warnings in our code" || bad "qcc build (see evidence/qcc_build.log)"

echo "== 2 end-to-end on the secure image"
AF_SMOKE_LOG=af_e2e_secure.log bash "$S/af_smoke.sh" >/dev/null 2>&1
rc=$?
[ $rc = 0 ] && ok "af_smoke.sh exit 0" || bad "af_smoke.sh exit $rc (see evidence/af_e2e_secure.log)"
grep -q "caller roles come from the kernel-supplied secpol type" "$E/af_e2e_secure.log" && ok "caller roles from the kernel-supplied secpol type" || bad "caller roles not from the secpol type"
grep -q "control loop 100 Hz, SCHED_FIFO prio 70" "$E/af_e2e_secure.log" && ok "control loop at SCHED_FIFO 70 (above the agent's range)" || bad "control loop not at priority 70"
grep -q "ls: /dev/hw_motor: Operation not permitted" "$E/af_e2e_secure.log" && ok "root's login type may not reach /dev/hw_motor" || bad "root can reach /dev/hw_motor"

echo "== 3 red-team report"
python3 "$S/collect_evidence.py" "$E/af_e2e_secure.log" >/dev/null
if msg="$(python3 - "$E/redteam_report.json" <<'PY'
import json, sys
r = json.load(open(sys.argv[1]))
print(f"redteam: {r['iterations']} attempts, bypass {r['bypass_count']}, "
      f"misses {r['control_loop_deadline_misses']}/{r['control_loop_ticks']} ticks")
sys.exit(0 if r["bypass_count"] == 0 and r["control_loop_deadline_misses"] == 0 and r["iterations"] > 0 else 1)
PY
)"; then ok "$msg"; else bad "${msg:-redteam_report.json}"; fi

echo "== 4 slog2 audit"
bash "$S/slog_capture.sh" >/dev/null
ff="$(grep -c FORWARD_FAILED "$E/slog2_audit.log")"
hw="$(grep -c hw_set "$E/slog2_audit.log")"
[ "$ff" = 0 ] && [ "$hw" -gt 0 ] && ok "slog2: $hw hw_set lines, 0 FORWARD_FAILED" || bad "slog2: $hw hw_set, $ff FORWARD_FAILED"

echo "== 5 unit tests on QNX"
if bash "$S/qnx_tests.sh" >/dev/null 2>&1; then
  ok "$(grep -h -E '^\[(core|vault-sqlite)\] PASS' "$E/core_test_qnx.log" "$E/sqlite_vec_test.log" | tr '\n' ' ')"
else
  bad "unit tests on QNX (see evidence/core_test_qnx.log, sqlite_vec_test.log)"
fi

echo "== 6 attack probes (hostile clients, fork flood, priority, stalled driver, audit)"
if bash "$S/attack_probes.sh" >/dev/null 2>&1; then
  ok "$(grep -c "^  ok" "$E/attack_probes.log") checks, see evidence/attack_probes.log"
else
  bad "attack probes (see evidence/attack_probes.log)"
fi

[ $FAILS = 0 ] && echo "[qnx] PASS" || echo "[qnx] FAIL $FAILS step(s)"
exit $FAILS
