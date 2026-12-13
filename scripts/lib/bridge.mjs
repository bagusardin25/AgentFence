// Shared by scripts/flagship_e2e.mjs and eval/run_eval.mjs: start (or reach) an
// AgentFence bridge and call its HTTP API (bridge/PROTOCOL.md).
//   --hostsim   spawn the bridge on the host simulator (NOT QNX)
//   --qnx       spawn the bridge on the QNX 8.0 VM (run_vm.sh): through WSL on Windows,
//               directly on Linux
//   --url URL   use a bridge that is already running (default http://127.0.0.1:8787)
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function args(argv = process.argv.slice(2)) {
  const flag = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  const mode = argv.includes("--hostsim") ? "hostsim" : argv.includes("--qnx") ? "qnx" : "url";
  return { flag, has: (n) => argv.includes(n), mode };
}

/** Returns { url, api, close }. */
export async function openBridge(mode, url) {
  let child = null;
  let base = (url ?? "http://127.0.0.1:8787").replace(/\/$/, "");
  if (mode !== "url") {
    const a = ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", join(ROOT, "bridge", "src", "main.ts"), "--port", "0"];
    const transport = process.platform === "win32" ? "wsl" : "vm";
    a.push(...(mode === "hostsim" ? ["--target", "hostsim"] : ["--target", "qnx", "--transport", transport]));
    // Test sessions log to .verify/runs, not evidence/runs (that is for demo sessions).
    const env = { ...process.env, BRIDGE_RUNS_DIR: process.env.BRIDGE_RUNS_DIR ?? join(ROOT, ".verify", "runs") };
    child = spawn(process.execPath, a, { cwd: join(ROOT, "bridge"), stdio: ["ignore", "pipe", "pipe"], env });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    base = await new Promise((resolve, reject) => {
      let out = "";
      const t = setTimeout(() => reject(new Error(`bridge did not start in 30 s\n${out}${err}`)), 30000);
      child.stdout.on("data", (d) => {
        out += d;
        const m = out.match(/listening on (http:\/\/\S+)/);
        if (m) {
          clearTimeout(t);
          resolve(m[1].replace(/\/$/, ""));
        }
      });
      child.on("exit", (code) => reject(new Error(`bridge exited (${code})\n${out}${err}`)));
    });
  }
  async function api(method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${json.error ?? JSON.stringify(json)}`);
    return json;
  }
  return { url: base, api, close: () => child?.kill() };
}

export function pct(xs, p) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}
