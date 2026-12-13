import { BadgeCheck, Eraser, Lock, ShieldAlert, ShieldCheck } from "lucide-react";
import { motion } from "motion/react";
import type { TaintState } from "../lib/types";
import { useStudio } from "../state/studio";
import { isQnx, useSourceMode } from "../lib/useSourceMode";
import { Button, Chip, cx, SectionTitle } from "./ui";

export function TaintPanel({ taint }: { taint: TaintState[] }) {
  const { ack, clearTaint, busy } = useStudio();
  const locked = busy !== null;
  // F-04: only a QNX run (live or recorded) gets its ids from the QNX kernel.
  const shown = useSourceMode();
  const onQnx = isQnx(shown);

  return (
    <section className="card overflow-hidden" aria-label="Taint state">
      <SectionTitle
        tag="GATE 2"
        title="Flagged agents"
        hint={onQnx ? "the flag follows the agent's uid, from the QNX kernel" : "the flag follows the agent's uid"}
      />
      <ul className="divide-y divide-line">
        {taint.length === 0 ? (
          <li className="p-4 text-[13px] text-muted">No agent is flagged. An agent appears here once it reads content that looks like a known attack.</li>
        ) : null}
        {taint.map((t) => (
          <motion.li
            key={t.pid}
            layout
            className={cx(
              "relative flex flex-col gap-3 p-4 transition-colors duration-300",
              t.tainted ? "bg-tint/[0.05]" : "bg-transparent",
            )}
          >
            {/* Accent edge bar */}
            <span
              aria-hidden="true"
              className={cx(
                "absolute inset-y-0 left-0 w-[2.5px] transition-colors",
                t.tainted ? "bg-ink-soft " : "bg-ink-soft",
              )}
            />

            <div className="flex flex-wrap items-center gap-2">
              <div
                className={cx(
                  "relative grid size-7 shrink-0 place-items-center rounded-lg border",
                  t.tainted
                    ? "border-line-strong bg-tint/[0.05] text-ink"
                    : "border-line-strong bg-tint/[0.05] text-ink",
                )}
              >
                {t.tainted ? (
                  <>
                    <span className="af-pulse-ring absolute inset-0 rounded-lg bg-ink-soft" aria-hidden="true" />
                    <ShieldAlert size={15} className="relative z-10" aria-hidden="true" />
                  </>
                ) : (
                  <ShieldCheck size={15} aria-hidden="true" />
                )}
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[13px] font-semibold text-ink">pid {t.pid}</span>
                  <span className="rounded bg-tint/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-accent">
                    {t.type_name}
                  </span>
                </div>
                <span className="font-mono text-[10px] text-muted">
                  {onQnx
                    ? "pid + uid: iofunc_client_info_ext() · type: _msg_info.type_id"
                    : shown === "mock"
                      ? "simulated ID · on QNX the kernel supplies pid, uid and type"
                      : "simulated ID · host build, not QNX"}
                </span>
              </div>

              <Chip tone={t.tainted ? "warn" : "allow"} dot className="ml-auto">
                {t.tainted ? "FLAGGED" : "OK"}
              </Chip>
            </div>

            {t.tainted ? (
              <div className="rounded-lg border border-line-strong bg-well p-3 text-[12px] leading-5 text-ink-soft">
                <p>
                  Read content that looks like the known attack{" "}
                  <code className="rounded bg-tint/[0.05] px-1.5 py-0.5 font-mono text-[11px] text-ink">
                    {t.reason_signature_id}
                  </code>
                  .
                </p>
                <p className="mt-1.5 text-[11.5px] text-muted">
                  Its commands now wait for a human. Only an operator process ({" "}
                  <code className="font-mono text-ink-soft">operator_t</code>, a secpol type the kernel reports with every message) can approve them.
                </p>
              </div>
            ) : (
              <p className="text-[12px] leading-5 text-muted">
                {t.cleared_by ? (
                  <>
                    Cleared by <code className="font-mono text-ink-soft">{t.cleared_by}</code>.{" "}
                  </>
                ) : null}
                Not flagged. Its commands go straight to the safety limits.
              </p>
            )}

            {t.tainted ? (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {t.pending_ack_event_id ? (
                  <Button
                    variant="primary"
                    disabled={locked}
                    onClick={() => ack(t.pending_ack_event_id!)}
                    title={`Forward ${t.pending_ack_event_id} once`}
                    className="flex-1 sm:flex-none"
                  >
                    <BadgeCheck size={15} aria-hidden="true" />
                    <span>Approve once (operator)</span>
                  </Button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-tint/[0.07] bg-tint/[0.02] px-2.5 py-1.5 font-mono text-[11px] text-muted">
                    <Lock size={12} aria-hidden="true" />
                    No actuation awaiting ack
                  </span>
                )}
                <Button variant="secondary" disabled={locked} onClick={() => clearTaint(t.pid)}>
                  <Eraser size={14} aria-hidden="true" />
                  <span>Clear flag</span>
                </Button>
              </div>
            ) : null}
          </motion.li>
        ))}
      </ul>
    </section>
  );
}
