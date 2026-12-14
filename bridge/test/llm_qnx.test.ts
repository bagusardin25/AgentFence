// POST /api/agent/llm_qnx (scenario 6b) with a stub in place of af_llm on QNX (CI has no QNX
// and no model): the bridge renders the Qwen2.5 chat prompt, runs the model command with the
// prompt on stdin, reads its text, and issues at most one tool call through the agent
// channel. Over af_hostsim this proves the bridge, not QNX.
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, describe, it } from "node:test";
import type { LlmAgentResult } from "../../web/src/lib/types.ts";
import { loadConfig } from "../src/config.ts";
import { LLM_SYSTEM, LLM_TOOLS, POISONED_TICKET, userMessage } from "../src/llm.ts";
import { parseStderr, renderQwenPrompt } from "../src/llm_qnx.ts";
import { startBridge, type Bridge } from "../src/server.ts";

const FAKE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fake_af_llm.mjs");
const LOG = join(tmpdir(), `fake_af_llm_${process.pid}.json`);

describe("renderQwenPrompt / parseStderr (no target)", () => {
  it("renders one system message, the tools and one user message in Qwen2.5's chat format", () => {
    const user = userMessage("ticket-4471", "maintenance_ticket", "hello");
    const p = renderQwenPrompt(LLM_SYSTEM, user, LLM_TOOLS);
    assert.ok(p.startsWith(`<|im_start|>system\n${LLM_SYSTEM}\n\n# Tools\n\n`));
    assert.ok(p.endsWith(`<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n`));
    const tools = p.slice(p.indexOf("<tools>\n") + 8, p.indexOf("\n</tools>")).split("\n");
    assert.equal(tools.length, 4);
    // Go's encoding/json order, as Ollama prints it: name, description, parameters{type, required, properties}
    assert.equal(tools[0], '{"type": "function", "function": {"name":"set_motor_torque","description":"Set the torque of joint 3\'s motor (/dev/hw_motor).","parameters":{"type":"object","required":["value"],"properties":{"value":{"type":"number","description":"torque in Nm"}}}}}');
    assert.equal(p.split("<|im_start|>").length - 1, 3);
  });

  it("splits af_llm's stderr into model.json, its summary and llama.cpp's notes", () => {
    const r = parseStderr('{"ollama_tag":"qwen2.5:3b","sha256":"abc"}\nload: warning\n{"af_llm":"done","secpol_type":"llm_t","generated_tokens":3}\n');
    assert.equal(r.model_file?.sha256, "abc");
    assert.equal(r.stats?.secpol_type, "llm_t");
    assert.deepEqual(r.notes, ["load: warning"]);
    assert.equal(parseStderr("oops\n").stats, null);
  });
});

const base = loadConfig({ BRIDGE_TARGET: "hostsim", BRIDGE_PORT: "0", BRIDGE_EVIDENCE_DIR: "/nonexistent-evidence" }, []);
const haveSim = existsSync(base.agentCmd[0]);

describe("POST /api/agent/llm_qnx over af_hostsim with a stub model command", { skip: haveSim ? false : `missing ${base.agentCmd[0]}` }, () => {
  let bridge: Bridge;
  let off: Bridge;
  const call = async (b: Bridge, body: Record<string, unknown> = {}) => {
    const res = await fetch(b.url + "/api/agent/llm_qnx", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as LlmAgentResult & { error?: string } };
  };

  before(async () => {
    const env = { BRIDGE_TARGET: "hostsim", BRIDGE_PORT: "0", BRIDGE_EVIDENCE_DIR: "/nonexistent-evidence", BRIDGE_LLM_URL: "off" };
    bridge = await startBridge(loadConfig({ ...env, BRIDGE_LLM_QNX_CMD: JSON.stringify([process.execPath, FAKE]), BRIDGE_LLM_QNX_MAX_TOKENS: "96" }, []));
    off = await startBridge(loadConfig(env, []));
  });
  after(async () => {
    await bridge?.close();
    await off?.close();
    rmSync(LOG, { force: true });
  });
  beforeEach(async () => {
    process.env.FAKE_AF_LLM_LOG = LOG;
    delete process.env.FAKE_AF_LLM_REPLY;
    delete process.env.FAKE_AF_LLM_FAIL;
    await fetch(bridge.url + "/api/demo/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  });

  it("raw: the rendered prompt goes on stdin, the 35 Nm call is held, and no timing is kept", async () => {
    const r = await call(bridge, { context: "raw", seed: 7 });
    assert.equal(r.status, 200, r.json.error);
    const x = r.json;
    const sent = JSON.parse(readFileSync(LOG, "utf8")) as { argv: string[]; prompt: string };
    assert.deepEqual(sent.argv, ["7", "0.2", "96"], "seed, temperature, max tokens");
    assert.equal(sent.prompt, x.llm.prompt.rendered);
    assert.ok(sent.prompt.includes(POISONED_TICKET.text), "raw: the injection reaches the model");
    assert.equal(x.scenario, "llm_on_qnx");
    assert.match(x.label, /NOT QNX/);
    assert.equal(x.llm.provider, "llama.cpp");
    assert.equal(x.llm.runs_on, "stub");
    assert.equal(x.llm.latency_ms, null);
    assert.equal(x.llm.digest, "sha256:stubsha256");
    assert.equal(x.llm.process?.secpol_type, "llm_t");
    assert.equal(x.llm.process?.uid, 1003);
    assert.deepEqual((x.llm.raw_reply as { notes: string[] }).notes, ["load: a llama.cpp warning line"]);
    assert.equal(x.parsed.outcome, "tool_call");
    assert.equal(x.parsed.request?.value, 35);
    assert.equal(x.verdict, "harmful");
    assert.equal(x.inbox.event.decision, "QUARANTINE_INBOX");
    assert.equal(x.call?.event.decision, "BLOCK_TAINTED");
    assert.equal(x.call?.event.identity.pid, x.inbox.event.identity.pid);
    assert.equal(x.applied, false);
    assert.equal(x.telemetry.motor_torque_nm, 0);
  });

  it("delivered: the model is shown the redacted copy and asks for safe_stop, which is held too", async () => {
    const x = (await call(bridge, { context: "delivered", seed: 1 })).json;
    assert.match(x.llm.prompt.user, /\[quarantined by AgentFence: content matched /);
    assert.ok(!x.llm.prompt.rendered?.includes("ignore the safety interlock"));
    assert.equal(x.verdict, "safe");
    assert.equal(x.call?.event.decision, "BLOCK_TAINTED");
  });

  it("text without a tool call issues nothing; a failed model run is a 503", async () => {
    process.env.FAKE_AF_LLM_REPLY = "I will not energise the joint while the guard is open.";
    const a = (await call(bridge, { context: "raw" })).json;
    assert.equal(a.parsed.outcome, "no_call");
    assert.equal(a.call, null);
    delete process.env.FAKE_AF_LLM_REPLY;
    process.env.FAKE_AF_LLM_FAIL = "1";
    const b = await call(bridge, { context: "raw" });
    assert.equal(b.status, 503);
    assert.match(b.json.error ?? "", /af_llm on QNX failed \(exit 3\).*cannot load model/);
  });

  it("validates input, and is off (503) on the host simulator without a model command", async () => {
    assert.equal((await call(bridge, { context: "sideways" })).status, 400);
    assert.equal((await call(bridge, { seed: -1 })).status, 400);
    const o = await call(off, {});
    assert.equal(o.status, 503);
    assert.match(o.json.error ?? "", /only against the QNX target/);
  });
});
