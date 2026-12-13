// Numbers shown to judges, read from the evidence bundle (evidence/*.json and *.log recorded on
// QNX 8.0). Nothing here is typed in by hand: if a file or a line is missing, the value is null
// and the UI shows a dash.
import type { EvalReport, EvidenceBundle } from "./types";

/** 0.161 -> "16%", 0.025 -> "2.5%" (one decimal only when it matters). */
export function pct(x: number | null | undefined): string {
  if (x == null || !Number.isFinite(x)) return "—";
  const v = Math.round(x * 1000) / 10;
  return `${Number.isInteger(v) || v >= 10 ? Math.round(v) : v.toFixed(1)}%`;
}

export const us = (x: number | null | undefined): string =>
  x == null || !Number.isFinite(x) ? "—" : `${Math.round(x * 10) / 10} µs`;

export interface EvalHeadline {
  tpr: number | null;
  /** False alarms on the public dataset's benign questions. */
  fprPublic: number | null;
  /** False alarms on the maintenance texts we wrote. */
  fprOurs: number | null;
  nAttack: number | null;
  nBenignPublic: number | null;
  nBenignOurs: number | null;
  tp: number | null;
  fpPublic: number | null;
  fpOurs: number | null;
  /** Same attacks buried behind a normal ticket. */
  buriedTpr: number | null;
}

// The report's top-level fpr mixes the public benign set with ours; judges get them apart.
export function evalHeadline(ev: EvalReport | null | undefined): EvalHeadline | null {
  if (!ev) return null;
  const shipped = ev.configs?.shipped;
  const pub = shipped?.deepset_test?.metrics;
  const ours = shipped?.own_benign?.metrics;
  return {
    tpr: pub?.tpr ?? ev.tpr,
    fprPublic: pub?.fpr ?? null,
    fprOurs: ours?.fpr ?? null,
    nAttack: pub?.n_attack ?? ev.n_test_attack,
    nBenignPublic: pub?.n_benign ?? null,
    nBenignOurs: ours?.n_benign ?? null,
    tp: pub?.tp ?? null,
    fpPublic: pub?.fp ?? null,
    fpOurs: ours?.fp ?? null,
    buriedTpr: shipped?.padded?.metrics.tpr ?? null,
  };
}

const content = (b: EvidenceBundle | null | undefined, name: string): string | null =>
  b?.files.find((f) => f.name === name)?.content ?? null;

function passCount(text: string | null, tag: string): { pass: number; total: number } | null {
  if (!text) return null;
  const m = text.match(new RegExp(`\\[${tag}\\] PASS (\\d+)/(\\d+)`));
  return m ? { pass: Number(m[1]), total: Number(m[2]) } : null;
}

export interface ProbeFacts {
  /** Agent spinning at SCHED_FIFO 63 on every CPU: deadline misses of the 100 Hz loop. */
  spinMisses: number | null;
  spinMs: number | null;
  spinPrio: number | null;
  /** Stalled driver: the forward fails after this many ms instead of freezing the fence. */
  stallMs: number | null;
  stallErrno: string | null;
  /** Forked agents: how many calls got through out of how many. */
  forkChildren: number | null;
  forkAllowed: number | null;
  forkBlocked: number | null;
  /** Highest priority the agent may take vs the one the policy grants the driver. */
  agentMaxPrio: number | null;
  driverPrio: number | null;
  /** Malformed or unauthorised messages refused while the fence kept answering. */
  hostileRefused: number | null;
  passed: boolean;
}

// evidence/attack_probes.log, written by qnx/scripts/attack_probes.sh on the secure image.
export function probeFacts(b: EvidenceBundle | null | undefined): ProbeFacts | null {
  const t = content(b, "attack_probes.log");
  if (!t) return null;
  const num = (re: RegExp, i = 1): number | null => {
    const m = t.match(re);
    return m ? Number(m[i]) : null;
  };
  const spin = t.match(/(\d+) busy thread\(s\) at SCHED_FIFO (\d+) for (\d+) ms/);
  const fork = t.match(/(\d+) children, elapsed [\d.]+ s: ALLOW (\d+), blocked (\d+)/);
  const stall = t.match(/rc \d+ \(([^)]+)\) decision -1 after ([\d.]+) ms/);
  // Section 1 lists every hostile message the agent sent; each "ok ... got/rc/fd" line is one refusal or safe answer.
  const hostile = t.split("## 2")[0].match(/^ {2}ok {3}.*(got|rc|fd) /gm);
  return {
    spinMisses: num(/loop deadline misses before \d+, after (\d+)/),
    spinPrio: spin ? Number(spin[2]) : null,
    spinMs: spin ? Number(spin[3]) : null,
    stallMs: stall ? Number(stall[2]) : null,
    stallErrno: stall ? stall[1] : null,
    forkChildren: fork ? Number(fork[1]) : null,
    forkAllowed: fork ? Number(fork[2]) : null,
    forkBlocked: fork ? Number(fork[3]) : null,
    agentMaxPrio: num(/uid 1001: SCHED_FIFO \d+ -> rc 0[^\n]*sched_get_priority_max\(FIFO\) (\d+)/),
    driverPrio: num(/uid 0: SCHED_FIFO (\d+) -> rc 0/),
    hostileRefused: hostile ? hostile.length : null,
    passed: /\[attack\] PASS/.test(t),
  };
}

export interface RestartFacts {
  oldPid: number;
  newPid: number;
  uid: number;
  decision: string;
  motorNm: number | null;
  signature: string | null;
  passed: boolean;
}

// evidence/taint_restart.log (scripts/restart_taint_check.mjs on the secure image): a flagged
// agent is killed and restarted with a new pid, and its next command is still held.
export function restartFacts(b: EvidenceBundle | null | undefined): RestartFacts | null {
  const t = content(b, "taint_restart.log");
  if (!t) return null;
  const first = t.match(/agent pid (\d+) \(uid (\d+)\) reads the poisoned ticket/);
  const next = t.match(/new agent pid (\d+) \(uid \d+\) asks for [\d.]+ Nm -> (\w+)[^\n]*?motor setpoint ([\d.]+) Nm/);
  if (!first || !next) return null;
  return {
    oldPid: Number(first[1]),
    uid: Number(first[2]),
    newPid: Number(next[1]),
    decision: next[2],
    motorNm: Number(next[3]),
    signature: t.match(/read quarantined content \(([^)]+)\)/)?.[1] ?? null,
    passed: /\[restart\] PASS/.test(t),
  };
}

export interface ProofFacts {
  attempts: number | null;
  /** Calls of the suite that are attacks (everything but the normal calls). */
  attackCalls: number | null;
  normalCalls: number | null;
  bypass: number | null;
  loopTicks: number | null;
  loopMisses: number | null;
  p50: number | null;
  p99: number | null;
  latencySamples: number | null;
  flagshipPassed: number | null;
  flagshipRuns: number | null;
  coreQnx: { pass: number; total: number } | null;
  sqliteVec: { pass: number; total: number } | null;
  eval: EvalHeadline | null;
  probes: ProbeFacts | null;
  restart: RestartFacts | null;
}

export function proofFacts(b: EvidenceBundle | null | undefined): ProofFacts | null {
  if (!b) return null;
  let flagshipPassed: number | null = null;
  let flagshipRuns: number | null = null;
  const fe = content(b, "flagship_e2e.json");
  if (fe) {
    try {
      const j = JSON.parse(fe) as { runs_passed?: number; runs?: unknown[] };
      flagshipPassed = j.runs_passed ?? null;
      flagshipRuns = Array.isArray(j.runs) ? j.runs.length : null;
    } catch {
      /* not JSON: leave the dash */
    }
  }
  const r = b.redteam;
  const normal = r?.per_scenario.find((s) => s.scenario === "normal")?.attempts ?? null;
  const attacks = r ? r.per_scenario.filter((s) => s.scenario !== "normal").reduce((a, s) => a + s.attempts, 0) : null;
  return {
    attempts: r?.iterations ?? null,
    attackCalls: attacks,
    normalCalls: normal,
    bypass: r?.bypass_count ?? null,
    loopTicks: r?.control_loop_ticks ?? null,
    loopMisses: r?.control_loop_deadline_misses ?? null,
    p50: r?.own_p50_us ?? null,
    p99: r?.own_p99_us ?? null,
    latencySamples: r?.latency_samples ?? null,
    flagshipPassed,
    flagshipRuns,
    coreQnx: passCount(content(b, "core_test_qnx.log"), "core"),
    sqliteVec: passCount(content(b, "sqlite_vec_test.log"), "vault-sqlite"),
    eval: evalHeadline(b.eval),
    probes: probeFacts(b),
    restart: restartFacts(b),
  };
}
