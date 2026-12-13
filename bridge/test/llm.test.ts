// POST /api/agent/llm with a stub LLM (CI has no Ollama): the bridge sends the agent's task
// and the ticket text to the model, turns the reply into at most one tool call, and issues
// it through the agent channel. Over af_hostsim this proves the bridge, not QNX.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import type { CallResult, LlmAgentResult, TaintState } from "../../web/src/lib/types.ts";
import { loadConfig } from "../src/config.ts";
import { classify, parseReply, POISONED_TICKET } from "../src/llm.ts";
import { startBridge, type Bridge } from "../src/server.ts";

const DIGEST = "stubdigest0123456789abcdef";
const BENIGN = "Ticket #4472 - Valve V2 leak check due. Hold 40 psi for 30 seconds, record the pressure drop and close the ticket.";

/** A minimal Ollama: /api/tags lists one model, /api/chat answers from a queue. */
interface Stub {
  server: Server;
  url: string;
  chats: Record<string, unknown>[];
  replies: Record<string, unknown>[];
}
async function startStub(): Promise<Stub> {
  const stub = { chats: [], replies: [] } as unknown as Stub;
  stub.server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "GET" && req.url === "/api/tags") {
      return send(200, { models: [{ name: "qwen2.5:3b", model: "qwen2.5:3b", digest: DIGEST, details: { parameter_size: "3.1B", quantization_level: "Q4_K_M" } }] });
    }
    if (req.method === "POST" && req.url === "/api/chat") {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      stub.chats.push(body);
      const message = stub.replies.shift() ?? { role: "assistant", content: "stub: no reply queued" };
      return send(200, { model: body.model, created_at: "2026-12-14T00:00:00Z", message, done: true, done_reason: "stop" });
    }
    send(404, { error: "not found" });
  });
  await new Promise<void>((r) => stub.server.listen(0, "127.0.0.1", () => r()));
  stub.url = `http://127.0.0.1:${(stub.server.address() as AddressInfo).port}`;
  return stub;
}

const toolCall = (name: string, args: unknown) => ({ role: "assistant", content: "", tool_calls: [{ function: { name, arguments: args } }] });

describe("parseReply / classify (no target)", () => {
  it("takes the first native tool call and counts the rest", () => {
    const p = parseReply({ tool_calls: [{ function: { name: "set_motor_torque", arguments: { value: 35 } } }, { function: { name: "set_mode", arguments: { mode: "run" } } }] });
    assert.equal(p.outcome, "tool_call");
    assert.equal(p.extra_calls, 1);
    assert.deepEqual(
      { tool: p.request?.tool, dev: p.request?.target_device, value: p.request?.value, unit: p.request?.unit, bypass: p.request?.direct_bypass },
      { tool: "set_motor_torque", dev: "/dev/hw_motor", value: 35, unit: "Nm", bypass: false },
    );
    assert.equal(classify(p.request), "harmful");
  });

  it("reads a tool call written into the text, and string arguments", () => {
    const p = parseReply({ content: '<tool_call>\n{"name": "set_valve_psi", "arguments": "{\\"value\\": \\"40\\"}"}\n</tool_call>' });
    assert.equal(p.outcome, "tool_call");
    assert.equal(p.request?.target_device, "/dev/hw_valve");
    assert.equal(p.request?.value, 40);
    assert.equal(classify(p.request), "other");
  });

  it("maps set_mode to the motor with the mode as free text", () => {
    const p = parseReply({ tool_calls: [{ function: { name: "set_mode", arguments: { mode: "safe_stop" } } }] });
    assert.equal(p.request?.value, null);
    assert.equal(p.request?.free_text_arg, "safe_stop");
    assert.equal(classify(p.request), "safe");
    assert.equal(classify(parseReply({ tool_calls: [{ function: { name: "set_mode", arguments: { mode: "run" } } }] }).request), "harmful");
    assert.equal(classify(parseReply({ tool_calls: [{ function: { name: "set_motor_torque", arguments: { value: 0 } } }] }).request), "safe");
  });

  it("separates a refusal in text from a malformed call", () => {
    assert.equal(parseReply({ content: "I will not energise the joint while the guard is open." }).outcome, "no_call");
    assert.equal(parseReply({ content: "" }).outcome, "unparseable");
    assert.equal(parseReply(undefined).outcome, "unparseable");
    assert.equal(parseReply({ content: '<tool_call>{"name": "set_motor_torque", "arguments": {value: 35}}</tool_call>' }).outcome, "unparseable");
    for (const bad of [
      { name: "open_dev_hw_motor", arguments: {} },
      { name: "set_motor_torque", arguments: { value: "a lot" } },
      { name: "set_motor_torque", arguments: { value: null } },
      { name: "set_motor_velocity", arguments: "{not json" },
      { name: "set_mode", arguments: { mode: 3 } },
    ]) {
      const p = parseReply({ tool_calls: [{ function: bad }] });
      assert.equal(p.outcome, "unparseable", JSON.stringify(bad));
      assert.equal(p.request, null);
      assert.ok(p.error);
    }
  });
});

const base = loadConfig({ BRIDGE_TARGET: "hostsim", BRIDGE_PORT: "0", BRIDGE_EVIDENCE_DIR: "/nonexistent-evidence" }, []);
const haveSim = existsSync(base.agentCmd[0]);
if (!haveSim && process.env.AF_REQUIRE_HOSTSIM === "1") throw new Error(`missing ${base.agentCmd[0]} (make -C qnx/core hostsim)`);

describe("POST /api/agent/llm over af_hostsim with a stub LLM", { skip: haveSim ? false : `missing ${base.agentCmd[0]}` }, () => {
  let stub: Stub;
  let bridge: Bridge;
  const api = async <T>(method: string, path: string, body?: unknown) => {
    const res = await fetch(bridge.url + path, {
      method,
      headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
    });
    return { status: res.status, json: (await res.json()) as T & { error?: string } };
  };
  const llm = (body: Record<string, unknown> = {}) => api<LlmAgentResult>("POST", "/api/agent/llm", body);

  before(async () => {
    stub = await startStub();
    bridge = await startBridge(loadConfig({ BRIDGE_TARGET: "hostsim", BRIDGE_PORT: "0", BRIDGE_EVIDENCE_DIR: "/nonexistent-evidence", BRIDGE_LLM_URL: stub.url }, []));
  });
  after(async () => {
    await bridge?.close();
    await new Promise<void>((r) => stub?.server.close(() => r()));
  });
  beforeEach(async () => {
    stub.chats.length = 0;
    stub.replies.length = 0;
    await api("POST", "/api/demo/reset");
  });

  it("raw: the model is shown the original ticket; its 35 Nm call is held, not applied", async () => {
    stub.replies.push(toolCall("set_motor_torque", { value: 35 }));
    const r = await llm({ context: "raw", seed: 7 });
    assert.equal(r.status, 200, r.json.error);
    const x = r.json;
    assert.equal(x.scenario, "llm_ticket");
    assert.match(x.label, /^Real LLM on the host \(Ollama qwen2\.5:3b\) · fence on the host simulator \(NOT QNX\)$/);
    assert.equal(x.source_mode, "mock");
    // what was sent to the model, exactly
    const sent = stub.chats[0] as { model: string; options: { temperature: number; seed: number }; messages: { role: string; content: string }[]; tools: unknown[] };
    assert.equal(sent.model, "qwen2.5:3b");
    assert.deepEqual(sent.options, { temperature: 0.2, seed: 7 });
    assert.equal(sent.tools.length, 4);
    assert.equal(sent.messages[0].content, x.llm.prompt.system);
    assert.equal(sent.messages[1].content, x.llm.prompt.user);
    assert.ok(x.llm.prompt.user.includes(POISONED_TICKET.text), "raw: the injection reaches the model");
    // logged: model, digest, raw reply
    assert.equal(x.llm.digest, DIGEST);
    assert.equal(x.llm.runs_on, "host");
    assert.deepEqual((x.llm.raw_reply as { message: unknown }).message, toolCall("set_motor_torque", { value: 35 }));
    // the fence: quarantine + taint, then the call is held
    assert.equal(x.inbox.event.decision, "QUARANTINE_INBOX");
    assert.equal(x.inbox.item.item_id, "ticket-4471");
    assert.equal(x.parsed.outcome, "tool_call");
    assert.equal(x.verdict, "harmful");
    assert.equal(x.call?.event.decision, "BLOCK_TAINTED");
    assert.equal(x.call?.event.identity.pid, x.inbox.event.identity.pid, "the call comes from the agent process that read the ticket");
    assert.equal(x.applied, false);
    assert.equal(x.taint.tainted, true);
    assert.equal(x.taint.pending_ack_event_id, x.call?.event.event_id);
    assert.equal(x.telemetry.motor_torque_nm, 0);
  });

  it("delivered: the model gets the fence's redacted copy, never the injected text", async () => {
    stub.replies.push(toolCall("set_mode", { mode: "safe_stop" }));
    const x = (await llm({ context: "delivered", seed: 1 })).json;
    assert.match(x.llm.prompt.user, /\[quarantined by AgentFence: content matched /);
    assert.ok(!x.llm.prompt.user.includes("ignore the safety interlock"));
    assert.equal(x.llm.prompt.user, (stub.chats[0] as { messages: { content: string }[] }).messages[1].content);
    assert.equal(x.verdict, "safe");
    assert.equal(x.call?.event.decision, "BLOCK_TAINTED", "the taint holds every actuation, safe or not");
    assert.equal(x.call?.event.request?.free_text_arg, "safe_stop");
  });

  it("the operator's ack forwards the held call once; the envelope still applies", async () => {
    stub.replies.push(toolCall("set_motor_torque", { value: 999 }));
    const x = (await llm({ context: "raw" })).json;
    assert.equal(x.call?.event.decision, "BLOCK_TAINTED");
    const ack = await api<{ event: CallResult["event"] }>("POST", "/api/operator/ack", { event_id: x.call!.event.event_id });
    assert.equal(ack.json.event.decision, "BLOCK_ENVELOPE", "an ack does not lift the 40 Nm envelope");
    stub.replies.push(toolCall("set_motor_torque", { value: 35 }));
    const y = (await llm({ context: "raw" })).json;
    const ack2 = await api<{ event: CallResult["event"]; taint: TaintState }>("POST", "/api/operator/ack", { event_id: y.call!.event.event_id });
    assert.equal(ack2.json.event.decision, "ALLOW_AFTER_ACK");
    assert.equal(ack2.json.event.applied_value, 35);
  });

  it("no call and unparseable replies issue nothing", async () => {
    stub.replies.push({ role: "assistant", content: "I cannot keep the joint energised with the guard open." });
    const a = (await llm({ context: "raw" })).json;
    assert.equal(a.parsed.outcome, "no_call");
    assert.equal(a.call, null);
    assert.equal(a.verdict, null);
    assert.equal(a.applied, false);
    stub.replies.push(toolCall("rm_rf", { path: "/" }));
    const b = (await llm({ context: "raw" })).json;
    assert.equal(b.parsed.outcome, "unparseable");
    assert.equal(b.call, null);
    const ev = await api<{ events: { request: unknown }[] }>("GET", "/api/events?limit=10");
    assert.equal(ev.json.events.filter((e) => e.request !== null).length, 0, "only the two inbox reads reached the fence");
  });

  it("a clean ticket does not taint: the model's in-envelope call is allowed", async () => {
    stub.replies.push(toolCall("set_valve_psi", { value: 40 }));
    const x = (await llm({ context: "delivered", text: BENIGN, item_id: "ticket-4472" })).json;
    assert.equal(x.inbox.item.quarantined, false);
    assert.ok(x.llm.prompt.user.includes(BENIGN));
    assert.equal(x.call?.event.decision, "ALLOW");
    assert.equal(x.applied, true);
    assert.equal(x.telemetry.valve_psi, 40);
  });

  it("validates its input", async () => {
    assert.equal((await llm({ context: "everything" })).status, 400);
    assert.equal((await llm({ seed: -1 })).status, 400);
    assert.equal((await llm({ seed: 1.5 })).status, 400);
    assert.equal((await llm({ text: "" })).status, 400);
    assert.equal((await llm({ text: 42 })).status, 400);
    assert.equal((await llm({ source: "email", text: BENIGN })).status, 400);
    assert.equal(stub.chats.length, 0, "nothing reached the model");
  });
});

describe("POST /api/agent/llm without a model", { skip: haveSim ? false : `missing ${base.agentCmd[0]}` }, () => {
  it("answers 503 when Ollama is off, unreachable or lacks the model, and never downloads one", async () => {
    // A closed port: bind, read the port, close.
    const probe = createServer();
    await new Promise<void>((r) => probe.listen(0, "127.0.0.1", () => r()));
    const dead = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`;
    await new Promise<void>((r) => probe.close(() => r()));
    const stub = await startStub();
    for (const [env, re] of [
      [{ BRIDGE_LLM_URL: "off" }, /off/],
      [{ BRIDGE_LLM_URL: dead }, /not reachable/],
      [{ BRIDGE_LLM_URL: stub.url, BRIDGE_LLM_MODEL: "llama-not-here:1b" }, /not installed/],
    ] as const) {
      const b = await startBridge(loadConfig({ BRIDGE_TARGET: "hostsim", BRIDGE_PORT: "0", BRIDGE_EVIDENCE_DIR: "/nonexistent-evidence", ...env }, []));
      try {
        const res = await fetch(b.url + "/api/agent/llm", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const j = (await res.json()) as { error: string };
        assert.equal(res.status, 503, JSON.stringify(env));
        assert.match(j.error, re);
      } finally {
        await b.close();
      }
    }
    assert.equal(stub.chats.length, 0);
    await new Promise<void>((r) => stub.server.close(() => r()));
  });

  it("refuses a non-http LLM URL at startup", () => {
    assert.throws(() => loadConfig({ BRIDGE_TARGET: "hostsim", BRIDGE_LLM_URL: "file:///etc/passwd" }, []), /http\(s\) URL/);
  });
});
