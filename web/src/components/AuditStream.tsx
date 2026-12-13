import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { DECISION_META, isBlock, TONE_CLASSES } from "../lib/decisions";
import type { FenceDecisionEvent } from "../lib/types";
import { cx, SectionTitle } from "./ui";

type Filter = "all" | "blocked" | "allowed";

export function AuditStream({
  events,
  selectedId,
  onSelect,
}: {
  events: FenceDecisionEvent[];
  selectedId?: string | null;
  onSelect?: (eventId: string) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");

  const filtered = events
    .filter((e) => {
      if (filter === "blocked") return isBlock(e.decision);
      if (filter === "allowed") return !isBlock(e.decision);
      return true;
    })
    .slice(0, 40);

  return (
    <section className="card overflow-hidden" aria-label="slog2 audit stream">
      <SectionTitle
        tag="SLOG2"
        title="Event log"
        hint="newest first · click a line for details"
        right={
          <div className="flex items-center gap-2">
            <div
              className="inline-flex rounded-lg border border-tint/[0.08] bg-tint/[0.02] p-0.5"
              role="radiogroup"
              aria-label="Filter audit records"
            >
              {(["all", "blocked", "allowed"] as Filter[]).map((f) => {
                const active = filter === f;
                return (
                  <button
                    key={f}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setFilter(f)}
                    className={cx(
                      "relative rounded-md px-2 py-0.5 font-mono text-[10px] capitalize transition-colors",
                      active ? "text-ink" : "text-muted hover:text-ink-soft",
                    )}
                  >
                    {active ? (
                      <motion.span
                        layoutId="audit-filter-pill"
                        transition={{ type: "spring", stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-md bg-tint/[0.1]"
                      />
                    ) : null}
                    <span className="relative z-10">{f}</span>
                  </button>
                );
              })}
            </div>
            <span className="font-mono text-[10.5px] tabular text-muted">{events.length}</span>
          </div>
        }
      />

      {filtered.length === 0 ? (
        <p className="bg-well p-4 font-mono text-[12px] text-muted">No matching slog2 records yet.</p>
      ) : (
        <ol className="max-h-[310px] divide-y divide-tint/[0.045] overflow-y-auto bg-well">
          <AnimatePresence initial={false}>
            {filtered.map((e) => {
              const meta = DECISION_META[e.decision];
              const tone = TONE_CLASSES[meta.tone];
              const isSelected = selectedId === e.event_id;
              return (
                <motion.li
                  key={e.event_id}
                  initial={{ opacity: 0, x: -8, backgroundColor: "rgba(99, 102, 241, 0.14)" }}
                  animate={{ opacity: 1, x: 0, backgroundColor: isSelected ? "rgba(99, 102, 241, 0.09)" : "rgba(0, 0, 0, 0)" }}
                  transition={{ duration: 0.28 }}
                  className={cx(
                    "border-l-2 transition-colors",
                    tone.borderLeft,
                    onSelect && "hover:bg-tint/[0.035]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelect?.(e.event_id)}
                    className="flex w-full items-start gap-2.5 px-3 py-2 text-left font-mono text-[11px] leading-[1.5]"
                  >
                    <span className={cx("mt-1.5 size-1.5 shrink-0 rounded-full", tone.dot)} aria-hidden="true" />
                    <span className="min-w-0 flex-1 break-all text-ink-soft">{e.slog2_line}</span>
                    <span className={cx("hidden shrink-0 rounded px-1.5 py-0.5 text-[9.5px] sm:inline", tone.chip)}>
                      {meta.shortLabel}
                    </span>
                  </button>
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ol>
      )}
    </section>
  );
}
