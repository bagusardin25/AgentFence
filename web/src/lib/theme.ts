import { useCallback, useEffect, useState } from "react";

export type ThemePref = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

const KEY = "af-theme";
const lightQuery = () => window.matchMedia("(prefers-color-scheme: light)");

export function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function resolveTheme(pref: ThemePref): ResolvedTheme {
  if (pref !== "system") return pref;
  return lightQuery().matches ? "light" : "dark";
}

function applyTheme(theme: ResolvedTheme): void {
  const root = document.documentElement;
  if (root.dataset.theme === theme) return;
  // Suppress every CSS transition for two frames so the flip is instant, not a 200 ms smear.
  root.classList.add("af-theme-switching");
  root.dataset.theme = theme;
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("af-theme-switching")));
}

/** Theme preference (system / light / dark), persisted in localStorage and kept in sync with the OS. */
export function useTheme(): { pref: ThemePref; theme: ResolvedTheme; setPref: (p: ThemePref) => void; toggle: () => void } {
  const [pref, setPrefState] = useState<ThemePref>(readPref);
  const [theme, setTheme] = useState<ResolvedTheme>(() => resolveTheme(readPref()));

  useEffect(() => {
    const next = resolveTheme(pref);
    setTheme(next);
    applyTheme(next);
    if (pref !== "system") return;
    const mq = lightQuery();
    const onChange = () => {
      const t = resolveTheme("system");
      setTheme(t);
      applyTheme(t);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [pref]);

  const setPref = useCallback((p: ThemePref) => {
    try {
      if (p === "system") localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, p);
    } catch {
      /* private mode: keep it in memory only */
    }
    setPrefState(p);
  }, []);

  const toggle = useCallback(() => setPref(resolveTheme(pref) === "dark" ? "light" : "dark"), [pref, setPref]);

  return { pref, theme, setPref, toggle };
}
