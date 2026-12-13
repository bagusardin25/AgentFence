// Where the numbers on screen come from, as reported by the data source itself.
// mock / replay are fixed by the build; in live mode the bridge says whether it is
// connected to QNX ("live_qnx") or to the host simulator ("mock"), so the UI never
// claims QNX for a run that did not happen on QNX (BUGS.md #2).
import { useEffect, useState } from "react";
import { API_MODE, api } from "./api";
import type { SourceMode } from "./types";

export type ShownMode = SourceMode | "host_sim" | "offline" | "connecting";

export function useSourceMode(): ShownMode {
  const fixed: ShownMode | null = API_MODE === "mock" ? "mock" : API_MODE === "replay" ? "verified_replay" : null;
  const [mode, setMode] = useState<ShownMode>(fixed ?? "connecting");

  useEffect(() => {
    if (fixed) return;
    let alive = true;
    const poll = () =>
      api.status().then(
        (s) => alive && setMode(s.mode === "live_qnx" ? "live_qnx" : "host_sim"),
        () => alive && setMode("offline"),
      );
    void poll();
    const t = setInterval(poll, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [fixed]);

  return mode;
}

/** Torque and pressure as the operator reads them: one decimal, no float noise. */
export const fmt1 = (x: number) => (Math.round(x * 10) / 10).toFixed(1);
