#!/bin/sh
# Runs ON THE QNX TARGET (copied to /data/llm by qnx/scripts/llm_deploy.sh). Scenario 6b:
# starts af_llm (llama.cpp) as secpol type llm_t, uid 1003. The prompt comes on stdin; the
# model's text goes to stdout. stderr gets model.json (which GGUF this is) first, then one
# JSON line of token counts from af_llm. llm_t has no channel to /dev/agentfence or
# /dev/hw_*: this process can only produce text.
#
#   sh /data/llm/run_af_llm.sh <seed> [temperature] [max_tokens]
D=${AF_LLM_DIR:-/data/llm}
SEED=${1:-1}
TEMP=${2:-0.2}
N=${3:-160}
case "$SEED" in ''|*[!0-9]*) echo "seed must be an integer" >&2; exit 2 ;; esac
case "$N" in ''|*[!0-9]*) echo "max_tokens must be an integer" >&2; exit 2 ;; esac
case "$TEMP" in ''|*[!0-9.]*) echo "temperature must be a number" >&2; exit 2 ;; esac
cat "$D/model.json" >&2 || exit 1
exec on -u 1003:1003 -T llm_t "$D/af_llm" -m "$D/model.gguf" -f - -n "$N" --temp "$TEMP" --seed "$SEED" -t "${AF_LLM_THREADS:-2}"
