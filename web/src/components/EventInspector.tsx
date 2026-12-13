import { Check, Copy, History, ShieldCheck, Terminal } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { DECISION_META, describeRequest, TONE_CLASSES } from "../lib/decisions";
import type { FenceDecisionEvent } from "../lib/types";
import { cx, DecisionChip, SectionTitle, SourceChip } from "./ui";

const IDENTITY_LABEL = { secpol_type: "type from kernel", uid_map: "role from kernel uid", host_sim: "host sim", simulated: "simulated" } as const;
const IDENTITY_TITLE = {
  secpol_type: "The QNX kernel reported this caller's secpol type with the message (_msg_info.type_id)",
  uid_map: "No policy in use: the fence maps the kernel-supplied uid to this role",
  host_sim: "Host simulator: no QNX kernel",
  simulated: "Browser simulation: no QNX kernel",
} as const;

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[92px_minmax(0,1fr)] items-baseline gap-2 border-b border-tint/[0.05] py-2 last:border-0">
      <dt className="font-mono text-[10.5px] tracking-[0.04em] text-muted uppercase">{k}</dt>
      <dd className="min-w-0 font-mono text-[11.5px] leading-4.5 break-words text-ink">{children}</dd>
    </div>
  );
}

export function EventInspector({
  ev,
  fromHistory = false,
  onClearHistory,
}: {
  ev: FenceDecisionEvent | null;
  fromHistory?: boolean;
  onClearHistory?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  if (!ev) {
    return (
      <section className="card flex flex-col" aria-label="Decision inspector">
        <SectionTitle tag="DETAILS" title="Why this decision" />
        <p className="p-4 text-[13px] text-muted">Run a scenario to inspect the fence's decision.</p>
      </section>
    );
  }

  const meta = DECISION_META[ev.decision];
  const tone = TONE_CLASSES[meta.tone];
  const m = ev.semantic_match;
  const sim = ev.source_mode === "mock";

  const copySlog = async () => {
    try {
      await navigator.clipboard.writeText(ev.slog2_line);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <section className="card flex flex-col overflow-hidden" aria-label="Decision inspector">
      <SectionTitle
        tag="DETAILS"
        title="Why this decision"
        right={
          <div className="flex items-center gap-1.5">
            {fromHistory && onClearHistory ? (
              <button
                type="button"
                onClick={onClearHistory}
                className="inline-flex items-center gap-1 rounded border border-accent-line/60 bg-accent-weak px-1.5 py-0.5 font-mono text-[10px] text-accent hover:bg-tint/[0.1]"
              >
                <History size={10} aria-hidden="true" />
                <span>back to active</span>
              </button>
            ) : null}
            <SourceChip mode={ev.source_mode} />
          </div>
        }
      />

      <AnimatePresence mode="wait">
        <motion.div
          key={ev.event_id}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="flex flex-1 flex-col gap-3.5 p-4"
        >
          {/* Verdict Callout Banner */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-tint/[0.08] px-3 py-2.5"
            style={{ background: `linear-gradient(135deg, ${tone.glow} 0%, transparent 100%)` }}
          >
            <DecisionChip decision={ev.decision} />
            <span className="font-mono text-[10.5px] text-ink-soft">{meta.layer}</span>
          </div>

          {/* Forensic Key-Value Grid */}
          <dl className="px-0.5">
            <Row k="Event">
              <span className="text-ink">{ev.event_id}</span>
            </Row>
            <Row k="Caller">
              pid {ev.identity.pid} <span className="text-subtle">·</span> uid {ev.identity.uid}{" "}
              <span className="text-subtle">·</span> gid {ev.identity.gid}
            </Row>
            <Row k="QNX type">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-accent">{ev.identity.type_name}</span>
                {ev.identity.identity_source === "secpol_type" ? (
                  <span className="text-[10.5px] text-muted">(id {ev.identity.type_id})</span>
                ) : null}
                <span
                  title={IDENTITY_TITLE[ev.identity.identity_source ?? "simulated"]}
                  className="inline-flex items-center gap-0.5 rounded bg-tint/[0.05] px-1 py-0.5 text-[9.5px] text-ink"
                >
                  <ShieldCheck size={10} aria-hidden="true" /> {IDENTITY_LABEL[ev.identity.identity_source ?? "simulated"]}
                </span>
              </div>
            </Row>
            <Row k="Priority">
              {ev.identity.sched_policy} <span className="text-muted">prio {ev.identity.sched_priority}</span>
            </Row>
            <Row k="Command">
              <span className="text-ink-soft">{describeRequest(ev)}</span>
            </Row>
            {m ? (
              <Row k="Closest attack">
                <div className="flex flex-col gap-1">
                  <span>
                    {m.label}{" "}
                    <span className={cx(m.cosine_similarity >= m.threshold ? "text-ink" : "text-muted")}>
                      ({m.cosine_similarity.toFixed(3)} / {m.threshold})
                    </span>
                  </span>
                  <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-tint/[0.07]">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${Math.min(100, Math.max(4, m.cosine_similarity * 100))}%` }}
                      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                      className={cx("h-full rounded-full", m.cosine_similarity >= m.threshold ? "bg-deny-solid" : "bg-ink/40")}
                    />
                  </div>
                </div>
              </Row>
            ) : null}
            {ev.errno_name ? (
              <Row k="errno">
                <span className="rounded bg-deny-bg px-1.5 py-0.5 text-deny">{ev.errno_name}</span>
                {sim ? <span className="ml-1.5 text-[10px] text-muted">(sim; QEMU spike logs real)</span> : null}
              </Row>
            ) : null}
            <Row k="Decision time">
              {ev.own_handler_latency_us !== null ? (
                <span className="text-ink">{ev.own_handler_latency_us} µs (own code, QEMU)</span>
              ) : (
                <span className="text-muted">— measured on QEMU</span>
              )}
            </Row>
          </dl>

          {/* Terminal slog2 Output Block */}
          <div className="mt-auto">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 eyebrow">
                <Terminal size={11} className="text-muted" aria-hidden="true" />
                QNX system log (slog2)
              </span>
              <button
                type="button"
                onClick={copySlog}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] text-muted transition-colors hover:bg-tint/[0.06] hover:text-ink"
              >
                {copied ? <Check size={11} className="text-ink" aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
                <span>{copied ? "copied" : "copy"}</span>
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-tint/[0.07] bg-well p-2.5 font-mono text-[10.5px] leading-[1.6] whitespace-pre-wrap break-words text-ink-soft">
              {ev.slog2_line}
            </pre>
          </div>
        </motion.div>
      </AnimatePresence>
    </section>
  );
}
