import { motion, useReducedMotion } from "motion/react";
import { useRef, type MouseEvent, type ReactNode } from "react";
import { cx } from "./ui";

/** Shared motion language: the landing page and every studio screen use these. */
export const EASE = [0.22, 1, 0.36, 1] as const;
export const SPRING_SNAPPY = { type: "spring" as const, stiffness: 420, damping: 34, mass: 0.65 };

/** Fade + rise + de-blur into view, once. */
export function Reveal({
  children,
  delay = 0,
  y = 20,
  x = 0,
  scale = 1,
  blur = true,
  className,
}: {
  children: ReactNode;
  delay?: number;
  y?: number;
  x?: number;
  scale?: number;
  blur?: boolean;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={reduce ? { opacity: 0 } : { opacity: 0, y, x, scale, filter: blur ? "blur(6px)" : "blur(0px)" }}
      whileInView={reduce ? { opacity: 1 } : { opacity: 1, y: 0, x: 0, scale: 1, filter: "blur(0px)" }}
      // "some", not a fraction: a block taller than the viewport (the policy listing is
      // ~12,000 px) can never be 18% visible, and stayed invisible (F-01 / A-11).
      viewport={{ once: true, amount: "some" }}
      transition={{ duration: 0.65, delay, ease: EASE }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** Cell whose surface and 1px hairline border illuminate smoothly under the cursor. */
export function Spotlight({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - r.left}px`);
    el.style.setProperty("--my", `${e.clientY - r.top}px`);
  };
  return (
    <div ref={ref} onMouseMove={onMove} className={cx("group relative overflow-hidden transition-colors duration-300", className)}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{ background: "radial-gradient(300px circle at var(--mx, 50%) var(--my, 50%), color-mix(in oklab, var(--af-tint) 7.5%, transparent), transparent 65%)" }}
      />
      <div
        aria-hidden="true"
        className="af-spotlight-border pointer-events-none absolute inset-0 z-10 rounded-[inherit] opacity-0 transition-opacity duration-300 group-hover:opacity-100"
      />
      <div className="relative h-full">{children}</div>
    </div>
  );
}

/** Brand mark. Hover motion is driven by the nearest `group` ancestor (the home link). */
export function Logo() {
  return (
    <span className="relative grid size-8 shrink-0 place-items-center rounded-lg border border-tint/[0.12] bg-[#0E1118] transition-[border-color,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03] group-hover:border-tint/25">
      <svg viewBox="0 0 32 32" className="size-6" aria-hidden="true">
        <path
          d="M5 9.5h11M5 16h7M5 22.5h11"
          stroke="#F4F5F7"
          strokeWidth="2.2"
          strokeLinecap="round"
          className="transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-[1px]"
        />
        <path d="M19.5 6v20" stroke="#F4F5F7" strokeOpacity="0.55" strokeWidth="2" strokeLinecap="round" strokeDasharray="2.5 3" />
        <circle
          cx="25.5"
          cy="16"
          r="2.75"
          fill="#F4F5F7"
          className="origin-[25.5px_16px] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-110"
        />
      </svg>
    </span>
  );
}

/** Hero-style grid substrate with travelling light beams, faded toward the bottom. */
export function GridBackdrop({ className = "absolute" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cx("af-grid-bg af-fade-top pointer-events-none inset-x-0 top-0 h-[560px] overflow-hidden", className)}>
      <span className="af-beam-x" style={{ top: 168, left: 0 }} />
      <span className="af-beam-x" style={{ top: 392, left: 0, animationDelay: "3.2s", animationDuration: "9s" }} />
      <span className="af-beam-y" style={{ left: 168, top: 0, animationDelay: "1s" }} />
      <span className="af-beam-y" style={{ right: 168, top: 0, animationDelay: "4s", animationDuration: "7.5s" }} />
      <div className="absolute inset-0" style={{ background: "radial-gradient(55% 60% at 50% 0%, var(--af-glow) 0%, transparent 70%)" }} />
    </div>
  );
}

/** Studio screen heading: same eyebrow → display title → lead cadence as the landing sections. */
export function PageHeader({
  eyebrow,
  meta,
  title,
  lead,
  aside,
}: {
  eyebrow: ReactNode;
  meta?: ReactNode;
  title: ReactNode;
  lead?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
      <div className="min-w-0">
        <Reveal y={10} blur={false}>
          <div className="mb-1.5 flex items-center gap-2">
            <span className="eyebrow text-accent">{eyebrow}</span>
            {meta ? (
              <>
                <span className="h-px w-6 bg-tint/15" aria-hidden="true" />
                <span className="font-mono text-[10.5px] text-muted">{meta}</span>
              </>
            ) : null}
          </div>
        </Reveal>
        <Reveal delay={0.05} y={18}>
          <h1 className="font-display text-[24px] leading-[1.12] font-semibold tracking-[-0.03em] text-ink md:text-[30px]">{title}</h1>
        </Reveal>
        {lead ? (
          <Reveal delay={0.11} y={14} blur={false}>
            <p className="mt-1.5 max-w-[76ch] text-[13px] leading-5 text-ink-soft">{lead}</p>
          </Reveal>
        ) : null}
      </div>
      {aside ? (
        <Reveal delay={0.16} y={10} blur={false} className="self-start md:self-end">
          {aside}
        </Reveal>
      ) : null}
    </div>
  );
}
