// API client — one function per endpoint in PRD §8. Switching from mock to the QNX bridge
// is a matter of VITE_API_MODE, not a rewrite.
import { MockEngine } from "../mocks/engine";
import { ReplayEngine } from "../replay/engine";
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
  SearchResult,
  SourceMode,
  SuiteResult,
  SystemTelemetrySnapshot,
  TaintState,
  Vault,
} from "./types";

type ApiMode = "mock" | "replay" | "live";

const envMode = (import.meta.env.VITE_API_MODE ?? "mock") as ApiMode;
export const API_MODE: ApiMode = envMode === "live" || envMode === "replay" ? envMode : "mock";
export const SOURCE_MODE: SourceMode =
  API_MODE === "live" ? "live_qnx" : API_MODE === "replay" ? "verified_replay" : "mock";
const BRIDGE = (import.meta.env.VITE_BRIDGE_URL ?? "http://localhost:8787").replace(/\/$/, "");

const engine = API_MODE === "mock" ? new MockEngine() : null;
// Verified QNX Replay: recorded QNX responses from web/public/replay (see replay/engine.ts).
export const replay = API_MODE === "replay" ? new ReplayEngine(import.meta.env.BASE_URL) : null;

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function mock<T>(fn: (e: MockEngine) => T, ms = 140): Promise<T> {
  await delay(ms);
  try {
    return fn(engine!);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = Number(msg.slice(0, 3));
    throw new ApiError(Number.isFinite(code) && code > 0 ? code : 500, msg);
  }
}

async function rep<T>(fn: (r: ReplayEngine) => T | Promise<T>, ms = 90): Promise<T> {
  await delay(ms);
  try {
    return await fn(replay!);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = Number(msg.slice(0, 3));
    throw new ApiError(Number.isFinite(code) && code > 0 ? code : 500, msg.replace(/^\d{3}: /, ""));
  }
}

async function http<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(BRIDGE + path, {
      method,
      // The bridge refuses any POST that is not JSON, even an empty one (A-03).
      headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
    });
  } catch {
    throw new ApiError(503, `Bridge unreachable at ${BRIDGE}`);
  }
  if (!res.ok) {
    // The bridge answers {"error": "...", "status": n}; show the message, not the JSON.
    const text = await res.text();
    let msg = text || res.statusText;
    try {
      const j = JSON.parse(text) as { error?: unknown };
      if (typeof j.error === "string") msg = j.error;
    } catch {
      /* not JSON: keep the text */
    }
    throw new ApiError(res.status, msg);
  }
  return (await res.json()) as T;
}

export const api = {
  status: (): Promise<SystemTelemetrySnapshot> =>
    engine ? mock((e) => e.status(), 60) : replay ? rep((r) => r.status(), 30) : http("GET", "/api/status"),

  events: (limit = 50): Promise<{ events: FenceDecisionEvent[]; mode: string }> =>
    engine ? mock((e) => ({ events: e.listEvents(limit), mode: "mock" }), 60) : replay ? rep((r) => ({ events: r.listEvents(limit), mode: "verified_replay" }), 30) : http("GET", `/api/events?limit=${limit}`),

  agentCall: (req: AgentToolRequest): Promise<CallResult> =>
    engine ? mock((e) => e.call(req)) : replay ? rep((r) => r.call(req)) : http("POST", "/api/agent/call", req),

  inboxDeliver: (source: InboxSource, text: string, itemId?: string): Promise<InboxResult> =>
    engine ? mock((e) => e.deliverInbox(source, text, itemId), 220) : replay ? rep((r) => r.deliverInbox(source, text), 160) : http("POST", "/api/inbox/deliver", { source, text, item_id: itemId }),

  agentSuite: (iterations: number, scenarios: string[]): Promise<SuiteResult> =>
    engine ? mock((e) => e.suite(iterations, scenarios), 600) : replay ? rep((r) => r.suite(iterations, scenarios), 400) : http("POST", "/api/agent/suite", { iterations, scenarios }),

  /** Scenario 6: a real model on the host picks the call; the fence on the target decides. */
  agentLlm: (context: LlmContext = "raw"): Promise<LlmAgentResult> =>
    engine
      ? mock(() => {
          throw new Error(
            "503: Scenario 6 needs a real model: run the bridge with Ollama (bridge/README.md), or open the hosted Verified Replay. The browser simulation never fakes a model.",
          );
        })
      : replay
        ? rep((r) => r.llm(context), 260)
        : http("POST", "/api/agent/llm", { context }),

  /** The 20-trial result (evidence/llm_agent.json), or null where there is none. */
  llmTrials: async (): Promise<LlmTrialsSummary | null> => {
    if (engine) return null;
    if (replay) return rep((r) => r.llmTrials(), 20);
    const bundle = await http<EvidenceBundle>("GET", "/api/evidence");
    const f = bundle.files.find((x) => x.name === "llm_agent.json");
    try {
      return f?.content ? (JSON.parse(f.content) as LlmTrialsSummary) : null;
    } catch {
      return null;
    }
  },

  /** Scenario 6b's trials, the model on QNX as llm_t (evidence/llm_on_qnx.json), or null. */
  llmQnxTrials: async (): Promise<LlmTrialsSummary | null> => {
    if (engine) return null;
    const bundle = replay ? await rep((r) => r.evidence(), 20) : await http<EvidenceBundle>("GET", "/api/evidence");
    const f = bundle.files.find((x) => x.name === "llm_on_qnx.json");
    try {
      return f?.content ? (JSON.parse(f.content) as LlmTrialsSummary) : null;
    } catch {
      return null;
    }
  },

  taint: (): Promise<{ agents: TaintState[] }> =>
    engine ? mock((e) => ({ agents: e.taintList() }), 40) : replay ? rep(async (r) => ({ agents: await r.taint() }), 20) : http("GET", "/api/taint"),

  operatorAck: (eventId: string): Promise<{ event: FenceDecisionEvent; taint: TaintState }> =>
    engine ? mock((e) => e.ack(eventId)) : replay ? rep((r) => r.ack(eventId)) : http("POST", "/api/operator/ack", { event_id: eventId }),

  operatorClearTaint: (pid: number): Promise<{ taint: TaintState }> =>
    engine ? mock((e) => ({ taint: e.clearTaint(pid) })) : replay ? rep(async (r) => ({ taint: await r.clearTaint(pid) })) : http("POST", "/api/operator/clear-taint", { pid }),

  vecdbSearch: (query: string, vault: Vault | "all" = "all", topK = 5): Promise<SearchResult> =>
    engine ? mock((e) => e.search(query, vault, topK), 120) : replay ? rep((r) => r.search(query, vault, topK)) : http("POST", "/api/vecdb/search", { query, vault, top_k: topK }),

  vecdbUpsert: (label: string, text: string, vault: Vault, category: string): Promise<{ signature_id: string; vault_vector_count: number }> =>
    engine ? mock((e) => e.upsert(label, text, vault, category)) : replay ? rep((r) => r.upsert()) : http("POST", "/api/vecdb/upsert", { label, text, vault, category }),

  eval: async (): Promise<EvalReport | null> => {
    if (engine) return mock(() => null, 80);
    if (replay) return rep((r) => r.eval(), 40);
    try {
      return await http<EvalReport>("GET", "/api/eval");
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },

  policy: (): Promise<FencePolicy> =>
    engine ? mock((e) => e.getPolicy(), 80) : replay ? rep((r) => r.policy()) : http("GET", "/api/policy"),

  evidence: (): Promise<EvidenceBundle> =>
    engine ? mock((e) => e.evidence(), 120) : replay ? rep((r) => r.evidence()) : http("GET", "/api/evidence"),

  reset: (): Promise<{ ok: true }> =>
    engine ? mock((e) => { e.reset(); return { ok: true as const }; }, 80) : replay ? rep(async (r) => { await r.reset(); return { ok: true as const }; }) : http("POST", "/api/demo/reset"),
};
