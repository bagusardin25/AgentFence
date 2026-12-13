import { ArrowLeft, Terminal } from "lucide-react";
import { Reveal } from "../components/motion";
import { buttonClass } from "../components/ui";

export function NotFound() {
  const path = window.location.hash.replace(/^#/, "") || "/";
  return (
    <div className="mx-auto flex max-w-[560px] flex-col items-center py-24 text-center">
      <Reveal y={10} blur={false}>
        <p className="eyebrow">open("{path}")</p>
      </Reveal>
      <Reveal delay={0.05} y={18}>
        <h1 className="mt-3 font-display text-[44px] leading-none font-semibold tracking-[-0.04em] text-ink md:text-[56px]">ENOENT</h1>
      </Reveal>
      <Reveal delay={0.11} y={14} blur={false}>
        <p className="mt-4 text-[15px] leading-7 text-ink-soft">No resource manager is attached at this path. The console and the landing page are.</p>
      </Reveal>
      <Reveal delay={0.16} y={12} blur={false} className="mt-8 flex flex-wrap justify-center gap-3">
        <a href="#/" className={buttonClass("secondary")}>
          <ArrowLeft size={14} aria-hidden="true" />
          Home
        </a>
        <a href="#/console" className={buttonClass("primary")}>
          <Terminal size={14} aria-hidden="true" />
          Open the attack demo
        </a>
      </Reveal>
    </div>
  );
}
