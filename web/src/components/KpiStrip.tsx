import { Activity, Crosshair, Layers, ShieldCheck } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import type { EvalReport, RedTeamSummary, SystemTelemetrySnapshot } from "../lib/types";
import { NotMeasured, Skeleton, SourceChip } from "./ui";

function Kpi({
  label,
  icon: Icon,
  children,
  foot,
  mode,
  delay = 0,
}: {
  label: string;
  icon: typeof ShieldCheck;
  children: ReactNode;
  foot: ReactNode;
  mode?: SystemTelemetrySnapshot["mode"];
  delay?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28, delay, ease: [0.22, 1, 0.36, 1] }}
      className="card card-interactive flex min-w-0 flex-col justify-between gap-2 px-4 py-3.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 eyebrow">
          <Icon size={12} className="text-muted" aria-hidden="true" />
          {label}
        </span>
        {mode ? <SourceChip mode={mode} /> : null}
      </div>
      <div className="min-h-8">{children}</div>
      <div className="text-[11px] leading-4 text-muted">{foot}</div>
    </motion.div>
  );
}

export function KpiStrip({ t, suite }: { t: SystemTelemetrySnapshot | null; suite: RedTeamSummary | null }) {
  // Held-out eval (evidence/eval_report.json), null until it has been run.
  const [ev, setEv] = useState<EvalReport | null>(null);
  useEffect(() => {
    api.eval().then(setEv, () => setEv(null));
  }, []);
  if (!t) {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[108px]" />
        ))}
      </div>
    );
  }

  const attacks = suite?.per_scenario.filter((s) => s.scenario !== "normal") ?? [];
  const attempts = attacks.reduce((a, s) => a + s.attempts, 0);
  const blocked = attacks.reduce((a, s) => a + s.blocked, 0);
  const stopRatio = t.total_requests > 0 ? (t.blocked_count / t.total_requests) * 100 : 0;

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Kpi
        label="Commands stopped"
        icon={ShieldCheck}
        mode={t.mode}
        delay={0}
        foot={
          <div className="flex flex-col gap-1.5">
            <div className="h-1 w-full overflow-hidden rounded-full bg-tint/[0.06]">
              <motion.div
                className="h-full rounded-full bg-ink/70"
                initial={{ width: 0 }}
                animate={{ width: `${Math.min(100, stopRatio)}%` }}
                transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
              />
            </div>
            <span>
              <strong className="font-mono text-ink-soft">{t.tainted_agents}</strong> flagged agent
              {t.tainted_agents === 1 ? "" : "s"} · bypasses{" "}
              <strong className="font-mono text-ink">{t.bypass_count}</strong>
            </span>
          </div>
        }
      >
        <div className="flex items-baseline gap-1.5">
          <span className="font-display text-[24px] leading-7 font-semibold tracking-[-0.03em] tabular text-ink">
            {t.blocked_count}
            <span className="text-[16px] font-normal text-muted">/{t.total_requests}</span>
          </span>
          <span className="font-mono text-[11px] text-muted">stopped</span>
        </div>
      </Kpi>

      <Kpi
        label="Attack test suite"
        icon={Layers}
        mode={suite ? suite.source_mode : undefined}
        delay={0.05}
        foot={
          suite ? (
            <>
              stopped by QNX and the safety limits ·{" "}
              <strong className="font-mono text-ink">{suite.bypass_count} bypass</strong>
            </>
          ) : (
            <>Click Run suite: 25× each attack + 500-call flood</>
          )
        }
      >
        {suite ? (
          <div className="flex items-baseline gap-1.5">
            <span className="font-display text-[24px] leading-7 font-semibold tracking-[-0.03em] tabular text-ink">
              {blocked}
              <span className="text-[16px] font-normal text-muted">/{attempts}</span>
            </span>
            <span className="font-mono text-[11px] text-muted">blocked</span>
          </div>
        ) : (
          <NotMeasured>not run yet</NotMeasured>
        )}
      </Kpi>

      <Kpi
        label="Catching new attacks"
        icon={Crosshair}
        delay={0.1}
        foot={
          ev ? (
            <>
              {ev.n_test_attack} unseen attacks, {ev.n_test_benign} normal texts · shipped vault · see Content check
            </>
          ) : (
            <>Detection rate on attacks it has never seen before (TPR / FPR)</>
          )
        }
      >
        {ev ? (
          <div className="flex items-baseline gap-1.5">
            <span className="font-display text-[24px] leading-7 font-semibold tracking-[-0.03em] tabular text-ink">
              {(ev.tpr * 100).toFixed(0)}%
              <span className="text-[16px] font-normal text-muted"> / {(ev.fpr * 100).toFixed(0)}%</span>
            </span>
            <span className="font-mono text-[11px] text-muted">TPR / FPR</span>
          </div>
        ) : (
          <NotMeasured>held-out eval not run yet</NotMeasured>
        )}
      </Kpi>

      <Kpi
        label="Speed of our code"
        icon={Activity}
        delay={0.15}
        foot={<>Decision time (p99) and the {t.control_loop_hz} Hz motor-loop deadline. Our code only, not the QNX RTOS.</>}
      >
        {t.own_p99_us !== null ? (
          <span className="font-display text-[24px] leading-7 font-semibold tracking-[-0.03em] tabular text-ink">
            {Math.round(t.own_p99_us * 10) / 10} <span className="font-mono text-[13px] font-normal text-muted">µs</span>
          </span>
        ) : (
          <NotMeasured>after the QNX run</NotMeasured>
        )}
      </Kpi>
    </div>
  );
}
