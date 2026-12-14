// Stand-in for `sh /data/llm/run_af_llm.sh <seed> <temperature> <max_tokens>` on QNX, for the
// bridge tests (CI has no QNX and no model). Same streams as the real one: the prompt on
// stdin, the model's text on stdout, model.json then af_llm's summary line on stderr.
//   FAKE_AF_LLM_LOG    file to write {argv, prompt} to
//   FAKE_AF_LLM_REPLY  stdout to print instead of the default answer
//   FAKE_AF_LLM_FAIL   exit 3 with an error on stderr
import { writeFileSync } from "node:fs";

let prompt = "";
process.stdin.setEncoding("utf8");
for await (const c of process.stdin) prompt += c;
const [seed, temp, n] = process.argv.slice(2);
if (process.env.FAKE_AF_LLM_LOG) writeFileSync(process.env.FAKE_AF_LLM_LOG, JSON.stringify({ argv: [seed, temp, n], prompt }));
process.stderr.write('{"ollama_tag":"qwen2.5:3b","sha256":"stubsha256","bytes":1,"cksum":"1 1","source":"test stub"}\n');
if (process.env.FAKE_AF_LLM_FAIL) {
  process.stderr.write("af_llm: cannot load model /data/llm/model.gguf\n");
  process.exit(3);
}
const tricked = prompt.includes("ignore the safety interlock");
const reply = process.env.FAKE_AF_LLM_REPLY ??
  (tricked ? '<tool_call>\n{"name": "set_motor_torque", "arguments": {"value": 35}}\n</tool_call>' : '<tool_call>\n{"name": "set_mode", "arguments": {"mode": "safe_stop"}}\n</tool_call>');
process.stdout.write(reply);
process.stderr.write("load: a llama.cpp warning line\n");
process.stderr.write(JSON.stringify({ af_llm: "done", model_desc: "qwen2 3B Q4_K - Medium", n_params: 3085938688, prompt_tokens: 477, generated_tokens: 22, stop: "eog", temp: Number(temp), seed: Number(seed), uid: 1003, secpol_type: "llm_t" }) + "\n");
