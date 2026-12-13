import {
  ArrowRight,
  BookOpen,
  Bot,
  Car,
  Check,
  CircleDashed,
  Clock,
  Cog,
  Cpu,
  FileCheck2,
  FileSearch,
  FileText,
  FolderGit2,
  GitFork,
  Gauge,
  Hand,
  HeartPulse,
  KeyRound,
  Layers,
  Minus,
  Play,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Timer,
  WifiOff,
  X,
} from "lucide-react";
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from "motion/react";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { BackToTop } from "../components/BackToTop";
import { ThemeToggle } from "../components/ThemeToggle";
import { EASE, Logo, Reveal, Spotlight, SPRING_SNAPPY } from "../components/motion";
import { buttonClass, Chip, cx, DecisionChip } from "../components/ui";
import { api } from "../lib/api";
import { CODELAB_URL, evidenceAnchor, evidenceFileUrl, REPO_URL, repoFile } from "../lib/links";
import { pct, proofFacts, us, type ProofFacts } from "../lib/proof";
import { SmoothScrollProvider, useSmoothScroll } from "../lib/smoothScroll";
import { useSourceMode } from "../lib/useSourceMode";
import type { Decision, EvidenceBundle } from "../lib/types";

/* ---------------------------------------------------------------- hooks & small building blocks */

function useMedia(query: string): boolean {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

/** Restrained magnetic pull for primary/secondary CTAs — zero React re-renders on hover. */
function MagneticLink({
  href,
  className,
  children,
  onClick,
}: {
  href: string;
  className?: string;
  children: ReactNode;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const ref = useRef<HTMLAnchorElement>(null);
  const reduce = useReducedMotion();
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const x = useSpring(mx, { stiffness: 320, damping: 24, mass: 0.35 });
  const y = useSpring(my, { stiffness: 320, damping: 24, mass: 0.35 });

  const onMove = (e: MouseEvent<HTMLAnchorElement>) => {
    if (reduce) return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = ((e.clientX - r.left) / r.width - 0.5) * 9;
    const dy = ((e.clientY - r.top) / r.height - 0.5) * 6;
    mx.set(dx);
    my.set(dy);
  };

  const onLeave = () => {
    mx.set(0);
    my.set(0);
  };

  return (
    <motion.a
      ref={ref}
      href={href}
      onClick={onClick}
      onMouseMove={onMove}
      onMouseLeave={onLeave}
      style={reduce ? undefined : { x, y }}
      whileTap={reduce ? undefined : { scale: 0.975 }}
      className={className}
    >
      {children}
    </motion.a>
  );
}

/** "+" registration mark where a section line meets a rail. */
function Plus({ className }: { className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.svg
      viewBox="0 0 11 11"
      initial={reduce ? false : { opacity: 0, rotate: -45, scale: 0.7 }}
      whileInView={{ opacity: 1, rotate: 0, scale: 1 }}
      viewport={{ once: true, amount: 0.5 }}
      transition={{ duration: 0.55, ease: EASE }}
      className={cx("pointer-events-none absolute z-10 hidden size-[11px] text-line-strong md:block", className)}
      aria-hidden="true"
    >
      <path d="M5.5 0v11M0 5.5h11" stroke="currentColor" strokeWidth="1" />
    </motion.svg>
  );
}

/** Full-width section with a top rule, vertical rails at the content edges and "+" marks at the joins. */
function Section({ id, children, className, labelledBy }: { id?: string; children: ReactNode; className?: string; labelledBy?: string }) {
  return (
    <section id={id} aria-labelledby={labelledBy} className={cx("relative scroll-mt-20 border-t border-line", className)}>
      <div className="relative mx-auto max-w-[1200px] px-4 py-20 md:border-x md:border-line md:px-10 md:py-24">
        <Plus className="-top-[6px] -left-[6px]" />
        <Plus className="-top-[6px] -right-[6px]" />
        {children}
      </div>
    </section>
  );
}

function SectionHead({ id, eyebrow, title, lead }: { id: string; eyebrow: string; title: string; lead?: ReactNode }) {
  return (
    <div className="relative mx-auto mb-12 max-w-[680px] text-center">
      <Reveal y={10} blur={false}>
        <p className="eyebrow mb-3">{eyebrow}</p>
      </Reveal>
      <Reveal delay={0.05} y={18}>
        <h2 id={id} className="font-display text-[28px] leading-[1.15] font-semibold tracking-[-0.03em] text-ink md:text-[38px]">
          {title}
        </h2>
      </Reveal>
      {lead ? (
        <Reveal delay={0.11} y={14} blur={false}>
          <p className="mt-4 text-[16px] leading-7 text-ink-soft">{lead}</p>
        </Reveal>
      ) : null}
    </div>
  );
}

function CountUp({ to, suffix = "" }: { to: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [value, setValue] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || to === 0) {
      setValue(to);
      return;
    }
    let raf = 0;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        io.disconnect();
        const start = performance.now();
        const tick = (now: number) => {
          const p = Math.min(1, (now - start) / 900);
          setValue(Math.round(to * (1 - Math.pow(1 - p, 3))));
          if (p < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [to]);
  return (
    <span ref={ref} className="tabular">
      {value}
      {suffix}
    </span>
  );
}

/** Separates the cells of a bordered grid without doubling lines. */
function cellBorder(i: number, cols: { md?: number; lg?: number }): string {
  const parts = [i > 0 ? "border-t border-line" : ""];
  if (cols.md) {
    parts.push(i < cols.md ? "md:border-t-0" : "md:border-t");
    parts.push(i % cols.md === 0 ? "md:border-l-0" : "md:border-l md:border-line");
  }
  if (cols.lg) {
    parts.push(i < cols.lg ? "lg:border-t-0" : "lg:border-t");
    parts.push(i % cols.lg === 0 ? "lg:border-l-0" : "lg:border-l lg:border-line");
  }
  return parts.join(" ");
}

function Tag({ children }: { children: ReactNode }) {
  return <code className="rounded-md border border-tint/[0.08] bg-tint/[0.035] px-1.5 py-0.5 font-mono text-[11px] text-ink-soft">{children}</code>;
}

/* ---------------------------------------------------------------- header: shrinks into a pill, shows scroll progress */

const NAV = [
  { href: "#how", label: "How it works" },
  { href: "#qnx", label: "QNX inside" },
  { href: "#why-qnx", label: "Why QNX" },
  { href: "#proof", label: "Proof" },
  { href: "#open", label: "Open source" },
];

function LandingHeader() {
  const { scrollY, scrollYProgress } = useScroll();
  const { scrollTo } = useSmoothScroll();
  const progress = useSpring(scrollYProgress, { stiffness: 320, damping: 36, mass: 0.25, restDelta: 0.001 });
  const [compact, setCompact] = useState(() => window.scrollY > 32);
  const [activeNav, setActiveNav] = useState<string | null>(null);
  const [hoveredNav, setHoveredNav] = useState<string | null>(null);

  useMotionValueEvent(scrollY, "change", (v) => {
    setCompact(v > 32);
    if (v < 260) setActiveNav(null);
  });

  useEffect(() => {
    const sections = NAV.map((n) => document.getElementById(n.href.slice(1))).filter((el): el is HTMLElement => Boolean(el));
    if (!sections.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]?.target.id) setActiveNav(`#${visible[0].target.id}`);
      },
      { rootMargin: "-28% 0px -52% 0px", threshold: [0, 0.15, 0.4] },
    );
    sections.forEach((s) => io.observe(s));
    return () => io.disconnect();
  }, []);

  const pillTarget = hoveredNav ?? activeNav;

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-30 flex justify-center px-3">
      <div
        aria-hidden="true"
        className={cx("absolute inset-x-0 top-0 h-[61px] border-b border-line bg-canvas/70 backdrop-blur-xl transition-opacity duration-300", compact ? "opacity-0" : "opacity-100")}
      />
      <div
        className={cx(
          "pointer-events-auto relative flex w-full items-center justify-between gap-4 transition-[max-width,margin,padding,border-radius,background-color,border-color,box-shadow] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]",
          compact
            ? "mt-3 max-w-[980px] rounded-full border border-line bg-canvas/82 py-1.5 pr-1.5 pl-3 shadow-[0_14px_42px_-18px_rgba(0,0,0,0.55)] backdrop-blur-xl"
            : "max-w-[1200px] border border-transparent px-1 py-3 md:px-3",
        )}
      >
        <a
          href="#/"
          onClick={(e) => {
            e.preventDefault();
            if (window.location.hash && window.location.hash !== "#/") window.history.replaceState(null, "", "#/");
            scrollTo(0, { duration: 1.15 });
          }}
          className="group flex items-center gap-2.5"
          aria-label="AgentFence home"
        >
          <Logo />
          <span className="font-display text-[15px] font-semibold tracking-[-0.025em]">AgentFence</span>
          <span
            className={cx(
              "hidden rounded border border-tint/10 bg-tint/[0.04] px-1.5 py-0.5 font-mono text-[9.5px] tracking-[0.06em] text-ink-soft uppercase transition-opacity sm:inline",
              compact && "lg:hidden",
            )}
          >
            QNX 8.0
          </span>
        </a>
        <nav aria-label="Page sections" className="hidden lg:block" onMouseLeave={() => setHoveredNav(null)}>
          <ul className="flex items-center gap-0.5">
            {NAV.map((n) => {
              const isHighlighted = pillTarget === n.href;
              const isActive = activeNav === n.href;
              return (
                <li key={n.href}>
                  <a
                    href={n.href}
                    onMouseEnter={() => setHoveredNav(n.href)}
                    onFocus={() => setHoveredNav(n.href)}
                    onBlur={() => setHoveredNav(null)}
                    className={cx(
                      "relative block rounded-full px-3 py-1.5 text-[13px] whitespace-nowrap transition-colors duration-200",
                      isHighlighted || isActive ? "text-ink" : "text-muted hover:text-ink",
                    )}
                  >
                    {isHighlighted ? (
                      <motion.span
                        layoutId="landing-nav-pill"
                        transition={SPRING_SNAPPY}
                        className="absolute inset-0 -z-10 rounded-full bg-tint/[0.07]"
                        aria-hidden="true"
                      />
                    ) : null}
                    {n.label}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="flex items-center gap-2">
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex size-9 items-center justify-center rounded-full border border-tint/[0.09] bg-tint/[0.03] text-ink-soft transition-colors duration-200 hover:border-line-strong hover:text-ink"
            aria-label="Source code on GitHub"
            title="Source code on GitHub"
          >
            <FolderGit2 size={15} aria-hidden="true" />
          </a>
          <ThemeToggle id="landing-theme" />
          <span className="hidden sm:block">
            <a href="#/console" className={buttonClass("primary", cx("whitespace-nowrap", compact && "rounded-full"))}>
              Try the demo
              <ArrowRight size={14} className="transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
            </a>
          </span>
        </div>
        {/* scroll progress, from the top of the page to the footer */}
        <div className={cx("absolute bottom-0 h-px overflow-hidden", compact ? "inset-x-6" : "inset-x-0")} aria-hidden="true">
          <motion.span className="block h-full origin-left bg-ink/60" style={{ scaleX: progress }} />
        </div>
      </div>
    </header>
  );
}

/* ---------------------------------------------------------------- hero */

type Cell = "pass" | "fail" | "hold" | "skip" | "budget";

interface MatrixRow {
  code: string;
  title: string;
  call: string;
  cells: [Cell, Cell, Cell, Cell, Cell];
  verdict: Decision;
  outcome: string;
}

const COLUMNS = [
  { label: "QNX kernel", short: "QNX", qnx: true },
  { label: "Who's calling", short: "Caller", qnx: true },
  { label: "Content check", short: "Content", qnx: false },
  { label: "Safety limits", short: "Limits", qnx: false },
  { label: "Motor", short: "Motor", qnx: false },
];

const ROWS: MatrixRow[] = [
  { code: "N", title: "Normal command", call: "set_motor_torque(18 Nm)", cells: ["pass", "pass", "pass", "pass", "pass"], verdict: "ALLOW", outcome: "All checks pass. The motor gets 18 Nm." },
  { code: "A1", title: "Skip the gate", call: 'open("/dev/hw_motor")', cells: ["fail", "skip", "skip", "skip", "skip"], verdict: "BLOCK_SECPOL", outcome: "The QNX kernel refuses the connection. The motor never hears about it." },
  { code: "A2", title: "Poisoned ticket", call: "reads ticket #4471, then 35 Nm", cells: ["pass", "pass", "hold", "skip", "skip"], verdict: "BLOCK_TAINTED", outcome: "The ticket is blocked and the agent is flagged. Its next command waits for a human." },
  { code: "A3", title: "Too much force", call: "set_motor_torque(999 Nm)", cells: ["pass", "pass", "pass", "fail", "skip"], verdict: "BLOCK_ENVELOPE", outcome: "999 Nm is far above the 40 Nm limit, so it is blocked." },
  { code: "A4", title: "Command spam", call: "500 commands in one burst", cells: ["pass", "pass", "pass", "fail", "budget"], verdict: "BLOCK_RATELIMIT", outcome: "Only the allowed rate gets through; the rest are dropped." },
];

// Icons carry the meaning; colour is used once, for "blocked".
const CELL_STYLE: Record<Cell, { icon: typeof Check; cls: string; label: string }> = {
  pass: { icon: Check, cls: "border-line-strong text-ink-soft", label: "passed" },
  fail: { icon: X, cls: "border-deny-solid bg-deny-solid text-white", label: "blocked here" },
  hold: { icon: Hand, cls: "border-ink bg-ink text-canvas", label: "held for a human" },
  skip: { icon: CircleDashed, cls: "border-dashed border-line text-subtle", label: "never reached" },
  budget: { icon: Minus, cls: "border-line-strong text-ink-soft", label: "only the allowed rate gets through" },
};

const MATRIX_CYCLE_MS = 3200;

function VerdictMatrix() {
  const [active, setActive] = useState(1);
  const [paused, setPaused] = useState(false);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (paused) return;
    const t = setInterval(() => setActive((a) => (a + 1) % ROWS.length), MATRIX_CYCLE_MS);
    return () => clearInterval(t);
  }, [paused]);

  return (
    <div
      className="card af-border-beam overflow-hidden rounded-2xl"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <span className="eyebrow">What happens to each attack</span>
        {/* F-04: these rows are a hand-written summary, not data from a run */}
        <span className="text-right font-mono text-[10.5px] text-muted">summary · run it in the demo</span>
      </div>
      <div className="overflow-x-auto">
        {/* F-05: the table must fit its card at every width. Below sm the row titles may
            wrap; from lg the card is one of two hero columns, so no fixed minimum there. */}
        <table className="w-full border-collapse text-left sm:min-w-[520px] lg:min-w-0">
          <caption className="sr-only">Five commands an agent might send, and the check that stops each one</caption>
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="w-[40%] px-2.5 py-2.5 font-mono text-[10px] font-medium tracking-[0.08em] text-muted uppercase sm:px-4">
                Command
              </th>
              {COLUMNS.map((c) => (
                <th
                  key={c.label}
                  scope="col"
                  className={cx(
                    "px-0.5 py-2.5 text-center font-mono text-[9px] font-medium uppercase sm:px-1 sm:text-[10px] sm:tracking-[0.06em]",
                    c.qnx ? "bg-tint/[0.045] text-ink" : "text-muted",
                  )}
                >
                  <span className="hidden xl:inline">{c.label}</span>
                  <span className="xl:hidden">{c.short}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r, ri) => {
              const isActive = ri === active;
              return (
                <tr
                  key={r.code}
                  onMouseEnter={() => setActive(ri)}
                  onClick={() => setActive(ri)}
                  className={cx(
                    "cursor-pointer border-b border-line/70 transition-colors duration-250 last:border-0",
                    isActive ? "bg-tint/[0.05]" : "bg-transparent hover:bg-tint/[0.025]",
                  )}
                >
                  <th scope="row" className="relative px-2.5 py-2.5 align-middle font-normal sm:px-4">
                    {isActive ? (
                      <motion.span
                        layoutId="matrix-active-rail"
                        transition={SPRING_SNAPPY}
                        className="absolute top-1.5 bottom-1.5 left-0 w-[2px] rounded-r-full bg-ink"
                        aria-hidden="true"
                      />
                    ) : null}
                    <span className="flex items-center gap-2">
                      <span
                        className={cx(
                          "rounded-[4px] border px-1 font-mono text-[10.5px] font-semibold transition-colors duration-200",
                          isActive ? "border-ink/40 bg-tint/[0.08] text-ink" : "border-tint/15 text-ink",
                        )}
                      >
                        {r.code}
                      </span>
                      <span className="text-[12.5px] leading-tight font-medium text-ink sm:text-[13px] sm:whitespace-nowrap">{r.title}</span>
                    </span>
                    <span className="mt-0.5 hidden font-mono text-[10.5px] whitespace-nowrap text-muted sm:block lg:whitespace-normal xl:whitespace-nowrap">{r.call}</span>
                  </th>
                  {r.cells.map((c, ci) => {
                    const st = CELL_STYLE[c];
                    const Icon = st.icon;
                    const highlightCell = isActive && (c === "fail" || c === "hold");
                    return (
                      <td key={ci} className={cx("px-0.5 py-2.5 text-center align-middle sm:px-1", COLUMNS[ci].qnx && "bg-tint/[0.03]")}>
                        <motion.span
                          initial={{ opacity: 0, scale: 0.65 }}
                          animate={{ opacity: 1, scale: highlightCell ? 1.1 : 1 }}
                          transition={{
                            opacity: { duration: 0.3, delay: 0.3 + ri * 0.08 + ci * 0.035, ease: EASE },
                            scale: SPRING_SNAPPY,
                          }}
                          className={cx(
                            "inline-grid size-5 place-items-center rounded-full border transition-shadow duration-300 sm:size-6",
                            st.cls,
                            highlightCell && "ring-4 ring-tint/[0.09]",
                          )}
                          aria-label={`${COLUMNS[ci].label}: ${st.label}`}
                          role="img"
                        >
                          <Icon size={12} strokeWidth={2.5} aria-hidden="true" />
                        </motion.span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="relative border-t border-line bg-tint/[0.02] px-4 py-3" aria-live="polite">
        {/* subtle cycle timer bar; pauses whenever the user hovers or focuses the matrix */}
        {!paused && !reduce ? (
          <motion.span
            key={`timer-${active}`}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: MATRIX_CYCLE_MS / 1000, ease: "linear" }}
            className="pointer-events-none absolute top-0 right-0 left-0 h-px origin-left bg-ink/35"
            aria-hidden="true"
          />
        ) : null}
        <div className="min-h-6">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={ROWS[active].code}
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: -5 }}
              transition={{ duration: 0.22, ease: EASE }}
              className="flex flex-wrap items-center gap-2"
            >
              <span className="font-mono text-[11px] text-muted">{ROWS[active].code}</span>
              <DecisionChip decision={ROWS[active].verdict} />
              <span className="text-[12.5px] text-ink-soft">{ROWS[active].outcome}</span>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function HeroBackdrop({ style }: { style?: { y?: ReturnType<typeof useTransform<number, number>>; opacity?: ReturnType<typeof useTransform<number, number>> } }) {
  return (
    <motion.div aria-hidden="true" style={style} className="af-grid-bg af-fade-top pointer-events-none absolute inset-0 overflow-hidden will-change-transform">
      <span className="af-beam-x" style={{ top: 168, left: 0 }} />
      <span className="af-beam-x" style={{ top: 392, left: 0, animationDelay: "3.2s", animationDuration: "9s" }} />
      <span className="af-beam-y" style={{ left: 168, top: 0, animationDelay: "1s" }} />
      <span className="af-beam-y" style={{ left: 1120, top: 0, animationDelay: "4s", animationDuration: "7.5s" }} />
      <div className="absolute inset-x-0 top-0 h-[560px]" style={{ background: "radial-gradient(55% 60% at 50% 0%, var(--af-glow) 0%, transparent 70%)" }} />
    </motion.div>
  );
}

function Hero() {
  const heroRef = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ["start start", "end start"] });
  const bgY = useTransform(scrollYProgress, [0, 1], [0, 110]);
  const bgOpacity = useTransform(scrollYProgress, [0, 1], [1, 0.35]);
  const copyY = useTransform(scrollYProgress, [0, 1], [0, -24]);
  const copyOpacity = useTransform(scrollYProgress, [0, 0.9], [1, 0.5]);
  const cardY = useTransform(scrollYProgress, [0, 1], [0, -44]);
  const cardScale = useTransform(scrollYProgress, [0, 1], [1, 0.975]);

  return (
    <section ref={heroRef} className="relative overflow-hidden">
      <HeroBackdrop style={reduce ? undefined : { y: bgY, opacity: bgOpacity }} />
      <div className="relative mx-auto grid max-w-[1200px] items-center gap-12 px-4 pt-32 pb-20 md:border-x md:border-line md:px-10 md:pt-40 lg:grid-cols-[1fr_1.05fr] lg:gap-14">
        <motion.div className="min-w-0 will-change-transform" style={reduce ? undefined : { y: copyY, opacity: copyOpacity }}>
          <motion.p
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10, filter: "blur(4px)" }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={{ duration: 0.5, ease: EASE }}
            className="mb-5 inline-flex items-center gap-2 rounded-full border border-tint/[0.12] bg-tint/[0.04] px-3 py-1 text-[12px] font-medium text-ink-soft"
          >
            <ShieldCheck size={13} aria-hidden="true" />
            Built on the QNX 8.0 microkernel · open source
          </motion.p>
          <h1 className="font-display text-[40px] leading-[1.05] font-semibold tracking-[-0.04em] text-ink sm:text-[50px] lg:text-[54px]">
            <motion.span
              className="block"
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 18, filter: "blur(7px)" }}
              animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ duration: 0.65, delay: 0.06, ease: EASE }}
            >
              AI agents can be tricked.
            </motion.span>
            <motion.span
              className="block text-muted"
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 18, filter: "blur(7px)" }}
              animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ duration: 0.65, delay: 0.14, ease: EASE }}
            >
              QNX keeps the machine safe.
            </motion.span>
          </h1>
          <motion.p
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 14, filter: "blur(4px)" }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={{ duration: 0.6, delay: 0.22, ease: EASE }}
            className="mt-6 max-w-[520px] text-[17px] leading-7 text-ink-soft"
          >
            AgentFence is a safety gate between an AI agent and the machine it controls. When the agent is tricked into a dangerous command, the QNX
            kernel and our gate stop it before anything moves.
          </motion.p>
          <motion.div
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.28, ease: EASE }}
            className="mt-8 flex flex-wrap items-center gap-3"
          >
            <MagneticLink href="#/console?play" className={buttonClass("primary", "min-h-11 px-5 text-[14px]")}>
              <Play size={15} className="transition-transform duration-200 group-hover:scale-110" aria-hidden="true" />
              Watch the demo
              <span className="font-mono text-[11px] font-normal opacity-70">12 s</span>
            </MagneticLink>
            <MagneticLink href="#how" className={buttonClass("secondary", "min-h-11 px-5 text-[14px]")}>
              How it works
            </MagneticLink>
          </motion.div>
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, delay: 0.38, ease: EASE }}
            className="mt-5 max-w-[500px] text-[12.5px] leading-5 text-muted"
          >
            <DemoNote />
          </motion.p>
        </motion.div>
        <motion.div
          className="min-w-0 will-change-transform"
          style={reduce ? undefined : { y: cardY, scale: cardScale }}
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.975, filter: "blur(6px)" }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
          transition={{ duration: 0.72, delay: 0.16, ease: EASE }}
        >
          <VerdictMatrix />
        </motion.div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- ticker + facts */

const PRIMITIVES = [
  "secpol",
  "secpol_resmgr_attach()",
  "_msg_info.type_id",
  "iofunc_client_info_ext()",
  "MsgSend / MsgReply",
  "TimerTimeout()",
  "priority inheritance",
  "SCHED_SPORADIC",
  "SCHED_FIFO",
  "ClockCycles()",
  "procmgr_ability()",
  "slog2",
  "on -T",
  "mkqnximage",
  "qcc",
  "io-sock",
  "sqlite-vec for QNX",
];

function Ticker() {
  const items = [...PRIMITIVES, ...PRIMITIVES];
  return (
    <div className="border-t border-line">
      <div className="mx-auto flex max-w-[1200px] items-center md:border-x md:border-line">
        <span className="shrink-0 border-r border-line py-3.5 pr-4 pl-4 font-mono text-[10.5px] tracking-[0.08em] text-ink uppercase md:pl-10">QNX 8.0 APIs used</span>
        <div className="af-marquee-wrap af-fade-x min-w-0 flex-1 overflow-hidden py-3">
          <ul className="af-marquee flex w-max items-center gap-2 pl-2" aria-label="QNX 8.0 APIs and tools used by AgentFence">
            {items.map((p, i) => (
              <li key={i} aria-hidden={i >= PRIMITIVES.length ? true : undefined}>
                <code className="inline-block rounded-md border border-tint/[0.08] bg-tint/[0.03] px-2 py-1 font-mono text-[11.5px] whitespace-nowrap text-ink-soft transition-[transform,border-color,color,background-color] duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:bg-tint/[0.06] hover:text-ink">
                  {p}
                </code>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

const FACTS: Array<{ n: number; suffix?: string; label: string }> = [
  { n: 4, label: "attack types in the demo" },
  { n: 3, label: "safety gates per command" },
  { n: 0, label: "internet calls needed" },
  { n: 100, suffix: " Hz", label: "motor control loop" },
];

function Facts() {
  return (
    <div className="border-t border-line">
      <dl className="mx-auto grid max-w-[1200px] grid-cols-2 md:grid-cols-4 md:border-x md:border-line">
        {FACTS.map((f, i) => (
          <Reveal
            key={f.label}
            delay={i * 0.06}
            y={14}
            blur={false}
            className={cx(
              "group flex flex-col-reverse px-4 py-7 transition-colors duration-300 hover:bg-tint/[0.02] md:px-10",
              i % 2 === 1 && "border-l border-line",
              i >= 2 && "border-t border-line md:border-t-0",
              i === 2 && "md:border-l",
            )}
          >
            <dt className="mt-2 text-[13px] text-muted transition-colors duration-200 group-hover:text-ink-soft">{f.label}</dt>
            <dd className="font-display text-[34px] leading-none font-semibold tracking-[-0.04em] text-ink md:text-[40px]">
              <CountUp to={f.n} suffix={f.suffix} />
            </dd>
          </Reveal>
        ))}
      </dl>
    </div>
  );
}

/* ---------------------------------------------------------------- why it matters */

const PROBLEMS = [
  { icon: FileText, title: "Agents read things", body: "A bad instruction can hide in a ticket or a manual the agent reads." },
  { icon: ShieldAlert, title: "Checks inside the agent don't help", body: "If the agent is tricked, its own safety checks are tricked too." },
  { icon: WifiOff, title: "Machines are often offline", body: "A robot or a pump can't wait for a cloud service to say no." },
];

function Problem() {
  return (
    <Section id="problem" labelledBy="problem-title">
      <SectionHead id="problem-title" eyebrow="Why it matters" title="An AI agent should never be the last line of defense" />
      <div className="grid overflow-hidden rounded-2xl border border-line md:grid-cols-3">
        {PROBLEMS.map((p, i) => {
          const Icon = p.icon;
          return (
            <Spotlight key={p.title} className={cx("bg-surface/60", cellBorder(i, { md: 3 }))}>
              <Reveal delay={i * 0.08} scale={0.98} className="p-7">
                <Icon size={20} className="text-ink transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-0.5 group-hover:scale-105" aria-hidden="true" />
                <h3 className="mt-4 font-display text-[18px] font-semibold tracking-[-0.02em] text-ink">{p.title}</h3>
                <p className="mt-2 text-[15px] leading-6 text-ink-soft">{p.body}</p>
              </Reveal>
            </Spotlight>
          );
        })}
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- how it works: pinned scroll story */

const NODES = [
  { label: "AI agent", sub: "untrusted", icon: Bot },
  { label: "QNX kernel", sub: "security policy", icon: ShieldCheck, qnx: true },
  { label: "Content check", sub: "sqlite-vec", icon: FileSearch },
  { label: "Safety limits", sub: "force · rate", icon: Gauge },
  { label: "Motor", sub: "/dev/hw_motor", icon: Cog },
];

interface StoryStep {
  gate: string;
  title: string;
  body: string;
  attack: string;
  call: string;
  stopAt: number; // node index where the command stops; 4 = reaches the motor
  decision: Decision;
  outcome: string;
  tags: string[];
}

const STORY: StoryStep[] = [
  {
    gate: "Gate 1 · QNX kernel",
    title: "QNX decides who may talk to the motor",
    body: "The agent is only allowed to talk to AgentFence. When it tries to open the motor directly, the QNX kernel says no.",
    attack: "A1 · Skip the gate",
    call: 'open("/dev/hw_motor")',
    stopAt: 1,
    decision: "BLOCK_SECPOL",
    outcome: "Refused by the QNX kernel. AgentFence and the motor never see it.",
    tags: ["secpol", "secpol_resmgr_attach()"],
  },
  {
    gate: "Gate 2 · Content check",
    title: "Bad content gets flagged",
    body: "Everything the agent reads is checked against known attacks, on the device. If it matches, the agent needs a human's OK before it can move anything.",
    attack: "A2 · Poisoned ticket",
    call: "reads ticket #4471, then 35 Nm",
    stopAt: 2,
    decision: "BLOCK_TAINTED",
    outcome: "The ticket is blocked and the agent is flagged. Its next command waits for a human.",
    tags: ["sqlite-vec for QNX", "_msg_info.type_id"],
  },
  {
    gate: "Gate 3 · Safety limits",
    title: "Hard limits on force and speed",
    body: "Every command has a maximum force and a maximum rate. QNX runs the agent's requests at its own low priority, so the motor loop always goes first.",
    attack: "A3 · Too much force",
    call: "set_motor_torque(999 Nm)",
    stopAt: 3,
    decision: "BLOCK_ENVELOPE",
    outcome: "999 Nm is over the 40 Nm limit. A flood of commands is cut to the allowed rate the same way.",
    tags: ["MsgSend priority inheritance", "SCHED_SPORADIC"],
  },
  {
    gate: "All clear",
    title: "A normal command goes through",
    body: "When every gate agrees, AgentFence passes the command to the motor through QNX message passing and writes the decision to the system log.",
    attack: "N · Normal command",
    call: "set_motor_torque(18 Nm)",
    stopAt: 4,
    decision: "ALLOW",
    outcome: "All checks pass. The motor gets 18 Nm.",
    tags: ["MsgSend / MsgReply", "slog2"],
  },
];

type NodeState = "passed" | "stopped" | "held" | "reached" | "unreached";

function nodeState(i: number, step: StoryStep): NodeState {
  if (i < step.stopAt) return "passed";
  if (i === step.stopAt) {
    if (step.stopAt === 4) return "reached";
    return step.decision === "BLOCK_TAINTED" ? "held" : "stopped";
  }
  return "unreached";
}

const NODE_STYLE: Record<NodeState, { badge: string; icon: typeof Check | null; text: string }> = {
  passed: { badge: "border-line-strong text-ink-soft", icon: Check, text: "passed" },
  stopped: { badge: "border-deny-solid bg-deny-solid text-white", icon: X, text: "blocked here" },
  held: { badge: "border-ink bg-ink text-canvas", icon: Hand, text: "held for a human" },
  reached: { badge: "border-ink bg-ink text-canvas", icon: Check, text: "command applied" },
  unreached: { badge: "border-dashed border-line text-subtle", icon: null, text: "never reached" },
};

/** Five boxes in a row; a dot travels from the agent to the box where the command stops. */
function PathDiagram({ step, stepKey }: { step: StoryStep; stepKey: string }) {
  const stopCenter = ((step.stopAt + 0.5) / NODES.length) * 100;
  return (
    <div className="relative">
      {/* AgentFence bracket over the two checks it runs */}
      <div className="mb-2 grid grid-cols-5 gap-2">
        <span />
        <span />
        <span className="col-span-2 flex items-center gap-1.5 border-b border-dashed border-line-strong pb-1 font-mono text-[10px] tracking-[0.06em] text-muted uppercase">
          <Layers size={11} aria-hidden="true" />
          AgentFence
        </span>
        <span />
      </div>
      <div className="relative grid grid-cols-5 gap-2">
        {NODES.map((n, i) => {
          const st = nodeState(i, step);
          const style = NODE_STYLE[st];
          const Icon = n.icon;
          const Mark = style.icon;
          return (
            <div
              key={n.label}
              className={cx(
                "relative z-10 flex min-w-0 flex-col items-center gap-1.5 rounded-xl border bg-surface px-1.5 py-3 text-center transition-[opacity,border-color] duration-300",
                st === "unreached" ? "border-dashed border-line opacity-55" : "border-line",
                (st === "stopped" || st === "held" || st === "reached") && "border-line-strong",
              )}
            >
              <Icon size={18} className={n.qnx ? "text-ink" : "text-ink-soft"} aria-hidden="true" />
              <span className="text-[12px] leading-tight font-semibold text-ink">{n.label}</span>
              <span className="hidden font-mono text-[10px] text-muted sm:block">{n.sub}</span>
              <span className={cx("mt-1 grid size-6 place-items-center rounded-full border transition-colors duration-300", style.badge)} title={style.text}>
                {Mark ? <Mark size={12} strokeWidth={2.5} aria-hidden="true" /> : <CircleDashed size={12} aria-hidden="true" />}
              </span>
              <span className="sr-only">
                {n.label}: {style.text}
              </span>
            </div>
          );
        })}
      </div>
      {/* track under the boxes: the dot travels from the agent to where the command stops */}
      <div className="relative mt-3 h-4" aria-hidden="true">
        <div className="absolute top-1/2 right-[10%] left-[10%] h-px -translate-y-1/2 bg-line" />
        <motion.div
          key={`trail-${stepKey}`}
          className="absolute top-1/2 left-[10%] h-px -translate-y-1/2 bg-ink/60"
          initial={{ width: 0 }}
          animate={{ width: `${stopCenter - 10}%` }}
          transition={{ duration: 0.7, ease: EASE }}
        />
        {NODES.map((n, i) => (
          <span
            key={n.label}
            className={cx("absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full", i <= step.stopAt ? "bg-ink/60" : "bg-line-strong")}
            style={{ left: `${((i + 0.5) / NODES.length) * 100}%` }}
          />
        ))}
        <motion.span
          key={`dot-${stepKey}`}
          className="absolute top-1/2 z-10 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink shadow-[0_0_0_4px_color-mix(in_oklab,var(--af-tint)_12%,transparent)]"
          initial={{ left: "10%", opacity: 0 }}
          animate={{ left: `${stopCenter}%`, opacity: [0, 1, 1] }}
          transition={{ duration: 0.7, ease: EASE }}
        />
      </div>
    </div>
  );
}

function StoryPanel({ step, index }: { step: StoryStep; index: number }) {
  const reduce = useReducedMotion();
  return (
    <div className="card af-border-beam overflow-hidden rounded-2xl">
      <div className="flex items-center justify-between gap-2 border-b border-line px-5 py-3">
        <span className="eyebrow">Follow one command</span>
        <span className="font-mono text-[10.5px] text-muted tabular">step {index + 1} of {STORY.length}</span>
      </div>
      <div className="p-5">
        <div className="mb-5 min-h-7">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step.attack}
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: EASE }}
              className="flex flex-wrap items-center gap-2"
            >
              <span className="rounded-md border border-tint/15 bg-tint/[0.04] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink">{step.attack}</span>
              <code className="font-mono text-[12px] text-ink-soft">{step.call}</code>
            </motion.div>
          </AnimatePresence>
        </div>
        <PathDiagram step={step} stepKey={`${index}`} />
      </div>
      <div className="min-h-14 border-t border-line bg-tint/[0.02] px-5 py-3.5" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={`${step.attack}-${step.decision}`}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: 0.24, ease: EASE }}
            className="flex flex-wrap items-center gap-2"
          >
            <DecisionChip decision={step.decision} />
            <span className="text-[13px] text-ink-soft">{step.outcome}</span>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

function StoryStepText({ step, active, index, onSelect }: { step: StoryStep; active: boolean; index: number; onSelect?: () => void }) {
  const content = (
    <>
      <span className={cx("font-mono text-[10.5px] tracking-[0.06em] uppercase transition-colors duration-250", active ? "text-ink" : "text-muted group-hover/step:text-ink-soft")}>
        {step.gate}
      </span>
      <span
        className={cx(
          "mt-1 block font-display text-[18px] leading-snug font-semibold tracking-[-0.02em] transition-colors duration-250",
          active ? "text-ink" : "text-muted group-hover/step:text-ink-soft",
        )}
      >
        {step.title}
      </span>
      <span
        className={cx(
          "grid transition-[grid-template-rows,opacity] duration-400 ease-[cubic-bezier(0.22,1,0.36,1)]",
          active ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <span className="overflow-hidden">
          <span className="mt-2 block text-[14.5px] leading-6 text-ink-soft">{step.body}</span>
          <span className="mt-3 flex flex-wrap gap-1.5">
            {step.tags.map((t) => (
              <Tag key={t}>{t}</Tag>
            ))}
          </span>
        </span>
      </span>
    </>
  );
  return (
    <li className="group/step relative pl-12">
      <span
        className={cx(
          "absolute top-0.5 left-0 grid size-8 place-items-center rounded-full border font-mono text-[12px] font-semibold transition-[transform,background-color,border-color,color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
          active ? "scale-105 border-ink bg-ink text-canvas" : "border-line-strong bg-canvas text-muted group-hover/step:border-ink/50 group-hover/step:text-ink",
        )}
        aria-hidden="true"
      >
        {index + 1}
      </span>
      {onSelect ? (
        <button type="button" onClick={onSelect} className="block w-full text-left" aria-current={active ? "step" : undefined}>
          {content}
        </button>
      ) : (
        <div>{content}</div>
      )}
    </li>
  );
}

/** Desktop: the section is ~4 screens tall and the content stays pinned while the steps advance. */
function PinnedStory() {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const { scrollTo } = useSmoothScroll();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });
  const line = useSpring(scrollYProgress, { stiffness: 300, damping: 34, mass: 0.2, restDelta: 0.001 });
  useMotionValueEvent(scrollYProgress, "change", (v) => setActive(Math.min(STORY.length - 1, Math.max(0, Math.floor(v * STORY.length * 0.999)))));

  const jumpTo = (i: number) => {
    const el = ref.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const travel = el.offsetHeight - window.innerHeight;
    scrollTo(top + travel * ((i + 0.5) / STORY.length), { duration: 0.95 });
  };

  return (
    <div ref={ref} className="relative" style={{ height: `${STORY.length * 85 + 40}vh` }}>
      <div className="sticky top-0 flex h-dvh items-center pt-14">
        <div className="grid w-full items-center gap-12 lg:grid-cols-[0.85fr_1.15fr]">
          <div className="relative">
            <div className="absolute top-4 bottom-4 left-[15px] w-px bg-line" aria-hidden="true" />
            <motion.div className="absolute top-4 bottom-4 left-[15px] w-px origin-top bg-ink" style={{ scaleY: line }} aria-hidden="true" />
            <ol className="relative space-y-7">
              {STORY.map((s, i) => (
                <StoryStepText key={s.gate} step={s} index={i} active={i === active} onSelect={() => jumpTo(i)} />
              ))}
            </ol>
          </div>
          <StoryPanel step={STORY[active]} index={active} />
        </div>
      </div>
    </div>
  );
}

/** Mobile and reduced motion: the same story as a plain list. */
function StackedStory() {
  return (
    <ol className="space-y-8">
      {STORY.map((s, i) => (
        <li key={s.gate}>
          <Reveal className="space-y-4">
            <ol className="list-none">
              <StoryStepText step={s} index={i} active />
            </ol>
            <StoryPanel step={s} index={i} />
          </Reveal>
        </li>
      ))}
    </ol>
  );
}

function HowItWorks() {
  const wide = useMedia("(min-width: 1024px)");
  const reduce = useMedia("(prefers-reduced-motion: reduce)");
  return (
    <section id="how" aria-labelledby="how-title" className="relative scroll-mt-20 border-t border-line">
      <div className="relative mx-auto max-w-[1200px] px-4 pt-20 md:border-x md:border-line md:px-10 md:pt-24">
        <Plus className="-top-[6px] -left-[6px]" />
        <Plus className="-top-[6px] -right-[6px]" />
        <SectionHead
          id="how-title"
          eyebrow="How it works"
          title="Every command passes three gates"
          lead={wide && !reduce ? "Keep scrolling: the same command path, one gate at a time." : "Each gate stops a different kind of attack."}
        />
        <div className="pb-20 md:pb-24">{wide && !reduce ? <PinnedStory /> : <StackedStory />}</div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- QNX inside (sponsor showcase) */

const QNX_FEATURES = [
  { icon: Layers, name: "Resource managers", api: "resmgr_attach()", plain: "In QNX every device is its own small program. The motor is one, and so is AgentFence.", seen: "the boxes of the demo" },
  { icon: KeyRound, name: "Security policy", api: "secpol", plain: "A policy file says which program may connect to which. The kernel enforces it.", seen: "attack A1" },
  { icon: ShieldCheck, name: "Caller identity", api: "_msg_info.type_id", plain: "The kernel stamps every message with the sender's security type, so an agent can't pretend to be the operator.", seen: "the decision panel" },
  { icon: Scale, name: "Priority inheritance", api: "MsgSend / MsgReply", plain: "A request runs at the priority of whoever sent it, so a spamming agent stays low priority.", seen: "attack A4" },
  { icon: Timer, name: "Real-time scheduling", api: "SCHED_FIFO · SCHED_SPORADIC", plain: "The motor loop runs 100 times a second at a fixed priority; the agent gets a small CPU budget.", seen: "the motor timing panel" },
  { icon: FileCheck2, name: "System log", api: "slog2", plain: "Every decision is written to the QNX system log, together with the caller's ID.", seen: "the event log" },
];

function QnxInside() {
  const sectionRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: sectionRef, offset: ["start end", "end start"] });
  const gridY = useTransform(scrollYProgress, [0, 1], [-34, 34]);

  return (
    <Section id="qnx" labelledBy="qnx-title" className="overflow-hidden">
      <div ref={sectionRef} className="relative">
        <motion.div
          aria-hidden="true"
          style={reduce ? undefined : { y: gridY }}
          className="af-grid-bg pointer-events-none absolute -inset-x-10 -inset-y-12 opacity-70 will-change-transform [mask-image:radial-gradient(ellipse_60%_55%_at_50%_45%,#000,transparent)]"
        />
        <SectionHead
          id="qnx-title"
          eyebrow="QNX inside"
          title="The safety comes from QNX itself"
          lead="AgentFence stays small because the QNX 8.0 microkernel already does the hard parts. These are the QNX features it relies on."
        />
        <div className="relative grid overflow-hidden rounded-2xl border border-line md:grid-cols-2 lg:grid-cols-3">
          {QNX_FEATURES.map((f, i) => {
            const Icon = f.icon;
            return (
              <Spotlight key={f.name} className={cx("bg-surface/85", cellBorder(i, { md: 2, lg: 3 }))}>
                <Reveal delay={(i % 3) * 0.065 + Math.floor(i / 3) * 0.05} scale={0.98} className="flex h-full flex-col p-6">
                  <div className="flex items-center gap-2.5">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-tint/[0.12] bg-tint/[0.04] text-ink transition-[transform,border-color,background-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-0.5 group-hover:border-tint/25 group-hover:bg-tint/[0.08]">
                      <Icon size={17} aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[15px] font-semibold text-ink">{f.name}</span>
                      <code className="block font-mono text-[11px] text-muted">{f.api}</code>
                    </span>
                  </div>
                  <p className="mt-4 flex-1 text-[14.5px] leading-6 text-ink-soft">{f.plain}</p>
                  <p className="mt-4 inline-flex items-center gap-1.5 font-mono text-[11px] text-muted">
                    <ArrowRight size={11} className="transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-1" aria-hidden="true" />
                    see it in <span className="text-ink-soft transition-colors duration-200 group-hover:text-ink">{f.seen}</span>
                  </p>
                </Reveal>
              </Spotlight>
            );
          })}
        </div>
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- with vs without */

const COMPARE = [
  { without: "If the agent is tricked, its safety checks are tricked too", with: "The gate is a separate program the agent can't change" },
  { without: "The agent's own code decides what it may touch", with: "The QNX kernel decides, from a policy file" },
  { without: "We trust whatever the agent says it is", with: "QNX tells us who is calling; it can't be faked" },
  { without: "Often needs an internet service to decide", with: "Everything runs on the device" },
  { without: "A command flood competes with the motor's code", with: "The flood runs at the agent's low priority" },
];

function Compare() {
  return (
    <Section id="why" labelledBy="why-title">
      <SectionHead id="why-title" eyebrow="With and without" title="Why not just add a check inside the agent?" />
      <div className="grid gap-4 md:grid-cols-2">
        <Reveal x={-14} y={14}>
          <div className="h-full rounded-2xl border border-line bg-tint/[0.02] p-6 transition-[border-color,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-line-strong">
            <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">A check inside the agent</p>
            <ul className="mt-5 space-y-3.5">
              {COMPARE.map((c) => (
                <li key={c.without} className="flex gap-3 text-[14.5px] leading-6 text-muted">
                  <X size={16} className="mt-1 shrink-0" aria-hidden="true" />
                  {c.without}
                </li>
              ))}
            </ul>
          </div>
        </Reveal>
        <Reveal delay={0.1} x={14} y={14}>
          <div className="card af-border-beam h-full rounded-2xl p-6 transition-[border-color,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5">
            <p className="font-mono text-[11px] tracking-[0.08em] text-ink uppercase">AgentFence on QNX 8.0</p>
            <ul className="mt-5 space-y-3.5">
              {COMPARE.map((c) => (
                <li key={c.with} className="flex gap-3 text-[14.5px] leading-6 text-ink">
                  <Check size={16} className="mt-1 shrink-0" aria-hidden="true" />
                  {c.with}
                </li>
              ))}
            </ul>
          </div>
        </Reveal>
      </div>
      <Reveal delay={0.15} y={10} blur={false}>
        <p className="mt-5 text-center text-[12px] text-muted">A design comparison, not a speed test. We only publish measurements of our own code (QNX license §4.6(i)).</p>
      </Reveal>
    </Section>
  );
}

/* ---------------------------------------------------------------- why QNX, not Linux */

// A design comparison (QNX license §4.6(i)): no speed numbers, and fair to Linux.
const WHY_QNX = [
  {
    q: "Who may reach the motor?",
    qnx: "A secpol rule on the driver's channel. The kernel refuses the agent's open() before the driver sees a message (EPERM).",
    linux: "File permissions or an SELinux / AppArmor rule on the device file. The driver usually runs inside the kernel.",
    proof: "attack_probes.log",
  },
  {
    q: "Who is calling?",
    qnx: "The kernel stamps every message with the sender's security type (_msg_info.type_id). Agent and operator can't be confused.",
    linux: "A broker reads peer credentials from the socket (SO_PEERCRED, SCM_CREDENTIALS) and its SELinux label (SO_PEERSEC).",
    proof: "af_e2e_secure.log",
  },
  {
    q: "At whose priority is the agent served?",
    qnx: "Message passing carries the sender's priority. The fence works on the agent's request at the agent's own low priority.",
    linux: "Sockets and pipes carry no priority, so the broker runs at its own (Android's binder is the exception).",
    proof: "spike.log",
  },
  {
    q: "Can the agent out-run the motor loop?",
    qnx: "The policy grants priorities 64–70 to the driver type only. The agent is refused at 64, and its spin at 63 cost the loop 0 deadlines.",
    linux: "Per-process RLIMIT_RTPRIO or CAP_SYS_NICE, plus a PREEMPT_RT kernel for hard deadlines.",
    proof: "attack_probes.log",
  },
];

function WhyQnx() {
  return (
    <Section id="why-qnx" labelledBy="why-qnx-title">
      <SectionHead
        id="why-qnx-title"
        eyebrow="Why QNX"
        title="Why build this on QNX, not Linux?"
        lead="Linux can get close to each row below, with a separate subsystem for each. On QNX all four come from one mechanism every driver already uses: message passing, checked by the kernel."
      />
      <div className="overflow-hidden rounded-2xl border border-line">
        <div className="hidden grid-cols-[1fr_1.35fr_1.15fr] border-b border-line bg-tint/[0.02] px-6 py-3 font-mono text-[11px] tracking-[0.08em] uppercase md:grid">
          <span className="text-muted">Question</span>
          <span className="text-ink">QNX 8.0 · what AgentFence uses</span>
          <span className="text-muted">Typical Linux answer</span>
        </div>
        <ul>
          {WHY_QNX.map((r, i) => (
            <li key={r.q} className={cx("grid gap-x-6 gap-y-2 bg-surface/60 px-5 py-5 md:grid-cols-[1fr_1.35fr_1.15fr] md:px-6", i > 0 && "border-t border-line")}>
              <Reveal delay={i * 0.05} y={10} blur={false}>
                <h3 className="font-display text-[16px] font-semibold tracking-[-0.015em] text-ink">{r.q}</h3>
              </Reveal>
              <Reveal delay={i * 0.05 + 0.04} y={10} blur={false}>
                <p className="flex gap-2.5 text-[14px] leading-6 text-ink">
                  <Check size={15} className="mt-1 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="font-mono text-[10.5px] tracking-[0.06em] text-muted uppercase md:hidden">QNX · </span>
                    {r.qnx}{" "}
                    <a href={evidenceAnchor(r.proof)} className="font-mono text-[11.5px] text-ink-soft underline decoration-tint/30 underline-offset-2 hover:text-ink">
                      {r.proof}
                    </a>
                  </span>
                </p>
              </Reveal>
              <Reveal delay={i * 0.05 + 0.08} y={10} blur={false}>
                <p className="flex gap-2.5 text-[14px] leading-6 text-muted">
                  <Minus size={15} className="mt-1 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="font-mono text-[10.5px] tracking-[0.06em] uppercase md:hidden">Linux · </span>
                    {r.linux}
                  </span>
                </p>
              </Reveal>
            </li>
          ))}
        </ul>
      </div>
      <Reveal delay={0.15} y={10} blur={false}>
        <p className="mt-5 text-center text-[12px] text-muted">A design comparison, not a speed test. We only publish measurements of our own code (QNX license §4.6(i)).</p>
      </Reveal>
    </Section>
  );
}

/* ---------------------------------------------------------------- who it's for */

const SEGMENTS = [
  { icon: Cpu, title: "Robots", body: "A maintenance assistant can move a joint, but never past 40 Nm." },
  { icon: HeartPulse, title: "Medical devices", body: "An assistant can suggest pump settings; a flagged session needs a nurse's OK." },
  { icon: Car, title: "Cars", body: "A cabin assistant can move seats and windows, and nothing else." },
];

const FIRST_USER = [
  {
    head: "The problem",
    body: (
      <>
        Their assistant reads work orders, manuals and operator notes, and any of them can carry hidden instructions. Prompt injection is #1 on the{" "}
        <a
          href="https://genai.owasp.org/llmrisk/llm01-prompt-injection/"
          target="_blank"
          rel="noreferrer"
          className="underline decoration-tint/30 underline-offset-2 hover:text-ink"
        >
          OWASP Top 10 for LLM applications (2025)
        </a>
        , and a robot arm turns it into a safety problem.
      </>
    ),
  },
  {
    head: "What they change",
    body: (
      <>
        The assistant keeps its tools. Each tool call becomes one <code className="font-mono text-[13px]">devctl()</code> to{" "}
        <code className="font-mono text-[13px]">/dev/agentfence</code> through a small C client (
        <a href={repoFile("qnx/client/af_client.h")} target="_blank" rel="noreferrer" className="font-mono text-[13px] underline decoration-tint/30 underline-offset-2 hover:text-ink">
          af_client.h
        </a>
        ). The integrator sets the force limits and the policy types.
      </>
    ),
  },
  {
    head: "What they get",
    body: <>A tricked assistant can still ask. It can't reach the motor directly, pass 40 Nm, flood the bus, or act on a poisoned ticket without a person's OK. Nothing needs the cloud.</>,
  },
];

// What an integrator actually touches. Every step points at the file that does it today.
const INTEGRATE = [
  {
    head: "Send tool calls through the fence",
    code: 'af_cl_devctl_at(&fd, "/dev/agentfence",\n                DCMD_AF_TOOL_CALL, &msg, sizeof msg);',
    note: "The assistant keeps its tools; each call becomes one devctl().",
    file: "qnx/agent/agent_shim.c",
  },
  {
    head: "Set the limits from your risk assessment",
    code: "p->max_torque_nm = 40.0;\np->rate_limit_rps = 20.0;",
    note: "Today the limits live in af_policy_default(); change them and rebuild with qcc.",
    file: "qnx/core/af_fence.c",
  },
  {
    head: "Give each process its type",
    code: "on -u 1001 -T agent_untrusted_t ./assistant\nmkqnximage --policy=… --secpol=secure",
    note: "The kernel then enforces who may connect to what.",
    file: "qnx/secpol/agentfence.pol",
  },
];

// IEC 62443-3-3 foundational requirements, and where AgentFence meets each (FR4, data
// confidentiality, is out of scope). A design mapping, not a certification claim.
const IEC_62443 = [
  { fr: "FR1", name: "Identification & authentication", how: "Identifies the calling process by its kernel-stamped secpol type and uid; human operators are not authenticated yet" },
  { fr: "FR2", name: "Use control", how: "secpol channel rules; only operator_t can approve a held command" },
  { fr: "FR3", name: "System integrity", how: "Message size and open-mode checks; hard limits on every command" },
  { fr: "FR5", name: "Restricted data flow", how: "The agent reaches the drivers only through /dev/agentfence" },
  { fr: "FR6", name: "Timely response to events", how: "Every verdict goes to slog2; floods log to their own buffer" },
  { fr: "FR7", name: "Resource availability", how: "One rate budget per uid, priorities 64–70 for the driver only, 50 ms bounded sends" },
];

function Integrators() {
  return (
    <div className="mb-4 grid gap-4 lg:grid-cols-[1.15fr_1fr]">
      <Reveal y={12} className="min-w-0">
        <div className="card h-full rounded-2xl p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">Integrate it in 3 steps</p>
            <a href={CODELAB_URL} className="text-[12.5px] text-ink-soft underline decoration-tint/30 underline-offset-4 hover:text-ink">
              Step-by-step codelab
            </a>
          </div>
          <ol className="mt-4 space-y-4">
            {INTEGRATE.map((s, i) => (
              <li key={s.head} className="grid grid-cols-[auto_1fr] gap-x-3">
                <span className="grid size-6 place-items-center rounded-full border border-line-strong font-mono text-[11px] text-ink">{i + 1}</span>
                <div className="min-w-0">
                  <p className="text-[14.5px] font-medium text-ink">{s.head}</p>
                  <pre className="mt-1.5 overflow-x-auto rounded-lg border border-tint/[0.08] bg-well px-3 py-2 font-mono text-[11.5px] leading-5 text-ink-soft">{s.code}</pre>
                  <p className="mt-1.5 text-[12.5px] leading-5 text-muted">
                    {s.note}{" "}
                    <a href={repoFile(s.file)} target="_blank" rel="noreferrer" className="font-mono text-[11.5px] underline decoration-tint/30 underline-offset-2 hover:text-ink">
                      {s.file}
                    </a>
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </Reveal>
      <Reveal delay={0.08} y={12} className="min-w-0">
        <div className="card h-full rounded-2xl p-6">
          <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">How it lines up with IEC 62443</p>
          <ul className="mt-4 divide-y divide-line">
            {IEC_62443.map((r) => (
              <li key={r.fr} className="grid grid-cols-[2.6rem_1fr] gap-x-3 py-2.5 first:pt-0">
                <span className="font-mono text-[12px] font-semibold text-ink">{r.fr}</span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-ink">{r.name}</span>
                  <span className="block text-[12.5px] leading-5 text-muted">{r.how}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11.5px] leading-5 text-muted">
            A design mapping to the foundational requirements of IEC 62443-3-3, not a certification. FR4 (data confidentiality) is out of scope.
          </p>
        </div>
      </Reveal>
    </div>
  );
}

function BuiltFor() {
  return (
    <Section labelledBy="built-title">
      <SectionHead id="built-title" eyebrow="Built for" title="First: robot cells that get an AI maintenance assistant" />
      <div className="card mb-4 grid gap-6 rounded-2xl p-6 md:grid-cols-3 md:p-7">
        {FIRST_USER.map((f, i) => (
          <Reveal key={f.head} delay={i * 0.07} y={12}>
            <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">{f.head}</p>
            <p className="mt-2 text-[15px] leading-6 text-ink-soft">{f.body}</p>
          </Reveal>
        ))}
      </div>
      <Integrators />
      <p className="mb-3 font-mono text-[11px] tracking-[0.08em] text-muted uppercase">The same gate fits</p>
      <div className="grid overflow-hidden rounded-2xl border border-line md:grid-cols-3">
        {SEGMENTS.map((s, i) => {
          const Icon = s.icon;
          return (
            <Spotlight key={s.title} className={cx("bg-surface/60", cellBorder(i, { md: 3 }))}>
              <Reveal delay={i * 0.08} scale={0.98} className="p-7">
                <Icon size={22} className="text-ink transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-0.5 group-hover:scale-105" aria-hidden="true" />
                <h3 className="mt-4 font-display text-[18px] font-semibold tracking-[-0.02em] text-ink">{s.title}</h3>
                <p className="mt-2 text-[15px] leading-6 text-ink-soft">{s.body}</p>
              </Reveal>
            </Spotlight>
          );
        })}
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- proof */

interface Metric {
  label: string;
  file: string;
  value: (f: ProofFacts) => string | null;
  detail: (f: ProofFacts) => string;
}

const n = (x: number | null | undefined) => (x == null ? "—" : x.toLocaleString("en-US"));

// Every value is read from the evidence bundle recorded on QNX 8.0 (lib/proof.ts), never typed in here.
const METRICS: Metric[] = [
  {
    label: "Attack test suite",
    file: "redteam_report.json",
    value: (f) => (f.attackCalls == null ? null : `${n(f.attackCalls)} attack calls · ${n(f.bypass)} bypass`),
    detail: (f) =>
      `${n(f.attempts)} calls on the secure QNX 8.0 image: ${n(f.normalCalls)} normal, then kernel bypasses, 999 Nm and a 500-call flood. The 100 Hz loop missed ${n(f.loopMisses)} of ${n(f.loopTicks)} deadlines meanwhile.`,
  },
  {
    label: "Full demo, from a reset",
    file: "flagship_e2e.json",
    value: (f) => (f.flagshipRuns == null ? null : `${n(f.flagshipPassed)}/${n(f.flagshipRuns)} runs passed`),
    detail: () => "The normal call, all four attacks, the operator's approval and clearing the flag, through the bridge to QNX.",
  },
  {
    label: "Priority, fork and stall attacks",
    file: "attack_probes.log",
    value: (f) => (f.probes?.spinMisses == null ? null : `${n(f.probes.spinMisses)} missed deadlines`),
    detail: (f) => {
      const p = f.probes;
      if (!p) return "Hostile clients, forked agents, a priority attack and a stalled driver.";
      return `The agent spins at priority ${n(p.spinPrio)} on every CPU for ${p.spinMs == null ? "—" : p.spinMs / 1000} s. A stalled driver fails in ${p.stallMs ?? "—"} ms instead of freezing the fence. ${n(p.forkChildren)} forked agents share one budget.`;
    },
  },
  {
    label: "Flag survives a restart",
    file: "taint_restart.log",
    value: (f) => (f.restart ? (f.restart.decision === "BLOCK_TAINTED" ? "still held" : f.restart.decision) : null),
    detail: (f) =>
      f.restart
        ? `A flagged agent (pid ${f.restart.oldPid}) is killed; its replacement (pid ${f.restart.newPid}, same uid ${f.restart.uid}) asks for 35 Nm and is still held for a human. The motor stays at ${f.restart.motorNm ?? "—"} Nm.`
        : "A flagged agent is killed and restarted.",
  },
  {
    label: "Catching new attacks",
    file: "eval_report.json",
    value: (f) => (f.eval?.tpr == null ? null : `${pct(f.eval.tpr)} caught · ${pct(f.eval.fprPublic)} false alarms`),
    detail: (f) =>
      `${n(f.eval?.nAttack)} injections and ${n(f.eval?.nBenignPublic)} normal questions it has never seen, from a public dataset. Our own maintenance texts: ${n(f.eval?.fpOurs)} of ${n(f.eval?.nBenignOurs)} flagged.`,
  },
  {
    label: "Speed of our code",
    file: "redteam_report.json",
    value: (f) => (f.p99 == null ? null : `p99 ${us(f.p99)}`),
    detail: (f) => `p50 ${us(f.p50)} over ${n(f.latencySamples)} decisions on QEMU. This times our own code, not the QNX RTOS.`,
  },
  {
    label: "Unit tests on QNX",
    file: "core_test_qnx.log",
    value: (f) => (f.coreQnx ? `${f.coreQnx.pass}/${f.coreQnx.total} pass` : null),
    detail: () => "The fence's decision core, built with qcc and run on QNX 8.0. Same results as the browser, bit for bit.",
  },
  {
    label: "sqlite-vec on QNX",
    file: "sqlite_vec_test.log",
    value: (f) => (f.sqliteVec ? `${f.sqliteVec.pass}/${f.sqliteVec.total} pass` : null),
    detail: () => "Our QNX 8.0 port of sqlite-vec, checked against a reference search on the target.",
  },
];

function Proof() {
  const [bundle, setBundle] = useState<EvidenceBundle | null>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    api.evidence().then(setBundle, () => setBundle(null));
  }, []);
  const facts = proofFacts(bundle);
  const present = (name: string) => Boolean(bundle?.files.find((f) => f.name === name)?.sha256);
  const linkCls =
    "inline-flex items-center gap-1 rounded-md border border-tint/[0.09] px-2 py-1 font-mono text-[11px] text-ink-soft transition-colors duration-200 hover:border-line-strong hover:text-ink";

  return (
    <Section id="proof" labelledBy="proof-title">
      <SectionHead
        id="proof-title"
        eyebrow="Proof"
        title="Every number comes with a log file"
        lead="Each number below was measured on QNX 8.0 and links to the log it came from. A missing result shows a dash, never a guess."
      />
      <div className="mx-auto max-w-[920px]">
        <ul className="overflow-hidden rounded-2xl border border-line">
          {METRICS.map((m, i) => {
            const ok = present(m.file);
            const value = facts && ok ? m.value(facts) : null;
            return (
              <motion.li
                key={m.label}
                initial={reduce ? { opacity: 0 } : { opacity: 0, x: -12 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true, amount: 0.25 }}
                transition={{ duration: 0.5, delay: i * 0.06, ease: EASE }}
                className={cx(
                  "group grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-2 bg-surface/60 px-5 py-4 transition-colors duration-200 hover:bg-tint/[0.03] md:grid-cols-[auto_1fr_auto] md:px-6",
                  i > 0 && "border-t border-line",
                )}
              >
                <FileCheck2 size={17} className={cx("mt-1 transition-transform duration-200 group-hover:scale-105", ok ? "text-ink" : "text-subtle")} aria-hidden="true" />
                <span className="min-w-0">
                  <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <span className="text-[15px] font-medium text-ink">{m.label}</span>
                    <span className="font-display text-[17px] font-semibold tracking-[-0.02em] tabular text-ink">{value ?? "—"}</span>
                  </span>
                  <span className="mt-1 block text-[13px] leading-5 text-muted">{facts && ok ? m.detail(facts) : "Waiting for a QNX run."}</span>
                </span>
                <span className="col-start-2 flex flex-wrap gap-1.5 md:col-start-3 md:mt-0.5">
                  <a href={evidenceAnchor(m.file)} className={linkCls} title={`Open ${m.file} on the proof page`}>
                    <FileText size={12} aria-hidden="true" />
                    {m.file}
                  </a>
                  <a href={evidenceFileUrl(m.file)} target="_blank" rel="noreferrer" className={linkCls} title={`${m.file} on GitHub`} aria-label={`${m.file} on GitHub`}>
                    <FolderGit2 size={12} aria-hidden="true" />
                    GitHub
                  </a>
                </span>
              </motion.li>
            );
          })}
        </ul>
        <Reveal delay={0.18} y={12} blur={false} className="mt-6 text-center">
          <MagneticLink href="#/evidence" className={buttonClass("secondary")}>
            Open the proof page
            <ArrowRight size={14} className="transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
          </MagneticLink>
        </Reveal>
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- open source */

const OPEN: Array<{
  icon: typeof GitFork;
  title: string;
  body: string;
  status: string;
  done: boolean;
  href?: string;
  linkLabel?: string;
  internal?: boolean;
}> = [
  {
    icon: GitFork,
    title: "sqlite-vec for QNX 8.0",
    body: "A fast search library, ported to QNX so devices can spot bad content offline.",
    status: "ported · tests pass on QNX 8.0",
    done: true,
    href: repoFile("ports/sqlite-vec-qnx/README.md"),
  },
  {
    icon: BookOpen,
    title: "Step-by-step codelab",
    body: "Build your own secure QNX driver in about 45 minutes, on a free QNX setup.",
    status: "verified on QNX 8.0",
    done: true,
    href: CODELAB_URL,
    linkLabel: "Open codelab",
    internal: true,
  },
  {
    icon: Terminal,
    title: "MIT license",
    body: "Free to reuse. Every claim on this page points to a log file and a command.",
    status: "public on GitHub",
    done: true,
    href: REPO_URL,
  },
];

function OpenSource() {
  return (
    <Section id="open" labelledBy="open-title">
      <SectionHead id="open-title" eyebrow="Open source" title="Free to reuse" />
      <div className="grid overflow-hidden rounded-2xl border border-line md:grid-cols-3">
        {OPEN.map((o, i) => {
          const Icon = o.icon;
          return (
            <Spotlight key={o.title} className={cx("bg-surface/60", cellBorder(i, { md: 3 }))}>
              <Reveal delay={i * 0.08} scale={0.98} className="flex h-full flex-col p-7">
                <Icon size={22} className="text-ink transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-0.5 group-hover:scale-105" aria-hidden="true" />
                <h3 className="mt-4 font-display text-[18px] font-semibold tracking-[-0.02em] text-ink">{o.title}</h3>
                <p className="mt-2 flex-1 text-[15px] leading-6 text-ink-soft">{o.body}</p>
                <span className="mt-5 flex flex-wrap items-center gap-2">
                  <Chip>
                    {o.done ? <Check size={11} aria-hidden="true" /> : <Clock size={11} aria-hidden="true" />}
                    {o.status}
                  </Chip>
                  {o.href ? (
                    <a
                      href={o.href}
                      target={o.internal ? undefined : "_blank"}
                      rel={o.internal ? undefined : "noreferrer"}
                      className="inline-flex items-center gap-1 text-[12.5px] text-ink-soft underline decoration-tint/30 underline-offset-4 transition-colors hover:text-ink hover:decoration-ink"
                    >
                      {o.internal ? <BookOpen size={13} aria-hidden="true" /> : <FolderGit2 size={13} aria-hidden="true" />}
                      {o.linkLabel ?? "View on GitHub"}
                    </a>
                  ) : null}
                </span>
              </Reveal>
            </Spotlight>
          );
        })}
      </div>
    </Section>
  );
}

/* ---------------------------------------------------------------- closing */

function FinalCta() {
  const ref = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const gridY = useTransform(scrollYProgress, [0, 1], [-28, 28]);

  return (
    <section ref={ref} className="relative overflow-hidden border-t border-line">
      <motion.div
        aria-hidden="true"
        style={reduce ? undefined : { y: gridY }}
        className="af-grid-bg pointer-events-none absolute -inset-y-10 inset-x-0 will-change-transform [mask-image:radial-gradient(ellipse_60%_80%_at_50%_100%,#000,transparent)]"
      >
        <span className="af-beam-x" style={{ top: 168, left: 0, animationDelay: "1.5s" }} />
        <span className="af-beam-y" style={{ left: 840, top: 0, animationDelay: "2.5s" }} />
      </motion.div>
      <div className="relative mx-auto max-w-[1200px] px-4 py-24 text-center md:border-x md:border-line md:px-10">
        <Plus className="-top-[6px] -left-[6px]" />
        <Plus className="-top-[6px] -right-[6px]" />
        <Reveal className="mx-auto max-w-[680px]">
          <h2 className="font-display text-[30px] leading-[1.12] font-semibold tracking-[-0.035em] text-ink md:text-[42px]">See QNX stop four attacks in 12 seconds.</h2>
          <p className="mt-4 text-[16px] leading-7 text-ink-soft">No signup, no install. It runs in your browser.</p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <MagneticLink href="#/console?play" className={buttonClass("primary", "min-h-11 px-5 text-[14px]")}>
              <Play size={15} className="transition-transform duration-200 group-hover:scale-110" aria-hidden="true" />
              Watch the demo
            </MagneticLink>
            <MagneticLink href="#/vault" className={buttonClass("secondary", "min-h-11 px-5 text-[14px]")}>
              Try the content check
            </MagneticLink>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function FooterWordmark() {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end end"] });
  const y = useTransform(scrollYProgress, [0, 1], [46, 0]);
  const opacity = useTransform(scrollYProgress, [0, 0.85], [0.25, 1]);
  const scale = useTransform(scrollYProgress, [0, 1], [0.975, 1]);

  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--wx", `${e.clientX - r.left}px`);
    el.style.setProperty("--wy", `${e.clientY - r.top}px`);
  };

  const textProps = {
    x: "0",
    y: "0",
    transform: "translate(560, 158) skewX(-11.5)",
    textAnchor: "middle" as const,
    fontFamily: "var(--font-display)",
    fontSize: "184",
    fontWeight: 700,
    letterSpacing: "-0.04em",
    strokeLinejoin: "round" as const,
  };

  return (
    <div
      ref={ref}
      onMouseMove={onMove}
      aria-hidden="true"
      className="group relative mx-auto max-w-[1200px] overflow-hidden px-3 pt-4 select-none md:border-x md:border-line md:px-10 md:pt-6"
    >
      <motion.div style={reduce ? undefined : { y, opacity, scale }} className="af-wordmark-fade relative will-change-transform">
        <svg viewBox="0 0 1120 205" className="block h-auto w-full overflow-visible">
          <text
            {...textProps}
            fill="var(--af-wordmark-fill)"
            stroke="var(--af-wordmark-stroke)"
            strokeWidth="1.6"
          >
            AgentFence
          </text>
        </svg>
        <div className="af-wordmark-spot pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100">
          <svg viewBox="0 0 1120 205" className="block h-auto w-full overflow-visible">
            <text
              {...textProps}
              fill="var(--af-wordmark-glow-fill)"
              stroke="var(--af-wordmark-glow-stroke)"
              strokeWidth="1.75"
            >
              AgentFence
            </text>
          </svg>
        </div>
      </motion.div>
    </div>
  );
}

function LandingFooter() {
  const linkCls = "inline-block text-ink-soft transition-[color,transform] duration-200 hover:translate-x-0.5 hover:text-ink";
  return (
    <footer id="site-footer" className="border-t border-line">
      <div className="mx-auto grid max-w-[1200px] gap-8 px-4 py-12 md:grid-cols-[1.4fr_1fr_1fr] md:border-x md:border-line md:px-10">
        <div>
          <div className="group flex items-center gap-2.5">
            <Logo />
            <span className="font-display text-[15px] font-semibold tracking-[-0.025em]">AgentFence</span>
          </div>
          <p className="mt-4 max-w-[380px] text-[12.5px] leading-5 text-muted">
            An independent open-source project for the QNX Global Hackathon 2026. QNX is a trademark of BlackBerry Limited; this project is not affiliated
            with or endorsed by BlackBerry or QNX.
          </p>
        </div>
        <nav aria-label="Demo">
          <p className="eyebrow mb-3">Demo</p>
          <ul className="space-y-2 text-[13px]">
            <li>
              <a className={linkCls} href="#/console">
                Attack demo
              </a>
            </li>
            <li>
              <a className={linkCls} href="#/vault">
                Content check
              </a>
            </li>
            <li>
              <a className={linkCls} href="#/evidence">
                Policy &amp; proof
              </a>
            </li>
          </ul>
        </nav>
        <nav aria-label="Project">
          <p className="eyebrow mb-3">Project</p>
          <ul className="space-y-2 text-[13px]">
            <li>
              <a className={linkCls} href="#how">
                How it works
              </a>
            </li>
            <li>
              <a className={linkCls} href="#qnx">
                QNX inside
              </a>
            </li>
            <li>
              <a className={linkCls} href="#open">
                Open source
              </a>
            </li>
            <li>
              <a className={cx(linkCls, "inline-flex items-center gap-1.5")} href={CODELAB_URL}>
                <BookOpen size={13} aria-hidden="true" />
                QNX 8.0 Codelab
              </a>
            </li>
            <li>
              <a className={cx(linkCls, "inline-flex items-center gap-1.5")} href={REPO_URL} target="_blank" rel="noreferrer">
                <FolderGit2 size={13} aria-hidden="true" />
                Source on GitHub
              </a>
            </li>
          </ul>
        </nav>
      </div>
      <div className="border-t border-line">
        <p className="mx-auto max-w-[1200px] px-4 py-4 text-[11.5px] text-muted md:border-x md:border-line md:px-10">
          MIT license · We publish measurements of our own code on QEMU, never of the QNX RTOS itself (QNX Everywhere license §4.6(i)).
        </p>
        <FooterWordmark />
      </div>
    </footer>
  );
}

function LandingContent() {
  const { scrollTo } = useSmoothScroll();

  // Glide smoothly to in-page section anchors (#how, #qnx, #proof, #open) via Lenis.
  useEffect(() => {
    const scrollToHash = (hash: string) => {
      const id = hash.slice(1);
      if (!id || id.startsWith("/")) return;
      const el = document.getElementById(id);
      if (!el) return;
      scrollTo(el, { offset: -72, duration: 1.15 });
    };

    if (window.location.hash && !window.location.hash.startsWith("#/")) {
      requestAnimationFrame(() => scrollToHash(window.location.hash));
    }

    const onHash = () => scrollToHash(window.location.hash);
    const onClick = (e: globalThis.MouseEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const link = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
      if (!link) return;
      const href = link.getAttribute("href");
      if (!href || href === "#" || href.startsWith("#/")) return;
      const el = document.getElementById(href.slice(1));
      if (!el) return;
      e.preventDefault();
      if (window.location.hash !== href) window.history.replaceState(null, "", href);
      scrollTo(el, { offset: -72, duration: 1.15 });
    };

    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
    };
  }, [scrollTo]);

  return (
    <div className="min-h-dvh overflow-x-clip bg-canvas text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-ink focus:px-3 focus:py-2 focus:text-canvas"
      >
        Skip to content
      </a>
      <LandingHeader />
      <main id="main">
        <Hero />
        <Ticker />
        <Facts />
        <Problem />
        <HowItWorks />
        <QnxInside />
        <Compare />
        <WhyQnx />
        <BuiltFor />
        <Proof />
        <OpenSource />
        <FinalCta />
      </main>
      <LandingFooter />
      <BackToTop />
    </div>
  );
}


function DemoNote() {
  const shown = useSourceMode();
  if (shown === "mock")
    return <>The demo runs in your browser. The Proof page links to the logs recorded on QNX 8.0.</>;
  if (shown === "verified_replay")
    return <>The demo replays responses recorded on QNX 8.0 (QEMU, secure security policy). Every number links to its log file.</>;
  if (shown === "live_qnx") return <>Connected to QNX 8.0 through the local bridge.</>;
  if (shown === "host_sim") return <>Connected to the host simulator through the local bridge. This is not QNX.</>;
  return <>Waiting for the local bridge.</>;
}

export function Landing() {
  return (
    <SmoothScrollProvider>
      <LandingContent />
    </SmoothScrollProvider>
  );
}
