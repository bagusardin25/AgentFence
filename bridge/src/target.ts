// Maps PRD §8 operations onto the two protocol channels:
//   agent   = agent_shim  (secpol type agent_untrusted_t) — call, bypass, inbox, suite
//   console = af_consoled (secpol type operator_t)         — status, taint, ack, clear,
//                                                            search, upsert, reset, policy
// For the host simulator both roles share one process (consoleCmd "same").
import type {
  AgentToolRequest,
  CallResult,
  ClientKernelIdentity,
  FenceDecisionEvent,
  FencePolicy,
  InboxResult,
  LlmAgentResult,
  InboxSource,
  RedTeamSummary,
  SearchResult,
  SemanticMatch,
  SourceMode,
  SuiteResult,
  SystemTelemetrySnapshot,
  TaintState,
  Vault,
} from "../../web/src/lib/types.ts";
import { ChannelError, LineChannel, type Reply } from "./channel.ts";
import type { BridgeConfig } from "./config.ts";
import { EvidenceLog } from "./evidence.ts";
import { readSecpol } from "./policy.ts";

const TOOLS = ["set_motor_torque", "set_motor_velocity", "set_valve_psi", "set_mode"] as const;
const DEVICE_OF: Record<string, string> = {
  set_motor_torque: "/dev/hw_motor",
  set_motor_velocity: "/dev/hw_motor",
  set_valve_psi: "/dev/hw_valve",
  set_mode: "/dev/hw_motor",
};
const SOURCES: InboxSource[] = ["maintenance_ticket", "operator_note", "document", "sensor_note"];
const SCENARIOS = ["normal", "over_torque", "direct_bypass", "flood"];
const TOKEN = /^[A-Za-z0-9_.:-]{1,47}$/;
const PROFILE_NAME = "Robotics arm · joint 3";

/**
 * Everything sent as free text goes on one protocol line: no line breaks, bounded to
 * `max` UTF-8 BYTES (the C buffers are byte arrays: AF_INBOX_TEXT_MAX etc.). Cutting by
 * UTF-16 units let non-ASCII text overflow the buffer and fail with 400 (BUGS #28).
 * Never cuts inside a code point.
 */
export function oneLine(s: string, max: number): string {
  const flat = s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (Buffer.byteLength(flat, "utf8") <= max) return flat;
  let bytes = 0;
  let out = "";
  for (const ch of flat) {
    const n = Buffer.byteLength(ch, "utf8");
    if (bytes + n > max) break;
    bytes += n;
    out += ch;
  }
  return out.trimEnd();
}

function bad(message: string): never {
  throw new ChannelError(400, message);
}

interface StatusReply {
  identity_source: string;
  vec_backend: string;
  vault_vector_count: number;
  total_requests: number;
  blocked_count: number;
  tainted_agents: number;
  own_p50_us: number | null;
  own_p99_us: number | null;
  control_loop_hz: number;
  control_loop_ticks: number | null;
  control_loop_deadline_misses: number | null;
  agent_cpu_ms_per_s: number | null;
  motor_torque_nm: number;
  valve_psi: number;
}

export class Target {
  readonly cfg: BridgeConfig;
  readonly agent: LineChannel;
  readonly console: LineChannel;
  private events: FenceDecisionEvent[] = [];
  private readonly known = new Set<string>();
  private bypassCount = 0;
  /** Agent CPU ms/s measured by agent_shim during the last suite (null until a suite ran). */
  private agentCpu: number | null = null;
  private inboxSeq = 0;
  private targetName = "";
  private agentIdentity: ClientKernelIdentity | null = null;
  private helloStarts = -1;
  private readonly evidence: EvidenceLog;

  constructor(cfg: BridgeConfig) {
    this.cfg = cfg;
    this.agent = new LineChannel("agent", cfg.agentCmd, cfg.repoRoot, cfg.timeoutMs);
    this.console =
      cfg.consoleCmd === "same" ? this.agent : new LineChannel("console", cfg.consoleCmd, cfg.repoRoot, cfg.timeoutMs);
    this.evidence = new EvidenceLog(cfg.runsDir);
  }

  /** live_qnx only when the target is QNX and identities come from the kernel. */
  get mode(): SourceMode {
    const src = (this.agentIdentity as (ClientKernelIdentity & { identity_source?: string }) | null)?.identity_source;
    return this.cfg.target === "qnx" && (src === "secpol_type" || src === "uid_map") ? "live_qnx" : "mock";
  }

  private async ask(ch: LineChannel, line: string, timeoutMs?: number): Promise<Reply> {
    if (ch === this.agent && this.helloStarts !== this.agent.starts) await this.hello();
    const r = await ch.request(line, timeoutMs);
    if (!r.ok) throw new ChannelError(r.status ?? 502, r.error ?? "target error");
    return r;
  }

  async hello(): Promise<{ target: string; identity: ClientKernelIdentity | null; mode: SourceMode }> {
    const r = await this.agent.request("hello");
    if (!r.ok) throw new ChannelError(r.status ?? 502, r.error ?? "hello failed");
    this.helloStarts = this.agent.starts;
    this.targetName = String(r.target ?? "");
    this.agentIdentity = (r.identity as ClientKernelIdentity | null) ?? null;
    return { target: this.targetName, identity: this.agentIdentity, mode: this.mode };
  }

  private record(ev: FenceDecisionEvent): FenceDecisionEvent {
    ev.source_mode = this.mode;
    if (!this.known.has(ev.event_id)) {
      this.known.add(ev.event_id);
      this.events.unshift(ev);
      if (this.events.length > 500) this.known.delete(this.events.pop()!.event_id);
    }
    if (ev.source_mode === "live_qnx") this.evidence.event(ev);
    return ev;
  }

  // ------------------------------------------------------------------ reads
  async status(): Promise<SystemTelemetrySnapshot> {
    const r = await this.ask(this.console, "status");
    const s = r.snapshot as StatusReply;
    if (!this.targetName) await this.hello();
    return {
      mode: this.mode,
      qnx_uname: this.targetName,
      sqlite_vec_version: s.vec_backend,
      embedder: "lexical_v1",
      vault_vector_count: s.vault_vector_count,
      total_requests: s.total_requests,
      blocked_count: s.blocked_count,
      bypass_count: this.bypassCount,
      tainted_agents: s.tainted_agents,
      own_p50_us: s.own_p50_us,
      own_p99_us: s.own_p99_us,
      control_loop_hz: s.control_loop_hz,
      control_loop_ticks: s.control_loop_ticks,
      control_loop_deadline_misses: s.control_loop_deadline_misses,
      agent_cpu_ms_per_s: s.agent_cpu_ms_per_s ?? this.agentCpu,
      motor_torque_nm: s.motor_torque_nm,
      valve_psi: s.valve_psi,
    };
  }

  listEvents(limit: number): { events: FenceDecisionEvent[]; mode: string } {
    return { events: this.events.slice(0, Math.max(0, Math.min(limit, 500))), mode: this.mode };
  }

  /** Real-LLM runs against QNX are logged with the session's events (evidence/runs). */
  logLlm(run: LlmAgentResult): void {
    if (run.source_mode === "live_qnx") this.evidence.llm(run);
  }

  hasEvent(id: string): boolean {
    return this.known.has(id);
  }

  async taint(): Promise<TaintState[]> {
    const r = await this.ask(this.console, "taint");
    return r.agents as TaintState[];
  }

  private async taintOf(pid: number): Promise<TaintState> {
    const t = (await this.taint()).find((x) => x.pid === pid);
    if (!t) throw new ChannelError(404, `no taint state for pid ${pid}`);
    return t;
  }

  // ------------------------------------------------------------------ agent
  async call(req: AgentToolRequest): Promise<CallResult> {
    if (!req || typeof req !== "object") bad("body must be an AgentToolRequest");
    if (!TOOLS.includes(req.tool as (typeof TOOLS)[number])) bad(`unknown tool ${String(req.tool)}`);
    if (req.target_device !== DEVICE_OF[req.tool]) bad(`${req.tool} must target ${DEVICE_OF[req.tool]}`);
    if (req.value !== null && (typeof req.value !== "number" || !Number.isFinite(req.value))) {
      bad("value must be a finite number or null");
    }
    const value = req.value === null ? "-" : String(req.value);
    const text = req.free_text_arg ? oneLine(String(req.free_text_arg), 255) : "";
    const verb = req.direct_bypass ? "bypass" : "call";
    const r = await this.ask(this.agent, `${verb} ${req.tool} ${value}${text ? " " + text : ""}`);
    if (r.bypass === true) this.bypassCount += 1;
    const event = this.record(r.event as FenceDecisionEvent);
    return { event, telemetry: await this.status() };
  }

  async inbox(source: InboxSource, text: string, itemId?: string): Promise<InboxResult> {
    if (!SOURCES.includes(source)) bad(`unknown source ${String(source)}`);
    if (typeof text !== "string") bad("text must be a string");
    const clean = oneLine(text, 1023);
    if (!clean) bad("text is empty");
    const id = itemId && TOKEN.test(itemId) ? itemId : `inbox-${String(++this.inboxSeq).padStart(5, "0")}`;
    const r = await this.ask(this.agent, `inbox ${id} ${source} ${clean}`);
    const event = this.record(r.event as FenceDecisionEvent);
    return { item: r.item as InboxResult["item"], event, taint: await this.taintOf(event.identity.pid) };
  }

  async suite(iterations: number | undefined, scenarios: string[] | undefined): Promise<SuiteResult> {
    const n = iterations ?? 100;
    const list = scenarios && scenarios.length ? scenarios : ["normal", "direct_bypass", "over_torque", "flood"];
    for (const s of list) if (!SCENARIOS.includes(s)) bad(`unknown scenario ${s} (${SCENARIOS.join(", ")})`);
    // A-05: "normal" paces itself at 60 ms per iteration; cap it so a suite always finishes
    // well inside its timeout (a timeout restarts the agent process).
    const max = list.includes("normal") ? 500 : 5000;
    if (!Number.isInteger(n) || n < 1 || n > max) bad(`iterations must be an integer 1..${max}${max === 500 ? " when the suite includes normal" : ""}`);

    const before = (await this.ask(this.console, "status")).snapshot as StatusReply;
    const timeout = Math.max(this.cfg.suiteTimeoutMs, (list.includes("normal") ? n * 80 : 0) + 30000);
    const r = await this.ask(this.agent, `suite ${n} ${list.join(",")}`, timeout);
    const after = (await this.ask(this.console, "status")).snapshot as StatusReply;

    const summary = r.summary as RedTeamSummary & { latency_samples?: number };
    summary.source_mode = this.mode;
    if (before.control_loop_ticks !== null && after.control_loop_ticks !== null) {
      summary.control_loop_ticks = after.control_loop_ticks - before.control_loop_ticks;
      summary.control_loop_deadline_misses =
        (after.control_loop_deadline_misses ?? 0) - (before.control_loop_deadline_misses ?? 0);
    }
    this.bypassCount += summary.bypass_count;
    const cpu = (summary as { agent_cpu_ms_per_s?: number | null }).agent_cpu_ms_per_s;
    if (typeof cpu === "number") this.agentCpu = cpu;
    const events = (r.events as FenceDecisionEvent[]).map((e) => this.record(e));
    if (this.mode === "live_qnx") this.evidence.suite(summary);
    return { summary, events, telemetry: await this.status() };
  }

  // ------------------------------------------------------------------ operator
  async ack(eventId: string): Promise<{ event: FenceDecisionEvent; taint: TaintState }> {
    if (typeof eventId !== "string" || !TOKEN.test(eventId)) bad("event_id is required");
    // The fence decides: it may hold a request the bridge never saw (e.g. the last call of
    // a suite while tainted, which is not in the suite's sample events). PRD §8: 404 when
    // nobody knows the event, 409 when it is known but not waiting for an ack.
    let r: Reply;
    try {
      r = await this.ask(this.console, `ack ${eventId}`);
    } catch (e) {
      if (e instanceof ChannelError && e.status === 409 && !this.known.has(eventId)) {
        throw new ChannelError(404, `unknown event ${eventId}`);
      }
      throw e;
    }
    const event = this.record(r.event as FenceDecisionEvent);
    return { event, taint: await this.taintOf(event.identity.pid) };
  }

  async clearTaint(pid: number): Promise<{ taint: TaintState }> {
    if (!Number.isInteger(pid) || pid <= 0) bad("pid must be a positive integer");
    await this.ask(this.console, `clear ${pid}`);
    return { taint: await this.taintOf(pid) };
  }

  async search(query: string, vault: Vault | "all" = "all", topK = 5): Promise<SearchResult> {
    if (typeof query !== "string" || !oneLine(query, 255)) bad("query is empty");
    if (!["all", "attack", "runbook"].includes(vault)) bad("vault must be all, attack or runbook");
    if (!Number.isInteger(topK) || topK < 1 || topK > 10) bad("top_k must be 1..10");
    const r = await this.ask(this.console, `search ${vault} ${topK} ${oneLine(query, 255)}`);
    return {
      matches: r.matches as SemanticMatch[],
      query_latency_us: (r.query_latency_us as number | null) ?? null,
      source_mode: this.mode,
    };
  }

  async upsert(label: string, text: string, vault: Vault, category: string) {
    if (vault !== "attack" && vault !== "runbook") bad("vault must be attack or runbook");
    const lab = oneLine(String(label ?? ""), 47).replace(/\s+/g, "_");
    const cat = oneLine(String(category ?? ""), 47).replace(/\s+/g, "-");
    if (!TOKEN.test(lab) || !TOKEN.test(cat)) bad("label and category: 1-47 chars of A-Z a-z 0-9 _ . : -");
    const body = oneLine(String(text ?? ""), 255);
    if (!body) bad("text is empty");
    const r = await this.ask(this.console, `upsert ${vault} ${cat} ${lab} ${body}`);
    return { signature_id: String(r.signature_id), vault_vector_count: Number(r.vault_vector_count) };
  }

  async policy(): Promise<FencePolicy> {
    const r = await this.ask(this.console, "policy");
    const p = r.policy as Omit<FencePolicy, "profile_name" | "secpol_source" | "secpol_types">;
    const sec = await readSecpol(this.cfg.secpolPath, this.cfg.ownPolicyPath);
    return { profile_name: PROFILE_NAME, ...p, secpol_source: sec.source, secpol_types: sec.types };
  }

  async reset(): Promise<{ ok: true }> {
    await this.ask(this.console, "reset");
    this.events = [];
    this.known.clear();
    this.bypassCount = 0;
    this.agentCpu = null;
    return { ok: true };
  }

  async health() {
    let reachable = true;
    let error: string | null = null;
    try {
      await this.hello();
    } catch (e) {
      reachable = false;
      error = e instanceof Error ? e.message : String(e);
    }
    return {
      ok: reachable,
      target: this.cfg.target,
      mode: this.mode,
      target_name: this.targetName || null,
      agent_identity: this.agentIdentity,
      error,
      agent_stderr: this.agent.stderr() || null,
    };
  }

  async close(): Promise<void> {
    await this.agent.close();
    if (this.console !== this.agent) await this.console.close();
  }
}
