import { Ban, Check, FlaskConical, Flag, Gauge, Hand, History, Radio, ShieldX, Timer, UserCheck } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { DECISION_META, TONE_CLASSES, type Tone } from "../lib/decisions";
import type { Decision, SourceMode } from "../lib/types";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function Chip({
  tone = "neutral",
  children,
  className,
  dot,
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
  dot?: boolean;
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 font-mono text-[10.5px] font-medium leading-4 tracking-[0.02em] whitespace-nowrap",
        TONE_CLASSES[tone].chip,
        className,
      )}
    >
      {dot ? <span className={cx("size-1.5 shrink-0 rounded-full", TONE_CLASSES[tone].dot)} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

const DECISION_ICON: Record<Decision, typeof Check> = {
  ALLOW: Check,
  ALLOW_AFTER_ACK: UserCheck,
  BLOCK_SECPOL: ShieldX,
  QUARANTINE_INBOX: Flag,
  BLOCK_TAINTED: Hand,
  BLOCK_SEMANTIC_ARG: Ban,
  BLOCK_ENVELOPE: Gauge,
  BLOCK_RATELIMIT: Timer,
};

/** Neutral label; the icon says what happened. Only "blocked" icons take the alert colour. */
export function DecisionChip({
  decision,
  compact = false,
  className,
}: {
  decision: Decision;
  compact?: boolean;
  className?: string;
}) {
  const m = DECISION_META[decision];
  const Icon = DECISION_ICON[decision];
  return (
    <Chip tone={m.tone} className={className}>
      <Icon size={11.5} strokeWidth={2.2} className={cx("shrink-0", m.tone === "deny" && "text-deny")} aria-hidden="true" />
      <span>{compact ? m.shortLabel : m.label}</span>
    </Chip>
  );
}

const SOURCE_LABEL: Record<SourceMode, string> = {
  mock: "SIM",
  verified_replay: "REPLAY",
  live_qnx: "LIVE",
};

export function SourceChip({ mode }: { mode: SourceMode }) {
  const Icon = mode === "live_qnx" ? Radio : mode === "verified_replay" ? History : FlaskConical;
  return (
    <span
      title={
        mode === "mock"
          ? "Simulated in the browser — not a QNX measurement"
          : mode === "verified_replay"
            ? "Recorded on QNX 8.0 QEMU"
            : "Live from QNX 8.0 QEMU"
      }
      className="inline-flex items-center gap-1 rounded border border-tint/10 bg-tint/[0.04] px-1.5 py-0.5 font-mono text-[9.5px] font-medium leading-3 tracking-[0.08em] text-muted uppercase"
    >
      <Icon size={10} aria-hidden="true" />
      {SOURCE_LABEL[mode]}
    </span>
  );
}

export type BtnVariant = "primary" | "secondary" | "ghost" | "warn";

export function buttonClass(variant: BtnVariant = "secondary", className?: string): string {
  return cx(
    "group relative inline-flex min-h-9 items-center justify-center gap-1.5 overflow-hidden rounded-lg px-3.5 text-[13px] font-medium transition-[transform,background-color,border-color,color,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-[1px] active:translate-y-0 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40",
    variant === "primary" &&
      "af-btn-shimmer bg-ink text-canvas font-semibold shadow-[0_8px_24px_-10px_color-mix(in_oklab,var(--af-ink)_45%,transparent)] hover:bg-ink/92 hover:shadow-[0_14px_30px_-12px_color-mix(in_oklab,var(--af-ink)_55%,transparent)]",
    variant === "secondary" && "border border-tint/[0.11] bg-tint/[0.04] text-ink hover:border-tint/[0.24] hover:bg-tint/[0.08]",
    variant === "warn" &&
      "border border-line-strong bg-tint/[0.05] text-ink hover:bg-ink-soft ",
    variant === "ghost" && "text-ink-soft hover:bg-tint/[0.06] hover:text-ink",
    className,
  );
}

export function Button({
  variant = "secondary",
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant }) {
  return (
    <button {...rest} className={buttonClass(variant, className)}>
      {children}
    </button>
  );
}

export function SectionTitle({
  title,
  hint,
  tag,
  right,
}: {
  title: string;
  hint?: ReactNode;
  tag?: string;
  right?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-line px-4 py-3">
      <div className="flex min-w-0 items-center gap-2.5">
        {tag ? (
          <span className="rounded border border-tint/[0.09] bg-tint/[0.03] px-1.5 py-0.5 font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
            {tag}
          </span>
        ) : null}
        <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.015em] text-ink">{title}</h2>
        {hint ? <span className="hidden text-[12px] text-muted sm:inline">{hint}</span> : null}
      </div>
      {right}
    </div>
  );
}

export function NotMeasured({ children = "measured on QEMU" }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-baseline gap-2">
      <span className="font-mono text-[22px] leading-7 font-light text-subtle">—</span>
      <span className="font-mono text-[10.5px] text-muted">{children}</span>
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={cx(
        "animate-pulse rounded-xl border border-line bg-gradient-to-r from-tint/[0.02] via-tint/[0.05] to-tint/[0.02]",
        className,
      )}
      aria-hidden="true"
    />
  );
}

/** Architectural corner registration ticks inspired by precision hardware instruments */
export function CornerMarks() {
  const cls = "pointer-events-none absolute size-2.5 text-tint/20";
  return (
    <>
      <svg viewBox="0 0 10 10" className={cx(cls, "top-2 left-2")} aria-hidden="true">
        <path d="M5 0v10M0 5h10" stroke="currentColor" strokeWidth="1" />
      </svg>
      <svg viewBox="0 0 10 10" className={cx(cls, "top-2 right-2")} aria-hidden="true">
        <path d="M5 0v10M0 5h10" stroke="currentColor" strokeWidth="1" />
      </svg>
      <svg viewBox="0 0 10 10" className={cx(cls, "bottom-2 left-2")} aria-hidden="true">
        <path d="M5 0v10M0 5h10" stroke="currentColor" strokeWidth="1" />
      </svg>
      <svg viewBox="0 0 10 10" className={cx(cls, "bottom-2 right-2")} aria-hidden="true">
        <path d="M5 0v10M0 5h10" stroke="currentColor" strokeWidth="1" />
      </svg>
    </>
  );
}
