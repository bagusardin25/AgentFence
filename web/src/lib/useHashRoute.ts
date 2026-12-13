import { useEffect, useRef, useState } from "react";

export type Route = "home" | "console" | "vault" | "evidence" | "not-found";
const APP_ROUTES = ["console", "vault", "evidence"] as const;

// "#/console?play" → console · "" or "#/" → home · "#how" (in-page anchor) → home · anything else → not-found
export function parseHash(hash: string = window.location.hash): Route {
  if (!hash || hash === "#" || !hash.startsWith("#/")) return "home";
  const path = hash.slice(2).split("?")[0].replace(/\/$/, "");
  if (path === "") return "home";
  return (APP_ROUTES as readonly string[]).includes(path) ? (path as Route) : "not-found";
}

export function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash());
  const current = useRef(route);
  useEffect(() => {
    const on = () => {
      const next = parseHash();
      // Only jump to the top when the screen changes, so in-page anchors keep their scroll.
      if (next !== current.current) window.scrollTo({ top: 0 });
      current.current = next;
      setRoute(next);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
