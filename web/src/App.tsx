import { AnimatePresence, motion, MotionConfig } from "motion/react";
import { useEffect } from "react";
import { EASE } from "./components/motion";
import { Shell } from "./components/Shell";
import { useHashRoute, type Route } from "./lib/useHashRoute";
import { Console } from "./screens/Console";
import { Evidence } from "./screens/Evidence";
import { Landing } from "./screens/Landing";
import { NotFound } from "./screens/NotFound";
import { Vault } from "./screens/Vault";
import { StudioProvider } from "./state/studio";

const TITLES: Record<Route, string> = {
  home: "AgentFence — a QNX 8.0 capability firewall for AI agents",
  console: "Attack demo · AgentFence",
  vault: "Content check · AgentFence",
  evidence: "Policy & proof · AgentFence",
  "not-found": "Not found · AgentFence",
};

export default function App() {
  const route = useHashRoute();

  useEffect(() => {
    document.title = TITLES[route];
  }, [route]);

  return (
    <MotionConfig reducedMotion="user">
      <StudioProvider>
        {route === "home" ? (
          <Landing />
        ) : (
          <Shell route={route}>
            <AnimatePresence mode="wait">
              <motion.div
                key={route}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6, transition: { duration: 0.18, ease: EASE } }}
                transition={{ duration: 0.4, ease: EASE }}
              >
                {route === "console" ? <Console /> : null}
                {route === "vault" ? <Vault /> : null}
                {route === "evidence" ? <Evidence /> : null}
                {route === "not-found" ? <NotFound /> : null}
              </motion.div>
            </AnimatePresence>
          </Shell>
        )}
      </StudioProvider>
    </MotionConfig>
  );
}
