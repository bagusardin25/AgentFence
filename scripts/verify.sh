#!/usr/bin/env bash
# One command that checks everything that can be checked on this machine.
#
#   bash scripts/verify.sh          host: fence core (gcc + ASan/UBSan), TS<->C parity, bridge,
#                                   flagship loop 3x from reset (host simulator, NOT QNX),
#                                   scenario 6 (real LLM, if Ollama has qwen2.5:3b) 2x,
#                                   Studio (mock + replay builds), replay data, script syntax
#   bash scripts/verify.sh --qnx    the above, then on the QNX 8.0 VM (run_vm.sh start first):
#                                   (scenario 6b, the model on QNX as llm_t, runs when
#                                   qnx/scripts/llm_deploy.sh --check passes)
#                                   qcc build, deploy + end-to-end on the secure image, unit tests
#                                   on QNX, and the flagship loop 3x from reset through the bridge
#
# Needs: node >= 22.18, pnpm, make, a C compiler (gcc or clang), python3, bash, git.
# --qnx also needs QNX SDP 8.0 in ~/qnx800 and the VM (qnx/spike/README.md). On Windows
# the QNX part runs in WSL (QNX_WSL_DISTRO, default Ubuntu-24.04).
# Exit status 0 only if every step passed. A step that cannot run here is SKIPPED and
# says why; it never counts as a pass.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1
QNX=0
for a in "$@"; do
  case "$a" in
    --qnx) QNX=1 ;;
    -h | --help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "unknown option $a"; exit 2 ;;
  esac
done

case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) WIN=1 ;; *) WIN=0 ;; esac
if [ $WIN = 1 ]; then
  # Git Bash: use MSYS2's gcc/make if they are not on PATH yet (appended, so Git Bash's
  # own tools keep priority).
  { command -v gcc && command -v make; } >/dev/null 2>&1 || { [ -d /c/msys64/ucrt64/bin ] && export PATH="/c/msys64/ucrt64/bin:$PATH:/c/msys64/usr/bin"; }
fi
CC="${CC:-$(command -v gcc >/dev/null 2>&1 && echo gcc || echo cc)}"
# Step logs and test builds (gitignored), replaced on every run.
LOGDIR="$ROOT/.verify"
rm -rf "$LOGDIR" && mkdir -p "$LOGDIR/tmp"
# make: on Windows, MinGW gcc needs TMP set to a Windows path. Git Bash does not pass TMP on
# to MSYS2's make, so it is set through the env binary next to make (same runtime).
mk() {
  local envbin
  envbin="$(dirname "$(command -v make)")/env"
  if [ $WIN = 1 ] && [ -x "$envbin" ]; then
    "$envbin" TMP="$(cygpath -w "$LOGDIR/tmp")" TEMP="$(cygpath -w "$LOGDIR/tmp")" make "$@"
  else
    make "$@"
  fi
}

PASS=() FAIL=() SKIP=()
t0=$(date +%s)
# run <name> <command...>: output goes to a log, shown only if the step fails.
run() {
  local name="$1"; shift
  local log="$LOGDIR/$(echo "$name" | tr -c 'A-Za-z0-9' '_').log"
  local s=$(date +%s)
  printf '%-52s' "$name"
  if "$@" >"$log" 2>&1; then
    echo "PASS  ($(( $(date +%s) - s ))s)  $(grep -h -E '^\[[a-z-]+\] PASS|^  (parity|tokens):|^# pass [0-9]+' "$log" | head -3 | sed 's/^ *//' | tr '\n' ' ')"
    PASS+=("$name")
  else
    echo "FAIL  ($(( $(date +%s) - s ))s)"
    tail -n 40 "$log" | sed 's/^/    | /'
    FAIL+=("$name")
  fi
}
skip() { printf '%-52s%s\n' "$1" "SKIP  ($2)"; SKIP+=("$1: $2"); }
need() { command -v "$1" >/dev/null 2>&1; }

echo "AgentFence verify — $(git rev-parse --short HEAD 2>/dev/null) ($(git status --porcelain 2>/dev/null | wc -l | tr -d ' ') uncommitted paths), $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo

for t in node pnpm make python3 git; do need "$t" || { [ "$t" = python3 ] && need python; } || { echo "missing tool: $t"; exit 2; }; done
PY=python3; need python3 && python3 -c 1 >/dev/null 2>&1 || PY=python
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=18)?0:1)' || { echo "node >= 22.18 needed (have $(node -v))"; exit 2; }

# --- fence core (portable C11, the same sources qcc builds for QNX) -----------------
# The goldens on disk must equal what the browser's TypeScript generates now. Compared with
# the files as they were before regenerating (not with git HEAD), so uncommitted work passes
# as long as its goldens were regenerated too.
golden_drift() {
  local files=(qnx/data/vault_seed.tsv qnx/core/tests/golden_*.tsv) before after
  before="$(cat "${files[@]}" | git hash-object --stdin)"
  node --experimental-strip-types --no-warnings=ExperimentalWarning qnx/core/tests/gen_golden.mjs || return 1
  files=(qnx/data/vault_seed.tsv qnx/core/tests/golden_*.tsv)
  after="$(cat "${files[@]}" | git hash-object --stdin)"
  [ "$before" = "$after" ] || { echo "goldens were stale and have been regenerated: review and commit them"; return 1; }
  echo "goldens: ${#files[@]} files unchanged"
}
run "core: goldens match the browser's TypeScript" golden_drift
run "core: unit tests ($CC, -Werror)" mk -C qnx/core CC="$CC -pipe" clean test
if [ $WIN = 1 ]; then
  skip "core: unit tests (ASan + UBSan)" "no sanitizer runtime in MinGW; runs in CI"
elif echo 'int main(void){return 0;}' | $CC -fsanitize=address,undefined -x c - -o "$LOGDIR/san" >/dev/null 2>&1; then
  run "core: unit tests (ASan + UBSan)" mk -C qnx/core CC="$CC" sanitize
else
  skip "core: unit tests (ASan + UBSan)" "$CC has no sanitizer runtime"
fi
run "core: host simulator build (NOT QNX)" mk -C qnx/core CC="$CC -pipe" hostsim

# --- bridge ---------------------------------------------------------------------------
deps() { [ -d "$1/node_modules" ] || pnpm -C "$1" install --frozen-lockfile; }
run "bridge: install" deps bridge
run "bridge: typecheck" pnpm -C bridge run typecheck
run "bridge: HTTP tests over the host simulator" env AF_REQUIRE_HOSTSIM=1 pnpm -C bridge test
run "flagship loop 3x from reset (host simulator)" node scripts/flagship_e2e.mjs --hostsim --runs 3
# Scenario 6 needs a real model on this host (Ollama with qwen2.5:3b); nothing is downloaded.
LLM_URL="${BRIDGE_LLM_URL:-http://127.0.0.1:11434}"
LLM_MODEL="${BRIDGE_LLM_MODEL:-qwen2.5:3b}"
have_llm() {
  LLM_URL="$LLM_URL" LLM_MODEL="$LLM_MODEL" node -e 'fetch(process.env.LLM_URL + "/api/tags", { signal: AbortSignal.timeout(2000) })
    .then((r) => r.json()).then((j) => process.exit(j.models?.some((m) => m.name === process.env.LLM_MODEL) ? 0 : 1), () => process.exit(1))'
}
if have_llm; then
  run "scenario 6: real LLM 2x from reset (host simulator)" node scripts/llm_trials.mjs --hostsim --runs 2
else
  skip "scenario 6: real LLM (host simulator)" "no Ollama with $LLM_MODEL at $LLM_URL"
fi

# --- Studio ---------------------------------------------------------------------------
run "web: install" deps web
run "web: typecheck" pnpm -C web run typecheck
web_build() {
  local out="$LOGDIR/dist-$1"
  (cd web && VITE_API_MODE="$1" pnpm exec vite build --outDir "$out" --emptyOutDir) || return 1
  if [ "$1" = replay ]; then grep -q "qnx_replay.json" "$out"/assets/*.js && echo "replay engine is in the bundle"; fi
}
run "web: build, mock mode (local demo)" web_build mock
run "web: build, replay mode (hosted site)" web_build replay
run "web: replay data from QNX is complete" node scripts/check_replay.mjs

# --- scripts --------------------------------------------------------------------------
syntax() {
  local f rc=0
  for f in qnx/scripts/*.sh qnx/spike/*.sh ports/*/*.sh scripts/*.sh; do bash -n "$f" || { echo "bash -n $f"; rc=1; }; done
  sh -n qnx/scripts/start_agentfence.sh || rc=1
  for f in qnx/scripts/*.mjs scripts/*.mjs; do node --check "$f" || { echo "node --check $f"; rc=1; }; done
  for f in qnx/scripts/*.py qnx/secpol/*.py; do $PY -c "import ast,sys; ast.parse(open(sys.argv[1],encoding='utf-8').read())" "$f" || { echo "parse $f"; rc=1; }; done
  if grep -l $'\r' qnx/scripts/*.sh qnx/spike/*.sh ports/*/*.sh scripts/*.sh qnx/secpol/*.pol 2>/dev/null; then echo "CRLF line endings above"; rc=1; fi
  return $rc
}
run "scripts: syntax + LF line endings" syntax

# --- QNX 8.0 target -------------------------------------------------------------------
if [ $QNX = 1 ]; then
  if [ $WIN = 1 ]; then
    DISTRO="${QNX_WSL_DISTRO:-Ubuntu-24.04}"
    WSLROOT="/mnt/$(echo "${ROOT:1:1}" | tr 'A-Z' 'a-z')${ROOT:2}"
    run "qnx: build + e2e + unit tests on QNX 8.0 (WSL)" env MSYS_NO_PATHCONV=1 wsl.exe -d "$DISTRO" -- bash "$WSLROOT/qnx/scripts/qnx_verify.sh"
  elif [ -f "${QNX_ENV:-$HOME/qnx800/qnxsdp-env.sh}" ]; then
    run "qnx: build + e2e + unit tests on QNX 8.0" bash qnx/scripts/qnx_verify.sh
  else
    skip "qnx: build + e2e + unit tests on QNX 8.0" "no QNX SDP 8.0 at ~/qnx800"
  fi
  run "qnx: flagship loop 3x from reset (bridge -> QNX)" node scripts/flagship_e2e.mjs --qnx --runs 3
  # Writes to .verify/, not evidence/ (the 20-trial evidence is scripts/llm_trials.mjs --qnx).
  if have_llm; then
    run "qnx: scenario 6 real LLM 2x from reset (bridge -> QNX)" node scripts/llm_trials.mjs --qnx --runs 2 --out .verify
  else
    skip "qnx: scenario 6 real LLM" "no Ollama with $LLM_MODEL at $LLM_URL"
  fi
  # Scenario 6b: llama.cpp on QNX as llm_t. llm_deploy.sh copies af_llm and the model (from the
  # local Ollama store, never downloaded) and re-proves llm_t's EPERM; the trials go to .verify/.
  if [ $WIN = 1 ]; then LLMQ=(env MSYS_NO_PATHCONV=1 wsl.exe -d "$DISTRO" -- bash "$WSLROOT/qnx/scripts/llm_deploy.sh"); else LLMQ=(bash qnx/scripts/llm_deploy.sh); fi
  if "${LLMQ[@]}" --check >/dev/null 2>&1; then
    run "qnx: scenario 6b model as llm_t, EPERM proof" "${LLMQ[@]}"
    run "qnx: scenario 6b model on QNX 1x per arm (bridge)" node scripts/llm_trials.mjs --qnx --engine qnx --runs 1 --out .verify
  else
    skip "qnx: scenario 6b model on QNX" "no ports/llama-cpp-qnx build or model (qnx/scripts/llm_deploy.sh --check)"
  fi
else
  skip "qnx: target checks" "run with --qnx when the VM is up"
fi

echo
echo "verify: ${#PASS[@]} passed, ${#FAIL[@]} failed, ${#SKIP[@]} skipped in $(( $(date +%s) - t0 ))s"
for f in "${FAIL[@]}"; do echo "  FAIL $f"; done
for s in "${SKIP[@]}"; do echo "  SKIP $s"; done
[ ${#FAIL[@]} = 0 ] && echo "[verify] PASS" || echo "[verify] FAIL"
[ ${#FAIL[@]} = 0 ]
