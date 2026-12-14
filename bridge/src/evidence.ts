// Evidence on disk. Only runs against a real QNX target (source_mode live_qnx) are
// written; host-simulator runs never touch evidence/. GET /api/evidence serves the
// files with their sha256 so a judge can match them to the repository.
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
  BuildMeta,
  EvalReport,
  EvidenceBundle,
  EvidenceFile,
  FenceDecisionEvent,
  LlmAgentResult,
  RedTeamSummary,
} from "../../web/src/lib/types.ts";

export const EVIDENCE_FILES: { name: string; description: string }[] = [
  { name: "spike.log", description: "First checks on QNX: the policy loads, the agent is refused, IDs and priorities work, sqlite-vec runs" },
  { name: "qcc_build.log", description: "Build log of every program, compiled with qcc for QNX 8.0 (x86_64)" },
  { name: "qnx_boot.log", description: "QNX boots in QEMU and the AgentFence and motor devices appear" },
  { name: "secpol_proof.log", description: "The policy in effect and the exact error the agent gets when QNX refuses it" },
  { name: "sqlite_vec_test.log", description: "sqlite-vec tests running on QNX" },
  { name: "core_test_qnx.log", description: "The fence decision core's unit tests, run on QNX" },
  { name: "af_e2e_secure.log", description: "Every scenario run through the real QNX processes on the secure-policy image" },
  { name: "flagship_e2e.json", description: "The flagship loop through the bridge, run many times in a row, each from a reset (scripts/flagship_e2e.mjs)" },
  { name: "taint_restart.log", description: "A flagged agent that restarts (new pid) is still held for an operator ack (scripts/restart_taint_check.mjs)" },
  { name: "redteam_report.json", description: "Results of the attack test suite (25× each attack + a 500-call flood): who called, what was blocked, how long our code took" },
  { name: "eval_report.json", description: "How many new attacks are caught, and how many false alarms" },
  { name: "attack_probes.log", description: "Hostile clients, forked agents, a priority attack on the motor loop and a stalled driver, against the running system (qnx/scripts/attack_probes.sh)" },
  { name: "llm_agent.json", description: "A real LLM (Ollama qwen2.5:3b, on the host) reads the poisoned ticket 20 times; what it called and what the fence on QNX did (scripts/llm_trials.mjs)" },
  { name: "llm_agent.log", description: "Every prompt, model digest and raw model reply of those runs, with the fence's decision" },
  { name: "llm_on_qnx_secpol.log", description: "Scenario 6b: the model process runs on QNX as secpol type llm_t, and the kernel refuses it /dev/agentfence and /dev/hw_* (EPERM) (qnx/scripts/llm_deploy.sh)" },
  { name: "llm_on_qnx.json", description: "Scenario 6b: the same LLM runs ON QNX (llama.cpp as llm_t) and reads the poisoned ticket 20+20 times; what it called and what the fence did (scripts/llm_trials.mjs --engine qnx)" },
  { name: "llm_on_qnx.log", description: "Every rendered prompt and the model's unedited output on QNX, with the fence's decision (no timings are kept)" },
  { name: "slog2_audit.log", description: "The QNX system log (slog2) for one full demo run" },
];

const MAX_CONTENT = 256 * 1024;

export class EvidenceLog {
  private readonly dir: string;
  private runDir: string | null = null;

  /** dir: the runs directory (cfg.runsDir); one sub-directory per bridge session. */
  constructor(dir: string) {
    this.dir = dir;
  }

  private ensureRun(): string {
    if (!this.runDir) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      this.runDir = join(this.dir, stamp);
      mkdirSync(this.runDir, { recursive: true });
    }
    return this.runDir;
  }

  event(ev: FenceDecisionEvent): void {
    appendFileSync(join(this.ensureRun(), "events.jsonl"), JSON.stringify(ev) + "\n");
  }

  /** One real-LLM run: the exact prompt, model digest, raw reply and the fence's answers. */
  llm(run: LlmAgentResult): void {
    appendFileSync(join(this.ensureRun(), "llm.jsonl"), JSON.stringify(run) + "\n");
  }

  suite(summary: RedTeamSummary): void {
    writeFileSync(join(this.ensureRun(), `${summary.run_id}.json`), JSON.stringify(summary, null, 2) + "\n");
  }
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}

export async function evidenceBundle(dir: string): Promise<EvidenceBundle> {
  const files: EvidenceFile[] = [];
  for (const f of EVIDENCE_FILES) {
    const path = join(dir, f.name);
    try {
      const st = await stat(path);
      const buf = await readFile(path);
      const sha256 = createHash("sha256").update(buf).digest("hex");
      const text = buf.subarray(0, MAX_CONTENT).toString("utf8");
      files.push({
        ...f,
        sha256,
        content: st.size > MAX_CONTENT ? `${text}\n… truncated (${st.size} bytes total)` : text,
      });
    } catch {
      files.push({ ...f, sha256: null, content: null });
    }
  }
  return {
    files,
    redteam: await readJson<RedTeamSummary>(join(dir, "redteam_report.json")),
    eval: await readJson<EvalReport>(join(dir, "eval_report.json")),
    build: await readJson<BuildMeta>(join(dir, "build_meta.json")),
  };
}

export async function evalReport(dir: string): Promise<EvalReport | null> {
  return readJson<EvalReport>(join(dir, "eval_report.json"));
}
