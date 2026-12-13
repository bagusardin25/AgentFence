// Entry point: `pnpm start:hostsim` (no QNX) or `QNX_HOST=<vm ip> pnpm start:qnx`.
import { loadConfig } from "./config.ts";
import { startBridge } from "./server.ts";

const cfg = loadConfig();
const bridge = await startBridge(cfg);
const health = await bridge.target.health();

console.log(`[bridge] listening on ${bridge.url}  target=${cfg.target}  mode=${health.mode}`);
console.log(`[bridge] agent:   ${cfg.agentCmd.join(" ")}`);
console.log(`[bridge] console: ${cfg.consoleCmd === "same" ? "(same process)" : cfg.consoleCmd.join(" ")}`);
if (health.ok) console.log(`[bridge] target:  ${health.target_name}`);
else console.warn(`[bridge] target not reachable yet: ${health.error}`);
if (cfg.target === "hostsim") {
  console.warn("[bridge] HOST SIMULATOR: not QNX. Events are labelled source_mode \"mock\" and nothing is written to evidence/.");
}

const stop = async () => {
  await bridge.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
