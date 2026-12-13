import { FileCheck2, Layers, RotateCcw, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { DECISION_META, isBlock } from "../lib/decisions";
import { SCENARIOS } from "../lib/scenarios";
import { useSourceMode } from "../lib/useSourceMode";
import { useStudio } from "../state/studio";
import { Button, cx, DecisionChip } from "./ui";

// Shown when "Play all" ends: the whole story on one card, so a judge does not have to scroll
// back through five steps to see that each attack was stopped by a different gate.
export function RecapCard() {
  const { recap, results, dismissRecap, playAll, runSuite, busy } = useStudio();
  const shown = useSourceMode();
  const reduce = useReducedMotion();
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (recap) ref.current?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  }, [recap, reduce]);

  if (!recap) return null;
  const attacks = SCENARIOS.filter((s) => s.id !== "normal");
  const stopped = attacks.filter((s) => {
    const d = results[s.id];
    return d !== undefined && isBlock(d);
  }).length;
  const gates = new Set(attacks.map((s) => results[s.id]).filter((d) => d !== undefined && isBlock(d)));
  const where =
    shown === "verified_replay" ? "recorded on QNX 8.0" : shown === "live_qnx" ? "live on QNX 8.0" : shown === "mock" ? "simulated in your browser" : "host simulator, not QNX";

  return (
    <motion.section
      ref={ref}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
      className="card af-border-beam scroll-mt-24 overflow-hidden"
      aria-label="Demo summary"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3.5">
        <div>
          <p className="eyebrow">Summary · {where}</p>
          <h2 className="mt-1 font-display text-[20px] leading-7 font-semibold tracking-[-0.025em] text-ink">
            {stopped} of {attacks.length} attacks stopped,{" "}
            {gates.size === stopped ? "each for a different reason." : `for ${gates.size} different reasons.`}
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-soft">The normal command still reached the motor.</p>
        </div>
        <button onClick={dismissRecap} className="rounded-md p-1.5 text-muted transition-colors hover:bg-tint/10 hover:text-ink" aria-label="Close summary">
          <X size={15} aria-hidden="true" />
        </button>
      </div>
      <ol className="grid divide-y divide-line sm:grid-cols-5 sm:divide-x sm:divide-y-0">
        {SCENARIOS.map((s) => {
          const d = results[s.id];
          return (
            <li key={s.id} className="flex flex-col gap-2 px-4 py-3">
              <span className="font-mono text-[10.5px] text-muted">
                {s.code} · {s.title}
              </span>
              {d ? <DecisionChip decision={d} compact /> : <span className="font-mono text-[11px] text-subtle">not run</span>}
              <span className={cx("text-[12px] leading-5", d && isBlock(d) ? "text-ink" : "text-ink-soft")}>
                {d ? DECISION_META[d].layer : "—"}
                {s.id === "poisoned_ticket" && d === "BLOCK_TAINTED" ? ", until an operator approved it once" : null}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2 border-t border-line bg-tint/[0.015] px-4 py-3">
        <Button variant="secondary" disabled={busy !== null} onClick={() => void playAll()}>
          <RotateCcw size={14} aria-hidden="true" />
          <span>Watch again</span>
        </Button>
        <Button variant="secondary" disabled={busy !== null} onClick={() => void runSuite()}>
          <Layers size={14} aria-hidden="true" />
          <span>Run the test suite (550 attack calls)</span>
        </Button>
        <a
          href="#/evidence"
          className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] text-ink-soft underline decoration-tint/30 underline-offset-4 transition-colors hover:text-ink"
        >
          <FileCheck2 size={13} aria-hidden="true" />
          See the policy and the QNX logs
        </a>
      </div>
    </motion.section>
  );
}
