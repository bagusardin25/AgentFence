#!/usr/bin/env node
// Live recording stack: the bridge connected to the QNX 8.0 VM, plus AgentFence Studio in
// live mode pointed at that bridge. Everything the Studio shows then comes from the running
// QNX target (badge "LIVE QNX 8.0 QEMU"); nothing is replayed or simulated.
//
//   node --experimental-strip-types scripts/live_demo.mjs [--bridge-port 8787] [--port 5174]
//        [--transport wsl|vm]
//
// Needs the secure VM up with the fence started (qnx/scripts/run_vm.sh start, then
// qnx/scripts/start_agentfence.sh, or simply qnx/scripts/qnx_verify.sh).
// Bridge run logs go outside the repo (<tmp>/agentfence-runs) unless BRIDGE_RUNS_DIR is set,
// so a recording session leaves evidence/ untouched.
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const bridgePort = Number(opt("--bridge-port", "8787"));
const studioPort = Number(opt("--port", "5174"));
const transport = opt("--transport", "wsl");

process.env.BRIDGE_RUNS_DIR ??= join(tmpdir(), "agentfence-runs");
process.env.BRIDGE_ALLOW_ORIGINS ??= [`http://localhost:${studioPort}`, `http://127.0.0.1:${studioPort}`].join(",");
// Vite gives variables already in the environment priority over web/.env.live.
process.env.VITE_BRIDGE_URL = `http://localhost:${bridgePort}`;

const imp = (p) => import(pathToFileURL(join(ROOT, p)).href);
const { loadConfig } = await imp("bridge/src/config.ts");
const { startBridge } = await imp("bridge/src/server.ts");

const cfg = loadConfig(process.env, ["--target", "qnx", "--transport", transport, "--port", String(bridgePort)]);
const bridge = await startBridge(cfg);
const health = await bridge.target.health();
console.log(`[live-demo] bridge ${bridge.url}  target=${cfg.target}  mode=${health.mode}  runs=${cfg.runsDir}`);
if (!health.ok) {
  console.error(`[live-demo] QNX target not reachable: ${health.error}`);
  console.error("[live-demo] start the VM and the fence first (qnx/scripts/run_vm.sh start; qnx/scripts/start_agentfence.sh)");
} else {
  const id = health.agent_identity;
  console.log(`[live-demo] target ${health.target_name}`);
  if (id) console.log(`[live-demo] agent pid=${id.pid} uid=${id.uid} type=${id.type_name} identity_source=${id.identity_source}`);
  if (health.mode !== "live_qnx" || id?.identity_source !== "secpol_type") {
    console.warn("[live-demo] WARNING: not a live QNX secure-policy target (mode or identity source); do not record");
  }
}
// Pre-flight for recordings: the Proof page shows the commit the evidence was built from.
try {
  const meta = JSON.parse(readFileSync(join(ROOT, "evidence", "build_meta.json"), "utf8"));
  if (/uncommitted/.test(meta.git_commit ?? "")) {
    console.warn(`[live-demo] WARNING: evidence/build_meta.json says "${meta.git_commit}"; re-record the evidence from a clean commit before recording the Proof page`);
  } else {
    console.log(`[live-demo] evidence built from ${meta.git_commit} at ${meta.built_at}`);
  }
} catch {
  console.warn("[live-demo] WARNING: evidence/build_meta.json not readable");
}

const { createServer } = await imp("web/node_modules/vite/dist/node/index.js");
const studio = await createServer({
  root: join(ROOT, "web"),
  mode: "live",
  server: { port: studioPort, strictPort: true },
});
await studio.listen();
studio.printUrls();
console.log(`[live-demo] open http://localhost:${studioPort}/#/console  (autoplay: #/console?play)`);

const stop = async () => {
  await studio.close().catch(() => {});
  await bridge.close().catch(() => {});
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
