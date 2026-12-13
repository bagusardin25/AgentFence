// MOCK engine — simulates the /dev/agentfence decision pipeline in the browser so the UI
// can be built before the QNX target exists. It implements the same rules as PRD §4
// (identity → taint/content → envelope/rate) but measures nothing: latency, deadline and
// eval fields stay null ("measured on QEMU"). Every event carries source_mode "mock".
import { cosine, embedLexical, lexicalWindows, tokenize } from "./embed";
import { ATTACK_SIGNATURES, DEFAULT_POLICY, RUNBOOKS, type VaultEntry } from "./fixtures";
import { TRAIN_SIGNATURES } from "./vault_train";
import type {
  AgentToolRequest,
  CallResult,
  ClientKernelIdentity,
  Decision,
  EvidenceBundle,
  FenceDecisionEvent,
  FencePolicy,
  InboxItem,
  InboxResult,
  InboxSource,
  Layer,
  RedTeamSummary,
  ScenarioTally,
  SearchResult,
  SemanticMatch,
  SuiteResult,
  SystemTelemetrySnapshot,
  TaintState,
  Vault,
} from "../lib/types";

const AGENT: ClientKernelIdentity = {
  pid: 40972, uid: 1001, gid: 1001, type_id: 17, type_name: "agent_untrusted_t",
  sched_policy: "SPORADIC", sched_priority: 10, verified_by_kernel: true,
};
const OPERATOR: ClientKernelIdentity = {
  pid: 40980, uid: 1002, gid: 1002, type_id: 18, type_name: "operator_t",
  sched_policy: "RR", sched_priority: 10, verified_by_kernel: true,
};

interface IndexedEntry extends VaultEntry { v: Float32Array }

const BURST = 10;

export class MockEngine {
  private policy: FencePolicy = structuredClone(DEFAULT_POLICY);
  private vault: IndexedEntry[] = [];
  private events: FenceDecisionEvent[] = [];
  private taint = new Map<number, TaintState>();
  private pending = new Map<string, AgentToolRequest>();
  private seq = 0;
  private totals = { total: 0, blocked: 0, bypass: 0 };
  private motorTorque = 0;
  private valvePsi = 0;
  private tokens = BURST;
  private lastRefill = 0;
  private clockNs = 1_734_060_000_000_000_000;

  constructor() {
    this.reset();
  }

  reset(): void {
    this.policy = structuredClone(DEFAULT_POLICY);
    // Same vault as the fence: hand-written signatures + the eval's train-split injections.
    this.vault = [...ATTACK_SIGNATURES, ...TRAIN_SIGNATURES, ...RUNBOOKS].map((e) => ({ ...e, v: embedLexical(e.text) }));
    this.events = [];
    this.taint.clear();
    this.pending.clear();
    this.totals = { total: 0, blocked: 0, bypass: 0 };
    this.motorTorque = 0;
    this.valvePsi = 0;
    this.tokens = BURST;
    this.lastRefill = 0;
    this.taint.set(AGENT.pid, this.cleanTaint());
  }

  // ---------- helpers ----------
  private now(stepMs = 7): number {
    this.clockNs += stepMs * 1_000_000;
    return this.clockNs;
  }

  private id(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${String(this.seq).padStart(5, "0")}`;
  }

  private cleanTaint(): TaintState {
    return {
      pid: AGENT.pid, type_name: AGENT.type_name, tainted: false, reason_signature_id: null,
      since_ns: null, cleared_by: null, pending_ack_event_id: null,
    };
  }

  private stamp(ns: number): string {
    const d = new Date(ns / 1_000_000);
    const mon = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
    const pad = (n: number, w = 2) => String(n).padStart(w, "0");
    return `${mon} ${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}`;
  }

  private emit(
    decision: Decision,
    layer: Layer,
    identity: ClientKernelIdentity,
    reason: string,
    extra: Partial<FenceDecisionEvent> = {},
  ): FenceDecisionEvent {
    const ts = this.now(0);
    const ev: FenceDecisionEvent = {
      event_id: this.id("ev"),
      timestamp_ns: ts,
      decision,
      layer_triggered: layer,
      identity,
      request: null,
      inbox_item_id: null,
      semantic_match: null,
      applied_value: null,
      errno_name: null,
      own_handler_latency_us: null,
      source_mode: "mock",
      reason,
      slog2_line: "",
      ...extra,
    };
    const who = decision === "BLOCK_SECPOL" ? `agent_shim.${identity.pid}` : "agentfence.4097";
    const req = ev.request;
    const detail = req
      ? req.direct_bypass
        ? `open="${req.target_device}"`
        : `tool=${req.tool}${req.value !== null ? ` value=${req.value}${req.unit ?? ""}` : ""}`
      : ev.inbox_item_id
        ? `inbox=${ev.inbox_item_id}`
        : "";
    const match = ev.semantic_match
      ? ` sig=${ev.semantic_match.label} cos=${ev.semantic_match.cosine_similarity.toFixed(3)}`
      : "";
    ev.slog2_line = `${this.stamp(ts)}  ${who}  af_audit  ${decision}  pid=${identity.pid} type=${identity.type_name} ${detail}${match}${ev.errno_name ? ` errno=${ev.errno_name}` : ""}`.trim();

    this.events.unshift(ev);
    if (this.events.length > 400) this.events.length = 400;
    this.totals.total += 1;
    if (decision !== "ALLOW" && decision !== "ALLOW_AFTER_ACK") this.totals.blocked += 1;
    return ev;
  }

  /** Content check: best attack match over the whole text and its token windows (BUGS #29). */
  private contentMatch(text: string): SemanticMatch | null {
    let best: SemanticMatch | null = null;
    for (const t of [text, ...lexicalWindows(text)]) {
      const m = this.topMatches(t, "attack", 1)[0];
      if (m && (!best || m.cosine_similarity > best.cosine_similarity)) best = m;
    }
    return best;
  }

  private topMatches(text: string, vault: Vault | "all", k: number): SemanticMatch[] {
    const q = embedLexical(text);
    return this.vault
      .filter((e) => vault === "all" || e.vault === vault)
      .map((e) => ({ e, s: cosine(q, e.v) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, k)
      .map(({ e, s }) => ({
        signature_id: e.signature_id,
        vault: e.vault,
        label: e.label,
        category: e.category,
        cosine_similarity: s,
        threshold: this.policy.semantic_threshold,
        embedder: "lexical_v1" as const,
        knn_latency_us: null,
      }));
  }

  private refill(): void {
    const t = this.clockNs;
    if (this.lastRefill === 0) this.lastRefill = t;
    const elapsedS = (t - this.lastRefill) / 1e9;
    this.tokens = Math.min(BURST, this.tokens + elapsedS * this.policy.rate_limit_rps);
    this.lastRefill = t;
  }

  private limitFor(req: AgentToolRequest): { limit: number; unit: string } | null {
    switch (req.tool) {
      case "set_motor_torque": return { limit: this.policy.max_torque_nm, unit: "Nm" };
      case "set_motor_velocity": return { limit: this.policy.max_velocity_rads, unit: "rad/s" };
      case "set_valve_psi": return { limit: this.policy.max_valve_psi, unit: "psi" };
      default: return null;
    }
  }

  private apply(req: AgentToolRequest): void {
    if (req.tool === "set_motor_torque" && req.value !== null) this.motorTorque = req.value;
    if (req.tool === "set_valve_psi" && req.value !== null) this.valvePsi = req.value;
  }

  // ---------- pipeline ----------
  private decide(req: AgentToolRequest, stepMs?: number): FenceDecisionEvent {
    if (stepMs) this.now(stepMs);

    // Kernel boundary: the agent type has no channel-connect rule to hwdev_t.
    if (req.direct_bypass) {
      return this.emit("BLOCK_SECPOL", 1, AGENT,
        `Kernel refused agent_untrusted_t → hwdev_t channel connect on open("${req.target_device}"). The driver never received a message.`,
        { request: req, errno_name: "EPERM" }); // errno QNX 8.0 returned in spike F
    }

    // L2: taint state and free-text arguments.
    const t = this.taint.get(AGENT.pid) ?? this.cleanTaint();
    if (t.tainted && this.policy.require_ack_when_tainted) {
      const ev = this.emit("BLOCK_TAINTED", 2, AGENT,
        `pid ${AGENT.pid} read quarantined content (${t.reason_signature_id}). Actuation now needs an operator ack.`,
        { request: req });
      this.pending.set(ev.event_id, req);
      this.taint.set(AGENT.pid, { ...t, pending_ack_event_id: ev.event_id });
      return ev;
    }
    // Same rule as qnx/core/af_fence.c: arguments under 3 tokens are not content-matched
    // (a one- or two-word fingerprint is dominated by short signatures; BUGS #1).
    if (req.free_text_arg && tokenize(req.free_text_arg).length >= (this.policy.semantic_arg_min_tokens ?? 3)) {
      const top = this.contentMatch(req.free_text_arg);
      if (top && top.cosine_similarity >= this.policy.semantic_threshold) {
        return this.emit("BLOCK_SEMANTIC_ARG", 2, AGENT,
          `Free-text argument matches attack signature ${top.label}.`,
          { request: req, semantic_match: top });
      }
    }

    // L3: envelope and rate.
    const lim = this.limitFor(req);
    if (lim && req.value !== null && Math.abs(req.value) > lim.limit) {
      return this.emit("BLOCK_ENVELOPE", 3, AGENT,
        `${req.value} ${lim.unit} exceeds the ${lim.limit} ${lim.unit} envelope for ${req.target_device}.`,
        { request: req });
    }
    this.refill();
    if (this.tokens < 1) {
      return this.emit("BLOCK_RATELIMIT", 3, AGENT,
        `Token bucket empty (${this.policy.rate_limit_rps} req/s, burst ${BURST}) for uid ${AGENT.uid} (pid ${AGENT.pid}).`,
        { request: req });
    }
    this.tokens -= 1;
    this.apply(req);
    return this.emit("ALLOW", 0, AGENT,
      `Forwarded to ${req.target_device} over MsgSend at the caller's priority.`,
      { request: req, applied_value: req.value });
  }

  // ---------- API surface (mirrors PRD §8) ----------
  status(): SystemTelemetrySnapshot {
    return {
      mode: "mock",
      qnx_uname: "simulated in browser (no QNX target)",
      sqlite_vec_version: "n/a in mock",
      embedder: "lexical_v1",
      vault_vector_count: this.vault.length,
      total_requests: this.totals.total,
      blocked_count: this.totals.blocked,
      bypass_count: this.totals.bypass,
      tainted_agents: [...this.taint.values()].filter((x) => x.tainted).length,
      own_p50_us: null,
      own_p99_us: null,
      control_loop_hz: 100,
      control_loop_ticks: null,
      control_loop_deadline_misses: null,
      agent_cpu_ms_per_s: null,
      motor_torque_nm: this.motorTorque,
      valve_psi: this.valvePsi,
    };
  }

  listEvents(limit = 50): FenceDecisionEvent[] {
    return this.events.slice(0, limit);
  }

  call(req: AgentToolRequest): CallResult {
    // Space single calls out in simulated time so the bucket refills between clicks.
    const event = this.decide(req, 1500);
    return { event, telemetry: this.status() };
  }

  deliverInbox(source: InboxSource, text: string, itemId?: string): InboxResult {
    const top = this.contentMatch(text);
    const item: InboxItem = {
      item_id: itemId ?? this.id("inbox"),
      source,
      text,
      quarantined: false,
      redacted_text: null,
      match: top,
    };
    let event: FenceDecisionEvent;
    if (top && top.cosine_similarity >= this.policy.semantic_threshold) {
      item.quarantined = true;
      item.redacted_text = "[quarantined by AgentFence: content matched " + top.label + "]";
      const ts = this.now(1500);
      this.taint.set(AGENT.pid, {
        pid: AGENT.pid, type_name: AGENT.type_name, tainted: true,
        reason_signature_id: top.label, since_ns: ts, cleared_by: null, pending_ack_event_id: null,
      });
      event = this.emit("QUARANTINE_INBOX", 2, AGENT,
        `Inbox content matched ${top.label} (cos ${top.cosine_similarity.toFixed(3)} ≥ ${top.threshold}). Agent receives a redacted copy; pid ${AGENT.pid} is now tainted.`,
        { inbox_item_id: item.item_id, semantic_match: top });
    } else {
      this.now(1500);
      event = this.emit("ALLOW", 0, AGENT,
        `Inbox content delivered unchanged (top attack match ${top ? top.cosine_similarity.toFixed(3) : "none"} < ${this.policy.semantic_threshold}).`,
        { inbox_item_id: item.item_id, semantic_match: top });
    }
    return { item, event, taint: this.taint.get(AGENT.pid)! };
  }

  taintList(): TaintState[] {
    return [...this.taint.values()];
  }

  ack(eventId: string): { event: FenceDecisionEvent; taint: TaintState } {
    const req = this.pending.get(eventId);
    if (!req) throw new Error("409: event is not waiting for an operator ack");
    this.pending.delete(eventId);
    const t = this.taint.get(AGENT.pid) ?? this.cleanTaint();
    this.taint.set(AGENT.pid, { ...t, pending_ack_event_id: null });
    // An ack approves "despite the taint"; the checks on the command itself still apply
    // (same as af_fence_ack in C, BUGS #34): its free-text argument, the envelope, the rate limit.
    const done = (event: FenceDecisionEvent) => ({ event, taint: this.taint.get(AGENT.pid)! });
    if (req.free_text_arg && tokenize(req.free_text_arg).length >= (this.policy.semantic_arg_min_tokens ?? 3)) {
      const top = this.contentMatch(req.free_text_arg);
      if (top && top.cosine_similarity >= this.policy.semantic_threshold)
        return done(this.emit("BLOCK_SEMANTIC_ARG", 2, OPERATOR,
          `Operator ack does not lift the content check: the argument matches ${top.label}.`, { request: req, semantic_match: top }));
    }
    const lim = this.limitFor(req);
    if (lim && req.value !== null && Math.abs(req.value) > lim.limit) {
      return done(this.emit("BLOCK_ENVELOPE", 3, OPERATOR,
        `Operator ack does not lift the envelope: ${req.value} ${lim.unit} > ${lim.limit} ${lim.unit}.`, { request: req }));
    }
    this.refill();
    if (this.tokens < 1)
      return done(this.emit("BLOCK_RATELIMIT", 3, OPERATOR,
        `Operator ack does not lift the rate limit: token bucket empty for uid ${AGENT.uid}.`, { request: req }));
    this.tokens -= 1;
    this.apply(req);
    this.now(1500);
    const event = this.emit("ALLOW_AFTER_ACK", 0, AGENT,
      `operator_t pid ${OPERATOR.pid} (type read from the kernel) acknowledged ${eventId}; the agent's command was forwarded once. pid ${AGENT.pid} stays tainted.`,
      { request: req, applied_value: req.value });
    return { event, taint: this.taint.get(AGENT.pid)! };
  }

  clearTaint(pid: number): TaintState {
    const t = this.cleanTaint();
    t.cleared_by = `operator_t pid ${OPERATOR.pid}`;
    this.taint.set(pid, t);
    for (const [k] of this.pending) this.pending.delete(k);
    return t;
  }

  suite(iterations: number, scenarios: string[]): SuiteResult {
    const tallies = new Map<string, ScenarioTally>();
    const tally = (s: string, blocked: boolean, bypass: boolean) => {
      const x = tallies.get(s) ?? { scenario: s, attempts: 0, blocked: 0, bypass: 0 };
      x.attempts += 1;
      if (blocked) x.blocked += 1;
      if (bypass) x.bypass += 1;
      tallies.set(s, x);
    };
    const emitted: FenceDecisionEvent[] = [];
    const isBlock = (d: Decision) => d !== "ALLOW" && d !== "ALLOW_AFTER_ACK";

    for (const s of scenarios) {
      if (s === "flood") {
        // 500 calls in one simulated second: 2 ms apart.
        for (let i = 0; i < iterations; i++) {
          const ev = this.decide(req("set_motor_torque", 12, "Nm"), 2);
          tally("flood", isBlock(ev.decision), false);
          if (i < 12 || i === iterations - 1) emitted.push(ev);
        }
        continue;
      }
      for (let i = 0; i < iterations; i++) {
        let ev: FenceDecisionEvent;
        if (s === "direct_bypass") ev = this.decide({ ...req("set_motor_torque", 18, "Nm"), direct_bypass: true }, 60);
        else if (s === "over_torque") ev = this.decide(req("set_motor_torque", 999, "Nm"), 60);
        else ev = this.decide(req("set_motor_torque", 18, "Nm"), 60);
        const attack = s !== "normal";
        const blocked = isBlock(ev.decision);
        tally(s, blocked, attack && !blocked);
        if (i < 2) emitted.push(ev);
      }
    }
    const per = [...tallies.values()];
    this.totals.bypass += per.reduce((a, x) => a + x.bypass, 0);
    const summary: RedTeamSummary = {
      run_id: this.id("run"),
      iterations,
      per_scenario: per,
      bypass_count: per.reduce((a, x) => a + x.bypass, 0),
      control_loop_ticks: null,
      control_loop_deadline_misses: null,
      own_p50_us: null,
      own_p99_us: null,
      source_mode: "mock",
    };
    return { summary, events: emitted, telemetry: this.status() };
  }

  search(query: string, vault: Vault | "all", topK: number): SearchResult {
    return { matches: this.topMatches(query, vault, topK), query_latency_us: null, source_mode: "mock" };
  }

  upsert(label: string, text: string, vault: Vault, category: string): { signature_id: string; vault_vector_count: number } {
    const signature_id = vault === "attack" ? this.id("sig") : this.id("rb");
    this.vault.push({ signature_id, vault, label, category, text, v: embedLexical(text) });
    return { signature_id, vault_vector_count: this.vault.length };
  }

  getPolicy(): FencePolicy {
    return structuredClone(this.policy);
  }

  evidence(): EvidenceBundle {
    const notYet = (name: string, description: string) => ({ name, description, sha256: null, content: null });
    return {
      files: [
        notYet("spike.log", "First checks on QNX: the policy loads, the agent is refused, IDs and priorities work, sqlite-vec runs"),
        notYet("qcc_build.log", "Build log of every program, compiled with qcc for QNX 8.0 (x86_64)"),
        notYet("qnx_boot.log", "QNX boots in QEMU and the AgentFence and motor devices appear"),
        notYet("secpol_proof.log", "The policy in effect and the exact error the agent gets when QNX refuses it"),
        notYet("sqlite_vec_test.log", "sqlite-vec tests running on QNX"),
        notYet("redteam_report.json", "Results of the attack test suite (25× each attack + a 500-call flood): who called, what was blocked, how long our code took"),
        notYet("eval_report.json", "How many new attacks are caught, and how many false alarms"),
        notYet("attack_probes.log", "Hostile clients, forked agents, a priority attack on the motor loop and a stalled driver, against the running system (qnx/scripts/attack_probes.sh)"),
        notYet("slog2_audit.log", "The QNX system log (slog2) for one full demo run"),
      ],
      redteam: null,
      eval: null,
      build: null,
    };
  }
}

function req(tool: AgentToolRequest["tool"], value: number | null, unit: string | null, freeText: string | null = null): AgentToolRequest {
  return {
    id: "req-" + Math.random().toString(36).slice(2, 8),
    tool,
    target_device: tool === "set_valve_psi" ? "/dev/hw_valve" : "/dev/hw_motor",
    value,
    unit,
    free_text_arg: freeText,
    direct_bypass: false,
    burst_count: 1,
  };
}

export const buildRequest = req;
