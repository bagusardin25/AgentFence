import { Activity, Crosshair, Layers, ShieldCheck } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { api, API_MODE } from "../lib/api";
import { evalHeadline, pct, us } from "../lib/proof";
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
  // The red-team run on the secure image (evidence/redteam_report.json): the same latency numbers as the README.
  const [report, setReport] = useState<RedTeamSummary | null>(null);
  useEffect(() => {
    api.eval().then(setEv, () => setEv(null));
    if (API_MODE !== "live") api.evidence().then((b) => setReport(b.redteam), () => setReport(null));
  }, []);
  const head = evalHeadline(ev);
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
  // Flood calls inside the rate budget are allowed on purpose; only a bypass is a failure.
  const flood = attacks.find((s) => s.scenario === "flood");
  const inBudget = flood ? flood.attempts - flood.blocked : 0;
  const stopRatio = t.total_requests > 0 ? (t.blocked_count / t.total_requests) * 100 : 0;
  const lat = report ?? null;
  const p99 = lat?.own_p99_us ?? t.own_p99_us;
  const p50 = lat?.own_p50_us ?? t.own_p50_us;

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
          <span className="font-mono text-[11px] text-muted">stopped so far</span>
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
              {blocked} of {attempts} attack calls stopped
              {inBudget > 0 ? <> · {inBudget} flood calls fit the rate budget, as designed</> : null}
            </>
          ) : (
            <>Click Run suite: 25× each attack + 500-call flood</>
          )
        }
      >
        {suite ? (
          <div className="flex items-baseline gap-1.5">
            <span className="font-display text-[24px] leading-7 font-semibold tracking-[-0.03em] tabular text-ink">
              {suite.bypass_count}
            </span>
            <span className="font-mono text-[11px] text-muted">bypasses in {attempts} attack calls</span>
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
          head ? (
            <>
              {head.nAttack} unseen attacks, {head.nBenignPublic} normal questions (public dataset) · our maintenance texts:{" "}
              {pct(head.fprOurs)} flagged
            </>
          ) : (
            <>Detection rate on attacks it has never seen before (TPR / FPR)</>
          )
        }
      >
        {head ? (
          <div className="flex items-baseline gap-1.5">
            <span className="font-display text-[24px] leading-7 font-semibold tracking-[-0.03em] tabular text-ink">
              {pct(head.tpr)}
              <span className="text-[16px] font-normal text-muted"> / {pct(head.fprPublic ?? ev?.fpr)}</span>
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
        foot={
          <>
            Decision time p99{p50 != null ? <> (p50 {us(p50)})</> : null}
            {lat?.latency_samples ? <> over {lat.latency_samples} decisions</> : null}. Our code only, not the QNX RTOS.
          </>
        }
      >
        {p99 != null ? (
          <span className="font-display text-[24px] leading-7 font-semibold tracking-[-0.03em] tabular text-ink">
            {Math.round(p99 * 10) / 10} <span className="font-mono text-[13px] font-normal text-muted">µs</span>
          </span>
        ) : (
          <NotMeasured>after the QNX run</NotMeasured>
        )}
      </Kpi>
    </div>
  );
}
