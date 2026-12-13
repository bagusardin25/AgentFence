#!/usr/bin/env bash
# run_codelab.sh - run every step of the codelab "Guard a Device with a Resource
# Manager and a Security Policy on QNX 8.0" in one go, printing each command and
# its output. Run it from this folder on the Linux host (Ubuntu or WSL2):
#
#   source ~/qnx800/qnxsdp-env.sh
#   ./run_codelab.sh 2>&1 | tee run_codelab.log
#
# It builds the samples, builds and boots a --secpol=develop image in $GUARD_VM
# (default ~/guard-vm), records what the programs do, builds the secure policy,
# then builds and boots a --secpol=secure image and runs the checks again.
# KEEP=1 leaves the secure VM running at the end.
set -uo pipefail
cd "$(dirname "$0")"
export GUARD_VM="${GUARD_VM:-$HOME/guard-vm}"
export LAB="$PWD"

step() { printf '\n===== %s\n' "$*"; }
host() { printf '$ %s\n' "$*"; bash -c "$*"; }
qnx()  { printf 'qnx# %s\n' "$*"; ./vm.sh ssh "cd /tmp/guard && $*"; }
die()  { echo "run_codelab: $*"; exit 1; }

step "0. host check"
command -v qcc >/dev/null && command -v mkqnximage >/dev/null || die "source ~/qnx800/qnxsdp-env.sh first"
host 'qcc --version'
host 'ls $QNX_TARGET/x86_64/bin/secpolgenerate'
host 'ls ~/.ssh/id_ed25519.pub || ssh-keygen -q -t ed25519 -N "" -f ~/.ssh/id_ed25519'
host 'python3 --version'

step "1. build"
host 'make clean >/dev/null; make'

step "2. develop image"
host 'mkdir -p $GUARD_VM'
host 'cd $GUARD_VM && mkqnximage --type=qemu --arch=x86_64 --secpol=develop --ssh-ident=$HOME/.ssh/id_ed25519.pub | tail -4' || die "mkqnximage failed"
host './vm.sh start' || die "the develop VM did not start"
host './vm.sh push guard guardctl'

step "3. run everything once while secpolgenerate watches"
qnx 'on -d -T guard_t ./guard > guard.log 2>&1'
qnx 'sleep 1; cat guard.log'
qnx 'ls -l /dev/guard'
qnx 'on -T operator_t ./guardctl get'
qnx 'on -T operator_t ./guardctl set 1200'
qnx 'on -T viewer_t ./guardctl get'
qnx 'on -T viewer_t ./guardctl set 500'
qnx 'on -T intruder_t ./guardctl get'
qnx 'slog2info -b guard'

step "4. what secpolgenerate recorded"
host 'mkdir -p captured'
host './vm.sh ssh cat /dev/secpolgenerate/policy > captured/policy.txt'
host './vm.sh ssh cat /dev/secpolgenerate/errors > captured/errors.txt'
host 'wc -l captured/policy.txt captured/errors.txt'
host "awk '/^# === Rules for type (guard_t|operator_t|viewer_t|intruder_t) /,/^\$/' captured/policy.txt"
host "grep -n 'guard_t' captured/policy.txt"
host 'grep -E "guard_t|operator_t|viewer_t|intruder_t" captured/errors.txt || echo "(no errors for our types)"'

step "5. the secure policy"
host 'python3 make_secure_policy.py guard.pol captured/policy.txt > guard_secure.pol'
host 'secpolcompile -o /tmp/guard_secure.bin guard_secure.pol && echo "secpolcompile: ok"' || die "the policy does not compile"
host "grep -n 'guard_t' guard_secure.pol"

step "6. secure image"
host './vm.sh stop'
host 'cd $GUARD_VM && mkqnximage --type=qemu --arch=x86_64 --secpol=secure --policy=$LAB/guard_secure.pol --ssh-ident=$HOME/.ssh/id_ed25519.pub | tail -5' || die "mkqnximage failed"
host './vm.sh start' || die "the secure VM did not start"
host './vm.sh push guard guardctl'

step "7. the kernel refuses"
qnx 'secpol -Q'
qnx 'secpolpush /proc/boot/secpol.bin'
qnx 'on -d -T guard_t ./guard > guard.log 2>&1'
qnx 'sleep 1; cat guard.log'
qnx 'on -T operator_t ./guardctl set 1200'
qnx 'on -T viewer_t ./guardctl get'
qnx 'on -T viewer_t ./guardctl set 500'
qnx 'on -T intruder_t ./guardctl get'
qnx 'id; ./guardctl get'
qnx 'ls -l /dev/guard'
qnx 'for t in guard_t operator_t viewer_t intruder_t user_root_t; do echo "$t $(secpol -t $t)"; done'

step "8. the server's message checks"
qnx 'on -T operator_t ./guardctl probe'
qnx 'slog2info -b guard'

if [ "${KEEP:-0}" != 1 ]; then
  step "9. clean up"
  host './vm.sh stop'
fi
echo; echo "run_codelab: done"
