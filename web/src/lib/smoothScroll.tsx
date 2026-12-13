import Lenis from "lenis";
import "lenis/dist/lenis.css";
import { cancelFrame, frame } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from "react";

export interface SmoothScrollOptions {
  offset?: number;
  duration?: number;
  immediate?: boolean;
}

interface SmoothScrollApi {
  scrollTo: (target: number | string | HTMLElement, options?: SmoothScrollOptions) => void;
}

/** Exponential ease-out curve for programmatic glides (nav anchors, back-to-top, story jumps). */
const CINEMATIC_EASE = (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t));

const fallbackScrollTo = (target: number | string | HTMLElement, options?: SmoothScrollOptions) => {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const behavior: ScrollBehavior = options?.immediate || reduce ? "auto" : "smooth";
  const offset = options?.offset ?? 0;

  if (typeof target === "number") {
    window.scrollTo({ top: target + offset, behavior });
    return;
  }
  const el = typeof target === "string" ? document.querySelector<HTMLElement>(target) : target;
  if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY + offset;
  window.scrollTo({ top, behavior });
};

const SmoothScrollContext = createContext<SmoothScrollApi>({ scrollTo: fallbackScrollTo });

/**
 * Provides inertial, slightly damped smooth scrolling via Lenis, locked to Motion's
 * `frame.update` loop so `useScroll` / `useTransform` parallax stays 100% frame-synced.
 * Automatically steps aside when `prefers-reduced-motion: reduce` is enabled.
 */
export function SmoothScrollProvider({ children }: { children: ReactNode }) {
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    let active = false;
    let instance: Lenis | null = null;

    const update = (data: { timestamp: number }) => {
      instance?.raf(data.timestamp);
    };

    const start = () => {
      if (active || mq.matches) return;
      active = true;
      instance = new Lenis({
        autoRaf: false,
        lerp: 0.082,
        smoothWheel: true,
        wheelMultiplier: 0.85,
        syncTouch: false,
        overscroll: true,
        respectReducedMotion: true,
      });
      lenisRef.current = instance;
      frame.update(update, true);
    };

    const stop = () => {
      if (!active) return;
      active = false;
      cancelFrame(update);
      instance?.destroy();
      instance = null;
      lenisRef.current = null;
    };

    const sync = () => {
      if (mq.matches) stop();
      else start();
    };

    sync();
    mq.addEventListener("change", sync);
    return () => {
      mq.removeEventListener("change", sync);
      stop();
    };
  }, []);

  const scrollTo = useCallback((target: number | string | HTMLElement, options?: SmoothScrollOptions) => {
    const lenis = lenisRef.current;
    if (!lenis) {
      fallbackScrollTo(target, options);
      return;
    }
    lenis.scrollTo(target, {
      offset: options?.offset ?? 0,
      duration: options?.duration ?? 1.15,
      easing: CINEMATIC_EASE,
      immediate: options?.immediate ?? false,
    });
  }, []);

  return <SmoothScrollContext.Provider value={{ scrollTo }}>{children}</SmoothScrollContext.Provider>;
}

export function useSmoothScroll(): SmoothScrollApi {
  return useContext(SmoothScrollContext);
}
