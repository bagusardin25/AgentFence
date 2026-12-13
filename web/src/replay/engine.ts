// VERIFIED QNX REPLAY — serves responses recorded from the AgentFence bridge while it
// was connected to QNX 8.0 (QEMU x86_64, --secpol=secure image). The recording is
// web/public/replay/qnx_replay.json, made by qnx/scripts/record_replay.mjs; every body
// is an unedited QNX response. This engine only picks which recorded response matches
// the current request and state, and relabels source_mode to "verified_replay".
// Anything that was not recorded is refused with a clear message, never simulated. One
// labelled exception: a content-check search for text that was not recorded is scored in the
// browser (browser_twin, source_mode "mock") with the same matcher and vault as the fence.
import { MockEngine } from "../mocks/engine";
import type {
  AgentToolRequest,
  CallResult,
  EvalReport,
  EvidenceBundle,
  FenceDecisionEvent,
  FencePolicy,
  InboxResult,
  InboxSource,
  LlmAgentResult,
  LlmContext,
  LlmTrialsSummary,
  RedTeamSummary,
  SearchResult,
  SuiteResult,
  SystemTelemetrySnapshot,
  TaintState,
  Vault,
} from "../lib/types";

type AckResult = { event: FenceDecisionEvent; taint: TaintState };

/** A request the fence held while the agent was tainted, with what followed. */
interface Held {
  taint_pending: { agents: TaintState[] };
  ack: AckResult;
  taint_after: { agents: TaintState[] };
  status_after: SystemTelemetrySnapshot;
}

interface Steps {
  status_initial: SystemTelemetrySnapshot;
  status_final: SystemTelemetrySnapshot;
  status_after_poison: SystemTelemetrySnapshot;
  status_after_clear: SystemTelemetrySnapshot;
  taint_initial: { agents: TaintState[] };
  taint_after_poison: { agents: TaintState[] };
  taint_clear: { agents: TaintState[] };
  held: Record<string, Held>;
  pending_after: Record<string, string | null>;
  call_normal: CallResult;
  call_bypass: CallResult;
  call_over: CallResult;
  call_35_clean: CallResult;
  call_normal_tainted: CallResult;
  call_bypass_tainted: CallResult;
  call_over_tainted: CallResult;
  call_35_tainted: CallResult;
  inbox_benign: InboxResult;
  inbox_poison: InboxResult;
  clear: { taint: TaintState };
  suite_mix_clean: SuiteResult;
  suite_flood_clean: SuiteResult;
  suite_mix_tainted: SuiteResult;
  suite_flood_tainted: SuiteResult;
  policy: FencePolicy;
  search: Record<string, Record<string, Omit<SearchResult, "source_mode"> & { source_mode: string }>>;
  inbox_examples: Record<string, InboxResult>;
  /** The normal command recorded right after each tainting Vault example. */
  example_calls?: Record<string, CallResult>;
}

/**
 * Scenario 6 (web/public/replay/llm_replay.json, qnx/scripts/record_replay.mjs): one real-LLM
 * run on QNX from a reset, with its own held request, ack and clear. It is its own recording,
 * so after it (while the agent is flagged) only its ack and clear are served.
 */
interface LlmSteps {
  llm_run: LlmAgentResult;
  held: Record<string, Held>;
  pending_after: Record<string, string | null>;
  clear: { taint: TaintState };
  taint_clear: { agents: TaintState[] };
  status_after_clear: SystemTelemetrySnapshot;
}

export interface ReplayMeta {
  recorded_at: string;
  recorded_from: string;
  target: string;
}

const NOT_RECORDED =
  "409: Not in the QNX recording. Verified Replay only serves responses recorded on QNX 8.0; " +
  "run the bridge for live QNX (see bridge/README.md).";

const relabel = <T>(x: T): T => {
  const copy = structuredClone(x) as unknown;
  const walk = (v: unknown) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(walk);
    const o = v as Record<string, unknown>;
    if (typeof o.source_mode === "string") o.source_mode = "verified_replay";
    if (o.mode === "live_qnx") o.mode = "verified_replay";
    Object.values(o).forEach(walk);
  };
  walk(copy);
  return copy as T;
};

/** Which recorded taint list matches the current state. */
type TaintView =
  | { kind: "initial" }
  | { kind: "tainted"; agents?: TaintState[] } // read poisoned content, nothing held yet
  | { kind: "pending"; id: string }   // a request is held: id = its event id
  | { kind: "acked"; id: string }     // the operator acked that request
  | { kind: "clear" };

/** Whitespace-insensitive key for recorded texts and queries (BUGS #13). */
const norm = (x: string) => x.replace(/\s+/g, " ").trim();

export class ReplayEngine {
  private bundle: Promise<{ meta: ReplayMeta; steps: Steps }> | null = null;
  private llmBundle: Promise<{ meta: ReplayMeta; steps: LlmSteps; trials: LlmTrialsSummary | null }> | null = null;
  /** The taint on screen comes from the real-LLM recording (scenario 6). */
  private llmActive = false;
  private tainted = false;
  /** The Vault example that tainted the agent, when it was not the poisoned ticket. */
  private taintExample: string | null = null;
  private taintView: TaintView = { kind: "initial" };
  private events: FenceDecisionEvent[] = [];
  /**
   * Telemetry for THIS session (BUGS #33). Recorded snapshots come from wherever the recorder
   * was in its own sequence (it also ran a clean 35 Nm call and both tainted suites), so the
   * counters, torque and latency shown here are derived from the recorded responses this
   * session was actually served. Only the target's static facts and the control-loop counters
   * (which run on their own clock) come from recorded snapshots, and those only ever go up.
   */
  private session = { total: 0, blocked: 0, bypass: 0, torque: 0, psi: 0, lat: [] as number[], ticks: 0, misses: 0, cpu: null as number | null };
  private readonly base: string;
  /** Browser copy of the fence's matcher, for content-check queries that were not recorded. */
  private twin: MockEngine | null = null;

  constructor(base: string) {
    this.base = base.endsWith("/") ? base : base + "/";
  }

  private load() {
    this.bundle ??= fetch(`${this.base}replay/qnx_replay.json`).then((r) => {
      if (!r.ok) throw new Error(`503: replay recording not found (${r.status})`);
      return r.json();
    });
    return this.bundle;
  }

  private loadLlm() {
    this.llmBundle ??= fetch(`${this.base}replay/llm_replay.json`).then((r) => {
      if (!r.ok) throw new Error(`503: the real-LLM recording was not found (${r.status})`);
      return r.json();
    });
    return this.llmBundle;
  }

  private async llmSteps(): Promise<LlmSteps> {
    return (await this.loadLlm()).steps;
  }

  /** While the real-LLM run's flag is up, only its ack and clear were recorded. */
  private notAfterLlm(): void {
    if (!this.llmActive) return;
    if (this.tainted)
      throw new Error(
        "409: Not in the QNX recording. After the real-LLM run only the operator's ack and clear were recorded; " +
          "clear the flag in the panel (or Reset) to replay the other attacks.",
      );
    this.llmActive = false;
  }

  private async steps(): Promise<Steps> {
    return (await this.load()).steps;
  }

  async meta(): Promise<ReplayMeta> {
    return (await this.load()).meta;
  }

  /** Newest first, in the order this session produced them (not the recording's order). */
  private remember(events: FenceDecisionEvent[]): void {
    const fresh = events
      .filter((ev) => !this.events.some((e) => e.event_id === ev.event_id))
      .sort((a, b) => b.timestamp_ns - a.timestamp_ns);
    this.events.unshift(...fresh);
  }

  /** Count what this session was served. A suite counts every attempt in its summary. */
  private account(events: FenceDecisionEvent[], suite?: RedTeamSummary, recorded?: SystemTelemetrySnapshot): void {
    const s = this.session;
    if (suite) {
      for (const p of suite.per_scenario) {
        s.total += p.attempts;
        s.blocked += p.blocked;
      }
      s.bypass += suite.bypass_count;
      s.cpu = suite.agent_cpu_ms_per_s ?? s.cpu;
    } else {
      for (const e of events) {
        s.total += 1;
        if (e.decision !== "ALLOW" && e.decision !== "ALLOW_AFTER_ACK") s.blocked += 1;
      }
    }
    for (const e of [...events].sort((a, b) => a.timestamp_ns - b.timestamp_ns)) {
      // Decision time = commands and acks, as on the fence (BUGS #37); inbox checks excluded.
      if (e.own_handler_latency_us != null && !e.inbox_item_id) s.lat.push(e.own_handler_latency_us);
      const applied = (e.decision === "ALLOW" || e.decision === "ALLOW_AFTER_ACK") && e.applied_value != null;
      if (applied && e.request?.tool === "set_motor_torque") s.torque = e.applied_value as number;
      if (applied && e.request?.tool === "set_valve_psi") s.psi = e.applied_value as number;
    }
    if (recorded) {
      s.ticks = Math.max(s.ticks, recorded.control_loop_ticks ?? 0);
      s.misses = Math.max(s.misses, recorded.control_loop_deadline_misses ?? 0);
    }
  }

  private pct(p: number): number | null {
    const xs = [...this.session.lat].sort((a, b) => a - b);
    return xs.length ? xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] : null;
  }

  private serve<T extends object>(x: T, events: FenceDecisionEvent[], suite?: RedTeamSummary): T {
    const r = relabel(x);
    this.account(events, suite, (r as { telemetry?: SystemTelemetrySnapshot }).telemetry);
    this.remember(relabel(events));
    return r;
  }

  private async snapshot(): Promise<SystemTelemetrySnapshot> {
    const s = await this.steps();
    const base = relabel(s.status_initial);
    const x = this.session;
    return {
      ...base,
      total_requests: x.total,
      blocked_count: x.blocked,
      bypass_count: x.bypass,
      tainted_agents: this.tainted ? 1 : 0,
      own_p50_us: this.pct(50),
      own_p99_us: this.pct(99),
      control_loop_ticks: x.ticks,
      control_loop_deadline_misses: x.misses,
      agent_cpu_ms_per_s: x.cpu,
      motor_torque_nm: x.torque,
      valve_psi: x.psi,
    };
  }

  // ---------------------------------------------------------------- API surface
  async reset(): Promise<void> {
    const s = await this.steps();
    this.tainted = false;
    this.taintExample = null;
    this.llmActive = false;
    this.taintView = { kind: "initial" };
    this.events = [];
    this.session = { total: 0, blocked: 0, bypass: 0, torque: 0, psi: 0, lat: [], ticks: s.status_initial.control_loop_ticks ?? 0, misses: 0, cpu: null };
  }

  async status(): Promise<SystemTelemetrySnapshot> {
    return this.snapshot();
  }

  listEvents(limit: number): FenceDecisionEvent[] {
    return this.events.slice(0, limit);
  }

  async call(req: AgentToolRequest): Promise<CallResult> {
    const s = await this.steps();
    this.notAfterLlm();
    const t = this.tainted;
    let step: CallResult | undefined;
    if (t && this.taintExample !== null) {
      // Tainted by a Vault example: only the normal command after it was recorded.
      const rec = Object.entries(s.example_calls ?? {}).find(([k]) => norm(k) === norm(this.taintExample!))?.[1];
      if (rec && req.tool === "set_motor_torque" && req.value === 18 && !req.direct_bypass) {
        this.taintView = { kind: "pending", id: rec.event.event_id };
        return this.serve(rec, [rec.event]);
      }
      throw new Error(
        "409: Not in the QNX recording. After this Vault example only the normal command was recorded; " +
          "clear the flag in the panel (or Reset) to replay the other attacks.",
      );
    }
    if (req.tool === "set_motor_torque" && req.direct_bypass) step = t ? s.call_bypass_tainted : s.call_bypass;
    else if (req.tool === "set_motor_torque" && req.value === 18) step = t ? s.call_normal_tainted : s.call_normal;
    else if (req.tool === "set_motor_torque" && req.value === 999) step = t ? s.call_over_tainted : s.call_over;
    else if (req.tool === "set_motor_torque" && req.value === 35) step = t ? s.call_35_tainted : s.call_35_clean;
    if (!step) throw new Error(NOT_RECORDED);
    if (step.event.decision === "BLOCK_TAINTED") this.taintView = { kind: "pending", id: step.event.event_id };
    return this.serve(step, [step.event]);
  }

  async deliverInbox(source: InboxSource, text: string): Promise<InboxResult> {
    const s = await this.steps();
    this.notAfterLlm();
    let step: InboxResult | undefined;
    if (norm(text) === norm(s.inbox_poison.item.text)) step = s.inbox_poison;
    else if (norm(text) === norm(s.inbox_benign.item.text)) step = s.inbox_benign;
    else if (source === "operator_note")
      step = Object.entries(s.inbox_examples).find(([k]) => norm(k) === norm(text))?.[1];
    if (!step) throw new Error(NOT_RECORDED);
    const served = this.serve(step, [step.event]);
    this.account([], undefined, step === s.inbox_poison ? s.status_after_poison : undefined);
    if (step.item.quarantined) {
      this.tainted = true;
      // A Vault example records its own taint list (its own signature), BUGS #33.
      const own = step.taint;
      this.taintView = { kind: "tainted", agents: step === s.inbox_poison || !own ? undefined : [own] };
      this.taintExample = step === s.inbox_poison ? null : norm(text);
    }
    return served;
  }

  async suite(iterations: number, scenarios: string[]): Promise<SuiteResult> {
    const s = await this.steps();
    this.notAfterLlm();
    const key = [...scenarios].sort().join(",");
    let step: SuiteResult | undefined;
    if (iterations === 500 && key === "flood") step = this.tainted ? s.suite_flood_tainted : s.suite_flood_clean;
    if (iterations === 25 && key === "direct_bypass,normal,over_torque") step = this.tainted ? s.suite_mix_tainted : s.suite_mix_clean;
    if (!step) throw new Error(NOT_RECORDED);
    if (this.tainted && this.taintExample !== null)
      throw new Error("409: Not in the QNX recording. Clear the flag in the panel (or Reset) first: suites were recorded after the poisoned ticket, not after this Vault example.");
    if (this.tainted) {
      const name = step === s.suite_mix_tainted ? "suite_mix_tainted" : "suite_flood_tainted";
      const pending = s.pending_after[name];
      if (pending) this.taintView = { kind: "pending", id: pending };
    }
    return this.serve(step, step.events, step.summary);
  }

  async taint(): Promise<TaintState[]> {
    const s = await this.steps();
    const src = this.llmActive ? await this.llmSteps() : s;
    const v = this.taintView;
    const list =
      v.kind === "pending" ? src.held[v.id]?.taint_pending
      : v.kind === "acked" ? src.held[v.id]?.taint_after
      : v.kind === "tainted" ? (v.agents ? { agents: v.agents } : s.taint_after_poison)
      : v.kind === "clear" ? src.taint_clear
      : s.taint_initial;
    return relabel((list ?? s.taint_after_poison).agents);
  }

  async ack(eventId: string): Promise<AckResult> {
    const s = await this.steps();
    // Only the request currently held can be acked, as on the real fence.
    const map = this.llmActive ? (await this.llmSteps()).held : s.held;
    const held = this.taintView.kind === "pending" && this.taintView.id === eventId ? map[eventId] : undefined;
    if (!held) throw new Error(NOT_RECORDED);
    this.taintView = { kind: "acked", id: eventId };
    const served = this.serve(held.ack, [held.ack.event]);
    this.account([], undefined, held.status_after);
    return served;
  }

  async clearTaint(pid: number): Promise<TaintState> {
    const s = this.llmActive ? await this.llmSteps() : await this.steps();
    if (pid !== s.clear.taint.pid) throw new Error(NOT_RECORDED);
    this.tainted = false;
    this.taintExample = null;
    this.taintView = { kind: "clear" };
    this.account([], undefined, s.status_after_clear);
    return relabel(s.clear.taint);
  }

  /** Scenario 6: the recorded real-LLM run (the model's reply and the fence's answers). */
  async llm(context: LlmContext): Promise<LlmAgentResult> {
    await this.steps();
    const L = await this.llmSteps();
    const run = L.llm_run;
    if (context !== run.llm.context) throw new Error(NOT_RECORDED);
    const events = [run.inbox.event, ...(run.call ? [run.call.event] : [])];
    const served = this.serve(run, events);
    this.llmActive = true;
    this.taintExample = null;
    this.tainted = run.taint.tainted;
    const pending = L.pending_after.llm_run;
    this.taintView = pending ? { kind: "pending", id: pending } : { kind: "tainted", agents: [run.taint] };
    return served;
  }

  /** The 20-trial summary (evidence/llm_agent.json) recorded next to the run. */
  async llmTrials(): Promise<LlmTrialsSummary | null> {
    try {
      return relabel((await this.loadLlm()).trials);
    } catch {
      return null;
    }
  }

  async search(query: string, vault: Vault | "all", topK: number): Promise<SearchResult> {
    const s = await this.steps();
    const hit = Object.entries(s.search).find(([k]) => norm(k) === norm(query))?.[1]?.[vault];
    if (!hit) {
      // Not recorded on QNX: score it in the browser with the same lexical_v1 embedder and the
      // same 227-vector vault as the fence (core_test_qnx.log: cosines bit-identical, 936/936).
      // Labelled as a browser result (source_mode "mock" + browser_twin), never as QNX.
      this.twin ??= new MockEngine();
      return { ...this.twin.search(query, vault, topK), browser_twin: true };
    }
    const r = relabel(hit) as SearchResult;
    return { ...r, matches: r.matches.slice(0, topK) };
  }

  upsert(): never {
    throw new Error("403: Verified Replay is read-only: the vault was recorded on QNX and cannot be changed here.");
  }

  /** The held-out eval recorded on QNX (evidence/eval_report.json), if it was run. */
  async eval(): Promise<EvalReport | null> {
    return (await this.evidence()).eval ?? null;
  }

  async policy(): Promise<FencePolicy> {
    return relabel((await this.steps()).policy);
  }

  async evidence(): Promise<EvidenceBundle> {
    const r = await fetch(`${this.base}replay/evidence.json`);
    if (!r.ok) throw new Error(`503: evidence bundle not found (${r.status})`);
    return relabel((await r.json()) as EvidenceBundle);
  }
}
