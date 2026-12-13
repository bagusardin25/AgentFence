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

if [ "$MODE" = "secpol" ]; then
  on -T hwdev_t "$D/hw_devices" >"$D/hw_devices.log" 2>&1 &
  waitfor /dev/hw_motor 5 || { echo "hw_devices did not start"; cat "$D/hw_devices.log"; exit 1; }
  # The server cannot read the caller type id on 8.0 (spike F), so roles come from the
  # kernel-supplied uid; secpol still decides who may connect at all.
  on -T agentfence_t "$D/agentfence" --seed "$D/vault_seed.tsv" --seed "$D/vault_train.tsv" --agent-uid "$AGENT_UID" --operator-uid "$OPERATOR_UID" --lock-abilities >"$D/agentfence.log" 2>&1 &
else
  "$D/hw_devices" >"$D/hw_devices.log" 2>&1 &
  waitfor /dev/hw_motor 5 || { echo "hw_devices did not start"; cat "$D/hw_devices.log"; exit 1; }
  "$D/agentfence" --seed "$D/vault_seed.tsv" --seed "$D/vault_train.tsv" --agent-uid "$AGENT_UID" --operator-uid "$OPERATOR_UID" --lock-abilities >"$D/agentfence.log" 2>&1 &
fi
waitfor /dev/agentfence 5 || { echo "agentfence did not start"; cat "$D/agentfence.log"; exit 1; }

echo "== $(uname -a)"
echo "== mode: $MODE"
ls -l /dev/agentfence /dev/agentfence/inbox /dev/agentfence/vecdb /dev/hw_motor /dev/hw_valve
echo "== processes"
pidin -f anp | grep -E "hw_devices|agentfence" || true
echo "== logs"
cat "$D/hw_devices.log" "$D/agentfence.log"
