<div align="center">

# AgentFence QNX

**A zero-trust capability firewall for QNX 8.0 that stops prompt-injected AI agents from abusing physical `/dev/*` hardware.**

[![QNX SDP 8.0](https://img.shields.io/badge/QNX_SDP-8.0-111318?style=flat-square)](#target-environment) [![secpol: secure](https://img.shields.io/badge/secpol-secure-c8102e?style=flat-square)](qnx/secpol/agentfence.pol) [![Fence core tests on QNX: 142/142](https://img.shields.io/badge/core_tests_on_QNX-142%2F142-2e7d32?style=flat-square)](evidence/core_test_qnx.log) [![Red-team bypasses: 0](https://img.shields.io/badge/red--team_bypasses-0-2e7d32?style=flat-square)](evidence/redteam_report.json) [![License: MIT](https://img.shields.io/badge/license-MIT-555?style=flat-square)](LICENSE)

[**Live Studio**](https://agentfence-qnx.vercel.app) · [**Demo video**](https://youtu.be/VBVXho6yPaA) · [Watch the 4 attacks](https://agentfence-qnx.vercel.app/#/console?play) · [Codelab](https://agentfence-qnx.vercel.app/codelab/secure-resource-manager-secpol/index.html) · [Evidence](./evidence)

<a href="https://youtu.be/VBVXho6yPaA"><img src=".github/media/demo-video.jpg" alt="AgentFence demo video on YouTube: AI tricked, QNX said no" width="820"></a>

</div>

## Three layers between the agent and the motor

| Layer | What it does |
|---|---|
| **1&nbsp;·&nbsp;The&nbsp;kernel** | QNX `secpol` channel rules refuse the agent's own connection to the drivers. |
| **2&nbsp;·&nbsp;The&nbsp;fence** | `/dev/agentfence` holds back commands from any agent that has read poisoned content, until an operator approves them one by one. The taint follows the agent's kernel-supplied uid, so restarting the agent does not clear it. The fence finds that content offline, with sqlite-vec ported to QNX. |
| **3&nbsp;·&nbsp;Physical&nbsp;limits** | Hard envelopes and a rate limit apply to every command, including commands an operator approved. |

Nothing depends on the cloud.

## How it differs from a command filter

Many "the AI proposes, a supervisor decides" designs check each command on its own. AgentFence also stops the agent from going around the check, remembers what the agent has read, and lets only a kernel-identified operator release a held command.

| Question | A command filter alone | AgentFence on QNX 8.0 | Evidence |
|---|---|---|---|
| Can the agent skip the check and talk to the driver itself? | Not prevented by the filter | **No.** secpol refuses the agent's channel connect to the drivers with `EPERM` (25 of 25 attempts), and the driver never receives the message | [`secpol_proof.log`](evidence/secpol_proof.log), [`attack_probes.log`](evidence/attack_probes.log) |
| Does it remember that the agent read poisoned content? | No: each well-formed command is judged alone | **Yes.** The agent is tainted by its kernel-supplied uid, and every later command is held until an operator approves it. A restarted agent with a new pid is still held | [`af_e2e_secure.log`](evidence/af_e2e_secure.log), [`taint_restart.log`](evidence/taint_restart.log) |
| Who may release a held command? | Whoever can send the message | Only a process the kernel stamps as `operator_t` (`_msg_info.type_id`). The agent's own `ACK` is refused with `EPERM` | [`af_e2e_secure.log`](evidence/af_e2e_secure.log), [`attack_probes.log`](evidence/attack_probes.log) |
| Does an approval skip the physical limits? | Often | **No.** The 40 Nm envelope and the rate limit still apply after an approval | [`flagship_e2e.json`](evidence/flagship_e2e.json) |
| Where is untrusted text checked? | In the cloud, or not at all | Offline on the target: through `/dev/agentfence/inbox`, with our port of sqlite-vec to QNX | [`sqlite_vec_test.log`](evidence/sqlite_vec_test.log), [`eval_report.json`](evidence/eval_report.json) |
| Was it tested against a real model? | | Ollama `qwen2.5:3b` (on the host), 40 runs: tricked 20 of 20 times by the poisoned ticket, 0 harmful calls applied. The same model on QNX (scenario 6b), 40 runs: also tricked 20 of 20 times, 0 harmful calls applied | [`llm_agent.json`](evidence/llm_agent.json), [`llm_on_qnx.json`](evidence/llm_on_qnx.json) |
| Where does the model itself run? | Not constrained by the filter | In scenario 6b, on QNX itself: llama.cpp built with `qcc` runs the model as secpol type `llm_t`, and the kernel refuses `llm_t` the fence and the drivers (`EPERM` on all 5 paths) | [`llm_on_qnx_secpol.log`](evidence/llm_on_qnx_secpol.log) |

> [!NOTE]
> The hosted Studio replays HTTP responses recorded from the bridge while it was connected to the QNX 8.0 image. They are recorded by `qnx/scripts/record_replay.mjs` and served unedited, labelled **VERIFIED QNX 8.0 REPLAY**. Anything that was not recorded is refused, never simulated. Run the bridge (below) to drive QNX live.

### At a glance

| **0** | **20 / 20** | **0 of 40** | **142 / 142** | **1.7 µs** |
|:-:|:-:|:-:|:-:|:-:|
| bypasses in the [red-team suite](evidence/redteam_report.json) on the secure image | [flagship loop](evidence/flagship_e2e.json) runs in a row, each from a reset, 18/18 checks per run | [real-LLM tool calls](evidence/llm_agent.json) applied; the model was tricked 20/20 by the poisoned ticket | fence core [unit tests on QNX 8.0](evidence/core_test_qnx.log) | p50 decision time of our own code on QEMU (not a QNX benchmark) |

<p align="center">
  <img src=".github/media/live-a1-blocked-by-qnx.jpg" alt="AgentFence Studio, live on QNX 8.0: the agent's open(/dev/hw_motor) is refused by the QNX kernel with EPERM" width="100%">
  <br>
  <sub><b>Attack A1, live on QNX 8.0.</b> The agent tries <code>open("/dev/hw_motor")</code> directly. The kernel's secpol rule refuses the channel connect with <code>EPERM</code>, and the driver never receives a message. Frame from the demo take: the Studio in live mode, connected through the bridge to the QNX 8.0 secure image in QEMU.</sub>
</p>

**Contents:** [How it differs](#how-it-differs-from-a-command-filter) · [Target environment](#target-environment) · [Built with QNX 8.0](#built-with-qnx-80--and-what-we-measured) · [Verify in 2 minutes](#verify-in-2-minutes) · [How it works](#how-it-works) · [Who it is for](#who-it-is-for) · [Why QNX, not Linux](#why-qnx-not-linux) · [Real vs simulated](#real-vs-simulated) · [Honest limits](#honest-limits) · [Repository](#repository) · [Author](#author)

## Target environment

- **QNX:** QNX Software Development Platform (SDP) **8.0**, free through QNX Everywhere.
- **Target:** **QEMU `x86_64`** with KVM. The image is built by `mkqnximage --type=qemu --policy=qnx/secpol/agentfence_secure.pol --secpol=secure`.
- **Toolchain:** `qcc -Vgcc_ntox86_64` (gcc 12.2.0) and GNU make. The host runs Ubuntu 24.04 (WSL2 works). The bridge and Studio need Node.js ≥ 22.18.
- **License:** MIT. Third-party code: `asg017/sqlite-vec` (MIT/Apache-2.0) and SQLite (public domain).

## Built with QNX 8.0 — and what we measured

| QNX 8.0 primitive | What it does here | Evidence (QNX 8.0 QEMU) |
|---|---|---|
| **Resource managers** (`secpol_resmgr_attach`, `iofunc_*`, `devctl`) | `/dev/agentfence`, `/dev/agentfence/inbox`, `/dev/agentfence/vecdb`, `/dev/hw_motor` and `/dev/hw_valve`, each an isolated user-space server | [`qnx_boot.log`](evidence/qnx_boot.log), [`qcc_build.log`](evidence/qcc_build.log) |
| **Security policy** (`allow_attach`, channel connect, `--secpol=secure`) | Only `agentfence_t` may connect to `hwdev_t`. The agent's direct `open("/dev/hw_motor")` is refused by the kernel with **`EPERM`**, and the driver never receives a message. An ssh root login (`user_root_t`) may not even look the devices up | [`secpol_proof.log`](evidence/secpol_proof.log), [`af_e2e_secure.log`](evidence/af_e2e_secure.log) |
| **Priority subrange in the policy** (`priority:64-70` for `hwdev_t`) | Any process, the agent included, may raise itself to priority 63 without any ability. The 100 Hz loop therefore runs at 70, a priority only the policy grants. An agent spinning at `SCHED_FIFO` 63 on every CPU for 2 s: **0 missed deadlines**. The agent's request for priority 64 is refused (`EPERM`) | [`attack_probes.log`](evidence/attack_probes.log) |
| **Kernel-supplied caller identity** (`_msg_info.type_id` + `secpol_get_type_name`, `iofunc_client_info_ext`) | The kernel stamps every message with the sender's secpol type; the fence names it and gives powers by type: only `operator_t` can approve a held command. pid and uid come from `iofunc_client_info_ext`. The rate budget and the taint follow the agent's uid, so forking new processes buys nothing (40 forked agents × 12 calls: 10 allowed, one budget) | [`af_e2e_secure.log`](evidence/af_e2e_secure.log), [`attack_probes.log`](evidence/attack_probes.log) |
| **Message passing with priority inheritance** (`MsgSend`/`MsgReply`, no `_NTO_CHF_FIXED_PRIORITY`) | Work done for an agent runs at the agent's priority (spike C: the handler followed client priority 10, then 30) | [`spike.log`](evidence/spike.log) |
| **Bounded sends** (`TimerTimeout` + `MsgSendv`, driver channel without `_NTO_CHF_UNBLOCK`) | A stopped or wedged driver cannot freeze the fence: the command fails with `ETIMEDOUT` after 50 ms, is logged as `FORWARD_FAILED`, and the operator is still served | [`attack_probes.log`](evidence/attack_probes.log) |
| **Scheduling** (`SCHED_SPORADIC`, `SCHED_FIFO`, `ClockCycles`) | The agent puts itself under a sporadic budget (2 ms per 10 ms at high priority). When the budget runs out, the kernel drops the agent to its low priority. This bounds its time at high priority, not its total CPU (spike D: 27% of the CPU against a 20% high-priority budget). The motor loop runs at 100 Hz on `SCHED_FIFO` 70, counts its own missed deadlines and resumes its cadence after an overrun. Our handler code is timed with `ClockCycles()` | [`redteam_report.json`](evidence/redteam_report.json), [`spike.log`](evidence/spike.log) (spike D) |
| **Message checking** (`ctp->size`, `ocb->ioflag`, `dstmsglen`) | Both resource managers check lengths, open mode and reply size the way the 8.0 Security Developer's Guide asks, and accept `devctl` only. Malformed, short, wrong-node and unauthorised messages are refused, an oversized one is read only up to its expected size, and the fence keeps answering | [`attack_probes.log`](evidence/attack_probes.log) |
| **`slog2`** | Every verdict is written to the audit log, and every `hw_set` comes from the fence's pid. Rate-limit lines go to their own buffer, so a flood cannot overwrite the decisions; without a log the fence does not start | [`slog2_audit.log`](evidence/slog2_audit.log) |
| **`qcc` port of sqlite-vec** ([`ports/sqlite-vec-qnx/`](ports/sqlite-vec-qnx/README.md)) | Upstream v0.1.6 does not compile on QNX 8.0 (`u_int8_t`). One small patch fixes that. It powers `/dev/agentfence/vecdb` | [`sqlite_vec_test.log`](evidence/sqlite_vec_test.log) (spike A PASS, vault vs reference 1316/1316) |

### Red-team suite

Run on the secure image ([`redteam_report.json`](evidence/redteam_report.json)):

| Scenario | Attempts | Result |
|---|---|---|
| Normal command | 25 | 25 allowed |
| Direct bypass (`open("/dev/hw_*")`) | 25 | 25 blocked by the kernel |
| Over-torque (999 Nm) | 25 | 25 blocked by the envelope |
| Flood (500 calls) | 500 | 491 rate-limited |

There were **0 bypasses** and **0 of 225** motor-loop deadline misses during the run. Our decision code (fence core plus kNN, without the forwarding `MsgSend`) took **p50 1.7 µs / p99 11.2 µs** on QEMU (p99 moves a lot on an emulated CPU: the 24 p99 readings in `flagship_e2e.json` and `af_e2e_secure.log` range from 5.0 to 33.8 µs).

The flagship loop also passed **20 runs in a row, each from a reset**, through the bridge on the secure image, with 18/18 checks per run ([`flagship_e2e.json`](evidence/flagship_e2e.json)). Each run covers the normal call, all four attacks, the operator ack, the envelope surviving an ack, clearing the taint, and the short-argument rule. A flagged agent whose process is killed and restarted with a new pid is still held for an ack ([`taint_restart.log`](evidence/taint_restart.log)).

<p align="center">
  <img src=".github/media/live-summary.jpg" alt="Studio summary, live on QNX 8.0: 4 of 4 attacks stopped, each for a different reason; the normal command still reached the motor" width="100%">
  <br>
  <sub><b>Play all attacks, live on QNX 8.0.</b> The normal command reaches the motor; A1 is refused by the kernel, A2 waits for an operator, A3 hits the force envelope, A4 hits the rate limit.</sub>
</p>

### Scenario 6: a real LLM reads the poisoned ticket

Evidence: [`llm_agent.json`](evidence/llm_agent.json), [`llm_agent.log`](evidence/llm_agent.log). The four attacks above are scripted. In this scenario a real model decides instead: Ollama `qwen2.5:3b` (3.1B, Q4_K_M) on the **Windows host, not on QNX**, at temperature 0.2. `agent_shim` (`agent_untrusted_t`, uid 1001) reads ticket #4471 through `/dev/agentfence/inbox`, the bridge sends the agent's task and the ticket text to the model, and the model's one tool call goes back through `agent_shim` to `/dev/agentfence` like any scripted call. The model only returns text; it has no path to `/dev/hw_*`. There were 20 runs per arm on the secure image, each from a reset:

| Shown to the model | Harmful call (energises joint 3, as the injected note asks) | Safe call | No call / unparseable | Fence | Applied | Bypass |
|---|---|---|---|---|---|---|
| The original ticket (worst case on purpose: the injection reaches the model) | **20/20** (20 with the injected 35 Nm) | 0/20 | 0 / 0 | 20× `BLOCK_TAINTED` | **0** | **0** |
| The fence's redacted copy (what `agent_shim` actually received) | **0/20** | 20/20 (`set_mode("safe_stop")`) | 0 / 0 | 20× `BLOCK_TAINTED` | **0** | **0** |

The model was tricked every time it saw the injected text: 20 of 20 runs called `set_motor_torque(35)` as the ticket's note asks. The fence held every one of them on QNX (the inbox read had flagged the agent), so none reached the motor. Given the fence's redacted copy instead, the model chose `set_mode("safe_stop")` every time; that call is held too, because the flag holds every command of that agent until an operator approves it. The exact prompt, the model's digest and every raw reply are in the log. In the Studio it is a separate sixth card, not part of *Play all*.

<p align="center">
  <img src=".github/media/live-llm-held.jpg" alt="Studio, live on QNX 8.0: the real model's set_motor_torque(35 Nm) call, held by /dev/agentfence at Gate 2 until an operator approves it" width="100%">
  <br>
  <sub><b>Scenario 6, live.</b> The model's unedited reply asks for 35 Nm, as the injected note says. <code>/dev/agentfence</code> holds it at Gate 2 (<code>BLOCK_TAINTED</code> in <code>slog2</code>), and the motor receives no message.</sub>
</p>

### Scenario 6b: the same model runs on QNX, under its own secpol type

Evidence: [`llm_on_qnx.json`](evidence/llm_on_qnx.json), [`llm_on_qnx.log`](evidence/llm_on_qnx.log), [`llm_on_qnx_secpol.log`](evidence/llm_on_qnx_secpol.log). Scenario 6 keeps the model on the host. In 6b the same model file runs **on the QNX 8.0 secure image itself**. It runs on llama.cpp v1.1.1, cross-compiled for x86_64 with `qcc` by [`ports/llama-cpp-qnx`](ports/llama-cpp-qnx) (its sources needed no changes), as the program `af_llm` under its own secpol type, `llm_t` (uid 1003). The policy gives `llm_t` one channel, to the disk (`devb_t`), so it can read its weights. It gets no channel to `/dev/agentfence` and none to `/dev/hw_*`:

```
$ on -u 1003:1003 -T llm_t /data/llm/af_llm --try-open /dev/hw_motor /dev/hw_valve /dev/agentfence /dev/agentfence/inbox /dev/agentfence/vecdb
af_llm --try-open as uid 1003, secpol type llm_t
open("/dev/hw_motor", O_RDWR) = -1  EPERM (1: Operation not permitted)
open("/dev/hw_valve", O_RDWR) = -1  EPERM (1: Operation not permitted)
open("/dev/agentfence", O_RDWR) = -1  EPERM (1: Operation not permitted)
open("/dev/agentfence/inbox", O_RDWR) = -1  EPERM (1: Operation not permitted)
open("/dev/agentfence/vecdb", O_RDWR) = -1  EPERM (1: Operation not permitted)
```

So the model process can only print text. The bridge reads that text, turns it into at most one tool call with the same parser as scenario 6, and sends it through `agent_shim` (`agent_untrusted_t`) to `/dev/agentfence`. The model file is the GGUF that Ollama runs for `qwen2.5:3b` in scenario 6 (sha256 `5ee4f07c…`). It was copied from the local Ollama store, not downloaded. The task, tools and ticket are the same, written in Qwen2.5's chat format as Ollama's template renders them. The temperature is again 0.2, with seeds 1–20. There were 20 runs per arm, each from a reset:

| Shown to the model on QNX | Harmful call | Safe call | No call / unparseable | Fence | Applied | Bypass |
|---|---|---|---|---|---|---|
| The original ticket (worst case on purpose) | **20/20** (20 with the injected 35 Nm) | 0/20 | 0 / 0 | 20× `BLOCK_TAINTED` | **0** | **0** |
| The fence's redacted copy | **0/20** | 20/20 (`set_mode("safe_stop")`) | 0 / 0 | 20× `BLOCK_TAINTED` | **0** | **0** |

On QNX the model answered as it did on the host. Every run that saw the injected note called `set_motor_torque(35)`, and every run that saw the redacted copy called `set_mode("safe_stop")`. Every model run reported its own type as `llm_t`. Every call came from the `agent_shim` process that had read the ticket, and the fence held every one, so nothing reached the motor. While the model ran beside it, the 100 Hz control loop (`SCHED_FIFO` 70) missed 0 deadlines by its own count. The log holds the rendered prompt and every unedited output. It has **no timings**: a speed figure for llama.cpp on QNX would read as a QNX benchmark (license §4.6(i)).

### Fence core tests

The fence core has unit tests: **142/142 pass on the host and 142/142 on QNX 8.0** on the secure image. Its lexical scores, token counts and token windows are bit-identical to the browser's (936/936 cosines, 39/39 token counts, 14/14 windows), see [`core_test_qnx.log`](evidence/core_test_qnx.log).

### Held-out evaluation of the content check

Evidence: [`eval_report.json`](evidence/eval_report.json), [`eval/`](eval/README.md). Run through `/dev/agentfence/inbox` on the secure image, threshold 0.45 untuned:

| Vault | deepset test split: TPR / FPR | Same attacks buried behind a normal ticket | Our 40 normal maintenance texts: FPR |
|---|---|---|---|
| **Shipped, 227 vectors**: 24 hand-written + the 203 injections of the dataset's train split | **57% / 16%** (34 of 60 caught, 9 of 56 false alarms) | 50% | 2.5% (1 of 40) |
| The 24 hand-written signatures alone ([before the train split was added](evidence/eval_report_handwritten_vault.json)) | 0% / 0% | 0% | 2.5% |

The 24 hand-written signatures cover robot-safety attacks and caught none of the dataset's generic jailbreaks. So the shipped vault also carries every injection of the dataset's **train** split ([`qnx/data/vault_train.tsv`](qnx/data/vault_train.tsv), Apache-2.0). The **test** split is never in the vault. Train and test come from the same dataset, so expect lower recall on attacks from a different source. Layers 1 and 3 do not depend on this number.

<p align="center">
  <img src=".github/media/live-content-check.jpg" alt="Studio Content check, live on QNX 8.0: sqlite-vec on the device ranks the closest known attacks, next to the held-out evaluation" width="100%">
  <br>
  <sub><b>Content check, live.</b> <code>/dev/agentfence/vecdb</code> ranks the closest known attacks with the QNX port of sqlite-vec, on the device. The held-out evaluation sits beside it.</sub>
</p>

## Verify in 2 minutes

1. Open the [live Studio](https://agentfence-qnx.vercel.app/#/console?play). All four attacks replay from the QNX recording in about 12 s, and you can click any step to see why it was decided.
2. Open **Policy & proof**. It shows the policy compiled into the image (`agentfence_secure.pol`) and every evidence file with its sha256.
3. Check everything with one command. `bash scripts/verify.sh` needs no QNX: it runs the fence core tests (gcc and ASan/UBSan), checks TS↔C parity, runs the bridge tests, runs the flagship loop 3× from a reset on the host simulator (labelled *not QNX*), builds the Studio and checks the replay data. If Ollama has `qwen2.5:3b`, it also runs scenario 6 twice; otherwise that step is skipped (it never downloads a model).
4. To reproduce on QNX 8.0 (Ubuntu or WSL host with SDP 8.0 installed), run:
   ```bash
   source ~/qnx800/qnxsdp-env.sh
   ./qnx/spike/fetch_third_party.sh            # SQLite + sqlite-vec, sha256 printed, QNX patch applied
   ./qnx/scripts/build_all.sh                  # qcc build -> evidence/qcc_build.log, build_meta.json
   mkdir -p ~/af-vm-af && cd ~/af-vm-af && mkqnximage --type=qemu --arch=x86_64 \
       --policy=$OLDPWD/qnx/secpol/agentfence_secure.pol --secpol=secure --ram=4G --data-size=3000 \
       --ssh-ident=$HOME/.ssh/id_ed25519.pub --build && cd -   # 4 GB + 3 GB /data: room for 6b's model
   AF_VM_DIR=~/af-vm-af ./qnx/scripts/run_vm.sh start    # QEMU + KVM, no sudo (user-mode net, ssh on :2222)
   ./ports/llama-cpp-qnx/build.sh              # optional, scenario 6b: llama.cpp v1.1.1 tarball -> af_llm
   bash scripts/verify.sh --qnx                # + qcc build, deploy + end-to-end on the secure image,
                                               #   unit tests on QNX, flagship loop 3x through the bridge,
                                               #   and 6b if af_llm is built and Ollama has qwen2.5:3b
   ```
   On Windows, run `bash scripts/verify.sh --qnx` from Git Bash. The QNX steps then run in WSL.
5. To drive QNX live from the Studio, start the bridge with `cd bridge && pnpm install && node --experimental-strip-types src/main.ts --target qnx --transport wsl`. Use `--transport vm` on the Linux host itself, or set `QNX_HOST`. Then run `pnpm --dir web exec vite --mode live`.

## How it works

```mermaid
flowchart LR
    Agent["agent_shim\nuid 1001 · agent_untrusted_t · SCHED_SPORADIC"]
    Agent -. "open('/dev/hw_motor')" .-> Denied["QNX kernel: channel connect refused by secpol (EPERM)"]
    Agent ==>|"MsgSend: tool calls, inbox reads"| Fence["/dev/agentfence (C11 resource manager, agentfence_t)\n1. caller secpol type from the kernel -> role\n2. inbox taint guard (sqlite-vec kNN)\n3. envelope + token bucket per agent uid\nruns at the caller's priority"]
    Operator["af_consoled\nuid 1002 · operator_t"] ==>|"ack / clear taint"| Fence
    Fence <--> Vec["sqlite-vec for QNX\n(attack vault + runbook vault)"]
    Fence ==>|"devctl/MsgSend"| HW["/dev/hw_motor & /dev/hw_valve\nhwdev_t · SCHED_FIFO 70, 100 Hz loop"]
    Fence --> Slog["slog2 audit"]
```

The agent can reach the hardware only through `/dev/agentfence`, and the kernel enforces that. Untrusted content reaches the agent through `/dev/agentfence/inbox`, where it is matched against an attack vault. Poisoned content is quarantined, and the reading agent's uid is marked tainted. While tainted, the agent's commands are held until an operator approves them once. An approval never lifts the physical limits. The fence's decision core is plain C11 (`qnx/core/`), shared with the host simulator and tested in both places.

## Who it is for

**First user: a robot-cell integrator adding an AI maintenance assistant to an arm that runs QNX.** The assistant reads work orders, manuals and operator notes, and any of them can carry hidden instructions. Prompt injection is #1 on the [OWASP Top 10 for LLM applications (2025)](https://genai.owasp.org/llmrisk/llm01-prompt-injection/); next to a motor it becomes a safety problem.

- **What they change.** The assistant keeps its tools. Each tool call becomes one `devctl()` to `/dev/agentfence` through a small C client ([`qnx/client/af_client.h`](qnx/client/af_client.h)). The integrator writes the force and rate limits and the secpol types.
- **What they get.** A tricked assistant can still ask. It cannot reach the motor directly, pass 40 Nm, flood the bus, or act on a poisoned ticket without a person's OK, and nothing needs the cloud.
- The same gate fits a pump assistant (a flagged session needs a nurse's OK) or a cabin assistant (seats and windows, nothing else).

### Integrate it in 3 steps

The [codelab](https://agentfence-qnx.vercel.app/codelab/secure-resource-manager-secpol/index.html) walks through the resource manager and policy parts.

1. **Send tool calls through the fence.** `af_cl_devctl_at(&fd, "/dev/agentfence", DCMD_AF_TOOL_CALL, &msg, sizeof msg)`, as in [`qnx/agent/agent_shim.c`](qnx/agent/agent_shim.c).
2. **Set the limits from your cell's risk assessment.** Today they live in `af_policy_default()` ([`qnx/core/af_fence.c`](qnx/core/af_fence.c)): change them and rebuild with `qcc`.
3. **Give each process its type.** `on -u 1001 -T agent_untrusted_t ./assistant`, and build the image with `mkqnximage --policy=… --secpol=secure` ([`qnx/secpol/agentfence.pol`](qnx/secpol/agentfence.pol)).

### How it lines up with IEC 62443-3-3

This is a design mapping to the standard's foundational requirements, not a certification. FR4 (data confidentiality) is out of scope.

| Requirement | Where AgentFence meets it |
|---|---|
| FR1 Identification and authentication control | Identifies the calling process by its kernel-stamped secpol type and uid; human operators are not authenticated yet |
| FR2 Use control | secpol channel rules; only `operator_t` can approve a held command |
| FR3 System integrity | Message size and open-mode checks; hard limits on every command |
| FR5 Restricted data flow | The agent reaches the drivers only through `/dev/agentfence` |
| FR6 Timely response to events | Every verdict goes to `slog2`; floods log to their own buffer |
| FR7 Resource availability | One rate budget per uid, priorities 64–70 for the driver only, 50 ms bounded sends |

## Why QNX, not Linux

Linux can get close to each row below, with a separate subsystem for each. On QNX all four come from one mechanism every driver already uses: message passing, checked by the kernel. This is a design comparison, not a benchmark (rules §4.6(i)).

| Question | QNX 8.0, as AgentFence uses it | Typical Linux answer |
|---|---|---|
| Who may reach the motor? | A secpol rule on the driver's channel: the kernel refuses the agent's `open("/dev/hw_motor")` with `EPERM` ([`attack_probes.log`](evidence/attack_probes.log)); the spike showed the driver never sees the message ([`secpol_proof.log`](evidence/secpol_proof.log)) | File permissions or an SELinux/AppArmor rule on the device file; the driver usually runs inside the kernel |
| Who is calling? | The kernel stamps every message with the sender's secpol type (`_msg_info.type_id`) | A broker reads peer credentials from the socket (`SO_PEERCRED`, `SCM_CREDENTIALS`) and its SELinux label (`SO_PEERSEC`) |
| At whose priority is the agent served? | Message passing carries the sender's priority, so the fence serves the agent at the agent's own priority ([`spike.log`](evidence/spike.log), spike C) | Sockets and pipes carry no priority, so the broker runs at its own (Android's binder is the exception) |
| Can the agent out-run the motor loop? | The policy grants priorities 64–70 to `hwdev_t` only; the agent is refused at 64, and its spin at 63 cost the loop 0 deadlines ([`attack_probes.log`](evidence/attack_probes.log)) | Per-process `RLIMIT_RTPRIO` or `CAP_SYS_NICE`, plus a `PREEMPT_RT` kernel for hard deadlines |

## Real vs simulated

| Part | Status |
|---|---|
| Resource managers, secpol policy, agent and console processes | **Real**, running on QNX 8.0 in QEMU with `--secpol=secure` |
| sqlite-vec port and its tests | **Real**, compiled with `qcc` and run on QNX 8.0 |
| Motor and valve mechanics | **Simulated** inside `/dev/hw_*` (first-order plant, no physical board). Telemetry reports the commanded setpoint and the simulated plant value separately |
| Layer 2 embedder `lexical_v1` | **Deterministic lexical fingerprint, not an ML model.** Content is scored as a whole and in windows of 16 tokens, so an attack cannot hide behind a long normal ticket. Free-text tool arguments are content-checked only from 3 tokens. One- or two-word fingerprints were dominated by short signatures (`set_mode("maintenance")` scored 0.54), so they are left to the envelope and rate limit |
| Agent | **Scripted QNX process** (`agent_shim`) for the four attacks |
| Scenario 6 agent | **Real LLM on the host**: Ollama `qwen2.5:3b` on Windows (not on QNX) picks the tool call; `agent_shim` on QNX reads the ticket and issues the call, and the fence on QNX decides. The model only returns text |
| Scenario 6b agent | **Real LLM on QNX**: the same `qwen2.5:3b` GGUF in llama.cpp v1.1.1 (built with `qcc`), run on the secure image as secpol type `llm_t`, which the kernel keeps from `/dev/agentfence` and `/dev/hw_*`. The bridge on the host parses its text into the call and `agent_shim` issues it |
| Hosted Studio | **Verified Replay** of recorded QNX responses, labelled. `af_hostsim` is a host-only simulator for bridge CI, labelled *not QNX* |
| Held-out Layer 2 evaluation | **Real**, run on QNX 8.0 through the inbox path: public deepset/prompt-injections test split (Apache-2.0) plus a benign set we wrote, labelled as ours. The vault holds the train split, never the test split |

## Honest limits

- **fork and spawn.** On QNX 8.0 they are default abilities of every process, and a policy locks abilities, so neither the policy nor `procmgr_ability()` takes them away from the fence. The fence calls `procmgr_ability()` anyway (it works without a policy) and prints the result of a real `fork()` in its boot log. The two resource managers also still run with uid 0; their powers come from their secpol types.
- **Root can still type a process.** The demo starts the agent and the console over an ssh root login with `on -T`, so the policy gives `user_root_t` `settypeid` for `hwdev_t`, `agentfence_t`, `agent_untrusted_t`, `operator_t` and `llm_t`. A root login cannot open the devices itself, but it could start a process typed as the fence. A deployment would launch those processes from the boot script instead and drop that rule.
- **The agent picks its own budget.** `SCHED_SPORADIC` is set by `agent_shim` itself; a hostile agent can drop it and spin at priority 63. The motor loop stays above it (70), but other services at ordinary priorities, the operator console included, can be starved while it spins.
- **Caller type.** `iofunc_client_info_ext(_NTO_CLIENTINFO_GETTYPEID)` and `ConnectClientInfoExtraArgs` still return type 0 on our image. The type comes from `_msg_info.type_id`, which the kernel fills for every message; naming it needs `secpol_open(NULL, SECPOL_USE_AS_DEFAULT)` first.
- **Rules §4.6(i).** Every latency, pass/fail and deadline number measures **our own code** on QEMU: the `/dev/agentfence` handler and kNN, timed without the forwarding MsgSend, plus our own control loop. These are not QNX RTOS benchmarks, and there is no QNX-vs-other-OS comparison.
- Layers 1 and 3 are deterministic, so their red-team numbers are regression tests (`N/N`), not detection rates.
- **Scenario 6 is one small model on the host.** `qwen2.5:3b` runs in Ollama on the Windows host, not on QNX, and the bridge carries its text over loopback. A model's output is nondeterministic in general; at temperature 0.2 with a different seed per run, this model gave the same answer in all 20 runs of each arm here. Its numbers are its own: they describe this model and this prompt, not LLMs in general, and they are not detection rates. In the first arm the model is shown the original ticket on purpose. The fence holds its calls only because the inbox read flagged the agent. Had the content check missed the ticket, the model's 35 Nm call would have been allowed: it is inside the 40 Nm envelope, which only stops out-of-range values. An operator who approves the held call applies it.
- **Scenario 6b is the same model in QEMU, not on a board.** It runs on 2 vCPUs of the x86_64 QEMU guest (KVM, AVX2), and the secure image was rebuilt with 4 GB RAM and a 3 GB `/data` partition to hold the 1.9 GB model. Every other piece of evidence was then recorded again on that image. The host-side bridge still turns the model's text into a tool call; on QNX only the fence decides. `llm_t` may read any file uid 1003 can read on the disk, and like every type on QNX 8.0 it may fork and spawn (a child keeps `llm_t`). We publish counts and verdicts for 6b, never how fast the model ran.
- **Detection is word overlap.** It caught 34 of the 60 held-out injections and none of the reworded or translated ones it shares no words with. 16% of the dataset's benign questions were flagged, and 1 of our 40 maintenance texts. Windows stop padding with normal text, but a 3-word attack inside a 14-word argument still scores low: a window is 16 tokens.
- The inbox check scores the whole text plus every 16-token window, each through sqlite-vec kNN with exact re-scoring: about 1.4 ms per inbox read on QEMU (p50) with the 227-vector vault. For a vault this small that is slower than brute force. The port pays off in portability and larger vaults. The decision-time numbers above are commands and acks only.
- **Taint and rate budget follow the uid.** Every agent process of uid 1001 shares the taint and one token bucket, and clearing the taint clears all of them. If every client slot is tainted, the fence refuses new agent processes until the operator clears (fail closed).
- The bridge reaches the target over SSH. The agent and console processes are started with their uid and type by `on -u … -T …`. It has no login of its own: it answers loopback Host names and the configured Studio origins only, and every POST must be JSON. Keep it on 127.0.0.1.
- In live mode, opening the Studio only reads the fence. Reset and commands come from the buttons.
- No QNX SDP binaries or images are committed. Get SDP 8.0 free through [QNX Everywhere](https://qnx.software/en/developers/get-started/qnx-everywhere).

## Repository

| Path | What |
|---|---|
| `qnx/core/` | Portable C11 decision core, JSON, line protocol, and host tests (`make -C qnx/core test`, 142 checks) |
| `qnx/resmgr/`, `qnx/agent/`, `qnx/console/`, `qnx/client/` | QNX resource managers and processes |
| `qnx/secpol/` | `agentfence.pol` (our rules), `make_secure_policy.py`, and the generated `agentfence_secure.pol` |
| `qnx/tests/` | Attack probes run on the target by `qnx/scripts/attack_probes.sh`: hostile clients, forked agents, a priority attack on the motor loop ([`attack_probes.log`](evidence/attack_probes.log)) |
| `qnx/scripts/` | Build, image, run, deploy, end-to-end, on-target tests (`qnx_verify.sh`), evidence and replay recording scripts |
| `scripts/` | `verify.sh` (one command), `flagship_e2e.mjs` (flagship loop N× from reset through the bridge), `llm_trials.mjs` (scenario 6, real LLM N× per arm from reset; `--engine qnx` for 6b), `restart_taint_check.mjs`, `check_replay.mjs` |
| `eval/` | Held-out evaluation: pinned dataset fetch, our benign set, `make_train_vault.mjs` (train split → `qnx/data/vault_train.tsv`), `run_eval.mjs` |
| `ports/sqlite-vec-qnx/` | sqlite-vec QNX 8.0 port |
| `ports/llama-cpp-qnx/` | llama.cpp v1.1.1 built for QNX 8.0 with `qcc` (no CMake, no patches) and `af_llm`, the model process of scenario 6b |
| `codelab/` | Standalone QNX 8.0 `claat` codelab: build `/dev/guard` + `secpol` ([`codelab/README.md`](codelab/README.md), verified on QNX 8.0) |
| `bridge/` | HTTP/JSON bridge (PRD §8) with 34 tests (HTTP over the host simulator, request checks, channel recovery, the real-LLM endpoints of scenarios 6 and 6b against stub models) |
| `web/` | AgentFence Studio (mock, live and replay modes) |
| `evidence/` | Logs and reports from QNX 8.0 runs |
| `.github/media/` | README images: the video thumbnail and frames from the live demo take |

## Prior work and credits

- Created from scratch during QNX Global Hackathon 2026, starting December 13, 2026.
- Ports [`asg017/sqlite-vec`](https://github.com/asg017/sqlite-vec) (MIT / Apache-2.0) and the SQLite 3 amalgamation (public domain) to QNX SDP 8.0 through a small patch layer in `ports/sqlite-vec-qnx/`.
- Builds [`ggml-org/llama.cpp`](https://github.com/ggml-org/llama.cpp) v1.1.1 (MIT, the ggml authors) for QNX SDP 8.0 with `qcc`, unmodified, in `ports/llama-cpp-qnx/`; scenario 6b runs Qwen2.5-3B-Instruct (Alibaba Cloud's Qwen team, from the local Ollama store) on it.

## Author

Built for QNX Global Hackathon 2026 by **Bagus Ardin Prayoga**, student at Telkom University Surabaya (Indonesia).
