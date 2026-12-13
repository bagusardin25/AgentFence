import { ArrowUp } from "lucide-react";
import { AnimatePresence, motion, useScroll } from "motion/react";
import { useEffect, useState } from "react";
import { useSmoothScroll } from "../lib/smoothScroll";

/**
 * Round "back to top" button that appears once the footer (id `site-footer`) scrolls into view.
 * The ring around it fills with the page's scroll progress.
 */
export function BackToTop({ footerId = "site-footer" }: { footerId?: string }) {
  const [show, setShow] = useState(false);
  const { scrollYProgress } = useScroll();
  const { scrollTo } = useSmoothScroll();

  useEffect(() => {
    let io: IntersectionObserver | null = null;
    // The footer may mount after this component (route transitions), so look for it on the next frame.
    const raf = requestAnimationFrame(() => {
      const el = document.getElementById(footerId);
      if (!el) return;
      io = new IntersectionObserver(([entry]) => setShow(entry.isIntersecting), { threshold: 0.01 });
      io.observe(el);
    });
    return () => {
      cancelAnimationFrame(raf);
      io?.disconnect();
    };
  }, [footerId]);

  const toTop = () => {
    scrollTo(0, { duration: 1.25 });
  };

  return (
    <AnimatePresence>
      {show ? (
        <motion.button
          type="button"
          onClick={toTop}
          aria-label="Back to top"
          title="Back to top"
          initial={{ opacity: 0, y: 16, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 16, scale: 0.9 }}
          whileHover={{ scale: 1.07 }}
          whileTap={{ scale: 0.94 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className="group fixed right-4 bottom-4 z-40 grid size-12 place-items-center rounded-full border border-line bg-canvas/85 text-ink shadow-[0_10px_30px_-12px_rgba(0,0,0,0.45)] backdrop-blur-xl transition-colors hover:border-line-strong hover:bg-surface md:right-6 md:bottom-6"
        >
          <svg viewBox="0 0 48 48" className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
            <circle cx="24" cy="24" r="22" fill="none" stroke="var(--color-line)" strokeWidth="1.5" />
            <motion.circle cx="24" cy="24" r="22" fill="none" stroke="var(--color-ink)" strokeWidth="1.5" strokeLinecap="round" style={{ pathLength: scrollYProgress }} />
          </svg>
          <ArrowUp size={17} className="relative transition-transform duration-200 group-hover:-translate-y-0.5" aria-hidden="true" />
        </motion.button>
      ) : null}
    </AnimatePresence>
  );
}
