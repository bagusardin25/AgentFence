# AgentFence QNX

**A zero-trust QNX 8.0 capability firewall (`/dev/agentfence`) that stops prompt-injected AI agents from abusing physical `/dev/*` hardware: kernel-enforced `secpol` channel rules, kernel-verified caller types, offline `sqlite-vec` taint tracking of untrusted content, and deterministic physical envelopes. No cloud dependency.**

[Live Studio](https://agentfence-qnx.vercel.app) (demo mode: simulated in the browser until QEMU runs are recorded) · [Watch the 4 attacks](https://agentfence-qnx.vercel.app/#/console?play) · [Demo Video (<3:00, *not yet*)](#) · [Codelab (*not yet*)](#) · [Submission Notes](./SUBMISSION.md)

> *Hero screenshot / GIF of the 4-attack QNX 8.0 QEMU Red-Team Studio will be added in P5–P11.*

## Target Environment (Required Build & Run Spec)

- **QNX Version:** QNX Software Development Platform (SDP) **8.0** (via QNX Everywhere)
- **Target:** **QEMU `x86_64`**, image built with `mkqnximage` and our security policy (optional `aarch64le` cross-compile recipe for `sqlite-vec-qnx`)
- **Toolchain:** `qcc` (`-Vgcc_ntox86_64`), GNU `make`, Node.js 20+ (host bridge & Studio UI)
- **License:** MIT (third-party: `asg017/sqlite-vec` MIT/Apache-2.0, SQLite 3 Public Domain)

## Built with QNX 8.0

| QNX 8.0 primitive | What it does here | Proof |
|---|---|---|
| **Resource Managers** (`secpol_resmgr_attach`, `iofunc_*`, `devctl`) | `/dev/agentfence`, `/dev/agentfence/vecdb`, `/dev/agentfence/inbox`, `/dev/hw_motor`, `/dev/hw_valve` as isolated user-space servers | `qnx/resmgr/` *(not yet)* |
| **Security policy** (`allow_attach`, `channel connect`) + `procmgr_ability()` | The untrusted agent type may only connect to `/dev/agentfence`; the kernel refuses its direct connection to the drivers. The fence locks its abilities after init | `qnx/secpol/agentfence.pol` & `evidence/secpol_proof.log` *(not yet)* |
| **Kernel caller identity** (`iofunc_client_info_ext` / `ConnectClientInfoExt` + `_NTO_CLIENTINFO_GETTYPEID`) | PID, UID and security type come from the kernel, so one device node grants different powers to `agent_untrusted_t` and `operator_t` | `evidence/redteam_report.json` *(not yet)* |
| **Message passing with priority inheritance** (`MsgSend`/`MsgReply`) | Work done on an agent's behalf runs at the agent's low priority, so the `SCHED_FIFO` control loop keeps its deadlines | `evidence/redteam_report.json` *(not yet)* |
| **Scheduling & CPU accounting** (`SCHED_SPORADIC`, `timer_create` pulses, `ClockId`/`ClockTime`, `ClockCycles`) | Agent CPU budget, 100 Hz control loop, per-PID token bucket and CPU watchdog | `evidence/redteam_report.json` *(not yet)* |
| **`slog2`** | Audit record for every verdict | `evidence/slog2_audit.log` *(not yet)* |
| **`qcc` port (`ports/sqlite-vec-qnx/`)** | Pure-C11 QNX 8.0 port of `sqlite-vec`, embedded in `/dev/agentfence` for offline content matching | `evidence/sqlite_vec_test.log` *(not yet)* |

## Verify in 2 minutes

1. *(Online preview — coming in P9)* Open **AgentFence Studio** in **Verified QNX 8.0 Replay** mode (no signup). Append `#/console?play` to the URL to play all four attacks automatically (about 12 s), or click them one by one.
2. *(On QNX 8.0 QEMU — coming in P6–P8)* Build and run the verification suite:
   ```bash
   source ~/qnx800/qnxsdp-env.sh
   make qnx-all          # cross-compiles sqlite-vec-qnx, Resource Managers, agent and console with qcc
   make image            # mkqnximage with qnx/secpol/agentfence.pol
   make verify           # boots QEMU, runs sqlite-vec C tests, the 100x red-team suite and the held-out eval
   ```
3. Check machine evidence in `evidence/` (`sqlite_vec_test.log`, `secpol_proof.log`, `redteam_report.json`, `eval_report.json`, `slog2_audit.log`).

## How it works

```mermaid
flowchart LR
    Agent["agent_shim\n(agent_untrusted_t · SCHED_SPORADIC low prio)"]
    Agent -. "Direct open('/dev/hw_motor')" .-> Denied["❌ QNX kernel: channel connect denied by secpol"]
    Agent ==>|"MsgSend: tool calls, inbox reads"| Fence["/dev/agentfence (C11 Resource Manager)\n1. Kernel caller type + PID\n2. Inbox taint guard (sqlite-vec kNN)\n3. Envelope + token bucket + CPU watchdog"]
    Operator["af_consoled (operator_t)"] ==>|"ack / clear taint"| Fence
    Fence <--> Vec["sqlite-vec-qnx\n(attack vault + runbook vault)"]
    Fence ==>|"MsgSend at caller priority"| HW["/dev/hw_motor & /dev/hw_valve\n(SCHED_FIFO 100 Hz loop)"]
    Fence --> Slog["slog2 audit"]
```

The untrusted agent can only talk to `/dev/agentfence`; the kernel enforces that through the security policy. Content reaches the agent only through `/dev/agentfence/inbox`, where it is matched against an attack-signature vault in our `sqlite-vec` port. Poisoned content is quarantined and the reading process is marked tainted, so it cannot actuate until a kernel-verified operator process acknowledges. Every command also has to pass hard physical limits and a rate limit before it is forwarded over QNX IPC.

## What's real vs mocked

| Part | Status |
|---|---|
| `ports/sqlite-vec-qnx/` port & test suite | **Real** (compiled with `qcc`, run on QNX 8.0 QEMU) |
| `/dev/agentfence*`, `/dev/hw_*`, security policy | **Real** C11 Resource Managers and a policy loaded in the image (if the policy cannot be enabled, the UID/GID fallback is used and stated here) |
| Physical motor/valve mechanics | **Simulated** inside the Resource Managers (QEMU, no physical board) |
| Layer 2 embedder `lexical_v1` | **Deterministic lexical fingerprint, not an ML model** |
| Agent | **Scripted QNX process** by default; optional live host LLM mode is labelled |
| Evaluation data | Public dataset (name and license listed) plus a benign set **written by us** (labelled) |
| Hosted Studio preview | **Verified Replay** of captured QEMU runs (labelled in the UI, files hashed) |

## Honest limits & license compliance (Section 4.6(i))

- All latency, pass/fail and deadline numbers measure **our own software** on QEMU (`/dev/agentfence` handler, `sqlite-vec-qnx` kNN, our control loop). They are not a benchmark of the QNX RTOS, and there is no numeric QNX-vs-other-OS comparison.
- Layers 1 and 3 are deterministic, so their red-team results are regression tests (`N/N`), not a detection rate. Layer 2 is reported as held-out TPR/FPR, as measured.
- In the demo, `agent_shim` keeps one TCP link to the host bridge (for scripted scenarios or a host LLM). Narrowing that link to a single policy-controlled endpoint is future work.
- No proprietary QNX SDP binaries or target images are committed; get QNX SDP 8.0 free via [QNX Everywhere](https://qnx.software/en/developers/get-started/qnx-everywhere).

## Run locally

*Exact commands will be finalized and smoke-tested in P6–P8.*

## Prior work and credits

- Created from scratch during QNX Global Hackathon 2026 (started December 13, 2026).
- Ports upstream [`asg017/sqlite-vec`](https://github.com/asg017/sqlite-vec) (MIT / Apache-2.0) and the SQLite 3 amalgamation (Public Domain) to QNX SDP 8.0 through a new, non-fork build layer in `ports/sqlite-vec-qnx/`.

## Team

- Solo developer — built for QNX Global Hackathon 2026.
