import { Monitor, Moon, Sun } from "lucide-react";
import { motion } from "motion/react";
import { useEffect } from "react";
import { useTheme, type ThemePref } from "../lib/theme";
import { cx } from "./ui";

const OPTIONS: Array<{ value: ThemePref; label: string; icon: typeof Sun }> = [
  { value: "system", label: "Match system theme", icon: Monitor },
  { value: "light", label: "Light theme", icon: Sun },
  { value: "dark", label: "Dark theme", icon: Moon },
];

/** Three-way theme switch. `T` toggles light/dark from anywhere outside a text field. */
export function ThemeToggle({ id = "theme" }: { id?: string }) {
  const { pref, setPref, toggle } = useTheme();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "t" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  return (
    <div
      role="radiogroup"
      aria-label="Colour theme (press T to toggle)"
      className="inline-flex items-center rounded-full border border-tint/[0.09] bg-tint/[0.025] p-0.5"
    >
      {OPTIONS.map((o) => {
        const active = pref === o.value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={o.label}
            title={o.label}
            onClick={() => setPref(o.value)}
            className={cx(
              "relative grid size-7 place-items-center rounded-full transition-colors duration-150",
              active ? "text-ink" : "text-muted hover:text-ink-soft",
            )}
          >
            {active ? (
              <motion.span
                layoutId={`${id}-pill`}
                transition={{ type: "spring", stiffness: 460, damping: 34 }}
                className="absolute inset-0 rounded-full border border-tint/[0.14] bg-tint/[0.09]"
              />
            ) : null}
            <Icon size={13} className="relative z-10" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
