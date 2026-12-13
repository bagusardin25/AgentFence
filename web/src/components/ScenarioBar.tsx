import { ArrowRight, ListChecks, Loader2, Play, RotateCcw, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { SCENARIOS } from "../lib/scenarios";
import { LlmCard } from "./LlmCard";
import { useStudio } from "../state/studio";
import { Button, cx, DecisionChip } from "./ui";

// Steps of "Play all", in order. "ack" is the operator acknowledgement inside A2.
const PLAY_ORDER = ["normal", "direct_bypass", "poisoned_ticket", "ack", "over_torque", "flood"] as const;

export function ScenarioBar() {
  const { run, playAll, runSuite, reset, busy, loading, results, trace } = useStudio();
  const locked = loading || busy !== null;
  const playing = busy?.startsWith("play") ?? false;
  const playStep = playing ? busy!.slice(5) : "";
  const current = playing ? (playStep === "ack" ? "poisoned_ticket" : playStep) : busy ?? trace?.scenario ?? null;
  const playIndex = playing ? Math.max(0, PLAY_ORDER.indexOf(playStep as (typeof PLAY_ORDER)[number])) : -1;
  const done = SCENARIOS.filter((s) => results[s.id]).length;

  return (
    <section
      aria-label="Scenarios"
      className="card relative overflow-hidden p-3 sm:p-3.5"
    >
      <div className="flex flex-col gap-3 wide:flex-row wide:items-stretch">
        {/* Hero Play All CTA */}
        <Button
          variant="primary"
          onClick={playAll}
          disabled={locked}
          aria-busy={playing}
          className={`group min-h-12 px-4 py-2.5 wide:w-[214px] wide:flex-col wide:items-start wide:justify-center wide:gap-2 ${playing ? "disabled:opacity-100" : ""}`}
        >
          <span className="flex w-full items-center justify-between gap-2 text-[14px] font-semibold tracking-[-0.015em]">
            <span className="inline-flex items-center gap-2">
              {playing ? (
                <Loader2 size={15} className="animate-spin" aria-hidden="true" />
              ) : (
                <Play size={14} fill="currentColor" aria-hidden="true" />
              )}
              <span>{playing ? `Step 0${playIndex + 1} / 0${PLAY_ORDER.length}` : "Play all attacks"}</span>
            </span>
            {!playing ? (
              <ArrowRight
                size={14}
                className="transition-transform duration-200 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            ) : null}
          </span>
          <span className="hidden w-full items-center justify-between border-t border-canvas/15 pt-1.5 font-mono text-[10.5px] font-medium text-canvas/70 wide:flex">
            <span className="truncate">
              {playing
                ? playStep === "ack"
                  ? "operator_t ack"
                  : SCENARIOS.find((s) => s.id === playStep)?.title ?? "resetting..."
                : "Normal + A1–A4 · ~12s"}
            </span>
            {!playing ? (
              <span className="rounded bg-canvas/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-canvas/80">P</span>
            ) : null}
          </span>
        </Button>

        {/* 5 Scenario Trigger Cards */}
        <ul
          className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3 wide:grid-cols-5"
          aria-label={`${done} of ${SCENARIOS.length} scenarios run`}
        >
          {SCENARIOS.map((s, idx) => {
            const isRunning = (playing ? (playStep === "ack" ? "poisoned_ticket" : playStep) : busy) === s.id;
            const isSelected = current === s.id;
            const result = results[s.id];
            return (
              <li key={s.id} className={s.id === "normal" ? "col-span-2 sm:col-span-1" : undefined}>
                <motion.button
                  type="button"
                  whileHover={locked ? undefined : { y: -1.5 }}
                  whileTap={locked ? undefined : { scale: 0.985 }}
                  transition={{ duration: 0.16 }}
                  onClick={() => run(s.id)}
                  disabled={locked}
                  aria-pressed={isSelected}
                  className={cx(
                    "group relative flex h-full w-full flex-col items-start gap-1.5 rounded-xl border px-3 py-2.5 text-left transition-colors duration-200 disabled:cursor-not-allowed",
                    isSelected
                      ? "border-tint/25 bg-tint/[0.065] shadow-[inset_0_1px_0_color-mix(in_oklab,var(--af-tint)_12%,transparent)]"
                      : "border-tint/[0.07] bg-tint/[0.02] hover:border-tint/[0.16] hover:bg-tint/[0.045]",
                    locked && !isRunning && !isSelected && "opacity-55",
                  )}
                >
                  {isSelected ? (
                    <motion.span
                      layoutId="scenario-active-accent"
                      transition={{ type: "spring", stiffness: 400, damping: 32 }}
                      className="pointer-events-none absolute inset-x-3 top-0 h-[1.5px] rounded-full bg-gradient-to-r from-transparent via-accent to-transparent"
                    />
                  ) : null}

                  <span className="flex w-full items-center gap-1.5">
                    <span
                      className={cx(
                        "rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-[0.04em]",
                        s.id === "normal"
                          ? "border border-line-strong bg-tint/[0.05] text-ink"
                          : "border border-tint/15 bg-tint/[0.07] text-ink",
                      )}
                    >
                      {s.code}
                    </span>
                    {/* Titles wrap instead of being cut off ("Normal comm…") when five tiles share one row. */}
                    <span className="min-w-0 font-display text-[13px] leading-[1.2] font-medium tracking-[-0.01em] text-ink">
                      {s.title}
                    </span>
                    {isRunning ? (
                      <Loader2 size={13} className="ml-auto shrink-0 animate-spin text-accent" aria-label="running" />
                    ) : (
                      <span className="kbd-cap ml-auto hidden shrink-0 opacity-60 transition-opacity group-hover:opacity-100 sm:inline-flex wide:hidden min-[1600px]:inline-flex">
                        {idx + 1}
                      </span>
                    )}
                  </span>

                  <span className="line-clamp-1 font-mono text-[10.5px] text-muted transition-colors group-hover:text-ink-soft">
                    {s.call}
                  </span>

                  <div className="mt-auto flex w-full items-center pt-1">
                    <AnimatePresence mode="wait">
                      {result ? (
                        <motion.span
                          key={result}
                          initial={{ opacity: 0, scale: 0.88, y: 3 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.9 }}
                          transition={{ type: "spring", stiffness: 450, damping: 28 }}
                          aria-label={`Last result: ${result}`}
                        >
                          <DecisionChip decision={result} compact />
                        </motion.span>
                      ) : (
                        <motion.span
                          key="expect"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          className="inline-flex items-center gap-1 font-mono text-[10px] text-subtle"
                        >
                          <Sparkles size={10} className="opacity-60" aria-hidden="true" />
                          <span>expected: {s.expect}</span>
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.button>
              </li>
            );
          })}
        </ul>

        {/* Secondary Suite & Reset Controls */}
        <div className="flex gap-2 wide:w-[144px] wide:flex-col">
          <Button onClick={runSuite} disabled={locked} className="flex-1 text-[12.5px]" aria-describedby="suite-hint">
            {busy === "suite" ? (
              <Loader2 size={14} className="animate-spin text-accent" aria-hidden="true" />
            ) : (
              <ListChecks size={14} className="text-ink-soft" aria-hidden="true" />
            )}
            <span>Run suite</span>
          </Button>
          <span id="suite-hint" className="sr-only">
            Runs 25 normal, direct-bypass and over-torque calls each, plus a 500-call flood
          </span>
          <Button onClick={reset} disabled={locked} className="group flex-1 text-[12.5px]">
            <RotateCcw
              size={13.5}
              className="text-ink-soft transition-transform duration-300 group-hover:-rotate-90"
              aria-hidden="true"
            />
            <span>Reset</span>
          </Button>
        </div>
      </div>

      {/* Scenario 6: a real model instead of a script (not part of Play all) */}
      <LlmCard />

      {/* Animated Play All Progress Beam */}
      {playing ? (
        <div className="absolute inset-x-0 bottom-0 h-[2px] bg-tint/[0.06]" aria-hidden="true">
          <motion.div
            className="h-full bg-ink/70"
            initial={{ width: "0%" }}
            animate={{ width: `${((playIndex + 1) / PLAY_ORDER.length) * 100}%` }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          />
        </div>
      ) : null}
    </section>
  );
}
