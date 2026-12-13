import { AlertTriangle, Cpu, Database, Gauge, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { AuditStream } from "../components/AuditStream";
import { EventInspector } from "../components/EventInspector";
import { KpiStrip } from "../components/KpiStrip";
import { LoopChart } from "../components/LoopChart";
import { MessageRail } from "../components/MessageRail";
import { ScenarioBar } from "../components/ScenarioBar";
import { TaintPanel } from "../components/TaintPanel";
import { Skeleton } from "../components/ui";
import { SCENARIOS } from "../lib/scenarios";
import { useStudio } from "../state/studio";
import { fmt1 } from "../lib/useSourceMode";

export function Console() {
  const {
    telemetry,
    events,
    taint,
    trace,
    suite,
    busy,
    error,
    dismissError,
    setActiveStep,
    inspectedEventId,
    inspectEvent,
    loading,
    refresh,
    playAll,
    run,
    ack,
    reset,
  } = useStudio();

  const autoplayed = useRef(false);

  // `#/console?play` starts the full demo once — used by the README link and the video take.
  useEffect(() => {
    if (loading || autoplayed.current || !/[?&]play\b/.test(window.location.hash)) return;
    autoplayed.current = true;
    window.history.replaceState(null, "", "#/console");
    void playAll();
  }, [loading, playAll]);

  useEffect(() => {
    if (!loading) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Power-user keyboard shortcuts: P = Play all, 1-5 = scenarios, R = Reset
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || loading || busy !== null) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement | null)?.isContentEditable) return;
      const k = e.key.toLowerCase();
      if (k === "p") {
        e.preventDefault();
        void playAll();
      } else if (k === "r") {
        e.preventDefault();
        void reset();
      } else if (k >= "1" && k <= "5") {
        const sc = SCENARIOS[Number(k) - 1];
        if (sc) {
          e.preventDefault();
          void run(sc.id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [loading, busy, playAll, reset, run]);

  const activeTraceEvent = trace ? trace.steps[trace.active] ?? null : null;
  const inspectedEvent = inspectedEventId
    ? events.find((e) => e.event_id === inspectedEventId) ?? activeTraceEvent
    : activeTraceEvent;

  const railRef = useRef<HTMLDivElement>(null);
  const firstTrace = useRef<string | null>(null);
  const lastId = trace?.steps[trace.steps.length - 1]?.event_id ?? null;

  // On narrow screens the rail sits below the scenario buttons: bring it into view after a run.
  useEffect(() => {
    if (!lastId) return;
    if (firstTrace.current === null) {
      firstTrace.current = lastId;
      return;
    }
    if (window.innerWidth >= 1280 || !railRef.current) return;
    const top = railRef.current.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.6) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      railRef.current.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    }
  }, [lastId]);

  return (
    <div className="flex flex-col gap-5">
      {/* Compact Editorial Studio Header */}
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
        <div className="min-w-0">
          <div className="mb-1.5 flex items-center gap-2">
            <span className="eyebrow text-accent">Live attack demo</span>
            <span className="h-px w-6 bg-tint/15" aria-hidden="true" />
            <span className="font-mono text-[10.5px] text-muted">4 attacks · runs offline · QNX 8.0</span>
          </div>
          <h1 className="font-display text-[24px] leading-[1.12] font-semibold tracking-[-0.03em] text-ink md:text-[30px]">
            Four attacks. See where QNX stops each one.
          </h1>
          <p className="mt-1.5 max-w-[72ch] text-[13px] leading-5 text-ink-soft">
            An untrusted AI agent tries to control a motor. Press <strong className="font-medium text-ink">Play all attacks</strong>, then click any step to see why it was allowed or blocked. When the QNX kernel itself refuses a command, you will see{" "}
            <span className="rounded border border-deny-line bg-deny-bg px-1 font-mono text-[11px] text-deny">BLOCKED BY QNX</span>.
          </p>
        </div>

        {/* Live Plant Telemetry Pill */}
        {telemetry ? (
          <div className="flex flex-wrap items-center gap-2 self-start md:self-end">
            <div className="inline-flex items-center gap-2 rounded-full border border-tint/[0.09] bg-tint/[0.03] px-3 py-1.5 font-mono text-[11px]">
              <Gauge size={13} className="text-ink" aria-hidden="true" />
              <span className="text-muted">motor</span>
              <span className="font-semibold tabular text-ink">{fmt1(telemetry.motor_torque_nm)} Nm</span>
              <span className="text-subtle">/ 40</span>
            </div>
            <div className="inline-flex items-center gap-2 rounded-full border border-tint/[0.09] bg-tint/[0.03] px-3 py-1.5 font-mono text-[11px]">
              <Database size={13} className="text-accent" aria-hidden="true" />
              <span className="text-muted">vault vectors</span>
              <span className="font-semibold tabular text-ink">{telemetry.vault_vector_count}</span>
                          </div>
            <div className="hidden items-center gap-2 rounded-full border border-tint/[0.09] bg-tint/[0.03] px-3 py-1.5 font-mono text-[11px] sm:inline-flex">
              <Cpu size={13} className="text-muted" aria-hidden="true" />
              <span className="text-ink-soft">{telemetry.embedder}</span>
            </div>
          </div>
        ) : null}
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-deny-line bg-deny-bg px-3.5 py-2.5 text-[13px] text-deny"
        >
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="flex-1">{error}</span>
          <button
            onClick={dismissError}
            className="rounded-md p-1 transition-colors hover:bg-tint/10"
            aria-label="Dismiss error"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <ScenarioBar />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_376px]">
        <div ref={railRef} className="min-w-0 scroll-mt-20">
          {loading || !trace ? (
            <Skeleton className="h-[340px]" />
          ) : (
            <MessageRail
              trace={trace}
              motorTorqueNm={telemetry?.motor_torque_nm ?? 0}
              pendingAckEventId={taint.find((t) => t.pending_ack_event_id)?.pending_ack_event_id ?? null}
              busy={busy !== null}
              onAck={(eventId) => void ack(eventId)}
              onStep={setActiveStep}
            />
          )}
        </div>
        <EventInspector
          ev={inspectedEvent}
          fromHistory={Boolean(inspectedEventId)}
          onClearHistory={() => inspectEvent(null)}
        />
      </div>

      <KpiStrip t={telemetry} suite={suite} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_376px]">
        <div className="flex min-w-0 flex-col gap-4">
          <LoopChart t={telemetry} />
          <AuditStream
            events={events}
            selectedId={inspectedEvent?.event_id ?? null}
            onSelect={(id) => inspectEvent(id)}
          />
        </div>
        <div className="order-first xl:order-none">
          <TaintPanel taint={taint} />
        </div>
      </div>
    </div>
  );
}
