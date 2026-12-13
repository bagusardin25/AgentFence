import { Activity, Radio } from "lucide-react";
import { motion } from "motion/react";
import type { SystemTelemetrySnapshot } from "../lib/types";
import { SectionTitle } from "./ui";

// Tick-period chart for the 100 Hz loop in /dev/hw_motor. Samples arrive in replay/live
// mode only; without samples we render an honest standby oscilloscope grid (zero fake trace).
export function LoopChart({ t, samples = [] }: { t: SystemTelemetrySnapshot | null; samples?: number[] }) {
  const periodMs = t ? 1000 / t.control_loop_hz : 10;
  const W = 800;
  const H = 164;
  const pad = { l: 42, r: 16, t: 16, b: 26 };
  const yMax = periodMs * 1.5;
  const y = (v: number) => pad.t + (1 - v / yMax) * (H - pad.t - pad.b);
  const ticks = [0, periodMs / 2, periodMs, yMax];

  const header = (
    <SectionTitle
      tag="REAL-TIME"
      title="Motor timing · /dev/hw_motor"
      hint={`${t?.control_loop_hz ?? 100} Hz · SCHED_FIFO`}
      right={
        <div className="flex items-center gap-2.5 font-mono text-[10.5px]">
          <span className="inline-flex items-center gap-1.5 text-muted">
            <span className="size-1.5 rounded-full bg-deny-solid" aria-hidden="true" />
            deadline {periodMs} ms
          </span>
          <span className="rounded border border-tint/[0.08] bg-tint/[0.03] px-2 py-0.5 text-ink-soft">
            missed: {t?.control_loop_deadline_misses ?? "—"}
          </span>
        </div>
      }
    />
  );

  if (samples.length === 0) {
    return (
      <section className="card overflow-hidden" aria-label="Control loop">
        {header}
        <div className="relative bg-well p-3.5">
          {/* Honest standby oscilloscope reference frame (no fabricated tick trace) */}
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-auto w-full opacity-80"
            role="img"
            aria-label={`Standby oscilloscope frame showing ${periodMs} ms deadline reference, awaiting QEMU tick stream`}
          >
            {/* Subtle vertical time divisions */}
            {[1, 2, 3, 4, 5, 6, 7].map((i) => {
              const vx = pad.l + (i / 8) * (W - pad.l - pad.r);
              return (
                <line
                  key={i}
                  x1={vx}
                  x2={vx}
                  y1={pad.t}
                  y2={H - pad.b}
                  stroke="var(--color-line)"
                  strokeWidth={1}
                />
              );
            })}
            {ticks.map((v) => (
              <g key={v}>
                <line
                  x1={pad.l}
                  x2={W - pad.r}
                  y1={y(v)}
                  y2={y(v)}
                  stroke="var(--color-line)"
                  strokeWidth={1}
                />
                <text
                  x={pad.l - 8}
                  y={y(v) + 3.5}
                  textAnchor="end"
                  fontSize={10}
                  fill="var(--color-muted)"
                  fontFamily="JetBrains Mono Variable, monospace"
                >
                  {v.toFixed(v % 1 ? 1 : 0)}
                </text>
              </g>
            ))}
            {/* 10 ms Deadline reference line */}
            <line
              x1={pad.l}
              x2={W - pad.r}
              y1={y(periodMs)}
              y2={y(periodMs)}
              stroke="var(--color-deny-solid)"
              strokeOpacity="0.65"
              strokeWidth={1.25}
              strokeDasharray="5 4"
            />
            <text
              x={W - pad.r}
              y={y(periodMs) - 6}
              textAnchor="end"
              fontSize={10}
              fill="var(--color-deny)"
              fontFamily="JetBrains Mono Variable, monospace"
            >
              DEADLINE {periodMs.toFixed(1)} ms
            </text>
            {/* Flat standby zero-signal baseline */}
            <line
              x1={pad.l}
              x2={W - pad.r}
              y1={y(0)}
              y2={y(0)}
              stroke="var(--color-accent-line)"
              strokeWidth={1.5}
              strokeDasharray="3 6"
            />
          </svg>

          {/* Centered honest notice overlay */}
          <div className="mt-2 flex items-start gap-2.5 rounded-lg border border-tint/[0.07] bg-tint/[0.025] px-3 py-2.5">
            <Radio size={15} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
            {t && t.control_loop_ticks !== null ? (
              <p className="text-[11.5px] leading-5 text-muted">
                <strong className="font-medium text-ink-soft">
                  {t.control_loop_ticks.toLocaleString("en-US")} {t.control_loop_ticks === 1 ? "loop" : "loops"} ran
                  {t.mode === "mock" ? " in the simulator" : " on QNX 8.0"}, {t.control_loop_deadline_misses ?? 0} missed the{" "}
                  <span className="font-mono text-deny">{periodMs} ms</span> deadline.
                </strong>{" "}
                These are the loop's own counters. Per-tick timings are not exported yet, so no trace is drawn. It times our own loop, not the QNX RTOS.
              </p>
            ) : (
              <p className="text-[11.5px] leading-5 text-muted">
                <strong className="font-medium text-ink-soft">Waiting for a QNX run.</strong> The motor loop must run every{" "}
                <span className="font-mono text-deny">{periodMs} ms</span>. Once a run from QNX 8.0 is loaded, this shows how many loops ran and how many missed that deadline. It times our own loop, not the QNX RTOS.
              </p>
            )}
          </div>
        </div>
      </section>
    );
  }

  const x = (i: number) => pad.l + (i / Math.max(1, samples.length - 1)) * (W - pad.l - pad.r);
  const path = samples.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const areaPath = `${path} L${x(samples.length - 1).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;

  return (
    <section className="card overflow-hidden" aria-label="Control loop">
      {header}
      <div className="overflow-x-auto bg-well p-3.5">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full min-w-[460px]"
          role="img"
          aria-label="Tick period over time against the deadline"
        >
          <defs>
            <linearGradient id="af-loop-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-ink-soft)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--color-ink-soft)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeWidth={1} />
              <text
                x={pad.l - 8}
                y={y(v) + 3.5}
                textAnchor="end"
                fontSize={10}
                fill="var(--color-muted)"
                fontFamily="JetBrains Mono Variable, monospace"
              >
                {v.toFixed(v % 1 ? 1 : 0)}
              </text>
            </g>
          ))}
          <line
            x1={pad.l}
            x2={W - pad.r}
            y1={y(periodMs)}
            y2={y(periodMs)}
            stroke="var(--color-deny-solid)"
            strokeWidth={1.25}
            strokeDasharray="5 4"
          />
          <text
            x={W - pad.r}
            y={y(periodMs) - 6}
            textAnchor="end"
            fontSize={10}
            fill="var(--color-deny)"
            fontFamily="JetBrains Mono Variable, monospace"
          >
            DEADLINE {periodMs.toFixed(1)} ms
          </text>
          <path d={areaPath} fill="url(#af-loop-fill)" />
          <motion.path
            d={path}
            fill="none"
            stroke="var(--color-ink-soft)"
            strokeWidth={1.75}
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          />
        </svg>
        <div className="mt-1.5 flex items-center gap-1.5 font-mono text-[10.5px] text-muted">
          <Activity size={12} className="text-ink" aria-hidden="true" />
          <span>{samples.length} measured ticks · own code on QEMU</span>
        </div>
      </div>
    </section>
  );
}
