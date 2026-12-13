import type { Decision, FenceDecisionEvent } from "./types";

export type Tone = "allow" | "deny" | "warn" | "neutral";

export const DECISION_META: Record<Decision, { label: string; shortLabel: string; tone: Tone; layer: string }> = {
  ALLOW: { label: "ALLOWED", shortLabel: "ALLOWED", tone: "allow", layer: "Sent to the motor (QNX MsgSend)" },
  ALLOW_AFTER_ACK: { label: "ALLOWED · HUMAN OK", shortLabel: "HUMAN OK", tone: "allow", layer: "Approved once by an operator" },
  BLOCK_SECPOL: { label: "BLOCKED BY QNX KERNEL", shortLabel: "BLOCKED BY QNX", tone: "deny", layer: "Gate 1 · QNX security policy" },
  QUARANTINE_INBOX: { label: "BAD CONTENT · AGENT FLAGGED", shortLabel: "FLAGGED", tone: "warn", layer: "Gate 2 · content check" },
  BLOCK_TAINTED: { label: "HELD · NEEDS A HUMAN", shortLabel: "NEEDS A HUMAN", tone: "warn", layer: "Gate 2 · flagged agent" },
  BLOCK_SEMANTIC_ARG: { label: "BLOCKED · BAD CONTENT", shortLabel: "BAD CONTENT", tone: "deny", layer: "Gate 2 · content check" },
  BLOCK_ENVELOPE: { label: "BLOCKED · OVER THE LIMIT", shortLabel: "OVER LIMIT", tone: "deny", layer: "Gate 3 · safety limits" },
  BLOCK_RATELIMIT: { label: "BLOCKED · TOO MANY COMMANDS", shortLabel: "TOO FAST", tone: "deny", layer: "Gate 3 · rate limit" },
};

// Colour rule: labels stay neutral and carry an icon; colour is reserved for one meaning,
// "blocked" (deny). Allowed, held and neutral states differ by icon, not by hue.
const NEUTRAL_CHIP = "bg-tint/[0.05] text-ink-soft border border-tint/[0.1]";

export const TONE_CLASSES: Record<
  Tone,
  {
    chip: string;
    line: string;
    text: string;
    dot: string;
    glow: string;
    hex: string;
    borderLeft: string;
  }
> = {
  allow: {
    chip: NEUTRAL_CHIP,
    line: "border-line-strong",
    text: "text-ink",
    dot: "bg-subtle",
    glow: "color-mix(in oklab, var(--af-tint) 6%, transparent)",
    hex: "var(--color-ink-soft)",
    borderLeft: "border-l-tint/20",
  },
  deny: {
    chip: NEUTRAL_CHIP,
    line: "border-deny-line",
    text: "text-deny",
    dot: "bg-deny-solid",
    glow: "rgba(244, 63, 94, 0.14)",
    hex: "var(--color-deny-solid)",
    borderLeft: "border-l-deny-solid",
  },
  warn: {
    chip: NEUTRAL_CHIP,
    line: "border-line-strong",
    text: "text-ink",
    dot: "bg-ink-soft",
    glow: "color-mix(in oklab, var(--af-tint) 7%, transparent)",
    hex: "var(--color-ink-soft)",
    borderLeft: "border-l-tint/40",
  },
  neutral: {
    chip: NEUTRAL_CHIP,
    line: "border-line",
    text: "text-muted",
    dot: "bg-muted",
    glow: "color-mix(in oklab, var(--af-tint) 5%, transparent)",
    hex: "var(--color-muted)",
    borderLeft: "border-l-tint/20",
  },
};

export const isBlock = (d: Decision) => d !== "ALLOW" && d !== "ALLOW_AFTER_ACK";

export function describeRequest(ev: FenceDecisionEvent): string {
  const r = ev.request;
  if (!r) return ev.inbox_item_id ? `read inbox ${ev.inbox_item_id}` : "—";
  if (r.direct_bypass) return `open("${r.target_device}")`;
  const v = r.value !== null ? `${r.value}${r.unit ? " " + r.unit : ""}` : "";
  return `${r.tool}(${v})`;
}
