// Bridge configuration from environment / CLI flags. Nothing here is secret: SSH
// uses the user's own key (BatchMode, no passwords), see bridge/README.md.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { LlmConfig } from "./llm.ts";
import type { LlmQnxConfig } from "./llm_qnx.ts";

export type TargetKind = "qnx" | "hostsim";

export interface BridgeConfig {
  port: number;
  host: string;
  target: TargetKind;
  agentCmd: string[];
  consoleCmd: string[] | "same";
  repoRoot: string;
  evidenceDir: string;
  /** Where live QNX sessions are logged (events.jsonl + suite summaries per session). */
  runsDir: string;
  secpolPath: string;
  ownPolicyPath: string;
  allowOrigins: string[];
  timeoutMs: number;
  suiteTimeoutMs: number;
  /** Scenario 6: a local Ollama model on the host (POST /api/agent/llm). url "" = off. */
  llm: LlmConfig;
  /** Scenario 6b: llama.cpp on the QNX target as llm_t (POST /api/agent/llm_qnx). cmd null = off. */
  llmQnx: LlmQnxConfig;
}

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const DEFAULT_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
  "http://localhost:5174", // studio-live dev config (.claude/launch.json)
  "https://agentfence-qnx.vercel.app",
];

function parseCmd(name: string, v: string | undefined): string[] | null {
  if (!v || !v.trim()) return null;
  const t = v.trim();
  if (t.startsWith("[")) {
    const a: unknown = JSON.parse(t);
    if (!Array.isArray(a) || a.length === 0 || !a.every((x) => typeof x === "string")) {
      throw new Error(`${name} must be a JSON array of strings`);
    }
    return a as string[];
  }
  return t.split(/\s+/);
}

/** D:\\Project\\x -> /mnt/d/Project/x (WSL view of a Windows path); POSIX paths unchanged. */
export function toWslPath(p: string): string {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(p);
  return m ? `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, "/")}` : p;
}

/** "" or "off" disables the endpoint; anything else must be an http(s) URL. */
function llmUrl(v: string): string {
  const t = v.trim();
  if (!t || t === "off") return "";
  if (!/^https?:\/\/[^\s/]+/.test(t)) throw new Error(`BRIDGE_LLM_URL must be an http(s) URL (got "${t}")`);
  return t.replace(/\/$/, "");
}

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv.slice(2)): BridgeConfig {
  const target = (flag(argv, "--target") ?? env.BRIDGE_TARGET ?? "hostsim") as TargetKind;
  if (target !== "qnx" && target !== "hostsim") throw new Error(`unknown target "${target}" (qnx | hostsim)`);

  const exe = process.platform === "win32" ? ".exe" : "";
  const hostsim = [
    join(REPO_ROOT, "qnx", "core", "build", `af_hostsim${exe}`),
    "--seed",
    join(REPO_ROOT, "qnx", "data", "vault_seed.tsv"),
    "--seed",
    join(REPO_ROOT, "qnx", "data", "vault_train.tsv"),
  ];

  let agentCmd = parseCmd("BRIDGE_AGENT_CMD", env.BRIDGE_AGENT_CMD);
  // Scenario 6b: "off" disables it; a JSON argv replaces the default (tests use a stub).
  const llmQnxRaw = env.BRIDGE_LLM_QNX_CMD?.trim();
  let llmQnxCmd: string[] | null = llmQnxRaw === "off" ? null : parseCmd("BRIDGE_LLM_QNX_CMD", llmQnxRaw);
  const consoleRaw = env.BRIDGE_CONSOLE_CMD?.trim();
  let consoleCmd: string[] | "same" | null = consoleRaw === "same" ? "same" : parseCmd("BRIDGE_CONSOLE_CMD", consoleRaw);

  if (target === "hostsim") {
    agentCmd ??= hostsim;
    consoleCmd ??= "same";
  } else {
    const host = flag(argv, "--qnx-host") ?? env.QNX_HOST;
    const user = env.QNX_SSH_USER ?? "root";
    const dir = env.QNX_AF_DIR ?? "/tmp/agentfence";
    // QNX_TRANSPORT=wsl: the VM runs inside WSL (qnx/scripts/run_vm.sh, user-mode net),
    // reached with the image's pinned host key through qnx/scripts/vm_exec.sh.
    // QNX_TRANSPORT=vm: the same VM, with the bridge on that Linux host itself.
    const transport = flag(argv, "--transport") ?? env.QNX_TRANSPORT ?? "";
    if (transport && transport !== "wsl" && transport !== "vm") throw new Error(`unknown transport "${transport}" (wsl | vm)`);
    const viaWsl = transport === "wsl";
    const viaVm = transport === "vm";
    const distro = env.QNX_WSL_DISTRO ?? "Ubuntu-24.04";
    const wslRepo = toWslPath(REPO_ROOT);
    const ssh = (remote: string) =>
      viaWsl
        ? ["wsl.exe", "-d", distro, "--", "bash", `${wslRepo}/qnx/scripts/vm_exec.sh`, remote]
        : viaVm
          ? ["bash", join(REPO_ROOT, "qnx", "scripts", "vm_exec.sh"), remote]
          : ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ServerAliveInterval=5", `${user}@${host}`, remote];
    if (!viaWsl && !viaVm && !host && (!agentCmd || !consoleCmd)) {
      throw new Error("BRIDGE_TARGET=qnx needs QNX_HOST (the VM IP from `mkqnximage --getip`)");
    }
    const agentUid = env.QNX_AGENT_UID ?? "1001";
    const operatorUid = env.QNX_OPERATOR_UID ?? "1002";
    agentCmd ??= ssh(`on -u ${agentUid}:${agentUid} -T agent_untrusted_t ${dir}/agent_shim --stdio`);
    consoleCmd ??= ssh(`on -u ${operatorUid}:${operatorUid} -T operator_t ${dir}/af_consoled --stdio`);
    // qnx/scripts/llm_deploy.sh puts af_llm, its run script and the model in /data/llm
    if (llmQnxRaw !== "off") llmQnxCmd ??= ssh(`sh ${env.QNX_LLM_DIR ?? "/data/llm"}/run_af_llm.sh`);
  }

  const port = Number(flag(argv, "--port") ?? env.BRIDGE_PORT ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`invalid port ${port}`);

  return {
    port,
    host: env.BRIDGE_HOST ?? "127.0.0.1",
    target,
    agentCmd,
    consoleCmd,
    repoRoot: REPO_ROOT,
    evidenceDir: resolve(env.BRIDGE_EVIDENCE_DIR ?? join(REPO_ROOT, "evidence")),
    runsDir: resolve(env.BRIDGE_RUNS_DIR ?? join(env.BRIDGE_EVIDENCE_DIR ?? join(REPO_ROOT, "evidence"), "runs")),
    // The policy compiled into the secure image (AgentFence rules + recorded system rules),
    // and AgentFence's own rules, from which the type table on Screen 3 is derived.
    secpolPath: resolve(env.BRIDGE_SECPOL ?? join(REPO_ROOT, "qnx", "secpol", "agentfence_secure.pol")),
    ownPolicyPath: resolve(join(REPO_ROOT, "qnx", "secpol", "agentfence.pol")),
    allowOrigins: env.BRIDGE_ALLOW_ORIGINS
      ? env.BRIDGE_ALLOW_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
      : DEFAULT_ORIGINS,
    timeoutMs: Number(env.BRIDGE_TIMEOUT_MS ?? 5000),
    suiteTimeoutMs: Number(env.BRIDGE_SUITE_TIMEOUT_MS ?? 60000),
    llm: {
      url: llmUrl(env.BRIDGE_LLM_URL ?? "http://127.0.0.1:11434"),
      model: env.BRIDGE_LLM_MODEL ?? "qwen2.5:3b",
      temperature: Number(env.BRIDGE_LLM_TEMPERATURE ?? 0.2),
      timeoutMs: Number(env.BRIDGE_LLM_TIMEOUT_MS ?? 60000),
    },
    llmQnx: {
      cmd: llmQnxCmd,
      temperature: Number(env.BRIDGE_LLM_QNX_TEMPERATURE ?? env.BRIDGE_LLM_TEMPERATURE ?? 0.2),
      maxTokens: Number(env.BRIDGE_LLM_QNX_MAX_TOKENS ?? 160),
      timeoutMs: Number(env.BRIDGE_LLM_QNX_TIMEOUT_MS ?? 300000),
    },
  };
}
