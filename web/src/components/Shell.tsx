import { Cpu, Database, FileCheck2, FlaskConical, FolderGit2, Radio, ShieldCheck, Terminal, Unplug } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { API_MODE } from "../lib/api";
import { REPO_URL } from "../lib/links";
import { useSourceMode, type ShownMode } from "../lib/useSourceMode";
import type { Route } from "../lib/useHashRoute";
import { BackToTop } from "./BackToTop";
import { GridBackdrop, Logo, SPRING_SNAPPY } from "./motion";
import { ThemeToggle } from "./ThemeToggle";
import { cx } from "./ui";

const TABS: Array<{ route: Route; label: string; shortLabel: string; icon: typeof Terminal; code: string }> = [
  { route: "console", label: "Attack demo", shortLabel: "Demo", icon: Terminal, code: "01" },
  { route: "vault", label: "Content check", shortLabel: "Content", icon: Database, code: "02" },
  { route: "evidence", label: "Policy & proof", shortLabel: "Proof", icon: FileCheck2, code: "03" },
];

function LiveClock() {
  const [utc, setUtc] = useState(() => new Date().toISOString().slice(11, 19));
  useEffect(() => {
    const t = setInterval(() => setUtc(new Date().toISOString().slice(11, 19)), 1000);
    return () => clearInterval(t);
  }, []);
  return <span className="font-mono text-[11px] tabular text-muted">{utc} UTC</span>;
}

// F-04: the platform chip says what the page is showing. A running clock appears only
// next to a live QNX target; a replay or a simulation is not "now".
const PLATFORM_TEXT: Partial<Record<ShownMode, string>> = {
  live_qnx: "x86_64 · QEMU",
  verified_replay: "recorded on x86_64 · QEMU",
  mock: "runs in your browser",
  host_sim: "host build · not QNX",
};

function PlatformChip() {
  const shown = useSourceMode();
  const text = PLATFORM_TEXT[shown];
  if (!text) return null;
  return (
    <div className="hidden items-center gap-2 rounded-full border border-tint/[0.07] bg-tint/[0.02] px-2.5 py-1 xl:flex">
      <Cpu size={12} className="text-muted" aria-hidden="true" />
      <span className="font-mono text-[10.5px] text-ink-soft">{text}</span>
      {shown === "live_qnx" ? (
        <>
          <span className="text-tint/15">|</span>
          <LiveClock />
        </>
      ) : null}
    </div>
  );
}

function ModeBadge() {
  const shown = useSourceMode();
  if (API_MODE === "live" && shown !== "live_qnx")
    return (
      <span
        title={shown === "host_sim" ? "The bridge is connected to the host simulator, not to QNX" : "The local bridge is not reachable"}
        className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-tint/[0.05] px-2.5 py-1 font-mono text-[10.5px] font-medium text-ink"
      >
        {shown === "host_sim" ? <FlaskConical size={12} aria-hidden="true" /> : <Unplug size={12} aria-hidden="true" />}
        <span>{shown === "host_sim" ? "BRIDGE · HOST SIM (NOT QNX)" : shown === "offline" ? "BRIDGE OFFLINE" : "CONNECTING…"}</span>
      </span>
    );
  if (API_MODE === "live")
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-tint/[0.05] px-2.5 py-1 font-mono text-[10.5px] font-medium text-ink">
        <span className="relative flex size-2">
          <span className="af-pulse-ring absolute inline-flex h-full w-full rounded-full bg-ink-soft" />
          <span className="relative inline-flex size-2 rounded-full bg-ink-soft" />
        </span>
        <Radio size={12} aria-hidden="true" />
        <span>LIVE QNX 8.0 QEMU</span>
      </span>
    );
  if (API_MODE === "replay")
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-line/70 bg-accent-weak px-2.5 py-1 font-mono text-[10.5px] font-medium text-accent">
        <ShieldCheck size={12} aria-hidden="true" />
        <span>VERIFIED QNX 8.0 REPLAY</span>
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-tint/[0.05] px-2.5 py-1 font-mono text-[10.5px] font-medium text-ink">
      <FlaskConical size={12} aria-hidden="true" />
      <span>DEMO · SIMULATED</span>
    </span>
  );
}

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  return (
    <div className="relative flex min-h-dvh flex-col bg-canvas text-ink">
      {/* Same grid + light-beam substrate as the landing hero */}
      <GridBackdrop className="fixed z-0 opacity-80" />

      <header className="sticky top-0 z-30 border-b border-line bg-canvas/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-4 py-2.5 md:px-6">
          {/* Brand mark */}
          <a href="#/" className="group flex items-center gap-2.5" aria-label="AgentFence home">
            <Logo />
            <div className="leading-none">
              <div className="flex items-center gap-2">
                <span className="font-display text-[15px] font-semibold tracking-[-0.025em] text-ink">
                  AgentFence
                </span>
                <span className="rounded border border-tint/10 bg-tint/[0.04] px-1.5 py-0.5 font-mono text-[9.5px] font-medium tracking-[0.06em] text-ink-soft uppercase">
                  QNX 8.0
                </span>
              </div>
              <span className="mt-0.5 block font-mono text-[10px] tracking-[0.02em] text-muted">
                /dev/agentfence · capability firewall
              </span>
            </div>
          </a>

          {/* Segmented pill navigation with spring layoutId */}
          <nav
            aria-label="Screens"
            className="order-3 w-full md:order-2 md:w-auto"
          >
            <ul className="grid w-full grid-cols-3 items-center gap-1 rounded-full border border-tint/[0.09] bg-tint/[0.025] p-1 md:inline-flex md:w-auto">
              {TABS.map((t) => {
                const active = route === t.route;
                const Icon = t.icon;
                return (
                  <li key={t.route} className="min-w-0">
                    <a
                      href={`#/${t.route}`}
                      aria-current={active ? "page" : undefined}
                      className={cx(
                        "relative flex items-center justify-center gap-1.5 rounded-full px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-150 sm:px-3.5 sm:text-[12.5px]",
                        active ? "text-ink" : "text-muted hover:text-ink-soft",
                      )}
                    >
                      {active ? (
                        <motion.span
                          layoutId="shell-nav-pill"
                          transition={SPRING_SNAPPY}
                          className="absolute inset-0 rounded-full border border-tint/[0.1] bg-tint/[0.07]"
                        />
                      ) : null}
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        <Icon size={13} className={active ? "text-accent" : "opacity-70"} aria-hidden="true" />
                        <span className="sm:hidden">{t.shortLabel}</span>
                        <span className="hidden sm:inline">{t.label}</span>
                        <span className="hidden font-mono text-[9.5px] text-subtle lg:inline">{t.code}</span>
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* Right telemetry & mode badge */}
          <div className="order-2 flex items-center gap-2.5 md:order-3">
            <PlatformChip />
            <ModeBadge />
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex size-8 items-center justify-center rounded-full border border-tint/[0.09] bg-tint/[0.03] text-ink-soft transition-colors duration-200 hover:border-line-strong hover:text-ink"
              aria-label="Source code on GitHub"
              title="Source code on GitHub"
            >
              <FolderGit2 size={14} aria-hidden="true" />
            </a>
            <ThemeToggle id="app-theme" />
          </div>
        </div>
      </header>

      {API_MODE === "mock" ? (
        <div className="relative z-10 border-b border-line-strong bg-tint/[0.05]">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-[11.5px] leading-5 text-ink-soft md:px-6">
            <p className="min-w-0">
              <span className="mr-1.5 inline-block size-1.5 rounded-full bg-ink-soft align-middle" aria-hidden="true" />
              <strong className="font-semibold text-ink">Demo mode.</strong> Decisions are simulated in your browser with the same rules as{" "}
              <code className="rounded bg-tint/[0.06] px-1 py-0.5 font-mono text-[10.5px] text-ink">/dev/agentfence</code> on QNX. Timing and accuracy numbers appear after the QNX 8.0 runs.
            </p>
            <span className="hidden font-mono text-[10px] tracking-[0.06em] text-ink uppercase lg:inline">
              VITE_API_MODE=mock
            </span>
          </div>
        </div>
      ) : null}

      <main className="relative z-10 mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 md:px-6">{children}</main>

      <footer id="site-footer" className="relative z-10 mt-6 border-t border-line bg-canvas/80">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-4 text-[11px] text-muted md:px-6">
          <p>
            Measurements shown here describe our own code on QEMU, never the QNX RTOS itself (QNX Everywhere license §4.6(i)) ·{" "}
            <a href={REPO_URL} target="_blank" rel="noreferrer" className="text-ink-soft underline decoration-tint/30 underline-offset-2 hover:text-ink">
              source on GitHub (MIT)
            </a>
          </p>
          <div className="hidden items-center gap-3 font-mono text-[10.5px] text-muted sm:flex">
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-cap">P</kbd> Play all
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-cap">1</kbd>–<kbd className="kbd-cap">5</kbd> Scenarios
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-cap">R</kbd> Reset
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-cap">T</kbd> Theme
            </span>
          </div>
        </div>
      </footer>
      <BackToTop />
    </div>
  );
}
