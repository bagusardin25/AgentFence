#!/bin/sh
# Runs ON THE QNX TARGET (copied there by deploy.sh). Starts the protected devices
# and the fence with their secpol types, then prints what a judge needs to see.
#
#   sh /tmp/agentfence/start_agentfence.sh            # secpol mode (default)
#   MODE=uid sh /tmp/agentfence/start_agentfence.sh   # uid fallback (PRD §13)
D=${AF_DIR:-/tmp/agentfence}
MODE=${MODE:-secpol}
AGENT_UID=${AGENT_UID:-1001}
OPERATOR_UID=${OPERATOR_UID:-1002}

slay -f -Q hw_devices agentfence >/dev/null 2>&1
sleep 1

# In secpol mode no type but agentfence_t may connect to /dev/hw_*, not even root's
# login type, so this script cannot `waitfor` them: agentfence waits for the devices
# itself. Roles inside the fence come from the secpol type the kernel reports with
# every message; --agent-uid/--operator-uid are the fallback when no policy is in use.
if [ "$MODE" = "secpol" ]; then
  on -T hwdev_t "$D/hw_devices" >"$D/hw_devices.log" 2>&1 &
  on -T agentfence_t "$D/agentfence" --seed "$D/vault_seed.tsv" --seed "$D/vault_train.tsv" --agent-uid "$AGENT_UID" --operator-uid "$OPERATOR_UID" --drop-privileges >"$D/agentfence.log" 2>&1 &
else
  "$D/hw_devices" >"$D/hw_devices.log" 2>&1 &
  "$D/agentfence" --seed "$D/vault_seed.tsv" --seed "$D/vault_train.tsv" --agent-uid "$AGENT_UID" --operator-uid "$OPERATOR_UID" --drop-privileges >"$D/agentfence.log" 2>&1 &
fi
waitfor /dev/agentfence 10 || { echo "agentfence did not start"; cat "$D/hw_devices.log" "$D/agentfence.log"; exit 1; }

echo "== $(uname -a)"
echo "== mode: $MODE"
ls -l /dev/agentfence /dev/agentfence/inbox /dev/agentfence/vecdb
if [ "$MODE" = "secpol" ]; then
  echo "== /dev/hw_* as agentfence_t (root's login type may not even look them up)"
  on -T agentfence_t ls -l /dev/hw_motor /dev/hw_valve
  echo "== /dev/hw_* as root"
  ls -l /dev/hw_motor 2>&1
else
  ls -l /dev/hw_motor /dev/hw_valve
fi
echo "== processes (pid, name, thread priority + policy: f FIFO, r RR)"
pidin -f anp | grep -E "hw_devices|agentfence" || true
echo "== logs"
cat "$D/hw_devices.log" "$D/agentfence.log"
