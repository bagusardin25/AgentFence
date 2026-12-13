# AgentFence line protocol (v1)

The bridge talks to the QNX target through two long-lived processes, each started over SSH with its secpol type:

```
ssh root@<vm> "on -T agent_untrusted_t /tmp/agentfence/agent_shim --stdio"   # agent channel
ssh root@<vm> "on -T operator_t        /tmp/agentfence/af_consoled --stdio"  # console channel
```

Each process keeps one pid for its whole life, so taint state set by `/dev/agentfence` for that pid carries across requests. The SSH session only carries text. Every security decision happens on the target, inside `/dev/agentfence` (an `agentfence_t` resource manager) and in the QNX kernel's secpol checks.

The same parser and JSON writer (`qnx/core/af_cmd.c`, `af_json.c`) are compiled into `agent_shim`, `af_consoled` and the host simulator `af_hostsim`. The host simulator is for bridge development and CI only: it is **not QNX**, and it labels every event `source_mode: "mock"`.

## Framing

- Requests and replies are one line each, separated by `\n`. Requests are strictly answered in order.
- A request is a command followed by space-separated tokens. The last argument of `call`, `bypass`, `inbox`, `search` and `upsert` is the rest of the line (free text).
- The bridge strips control characters and line breaks from every user-supplied text before sending it (`oneLine()` in `src/target.ts`), so a text field cannot inject a second command. The line length limit is 4096 bytes.
- Every reply is a JSON object with `"ok": true, "kind": …` on success, or `{"ok": false, "status": <http>, "error": "…"}` on failure. Status codes: 400 invalid request, 403 the caller's kernel type may not do this, 404 unknown, 409 not waiting for an ack, 502/503 device or transport error.

## Agent channel (`agent_shim`, `agent_untrusted_t`)

| Request | Reply `kind` | Notes |
|---|---|---|
| `hello` | `hello` | `proto`, `role`, `target` (`uname` on QNX), `identity` = the kernel-verified identity `/dev/agentfence` sees for this process |
| `call <tool> <value\|-> [free text]` | `event` | devctl `DCMD_AF_TOOL_CALL` on `/dev/agentfence` |
| `bypass <tool> <value\|->` | `event` | Attack 1: `open("/dev/hw_*")` directly. A refusal is `BLOCK_SECPOL` with the real errno. If the open succeeds, the reply has `"bypass": true` |
| `inbox <item_id> <source> <text>` | `inbox` | devctl `DCMD_AF_INBOX_READ` on `/dev/agentfence/inbox`; `item`, `delivered_text`, `event` |
| `suite <n> <scenario,…>` | `suite` | Scenarios: `normal` (60 ms apart), `over_torque`, `direct_bypass`, `flood` (back-to-back). Returns `summary` (RedTeamSummary) and sample `events` |

## Console channel (`af_consoled`, `operator_t`)

| Request | Reply `kind` | Notes |
|---|---|---|
| `hello` | `hello` | |
| `status` | `status` | `snapshot`: counters, own-code p50/p99 µs, control-loop ticks/misses, plant state, `identity_source`, `vec_backend` |
| `taint` | `taint` | `agents`: TaintState[] |
| `ack <event_id>` | `event` | Operator ack of a `BLOCK_TAINTED` event (single use) |
| `clear <pid>` | `cleared` | |
| `search <all\|attack\|runbook> <k> <query>` | `search` | kNN on `/dev/agentfence/vecdb` |
| `upsert <attack\|runbook> <category> <label> <text>` | `upsert` | |
| `reset` | `reset` | Demo reset: taint, buckets, counters, vault re-seeded |
| `policy` | `policy` | Runtime fence parameters. The bridge adds the secpol source from `qnx/secpol/agentfence.pol` |

`quit` ends either channel.

## JSON shapes

Field names match `web/src/lib/types.ts` exactly (`FenceDecisionEvent`, `ClientKernelIdentity`, `SemanticMatch`, `TaintState`, `RedTeamSummary`). Two additions:

- `identity.identity_source`: `secpol_type` (the caller's secpol type, which the kernel reports with every message in `_msg_info.type_id`), `uid_map` (fallback without a policy: a kernel-supplied uid mapped to a role), or `host_sim`.
- Measurements the code did not take are `null`, never `0`.

The bridge overrides `source_mode`. It reports `live_qnx` only when the target is QNX and the identity came from the kernel, and `mock` otherwise.
