import { BadgeCheck, Eraser, FileText, Lock, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { evidenceAnchor } from "../lib/links";
import { restartFacts } from "../lib/proof";
import type { EvidenceBundle, TaintState } from "../lib/types";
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
      <RestartProof />
    </section>
  );
}

// The flag is keyed on the agent's kernel-supplied uid, not its pid: killing and restarting the
// agent does not clear it. Shown from evidence/taint_restart.log, recorded on the secure image.
function RestartProof() {
  const [bundle, setBundle] = useState<EvidenceBundle | null>(null);
  useEffect(() => {
    api.evidence().then(setBundle, () => setBundle(null));
  }, []);
  const r = restartFacts(bundle);
  if (!r) return null;
  const steps = [
    { icon: ShieldAlert, text: <>pid <span className="font-mono">{r.oldPid}</span> reads the poisoned ticket and is flagged</> },
    { icon: RotateCcw, text: <>the agent is killed; a new one starts as pid <span className="font-mono">{r.newPid}</span></> },
    {
      icon: Lock,
      text: (
        <>
          it asks for 35 Nm: <strong className="font-medium text-ink">{r.decision === "BLOCK_TAINTED" ? "still held for a human" : r.decision}</strong>
          {r.motorNm != null ? <>, the motor stays at {r.motorNm} Nm</> : null}
        </>
      ),
    },
  ];
  return (
    <div className="border-t border-line bg-tint/[0.015] px-4 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="eyebrow">Restart test · recorded on QNX 8.0</p>
        <a href={evidenceAnchor("taint_restart.log")} className="inline-flex items-center gap-1 font-mono text-[10.5px] text-ink-soft underline decoration-tint/30 underline-offset-2 hover:text-ink">
          <FileText size={11} aria-hidden="true" />
          taint_restart.log
        </a>
      </div>
      <ol className="mt-2.5 space-y-1.5">
        {steps.map((s, i) => {
          const Icon = s.icon;
          return (
            <li key={i} className="flex items-start gap-2 text-[12px] leading-5 text-ink-soft">
              <Icon size={13} className="mt-[3px] shrink-0 text-muted" aria-hidden="true" />
              <span>{s.text}</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-[11.5px] leading-5 text-muted">
        The flag follows uid {r.uid}, which the kernel supplies. A new process of the same agent gets no clean slate.
      </p>
    </div>
  );
}
