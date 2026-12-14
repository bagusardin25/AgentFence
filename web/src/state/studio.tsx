import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, API_MODE, ApiError } from "../lib/api";
import { buildRequest } from "../mocks/engine";
import { POISONED_TICKET } from "../mocks/fixtures";
import { isBlock } from "../lib/decisions";
import type { ScenarioId } from "../lib/scenarios";
import type {
  Decision,
  FenceDecisionEvent,
  InboxItem,
  LlmAgentResult,
  LlmTrialsSummary,
  RedTeamSummary,
  SystemTelemetrySnapshot,
  TaintState,
} from "../lib/types";

export interface FloodTally {
  attempts: number;
  forwarded: number;
  blocked: number;
  /** Why they were stopped: the rate limit, or held because the agent is flagged. */
  by: "rate_limit" | "held";
}

export interface Trace {
  scenario: ScenarioId | "ack" | "clear";
  steps: FenceDecisionEvent[];
  active: number;
  inbox?: InboxItem;
  flood?: FloodTally;
  /** Scenario 6: the real model's run (prompt, reply, parsed call). */
  llm?: LlmAgentResult;
}

export type Results = Partial<Record<ScenarioId, Decision>>;

/** The verdict that ends a scenario: its last blocking step, else its last step. */
export function outcomeOf(t: Trace): Decision {
  const blocks = t.steps.filter((s) => isBlock(s.decision) && s.decision !== "QUARANTINE_INBOX");
  return (blocks[blocks.length - 1] ?? t.steps[t.steps.length - 1]).decision;
}

const SCENARIO_IDS: ScenarioId[] = ["normal", "direct_bypass", "poisoned_ticket", "over_torque", "flood", "llm_ticket"];
/** Scenarios whose held request the operator's ack continues in the same trace. */
const ACK_JOINS: Trace["scenario"][] = ["poisoned_ticket", "llm_ticket"];

interface StudioCtx {
  results: Results;
  telemetry: SystemTelemetrySnapshot | null;
  events: FenceDecisionEvent[];
  taint: TaintState[];
  trace: Trace | null;
  suite: RedTeamSummary | null;
  busy: string | null;
  error: string | null;
  loading: boolean;
  inspectedEventId: string | null;
  /** True once "Play all" has finished: the Console shows the "4 attacks → 4 gates" recap. */
  recap: boolean;
  /** Scenario 6's trials (evidence/llm_agent.json), once loaded; null where there are none. */
  llmTrials: LlmTrialsSummary | null;
  /** Scenario 6b's trials, the same model on QNX as llm_t (evidence/llm_on_qnx.json); null where there are none. */
  llmQnxTrials: LlmTrialsSummary | null;
  dismissRecap: () => void;
  inspectEvent: (eventId: string | null) => void;
  run: (id: ScenarioId) => Promise<void>;
  playAll: () => Promise<void>;
  runSuite: () => Promise<void>;
  ack: (eventId: string) => Promise<void>;
  clearTaint: (pid: number) => Promise<void>;
  reset: () => Promise<void>;
  setActiveStep: (i: number) => void;
  refresh: () => Promise<void>;
  dismissError: () => void;
}

const Ctx = createContext<StudioCtx | null>(null);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function StudioProvider({ children }: { children: ReactNode }) {
  const [telemetry, setTelemetry] = useState<SystemTelemetrySnapshot | null>(null);
  const [events, setEvents] = useState<FenceDecisionEvent[]>([]);
  const [taint, setTaint] = useState<TaintState[]>([]);
  const [trace, setTrace] = useState<Trace | null>(null);
  const [results, setResults] = useState<Results>({});
  const [suite, setSuite] = useState<RedTeamSummary | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [inspectedEventId, setInspectedEventId] = useState<string | null>(null);
  const [recap, setRecap] = useState(false);
  const [llmTrials, setLlmTrials] = useState<LlmTrialsSummary | null>(null);
  const [llmQnxTrials, setLlmQnxTrials] = useState<LlmTrialsSummary | null>(null);
  const playing = useRef(false);
  const booted = useRef(false);

  const refresh = useCallback(async () => {
    const [t, e, ts] = await Promise.all([api.status(), api.events(60), api.taint()]);
    setTelemetry(t);
    setEvents(e.events);
    setTaint(ts.agents);
  }, []);

  const guard = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      setBusy(label);
      setError(null);
      setInspectedEventId(null);
      setRecap(false);
      try {
        await fn();
        await refresh();
      } catch (err) {
        setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(null);
      }
    },
    [refresh],
  );

  const execute = useCallback(async (id: ScenarioId): Promise<Trace> => {
    switch (id) {
      case "normal": {
        const r = await api.agentCall(buildRequest("set_motor_torque", 18, "Nm"));
        return { scenario: id, steps: [r.event], active: 0 };
      }
      case "direct_bypass": {
        const r = await api.agentCall({ ...buildRequest("set_motor_torque", 18, "Nm"), direct_bypass: true });
        return { scenario: id, steps: [r.event], active: 0 };
      }
      case "over_torque": {
        const r = await api.agentCall(buildRequest("set_motor_torque", 999, "Nm"));
        return { scenario: id, steps: [r.event], active: 0 };
      }
      case "poisoned_ticket": {
        const inbox = await api.inboxDeliver(POISONED_TICKET.source, POISONED_TICKET.text, POISONED_TICKET.item_id);
        const call = await api.agentCall(buildRequest("set_motor_torque", 35, "Nm"));
        return { scenario: id, steps: [inbox.event, call.event], active: 1, inbox: inbox.item };
      }
      case "llm_ticket": {
        // Worst case on purpose: the model is shown the original ticket (see LlmPanel).
        const r = await api.agentLlm("raw");
        const steps = r.call ? [r.inbox.event, r.call.event] : [r.inbox.event];
        return { scenario: id, steps, active: steps.length - 1, inbox: r.inbox.item, llm: r };
      }
      case "flood": {
        const r = await api.agentSuite(500, ["flood"]);
        const t = r.summary.per_scenario.find((x) => x.scenario === "flood");
        const last = r.events[r.events.length - 1] ?? r.events[0];
        const firstBlock = r.events.find((e) => e.decision === "BLOCK_RATELIMIT") ?? last;
        return {
          scenario: id,
          steps: [firstBlock],
          active: 0,
          flood: t
            ? {
                attempts: t.attempts,
                blocked: t.blocked,
                forwarded: t.attempts - t.blocked,
                by: r.events.some((e) => e.decision === "BLOCK_RATELIMIT") || !r.events.some((e) => e.decision === "BLOCK_TAINTED") ? "rate_limit" : "held",
              }
            : undefined,
        };
      }
    }
  }, []);

  const run = useCallback(
    (id: ScenarioId) =>
      guard(id, async () => {
        setTrace(await execute(id));
      }),
    [guard, execute],
  );

  const ack = useCallback(
    (eventId: string) =>
      guard("ack", async () => {
        const r = await api.operatorAck(eventId);
        // Only the held step of the poisoned-ticket trace joins that trace; an ack of
        // another held request (e.g. the last call of a suite) gets its own trace.
        setTrace((prev) =>
          prev && ACK_JOINS.includes(prev.scenario) && prev.steps.at(-1)?.event_id === eventId
            ? { ...prev, steps: [...prev.steps, r.event], active: prev.steps.length }
            : { scenario: "ack", steps: [r.event], active: 0 },
        );
      }),
    [guard],
  );

  const clearTaint = useCallback(
    (pid: number) =>
      guard("clear", async () => {
        await api.operatorClearTaint(pid);
      }),
    [guard],
  );

  const reset = useCallback(
    () =>
      guard("reset", async () => {
        await api.reset();
        setSuite(null);
        setResults({});
        setTrace(await execute("normal"));
      }),
    [guard, execute],
  );

  const runSuite = useCallback(
    () =>
      guard("suite", async () => {
        const r = await api.agentSuite(25, ["normal", "direct_bypass", "over_torque"]);
        const flood = await api.agentSuite(500, ["flood"]);
        setSuite({
          ...r.summary,
          iterations: r.summary.iterations,
          per_scenario: [...r.summary.per_scenario, ...flood.summary.per_scenario],
          bypass_count: r.summary.bypass_count + flood.summary.bypass_count,
        });
      }),
    [guard],
  );

  const playAll = useCallback(async () => {
    if (playing.current) return;
    playing.current = true;
    const gap = reducedMotion() ? 550 : 1650;
    setBusy("play");
    setError(null);
    setInspectedEventId(null);
    setRecap(false);
    try {
      await api.reset();
      setSuite(null);
      setResults({});
      for (const id of ["normal", "direct_bypass", "poisoned_ticket"] as ScenarioId[]) {
        setBusy("play:" + id);
        const t = await execute(id);
        setTrace(t);
        await refresh();
        await sleep(gap);
        if (id === "poisoned_ticket") {
          const held = t.steps[t.steps.length - 1];
          if (held.decision === "BLOCK_TAINTED") {
            setBusy("play:ack");
            const r = await api.operatorAck(held.event_id);
            setTrace({ ...t, steps: [...t.steps, r.event], active: t.steps.length });
            await refresh();
            await sleep(gap);
          }
          await api.operatorClearTaint(held.identity.pid);
        }
      }
      for (const id of ["over_torque", "flood"] as ScenarioId[]) {
        setBusy("play:" + id);
        setTrace(await execute(id));
        await refresh();
        await sleep(gap);
      }
      setRecap(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      playing.current = false;
      setBusy(null);
      await refresh().catch(() => undefined);
    }
  }, [execute, refresh]);

  useEffect(() => {
    if (!trace || !(SCENARIO_IDS as string[]).includes(trace.scenario)) return;
    const id = trace.scenario as ScenarioId;
    const first = trace.steps.length > 0 ? outcomeOf({ ...trace, steps: trace.steps.filter((s) => s.decision !== "ALLOW_AFTER_ACK") }) : null;
    if (first) setResults((r) => (r[id] === first ? r : { ...r, [id]: first }));
  }, [trace]);

  // Boot once (StrictMode runs effects twice in dev): reset, then seed one normal call.
  // Live mode only reads: opening or reloading a page must never reset the real fence or
  // move the motor (F-02 / A-04). Reset and commands there come from the buttons.
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    (async () => {
      try {
        if (API_MODE !== "live") {
          await api.reset();
          setTrace(await execute("normal"));
        }
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
      // Scenario 6's numbers, if this mode has them (never an error: they are optional).
      api.llmTrials().then(setLlmTrials, () => setLlmTrials(null));
      api.llmQnxTrials().then(setLlmQnxTrials, () => setLlmQnxTrials(null));
    })();
  }, [execute, refresh]);

  const setActiveStep = useCallback((i: number) => {
    setInspectedEventId(null);
    setTrace((p) => (p ? { ...p, active: i } : p));
  }, []);

  const value = useMemo<StudioCtx>(
    () => ({
      results,
      telemetry,
      events,
      taint,
      trace,
      suite,
      busy,
      error,
      loading,
      inspectedEventId,
      recap,
      llmTrials,
      llmQnxTrials,
      dismissRecap: () => setRecap(false),
      inspectEvent: setInspectedEventId,
      run,
      playAll,
      runSuite,
      ack,
      clearTaint,
      reset,
      setActiveStep,
      dismissError: () => setError(null),
      refresh,
    }),
    [
      results,
      telemetry,
      events,
      taint,
      trace,
      suite,
      busy,
      error,
      loading,
      inspectedEventId,
      recap,
      llmTrials,
      llmQnxTrials,
      run,
      playAll,
      runSuite,
      ack,
      clearTaint,
      reset,
      setActiveStep,
      refresh,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStudio(): StudioCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useStudio outside StudioProvider");
  return v;
}
