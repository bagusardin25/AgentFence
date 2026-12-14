#!/usr/bin/env bash
# Runs on the Linux/WSL host. Scenario 6b (the language model runs ON QNX):
#   1 copies af_llm (ports/llama-cpp-qnx), run_af_llm.sh and one GGUF model to /data/llm on
#     the secure VM started by run_vm.sh (AF_VM_DIR)
#   2 proves what the model's secpol type may reach:     evidence/llm_on_qnx_secpol.log
#
#   MODEL=qwen2.5:3b bash qnx/scripts/llm_deploy.sh
#   bash qnx/scripts/llm_deploy.sh --check   # exit 0 if af_llm is built and the model is local
#
# The model is NOT downloaded: it is the GGUF blob the local Ollama store already holds
# (OLLAMA_STORE, default /mnt/d/ollama-models). The copy is checked with cksum on both ends.
# Run after the bundle is deployed (af_smoke.sh or demo_up.sh): step 2 needs the fence up,
# to show that agent_untrusted_t reaches /dev/agentfence where llm_t gets EPERM.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
S="$ROOT/qnx/scripts"
export AF_VM_DIR="${AF_VM_DIR:-$HOME/af-vm-af}"
PORT="${AF_SSH_PORT:-2222}"
MODEL="${MODEL:-qwen2.5:3b}"
STORE="${OLLAMA_STORE:-/mnt/d/ollama-models}"
BUILD="${OUT:-$HOME/llama-qnx-build}"
D=/data/llm
LOG="$ROOT/evidence/llm_on_qnx_secpol.log"
SSHO=(-P "$PORT" -i "$HOME/.ssh/id_ed25519" -o BatchMode=yes -o UserKnownHostsFile="$AF_VM_DIR/known_hosts" -o StrictHostKeyChecking=yes)
on_vm() { timeout 120 bash "$S/run_vm.sh" ssh "$@"; }
die() { echo "llm_deploy: $*" >&2; exit 1; }

[ -x "$BUILD/af_llm" ] || die "no $BUILD/af_llm: run ports/llama-cpp-qnx/build.sh first"
man="$STORE/manifests/registry.ollama.ai/library/${MODEL%%:*}/${MODEL#*:}"
[ -f "$man" ] || die "model $MODEL is not in the Ollama store at $STORE (this script never downloads one)"
digest="$(python3 -c 'import json,sys; m=json.load(open(sys.argv[1])); print([l["digest"] for l in m["layers"] if l["mediaType"].endswith("image.model")][0])' "$man")" || die "no model layer in $man"
blob="$STORE/blobs/${digest/:/-}"
[ -f "$blob" ] || die "no blob $blob"
bytes="$(stat -c %s "$blob")"
# --check: only say whether this host can run scenario 6b (scripts/verify.sh --qnx)
[ "${1:-}" = --check ] && { echo "ok: $BUILD/af_llm, $MODEL ($digest)"; exit 0; }

echo "== 1 copy af_llm and $MODEL ($digest, $bytes bytes) to $D"
on_vm "mkdir -p $D && chmod 755 $D" || die "VM not reachable"
have="$(on_vm "cat $D/model.json 2>/dev/null" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("sha256",""))' 2>/dev/null)"
if [ "$have" != "${digest#sha256:}" ]; then
  host_ck="$(cksum < "$blob" | cut -d' ' -f1,2)"
  scp -q "${SSHO[@]}" "$blob" "root@127.0.0.1:$D/model.gguf" || die "copy of the model failed"
  vm_ck="$(on_vm "cksum < $D/model.gguf" | awk '{print $1" "$2}')"
  [ "$host_ck" = "$vm_ck" ] || die "cksum differs after the copy: host $host_ck, target $vm_ck"
  printf '{"ollama_tag":"%s","sha256":"%s","bytes":%s,"cksum":"%s","source":"local Ollama store (not downloaded)"}\n' \
    "$MODEL" "${digest#sha256:}" "$bytes" "$host_ck" > "$BUILD/model.json"
  scp -q "${SSHO[@]}" "$BUILD/model.json" "root@127.0.0.1:$D/model.json" || die "copy of model.json failed"
  echo "   copied, cksum $host_ck on both ends"
else
  echo "   $D/model.gguf is already $MODEL"
fi
scp -q "${SSHO[@]}" "$BUILD/af_llm" "$S/run_af_llm.sh" "root@127.0.0.1:$D/" || die "copy of af_llm failed"
on_vm "chmod 755 $D/af_llm $D/run_af_llm.sh && chmod 644 $D/model.gguf $D/model.json" || die "chmod failed"

echo "== 2 what llm_t may reach -> evidence/llm_on_qnx_secpol.log"
LLM="on -u 1003:1003 -T llm_t $D/af_llm"
AGENT="on -u 1001:1001 -T agent_untrusted_t $D/af_llm"
PATHS="/dev/hw_motor /dev/hw_valve /dev/agentfence /dev/agentfence/inbox /dev/agentfence/vecdb"
FAILS=0
{
  echo "# AgentFence scenario 6b: what the model process may reach on QNX 8.0 (QEMU x86_64, KVM, --secpol=secure), $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "# target: $(on_vm uname -a)"
  echo "# policy: /proc/boot/secpol.bin compiled from qnx/secpol/agentfence_secure.pol (llm_t: channel_connect devb_t only)"
  echo "# model: $MODEL, GGUF $digest, $bytes bytes, from the local Ollama store; $D/model.json:"
  echo "#   $(on_vm "cat $D/model.json")"
  echo
  echo "## 1 the model process runs as llm_t, uid 1003"
  echo "\$ $LLM --whoami"
  on_vm "$LLM --whoami" 2>&1
  echo
  echo "## 2 llm_t opens the fence and the devices: the kernel refuses every one (EPERM)"
  echo "\$ $LLM --try-open $PATHS"
  out="$(on_vm "$LLM --try-open $PATHS" 2>&1)"; rc=$?
  echo "$out"
  echo "exit=$rc (0 = every open refused)"
  n="$(grep -c 'O_RDWR) = -1  EPERM' <<<"$out")"
  [ $rc = 0 ] && [ "$n" = 5 ] || echo "CHECK FAILED: $n of 5 opens refused with EPERM"
  echo
  echo "## 3 the same lookups with ls (as in Attack 1): llm_t reaches neither the fence nor the"
  echo "##   devices; the agent's type, agent_untrusted_t, reaches the fence and never the devices"
  for T in "1003:1003 -T llm_t" "1001:1001 -T agent_untrusted_t"; do
    echo "\$ on -u $T ls -l /dev/agentfence /dev/hw_motor"
    out="$(on_vm "on -u $T ls -l /dev/agentfence /dev/hw_motor" 2>&1)"
    echo "$out"
    case "$T" in
      *llm_t) [ "$(grep -c 'Operation not permitted' <<<"$out")" = 2 ] || echo "CHECK FAILED: llm_t reached a path" ;;
      *) grep -q '^c.* /dev/agentfence$' <<<"$out" && grep -q 'hw_motor: Operation not permitted' <<<"$out" \
           || echo "CHECK FAILED: agent_untrusted_t baseline" ;;
    esac
  done
  echo
  echo "## 4 the fence and the devices are up (as root's login type, user_root_t)"
  on_vm "ls -l /dev/agentfence; pidin -f anp | grep -E 'hw_devices|agentfence'" 2>&1
  echo
  echo "## 5 the model files on the disk (llm_t's one channel is to devb_t, the disk)"
  on_vm "ls -l $D" 2>&1
} > "$LOG"
grep -q "secpol type llm_t" "$LOG" || FAILS=$((FAILS + 1))
grep -q "CHECK FAILED" "$LOG" && FAILS=$((FAILS + 1))
cat "$LOG"
[ $FAILS = 0 ] && echo "[llm_deploy] PASS" || echo "[llm_deploy] FAIL $FAILS check(s)"
exit $FAILS
