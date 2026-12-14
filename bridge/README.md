# AgentFence bridge

HTTP/JSON server between **AgentFence Studio** (`web/`) and the QNX 8.0 target. Its routes are PRD §8 one to one. Node ≥ 22.18 runs the TypeScript directly with type stripping, there are no runtime dependencies, and it listens on `127.0.0.1:8787`.

```
Studio (browser) ──HTTP──▶ bridge ──ssh stdin/stdout──▶ agent_shim  (on -T agent_untrusted_t) ──devctl──▶ /dev/agentfence ──devctl──▶ /dev/hw_*
                                  └─ssh stdin/stdout──▶ af_consoled (on -T operator_t)        ──devctl──▶ /dev/agentfence{,/vecdb}
```

The wire format is in [PROTOCOL.md](PROTOCOL.md).

## Run against QNX 8.0 (QEMU)

```bash
source ~/qnx800/qnxsdp-env.sh
./qnx/scripts/make_image.sh                 # QEMU image with qnx/secpol/agentfence.pol + your ssh key
make -C qnx bundle && ./qnx/scripts/deploy.sh <vm-ip>
cd bridge && pnpm install
QNX_HOST=<vm-ip> pnpm start:qnx
```

Then start the Studio with `VITE_API_MODE=live` (`pnpm --dir web exec vite --mode live`, using `web/.env.live`).

Events are labelled `source_mode: "live_qnx"` only when the target is QNX and the caller identity came from the kernel. Those runs are appended to `evidence/runs/<timestamp>/`.

## Run without QNX (host simulator, for development and CI)

```bash
make -C qnx/core hostsim
cd bridge && pnpm start:hostsim
```

`af_hostsim` runs the same decision core and protocol on the host. **It is not QNX**: there is no kernel, no secpol and no measurement. Every event it produces is labelled `mock`, its identities report `verified_by_kernel: false`, and nothing it produces is written to `evidence/`.

## Test

```bash
pnpm typecheck
pnpm test        # HTTP end-to-end over af_hostsim: flagship loop, suite, vault, validation, CORS, newline injection
```

## Configuration

| Variable | Default | |
|---|---|---|
| `BRIDGE_TARGET` | `hostsim` | `qnx` or `hostsim` (also `--target`) |
| `QNX_HOST` | — | VM IP from `mkqnximage --getip` (also `--qnx-host`) |
| `QNX_SSH_USER` / `QNX_AF_DIR` | `root` / `/tmp/agentfence` | where `deploy.sh` put the binaries |
| `BRIDGE_AGENT_CMD` / `BRIDGE_CONSOLE_CMD` | ssh commands above | JSON array to override; console `same` = one process for both roles |
| `BRIDGE_PORT` / `BRIDGE_HOST` | `8787` / `127.0.0.1` | |
| `BRIDGE_ALLOW_ORIGINS` | Studio dev ports + `https://agentfence-qnx.vercel.app` | comma-separated CORS allow-list |
| `BRIDGE_EVIDENCE_DIR` | `evidence/` | |
| `BRIDGE_LLM_URL` / `BRIDGE_LLM_MODEL` | `http://127.0.0.1:11434` / `qwen2.5:3b` | scenario 6 (`POST /api/agent/llm`): Ollama on the host; `off` disables it. The bridge never downloads a model |
| `BRIDGE_LLM_QNX_CMD` | `sh /data/llm/run_af_llm.sh` over the same ssh (qnx target only) | scenario 6b (`POST /api/agent/llm_qnx`): the model on QNX as `llm_t` (`qnx/scripts/llm_deploy.sh`); JSON array to override (tests use a stub), `off` disables it |
| `BRIDGE_LLM_QNX_TEMPERATURE` / `_MAX_TOKENS` / `_TIMEOUT_MS` | `0.2` / `160` / `300000` | scenario 6b sampling and the time the bridge waits for one answer (never reported) |
