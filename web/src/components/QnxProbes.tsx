import { Ban, FileText, GitFork, Hourglass, Layers, ShieldX } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { evidenceAnchor } from "../lib/links";
import { probeFacts, type ProbeFacts } from "../lib/proof";
import type { EvidenceBundle } from "../lib/types";
import { cx } from "./ui";

const FILE = "attack_probes.log";

interface Row {
  icon: typeof Ban;
  title: string;
  result: (p: ProbeFacts) => string;
  how: (p: ProbeFacts) => string;
}

// Every line comes from evidence/attack_probes.log (qnx/scripts/attack_probes.sh on the secure image).
const ROWS: Row[] = [
  {
    icon: Hourglass,
    title: "Agent hogs every CPU",
    result: (p) => `${p.spinMisses ?? "—"} missed deadlines`,
    how: (p) =>
      `The agent spins at SCHED_FIFO ${p.spinPrio ?? "—"} for ${p.spinMs == null ? "—" : p.spinMs / 1000} s. The policy lets only the driver run at ${p.driverPrio ?? "—"}, and refuses the agent anything above ${p.agentMaxPrio ?? "—"}.`,
  },
  {
    icon: ShieldX,
    title: "Driver stops answering",
    result: (p) => (p.stallMs == null ? "—" : `fails in ${p.stallMs} ms`),
    how: () => "The driver is frozen with SIGSTOP. A kernel timeout on the send (TimerTimeout) fails the call with ETIMEDOUT, and the operator is still served.",
  },
  {
    icon: GitFork,
    title: "Agent forks itself",
    result: (p) => (p.forkAllowed == null ? "—" : `${p.forkAllowed} calls allowed`),
    how: (p) =>
      `${p.forkChildren ?? "—"} processes with the same uid send 12 calls each. They share one rate budget; ${p.forkBlocked ?? "—"} calls are refused.`,
  },
  {
    icon: Ban,
    title: "Malformed and forbidden messages",
    result: (p) => (p.hostileRefused == null ? "—" : `${p.hostileRefused} handled safely`),
    how: () => "Short, oversized, wrong-node and unauthorised messages from the agent. Each is refused or answered safely, and the fence keeps running.",
  },
];

/** The 0–70 priority ladder: where the agent may go, and where only the driver may go. */
function PriorityLadder({ p }: { p: ProbeFacts }) {
  const reduce = useReducedMotion();
  const max = p.driverPrio ?? 70;
  const agent = p.agentMaxPrio ?? 63;
  const at = (v: number) => `${(v / max) * 100}%`;
  return (
    <div className="mt-2.5" aria-label={`Agent priorities up to ${agent}; the motor loop runs at ${max}, a priority only the policy grants`}>
      <div className="relative h-2 rounded-full bg-tint/[0.06]">
        <motion.div
          className="absolute inset-y-0 left-0 rounded-full bg-tint/25"
          initial={{ width: reduce ? at(agent) : 0 }}
          animate={{ width: at(agent) }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        />
        <div className="absolute inset-y-0 rounded-r-full bg-ink/70" style={{ left: at(agent + 1), right: 0 }} />
      </div>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-muted">
        <span>0</span>
        <span>agent ≤ {agent}</span>
        <span className="text-ink">loop {max} (policy only)</span>
      </div>
    </div>
  );
}

export function QnxProbes() {
  const [bundle, setBundle] = useState<EvidenceBundle | null>(null);
  useEffect(() => {
    api.evidence().then(setBundle, () => setBundle(null));
  }, []);
  const p = probeFacts(bundle);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="eyebrow">Attacks on the real-time side · recorded on QNX 8.0</p>
        <a href={evidenceAnchor(FILE)} className="inline-flex items-center gap-1 font-mono text-[10.5px] text-ink-soft underline decoration-tint/30 underline-offset-2 hover:text-ink">
          <FileText size={11} aria-hidden="true" />
          {FILE}
        </a>
      </div>
      {p ? (
        <ul className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
          {ROWS.map((r, i) => {
            const Icon = r.icon;
            return (
              <li key={r.title} className={cx("flex flex-col gap-1 bg-surface p-3.5", i === 0 && "sm:col-span-2")}>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <Icon size={14} className="text-ink" aria-hidden="true" />
                  <span className="text-[13px] font-medium text-ink">{r.title}</span>
                  <span className="ml-auto font-mono text-[12px] font-semibold tabular text-ink">{r.result(p)}</span>
                </div>
                <p className="text-[12px] leading-5 text-muted">{r.how(p)}</p>
                {i === 0 ? <PriorityLadder p={p} /> : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rounded-xl border border-line bg-surface p-3.5 text-[12px] leading-5 text-muted">
          <Layers size={13} className="mr-1.5 inline align-[-2px]" aria-hidden="true" />
          The priority, fork, stall and malformed-message probes run on the QNX 8.0 image. Their log appears here once a QNX run is loaded.
        </p>
      )}
    </div>
  );
}
