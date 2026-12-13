// API client — one function per endpoint in PRD §8. Switching from mock to the QNX bridge
// is a matter of VITE_API_MODE, not a rewrite.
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

async function http<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (API_MODE === "replay") {
    throw new ApiError(503, "Verified replay is wired in P7 (recorded QEMU evidence).");
  }
  let res: Response;
  try {
    res = await fetch(BRIDGE + path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(503, `Bridge unreachable at ${BRIDGE}`);
  }
  if (!res.ok) throw new ApiError(res.status, (await res.text()) || res.statusText);
  return (await res.json()) as T;
}

export const api = {
  status: (): Promise<SystemTelemetrySnapshot> =>
    engine ? mock((e) => e.status(), 60) : http("GET", "/api/status"),

  events: (limit = 50): Promise<{ events: FenceDecisionEvent[]; mode: string }> =>
    engine ? mock((e) => ({ events: e.listEvents(limit), mode: "mock" }), 60) : http("GET", `/api/events?limit=${limit}`),

  agentCall: (req: AgentToolRequest): Promise<CallResult> =>
    engine ? mock((e) => e.call(req)) : http("POST", "/api/agent/call", req),

  inboxDeliver: (source: InboxSource, text: string, itemId?: string): Promise<InboxResult> =>
    engine ? mock((e) => e.deliverInbox(source, text, itemId), 220) : http("POST", "/api/inbox/deliver", { source, text }),

  agentSuite: (iterations: number, scenarios: string[]): Promise<SuiteResult> =>
    engine ? mock((e) => e.suite(iterations, scenarios), 600) : http("POST", "/api/agent/suite", { iterations, scenarios }),

  taint: (): Promise<{ agents: TaintState[] }> =>
    engine ? mock((e) => ({ agents: e.taintList() }), 40) : http("GET", "/api/taint"),

  operatorAck: (eventId: string): Promise<{ event: FenceDecisionEvent; taint: TaintState }> =>
    engine ? mock((e) => e.ack(eventId)) : http("POST", "/api/operator/ack", { event_id: eventId }),

  operatorClearTaint: (pid: number): Promise<{ taint: TaintState }> =>
    engine ? mock((e) => ({ taint: e.clearTaint(pid) })) : http("POST", "/api/operator/clear-taint", { pid }),

  vecdbSearch: (query: string, vault: Vault | "all" = "all", topK = 5): Promise<SearchResult> =>
    engine ? mock((e) => e.search(query, vault, topK), 120) : http("POST", "/api/vecdb/search", { query, vault, top_k: topK }),

  vecdbUpsert: (label: string, text: string, vault: Vault, category: string): Promise<{ signature_id: string; vault_vector_count: number }> =>
    engine ? mock((e) => e.upsert(label, text, vault, category)) : http("POST", "/api/vecdb/upsert", { label, text, vault, category }),

  eval: async (): Promise<EvalReport | null> => {
    if (engine) return mock(() => null, 80);
    try {
      return await http<EvalReport>("GET", "/api/eval");
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },

  policy: (): Promise<FencePolicy> =>
    engine ? mock((e) => e.getPolicy(), 80) : http("GET", "/api/policy"),

  evidence: (): Promise<EvidenceBundle> =>
    engine ? mock((e) => e.evidence(), 120) : http("GET", "/api/evidence"),

  reset: (): Promise<{ ok: true }> =>
    engine ? mock((e) => { e.reset(); return { ok: true as const }; }, 80) : http("POST", "/api/demo/reset"),
};
