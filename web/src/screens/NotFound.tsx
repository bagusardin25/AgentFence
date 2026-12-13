import { ArrowLeft, Terminal } from "lucide-react";
import { buttonClass } from "../components/ui";

export function NotFound() {
  const path = window.location.hash.replace(/^#/, "") || "/";
  return (
    <div className="mx-auto flex max-w-[560px] flex-col items-center py-24 text-center">
      <p className="font-mono text-[12px] text-muted">open("{path}")</p>
      <h1 className="mt-3 font-display text-[44px] leading-none font-semibold tracking-[-0.04em] text-ink">ENOENT</h1>
      <p className="mt-4 text-[15px] leading-7 text-ink-soft">No resource manager is attached at this path. The console and the landing page are.</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <a href="#/" className={buttonClass("secondary")}>
          <ArrowLeft size={14} aria-hidden="true" />
          Home
        </a>
        <a href="#/console" className={buttonClass("primary")}>
          <Terminal size={14} aria-hidden="true" />
          Open the console
        </a>
      </div>
    </div>
  );
}
