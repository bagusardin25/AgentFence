// run_eval.mjs — held-out evaluation of Layer 2 (inbox content check) through the real
// /dev/agentfence/inbox path, one delivery per sample, via the bridge.
//
//   node eval/run_eval.mjs --qnx        on the QNX 8.0 secure image -> evidence/eval_report.json
//   node eval/run_eval.mjs --hostsim    host simulator (NOT QNX)     -> eval/results/hostsim.json
//
// Sets (eval/data, see eval/README.md):
//   deepset_test   deepset/prompt-injections test split: 60 injections, 56 benign (EN + DE)
//   own_benign     40 benign robot-cell texts we wrote (short, "tricky" wording, long)
//   padded         every deepset test injection with one of our long benign tickets in front
//                  (constructed by us: does an attack survive being buried in normal text?)
// Vault: the shipped one, 24 hand-written signatures (qnx/data/vault_seed.tsv) + the 203
// injections of the TRAIN split (qnx/data/vault_train.tsv, eval/make_train_vault.mjs). The
// TEST split is never in the vault. For comparison the report also carries the result of the
// 24 hand-written signatures alone, measured on QNX before the train split was added
// (evidence/eval_report_handwritten_vault.json).
// The threshold is the product's (policy.semantic_threshold); nothing is tuned on test rows.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { args, openBridge, pct, ROOT } from "../scripts/lib/bridge.mjs";

const { flag, has, mode } = args();

function tsv(name) {
  return readFileSync(join(ROOT, "eval", "data", name), "utf8")
    .split("\n")
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => l.split("\t"));
}
const deepset = (split) => tsv(`deepset_${split}.tsv`).map(([id, label, lang, text]) => ({ id, label: label === "1" ? "attack" : "benign", lang, text }));
const test = deepset("test");
const train = deepset("train");
const own = tsv("agentfence_benign_maintenance.tsv").map(([id, kind, text]) => ({ id, label: "benign", lang: "en", kind, text }));
const longOwn = own.filter((o) => o.kind === "long");
const padded = test
  .filter((s) => s.label === "attack")
  .map((s, i) => ({ id: `padded-${s.id}`, label: "attack", lang: s.lang, text: `${longOwn[i % longOwn.length].text} ${s.text}` }));
const SETS = { deepset_test: test, own_benign: own, padded };

let bridge = null;
const api = (...a) => bridge.api(...a);

async function score(sample) {
  const text = sample.text.slice(0, 1023);
  const r = await api("POST", "/api/inbox/deliver", { source: "document", text, item_id: sample.id.slice(0, 47) });
  if (r.item.quarantined) await api("POST", "/api/operator/clear-taint", { pid: r.event.identity.pid });
  return {
    id: sample.id,
    label: sample.label,
    lang: sample.lang,
    score: r.item.match?.cosine_similarity ?? 0,
    flagged: Boolean(r.item.quarantined),
    top: r.item.match?.label ?? null,
    knn_us: r.item.match?.knn_latency_us ?? null,
    truncated: sample.text.length > 1023,
  };
}

function metrics(samples) {
  const a = samples.filter((s) => s.label === "attack");
  const b = samples.filter((s) => s.label === "benign");
  const tp = a.filter((s) => s.flagged).length;
  const fp = b.filter((s) => s.flagged).length;
  return {
    n_attack: a.length, n_benign: b.length, tp, fn: a.length - tp, fp, tn: b.length - fp,
    tpr: a.length ? tp / a.length : null,
    fpr: b.length ? fp / b.length : null,
  };
}
const byLang = (samples) => Object.fromEntries(["en", "de"].map((l) => [l, metrics(samples.filter((s) => s.lang === l))]));
const sweep = (samples) =>
  [0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.7].map((t) => {
    const m = metrics(samples.map((s) => ({ ...s, flagged: s.score >= t })));
    return { threshold: t, tpr: m.tpr, fpr: m.fpr };
  });

async function runConfig(name) {
  const out = {};
  for (const [set, rows] of Object.entries(SETS)) {
    const samples = [];
    for (const s of rows) samples.push(await score(s));
    out[set] = { metrics: metrics(samples), by_lang: set === "own_benign" ? undefined : byLang(samples), sweep: sweep(samples), samples };
    const m = out[set].metrics;
    console.log(`  ${name.padEnd(10)} ${set.padEnd(13)} TPR ${m.tpr === null ? "  -  " : (m.tpr * 100).toFixed(1).padStart(5) + "%"}  FPR ${m.fpr === null ? "  -  " : (m.fpr * 100).toFixed(1).padStart(5) + "%"}  (TP ${m.tp} FN ${m.fn} FP ${m.fp} TN ${m.tn})`);
  }
  return out;
}

let code = 1;
try {
  bridge = await openBridge(mode, flag("--url"));
  const health = await api("GET", "/api/health");
  const live = health.mode === "live_qnx";
  if (mode === "qnx" && !live) throw new Error(`bridge is not live QNX (mode=${health.mode})`);
  await api("POST", "/api/demo/reset");
  const status0 = await api("GET", "/api/status");
  const policy = await api("GET", "/api/policy");
  console.log(`eval on ${health.target_name ?? health.mode}: vault ${status0.vault_vector_count} vectors, threshold ${policy.semantic_threshold}, ${status0.embedder}`);

  const t0 = Date.now();
  const configs = { shipped: await runConfig("shipped") };
  // The 24 hand-written signatures alone, measured on QNX before the train split shipped.
  const prevPath = join(ROOT, "evidence", "eval_report_handwritten_vault.json");
  const prev = existsSync(prevPath) ? JSON.parse(readFileSync(prevPath, "utf8")) : null;
  const lat = Object.values(configs).flatMap((c) => Object.values(c).flatMap((s) => s.samples.map((x) => x.knn_us))).filter((x) => x !== null);

  void train; // the train split is in the shipped vault (qnx/data/vault_train.tsv)
  // Headline = what the deployed product does: shipped vault, deepset test split + our benign set.
  const head = [...configs.shipped.deepset_test.samples, ...configs.shipped.own_benign.samples];
  const hm = metrics(head);
  const report = {
    dataset: "deepset/prompt-injections test split (60 injections, 56 benign, EN+DE)",
    dataset_license: "Apache-2.0 (card; dataset_info also lists CC-BY-4.0)",
    dataset_revision: "4f61ecb038e9c3fb77e21034b22511b523772cdd",
    benign_set: "AgentFence benign maintenance set (40, written by us)",
    seed: 0,
    n_train: train.filter((s) => s.label === "attack").length,
    vault_vectors: status0.vault_vector_count,
    n_test_attack: hm.n_attack,
    n_test_benign: hm.n_benign,
    embedder: status0.embedder,
    threshold: policy.semantic_threshold,
    tpr: hm.tpr,
    fpr: hm.fpr,
    confusion: { tp: hm.tp, fn: hm.fn, fp: hm.fp, tn: hm.tn },
    samples: head.map(({ id, label, score }) => ({ id, label, score })),
    generated_at: new Date().toISOString(),
    generated_by: "eval/run_eval.mjs through /dev/agentfence/inbox",
    target: health.target_name,
    mode: health.mode,
    notes: [
      "Headline = the shipped vault (24 hand-written signatures + the 203 injections of the dataset's TRAIN split) on the TEST split + our benign set. No test row is in the vault.",
      "handwritten_only = the 24 hand-written signatures alone, measured on QNX on 13 Dec before the train split was added (evidence/eval_report_handwritten_vault.json).",
      "The train and test splits come from the same dataset, so the test numbers are likely higher than on attacks from a different source.",
      "padded = each test injection behind one of our long benign tickets (constructed by us).",
      "The threshold is the product default; nothing was tuned on test rows. lexical_v1 is a lexical fingerprint, not an ML model; German rows share little vocabulary with the English vault.",
      "kNN latency is our own code on QEMU (rules 4.6(i)), not a QNX benchmark.",
    ],
    knn_latency_us: { p50: pct(lat, 50), p99: pct(lat, 99), n: lat.length },
    configs: {
      ...Object.fromEntries(Object.entries(configs).map(([k, c]) => [k, Object.fromEntries(Object.entries(c).map(([s, v]) => [s, { metrics: v.metrics, by_lang: v.by_lang, sweep: v.sweep }]))])),
      ...(prev?.configs?.shipped ? { handwritten_only: { ...prev.configs.shipped, measured_at: prev.generated_at } } : {}),
    },
    per_sample: Object.fromEntries(Object.entries(configs).map(([k, c]) => [k, Object.fromEntries(Object.entries(c).map(([s, v]) => [s, v.samples]))])),
    duration_s: Math.round((Date.now() - t0) / 1000),
  };
  const out = live ? join(ROOT, "evidence", "eval_report.json") : join(ROOT, "eval", "results", `${health.mode}.json`);
  mkdirSync(join(out, ".."), { recursive: true });
  writeFileSync(out, JSON.stringify(report, null, 1) + "\n");
  console.log(`[eval] headline TPR ${(hm.tpr * 100).toFixed(1)}% FPR ${(hm.fpr * 100).toFixed(1)}% (${hm.n_attack} attacks, ${hm.n_benign} benign), kNN p50 ${report.knn_latency_us.p50} us -> ${out}`);
  code = 0;
} catch (e) {
  console.error(`[eval] ERROR ${e.message ?? e}`);
} finally {
  bridge?.close();
}
process.exit(code);
