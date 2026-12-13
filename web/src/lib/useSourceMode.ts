// Where the numbers on screen come from, as reported by the data source itself.
// mock / replay are fixed by the build; in live mode the bridge says whether it is
// connected to QNX ("live_qnx") or to the host simulator ("mock"), so the UI never
// claims QNX for a run that did not happen on QNX (BUGS.md #2).
import { useSyncExternalStore } from "react";
import { API_MODE, api } from "./api";
import type { SourceMode } from "./types";

export type ShownMode = SourceMode | "host_sim" | "offline" | "connecting";

const FIXED: ShownMode | null = API_MODE === "mock" ? "mock" : API_MODE === "replay" ? "verified_replay" : null;

// One poller for the whole page, however many components show the mode.
let current: ShownMode = FIXED ?? "connecting";
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function set(next: ShownMode) {
  if (next === current) return;
  current = next;
  listeners.forEach((l) => l());
}

function poll() {
  api.status().then(
    (s) => set(s.mode === "live_qnx" ? "live_qnx" : "host_sim"),
    () => set("offline"),
  );
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  if (!FIXED && !timer) {
    poll();
    timer = setInterval(poll, 15000);
  }
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

const snapshot = () => current;

export function useSourceMode(): ShownMode {
  return useSyncExternalStore(subscribe, snapshot);
}

/** True when what is on screen came from a QNX 8.0 run (live or recorded). */
export const isQnx = (m: ShownMode) => m === "live_qnx" || m === "verified_replay";

/** Torque and pressure as the operator reads them: one decimal, no float noise. */
export const fmt1 = (x: number) => (Math.round(x * 10) / 10).toFixed(1);
