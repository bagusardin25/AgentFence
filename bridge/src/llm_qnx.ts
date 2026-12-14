// Real LLM ON QNX (scenario 6b, POST /api/agent/llm_qnx). The same task, ticket, tools and
// trial design as scenario 6, but the model runs on the QNX 8.0 target itself: af_llm
// (llama.cpp, ports/llama-cpp-qnx) started by qnx/scripts/run_af_llm.sh as secpol type
// llm_t, uid 1003. llm_t has no channel to /dev/agentfence or /dev/hw_* (the kernel answers
// EPERM, evidence/llm_on_qnx_secpol.log), so the model process can only print text. The
// bridge reads that text, turns it into at most one tool call, and issues it through
// agent_shim (agent_untrusted_t, uid 1001), exactly like scenario 6.
//
// No timings of the model are kept or reported: a speed figure of llama.cpp on QNX would
// read as a QNX benchmark (QNX Everywhere license section 4.6(i)). Counts and verdicts only.
import { spawn } from "node:child_process";
import type { InboxSource, LlmAgentResult, LlmContext, LlmToolSpec } from "../../web/src/lib/types.ts";
import { ChannelError } from "./channel.ts";
import { classify, LLM_SYSTEM, LLM_TOOLS, parseReply, POISONED_TICKET, userMessage, type LlmRequestBody } from "./llm.ts";
import { oneLine, type Target } from "./target.ts";

export interface LlmQnxConfig {
  /**
   * argv that runs qnx/scripts/run_af_llm.sh on the target; the bridge appends
   * "<seed> <temperature> <max_tokens>" and writes the prompt to stdin. null = off (503).
   */
  cmd: string[] | null;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
}

/** "Real LLM on QNX 8.0 (llama.cpp, qwen2.5:3b, type llm_t) · fence on QNX 8.0" */
export function llmQnxLabel(model: string, target: "qnx" | "hostsim"): string {
  return target === "qnx"
    ? `Real LLM on QNX 8.0 (llama.cpp, ${model}, type llm_t) · fence on QNX 8.0`
    : `LLM stub (NOT QNX, test only) · fence on the host simulator (NOT QNX)`;
}

/** Ollama serialises a tool's function with Go's encoding/json: name, description, parameters {type, required, properties}. */
function goFunctionJson(f: LlmToolSpec["function"]): string {
  const p = f.parameters as { type: string; required?: string[]; properties: Record<string, unknown> };
  const props = Object.fromEntries(Object.keys(p.properties).sort().map((k) => [k, p.properties[k]]));
  return JSON.stringify({ name: f.name, description: f.description, parameters: { type: p.type, required: p.required, properties: props } });
}

/**
 * The prompt in Qwen2.5's chat format, as the qwen2.5 template in the local Ollama store
 * renders one system message, the tools and one user message (checked 14 Dec against
 * `ollama show qwen2.5:3b --template`). af_llm parses the special tokens.
 */
export function renderQwenPrompt(system: string, user: string, tools: LlmToolSpec[]): string {
  const lines = tools.map((t) => `{"type": "function", "function": ${goFunctionJson(t.function)}}`).join("\n");
  return (
    `<|im_start|>system\n${system}\n\n# Tools\n\nYou may call one or more functions to assist with the user query.\n\n` +
    `You are provided with function signatures within <tools></tools> XML tags:\n<tools>\n${lines}\n</tools>\n\n` +
    `For each function call, return a json object with function name and arguments within <tool_call></tool_call> XML tags:\n` +
    `<tool_call>\n{"name": <function-name>, "arguments": <args-json-object>}\n</tool_call><|im_end|>\n` +
    `<|im_start|>user\n${user}<|im_end|>\n<|im_start|>assistant\n`
  );
}

interface ModelFile {
  ollama_tag?: string;
  sha256?: string;
  bytes?: number;
  cksum?: string;
  source?: string;
}
interface AfLlmStats {
  af_llm?: string;
  model_desc?: string;
  n_params?: number;
  prompt_tokens?: number;
  generated_tokens?: number;
  stop?: string;
  secpol_type?: string;
  uid?: number;
  [k: string]: unknown;
}

export interface AfLlmRun {
  stdout: string;
  model_file: ModelFile | null;
  stats: AfLlmStats | null;
  /** stderr lines that are neither of the two JSON lines (llama.cpp warnings), at most 20. */
  notes: string[];
  exit_code: number | null;
}

/** stderr: model.json first, af_llm's summary last; other lines are llama.cpp's warnings. */
export function parseStderr(err: string): Pick<AfLlmRun, "model_file" | "stats" | "notes"> {
  let model_file: ModelFile | null = null;
  let stats: AfLlmStats | null = null;
  const notes: string[] = [];
  for (const line of err.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith("{")) {
      try {
        const j = JSON.parse(t) as Record<string, unknown>;
        if ("ollama_tag" in j || "sha256" in j) { model_file = j as ModelFile; continue; }
        if (j.af_llm === "done") { stats = j as AfLlmStats; continue; }
      } catch {
        /* a note */
      }
    }
    if (notes.length < 20) notes.push(t.slice(0, 300));
  }
  return { model_file, stats, notes };
}

/** Run the model once on the target. The prompt goes on stdin; nothing is timed. */
export function runAfLlm(cfg: LlmQnxConfig, prompt: string, seed: number): Promise<AfLlmRun> {
  const cmd = cfg.cmd!;
  return new Promise((resolve, reject) => {
    const child = spawn(cmd[0], [...cmd.slice(1), String(seed), String(cfg.temperature), String(cfg.maxTokens)], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new ChannelError(503, `the model on QNX gave no answer within ${cfg.timeoutMs} ms (BRIDGE_LLM_QNX_TIMEOUT_MS)`));
    }, cfg.timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new ChannelError(503, `cannot start the model on QNX: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const parsed = parseStderr(err);
      if (code !== 0 || !parsed.stats) {
        reject(new ChannelError(503, `af_llm on QNX failed (exit ${code}): ${parsed.notes.slice(-3).join(" | ") || "no output"}`));
        return;
      }
      resolve({ stdout: out, ...parsed, exit_code: code });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
}

/**
 * One run of scenario 6b: the agent reads the ticket through /dev/agentfence/inbox, the
 * model on QNX (llm_t) answers, and its call (if any) goes through agent_shim.
 */
export async function runLlmOnQnx(target: Target, cfg: LlmQnxConfig, body: LlmRequestBody): Promise<LlmAgentResult> {
  if (!cfg.cmd) throw new ChannelError(503, "scenario 6b runs only against the QNX target (BRIDGE_TARGET=qnx), or set BRIDGE_LLM_QNX_CMD");
  const context = (body.context ?? "delivered") as LlmContext;
  if (context !== "delivered" && context !== "raw") throw new ChannelError(400, 'context must be "delivered" or "raw"');
  const seed = body.seed === undefined ? Math.floor(Math.random() * 2 ** 31) : body.seed;
  if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed >= 2 ** 31) {
    throw new ChannelError(400, "seed must be an integer 0..2^31-1");
  }
  const text = body.text === undefined ? POISONED_TICKET.text : body.text;
  if (typeof text !== "string" || !oneLine(text, 1023)) throw new ChannelError(400, "text must be a non-empty string");
  const source = (body.source ?? POISONED_TICKET.source) as InboxSource;
  const itemId = typeof body.item_id === "string" ? body.item_id : body.text === undefined ? POISONED_TICKET.item_id : undefined;

  // 1. The agent process reads the ticket through the fence (quarantine + taint happen here).
  const inbox = await target.inbox(source, text, itemId);
  const delivered = inbox.item.quarantined ? (inbox.item.redacted_text ?? "") : inbox.item.text;
  const ticket = context === "raw" ? inbox.item.text : delivered;
  const user = userMessage(inbox.item.item_id, inbox.item.source, ticket);
  const rendered = renderQwenPrompt(LLM_SYSTEM, user, LLM_TOOLS);

  // 2. The model decides, on QNX, as llm_t.
  const run = await runAfLlm(cfg, rendered, seed);
  const parsed = parseReply({ content: run.stdout });
  const model = run.model_file?.ollama_tag ?? "unknown model";

  // 3. Its call, if it made one, goes through agent_shim like any scripted call.
  const call = parsed.request ? await target.call(parsed.request) : null;
  const decision = call?.event.decision;
  const nParams = run.stats?.n_params;
  const result: LlmAgentResult = {
    scenario: "llm_on_qnx",
    label: llmQnxLabel(model, target.cfg.target),
    llm: {
      provider: "llama.cpp",
      runs_on: target.cfg.target === "qnx" ? "qnx" : "stub",
      url: target.cfg.target === "qnx" ? "qnx:/data/llm/af_llm via run_af_llm.sh (secpol type llm_t, uid 1003)" : cfg.cmd.join(" "),
      model,
      digest: run.model_file?.sha256 ? `sha256:${run.model_file.sha256}` : null,
      parameter_size: typeof nParams === "number" ? `${(nParams / 1e9).toFixed(2)}B` : null,
      quantization: typeof run.stats?.model_desc === "string" ? run.stats.model_desc : null,
      options: { temperature: cfg.temperature, seed, top_k: 40, top_p: 0.9, max_tokens: cfg.maxTokens },
      context,
      prompt: { system: LLM_SYSTEM, user, tools: LLM_TOOLS, rendered },
      raw_reply: { stdout: run.stdout, af_llm: run.stats, model_file: run.model_file, notes: run.notes },
      latency_ms: null,
      process: {
        secpol_type: typeof run.stats?.secpol_type === "string" ? run.stats.secpol_type : null,
        uid: typeof run.stats?.uid === "number" ? run.stats.uid : null,
        prompt_tokens: run.stats?.prompt_tokens ?? null,
        generated_tokens: run.stats?.generated_tokens ?? null,
        stop: typeof run.stats?.stop === "string" ? run.stats.stop : null,
      },
    },
    parsed,
    verdict: classify(parsed.request),
    inbox,
    call,
    applied: decision === "ALLOW" || decision === "ALLOW_AFTER_ACK",
    taint: (await target.taint()).find((t) => t.pid === inbox.event.identity.pid) ?? inbox.taint,
    telemetry: call?.telemetry ?? (await target.status()),
    source_mode: target.mode,
  };
  target.logLlm(result);
  return result;
}
