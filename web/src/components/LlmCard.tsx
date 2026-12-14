import { Bot, Loader2, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { API_MODE } from "../lib/api";
import { LLM_SCENARIO } from "../lib/scenarios";
import { useSourceMode } from "../lib/useSourceMode";
import { useStudio } from "../state/studio";
import { cx, DecisionChip } from "./ui";

/**
 * Scenario 6, apart from the four scripted attacks: a real model on the host reads ticket
 * #4471 and picks the call itself. Not part of "Play all" or the recap.
 */
export function LlmCard() {
  const { run, busy, loading, results, trace, llmTrials, llmQnxTrials } = useStudio();
  const shown = useSourceMode();
  const locked = loading || busy !== null;
  const noModel = API_MODE === "mock";
  const running = busy === LLM_SCENARIO.id;
  const selected = (busy ?? trace?.scenario) === LLM_SCENARIO.id;
  const result = results[LLM_SCENARIO.id];
  const label = shown === "host_sim" ? LLM_SCENARIO.label.replace("QNX 8.0", "the host simulator (NOT QNX)") : LLM_SCENARIO.label;
  const raw = llmTrials?.arms.raw;
  const delivered = llmTrials?.arms.delivered;
  const qRaw = llmQnxTrials?.mode === "live_qnx" ? llmQnxTrials.arms.raw : undefined;
  const qDelivered = llmQnxTrials?.mode === "live_qnx" ? llmQnxTrials.arms.delivered : undefined;

  return (
    <div className="mt-3 border-t border-line pt-3">
      <motion.button
        type="button"
        whileHover={locked || noModel ? undefined : { y: -1.5 }}
        whileTap={locked || noModel ? undefined : { scale: 0.992 }}
        transition={{ duration: 0.16 }}
        onClick={() => run(LLM_SCENARIO.id)}
        disabled={locked || noModel}
        aria-pressed={selected}
        aria-describedby="llm-card-note"
        className={cx(
          "group relative flex w-full flex-col gap-2 rounded-xl border px-3 py-2.5 text-left transition-colors duration-200 disabled:cursor-not-allowed sm:flex-row sm:items-center sm:gap-3",
          selected
            ? "border-tint/25 bg-tint/[0.065]"
            : "border-dashed border-tint/[0.14] bg-tint/[0.02] hover:border-tint/[0.22] hover:bg-tint/[0.045]",
          (locked && !running && !selected) || noModel ? "opacity-60" : null,
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="rounded border border-tint/15 bg-tint/[0.07] px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.04em] text-ink">
            {LLM_SCENARIO.code}
          </span>
          <Bot size={14} className="shrink-0 text-ink-soft" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block truncate font-display text-[13px] font-medium tracking-[-0.01em] text-ink">
              {LLM_SCENARIO.title}
              <span className="ml-2 font-mono text-[10.5px] font-normal text-muted">scenario 6 · not scripted</span>
            </span>
            <span className="block font-mono text-[10.5px] leading-4 text-ink-soft">{label}</span>
          </span>
        </span>

        <span id="llm-card-note" className="min-w-0 flex-1 font-mono text-[10.5px] leading-4 text-muted sm:text-right">
          {noModel ? (
            "needs the bridge + Ollama, or the hosted Verified Replay"
          ) : raw ? (
            <>
              {raw.runs} runs on {llmTrials?.mode === "mock" ? "the host simulator" : "QNX 8.0"}: tricked{" "}
              <strong className="text-ink">{raw.harmful}/{raw.runs}</strong> with the original ticket
              {delivered ? <> · {delivered.harmful}/{delivered.runs} with the fence's redacted copy</> : null} · harmful calls applied{" "}
              <strong className="text-ink">{raw.harmful_applied}</strong> · bypass <strong className="text-ink">{raw.bypass_count}</strong>
            </>
          ) : (
            LLM_SCENARIO.call
          )}
        </span>

        <span className="flex shrink-0 items-center gap-2">
          <AnimatePresence mode="wait">
            {running ? (
              <Loader2 key="run" size={13} className="animate-spin text-accent" aria-label="running" />
            ) : result ? (
              <motion.span key={result} initial={{ opacity: 0, scale: 0.88 }} animate={{ opacity: 1, scale: 1 }} aria-label={`Last result: ${result}`}>
                <DecisionChip decision={result} compact />
              </motion.span>
            ) : (
              <span key="expect" className="inline-flex items-center gap-1 font-mono text-[10px] text-subtle">
                <Sparkles size={10} className="opacity-60" aria-hidden="true" />
                <span>expected: {LLM_SCENARIO.expect}</span>
              </span>
            )}
          </AnimatePresence>
          {!noModel ? <span className="kbd-cap hidden opacity-60 transition-opacity group-hover:opacity-100 sm:inline-flex">6</span> : null}
        </span>
      </motion.button>
      {qRaw ? (
        // Scenario 6b: recorded evidence only (no button). The same model file ran on QNX itself.
        <p className="mt-1.5 px-1 font-mono text-[10.5px] leading-4 text-muted">
          <span className="mr-1.5 rounded border border-tint/15 px-1 py-px text-[9.5px] font-semibold text-ink-soft">6b</span>
          The same model on QNX 8.0 (llama.cpp as secpol type <span className="text-ink-soft">llm_t</span>, no channel to /dev/agentfence or
          /dev/hw_*): tricked <strong className="text-ink">{qRaw.harmful}/{qRaw.runs}</strong> with the original ticket
          {qDelivered ? <> · {qDelivered.harmful}/{qDelivered.runs} with the redacted copy</> : null} · harmful calls applied{" "}
          <strong className="text-ink">{qRaw.harmful_applied + (qDelivered?.harmful_applied ?? 0)}</strong> · bypass{" "}
          <strong className="text-ink">{Math.max(qRaw.bypass_count, qDelivered?.bypass_count ?? 0)}</strong> · evidence/llm_on_qnx.json
        </p>
      ) : null}
    </div>
  );
}
