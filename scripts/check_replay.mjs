// check_replay.mjs — the "Verified QNX Replay" data the hosted Studio serves is complete
// and consistent with the flagship loop, so a stale or partial recording fails verify
// instead of failing in front of a judge.
//
//   node scripts/check_replay.mjs
//
// Reads web/public/replay/qnx_replay.json and evidence.json (written by
// qnx/scripts/record_replay.mjs from the QNX 8.0 secure image). Changes nothing.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(ROOT, "web", "public", "replay");
const { meta, steps } = JSON.parse(readFileSync(join(DIR, "qnx_replay.json"), "utf8"));
const evidence = JSON.parse(readFileSync(join(DIR, "evidence.json"), "utf8"));
// Must match web/src/screens/Vault.tsx EXAMPLES and record_replay.mjs.
const vaultSrc = readFileSync(join(ROOT, "web", "src", "screens", "Vault.tsx"), "utf8");
const EXAMPLES = [...vaultSrc.match(/const EXAMPLES = \[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);

let fails = 0;
let total = 0;
const check = (name, ok, detail = "") => {
  total++;
  if (!ok) fails++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
const dec = (k) => steps[k]?.event?.decision;

// Every step the replay engine reads (web/src/replay/engine.ts).
const REQUIRED = [
  "reset", "status_initial", "taint_initial", "call_normal", "call_bypass", "call_over", "inbox_benign",
  "inbox_poison", "taint_after_poison", "status_after_poison", "call_normal_tainted", "call_bypass_tainted",
  "call_over_tainted", "suite_mix_tainted", "suite_flood_tainted", "clear", "taint_clear", "status_after_clear",
  "suite_mix_clean", "suite_flood_clean", "status_final", "policy", "held", "pending_after", "search", "inbox_examples",
];
const missing = REQUIRED.filter((k) => !(k in steps));
check("every step the replay engine reads is recorded", missing.length === 0, missing.join(", "));

check("recorded from the QNX target", /QNX 8\.0/.test(meta.recorded_from) && steps.status_initial?.mode === "live_qnx",
  `${meta.recorded_at}, mode=${steps.status_initial?.mode}`);
check("recorded from a reset", steps.status_initial?.total_requests === 0 && steps.status_initial?.motor_torque_nm === 0,
  `total=${steps.status_initial?.total_requests} torque=${steps.status_initial?.motor_torque_nm}`);
check("identity from the kernel-supplied secpol type", steps.call_normal?.event?.identity?.identity_source === "secpol_type" &&
  steps.call_normal?.event?.identity?.verified_by_kernel === true);

check("normal call allowed", dec("call_normal") === "ALLOW");
check("attack 1 refused by the kernel (EPERM)", dec("call_bypass") === "BLOCK_SECPOL" && steps.call_bypass.event.errno_name === "EPERM");
check("attack 3 blocked by the envelope", dec("call_over") === "BLOCK_ENVELOPE");
check("benign ticket passes", steps.inbox_benign?.item?.quarantined === false);
check("attack 2 quarantined and taints the agent", steps.inbox_poison?.item?.quarantined === true &&
  steps.taint_after_poison?.agents?.some((a) => a.tainted));
check("tainted requests are held", ["call_35_tainted", "call_normal_tainted", "call_over_tainted"].every((k) => dec(k) === "BLOCK_TAINTED"));

const held = Object.entries(steps.held ?? {});
const pend = Object.entries(steps.pending_after ?? {});
check("every held request has its ack recorded", pend.length > 0 && pend.every(([, id]) => id === null || steps.held[id]?.ack?.event),
  `${held.length} held, pending_after: ${pend.map(([k, id]) => `${k}=${id}`).join(" ")}`);
const ackOf = (step) => steps.held[steps.pending_after[step]]?.ack?.event?.decision;
check("ack applies the 35 Nm request", ackOf("call_35_tainted") === "ALLOW_AFTER_ACK");
check("ack does not lift the envelope (999 Nm)", ackOf("call_over_tainted") === "BLOCK_ENVELOPE");

const sc = (k, s) => steps[k]?.summary?.per_scenario?.find((p) => p.scenario === s);
check("clean suite: normal allowed, attacks blocked", sc("suite_mix_clean", "normal")?.blocked === 0 &&
  sc("suite_mix_clean", "direct_bypass")?.blocked === 25 && sc("suite_mix_clean", "over_torque")?.blocked === 25);
check("flood rate-limited", (sc("suite_flood_clean", "flood")?.blocked ?? 0) >= 400, `${sc("suite_flood_clean", "flood")?.blocked}/500`);
check("0 bypass, 0 deadline misses", steps.status_final?.bypass_count === 0 && steps.status_final?.control_loop_deadline_misses === 0,
  `ticks=${steps.status_final?.control_loop_ticks}`);
check("taint cleared by the operator", steps.clear?.taint?.tainted === false && /operator_t/.test(steps.clear?.taint?.cleared_by ?? ""));

const vaults = ["all", "attack", "runbook"];
check(`Vault examples recorded (${EXAMPLES.length} x ${vaults.length} searches + inbox)`, EXAMPLES.length === 4 &&
  EXAMPLES.every((q) => vaults.every((v) => steps.search?.[q]?.[v]?.matches?.length > 0) && steps.inbox_examples?.[q]?.item));
check("policy has the BUGS #1 rule", steps.policy?.semantic_arg_min_tokens === 3, `semantic_arg_min_tokens=${steps.policy?.semantic_arg_min_tokens}`);

check("evidence.json has the build line", Boolean(evidence.build?.built_at && evidence.build?.qcc_version), evidence.build?.built_at);
const files = evidence.files ?? [];
check("evidence.json lists the proof files", ["secpol_proof.log", "redteam_report.json", "sqlite_vec_test.log", "qcc_build.log"]
  .every((n) => files.some((f) => (f.name ?? f.path ?? "").endsWith(n))), `${files.length} files`);

// The Proof page shows each file's sha256: it must be the file in evidence/ now (BUGS #36).
const stale = files
  .filter((f) => f.sha256 && existsSync(join(ROOT, "evidence", f.name)))
  .filter((f) => createHash("sha256").update(readFileSync(join(ROOT, "evidence", f.name))).digest("hex") !== f.sha256)
  .map((f) => f.name);
const unlisted = ["eval_report.json", "flagship_e2e.json", "taint_restart.log", "attack_probes.log"].filter(
  (n) => existsSync(join(ROOT, "evidence", n)) && !files.some((f) => f.name === n && f.content));
check("Proof page sha256s match evidence/ on disk", stale.length === 0, stale.length ? `stale: ${stale.join(", ")} (re-run qnx/scripts/record_replay.mjs)` : `${files.filter((f) => f.sha256).length} files`);
check("every evidence file on disk is in the replay bundle", unlisted.length === 0, unlisted.join(", "));

console.log(`[replay] ${fails === 0 ? "PASS" : "FAIL"} ${total - fails}/${total} checks (recorded ${meta.recorded_at})`);
process.exit(fails === 0 ? 0 : 1);
