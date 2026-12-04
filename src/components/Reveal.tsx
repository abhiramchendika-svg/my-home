"use client";
import { useEffect } from "react";

/**
 * Fades `.reveal` elements in as they enter the viewport. Only arms itself after JS runs
 * (adds `.js-reveal` to the root), so content is never hidden if scripts fail, and the
 * CSS disables the effect for prefers-reduced-motion.
 */
export function Reveal({ rootId }: { rootId: string }) {
  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    root.classList.add("js-reveal");
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add("in");
            io.unobserve(e.target);
          }
        }),
      { rootMargin: "0px 0px -10% 0px" },
    );
    root.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [rootId]);
  return null;
}
