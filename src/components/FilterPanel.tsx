"use client";
import { useEffect, useRef } from "react";

/** Filters are always visible on desktop; on phones they fold away unless some are active. */
export function FilterPanel({ active, children }: { active: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (ref.current && (window.innerWidth > 760 || active > 0)) ref.current.open = true;
  }, [active]);
  return (
    <details className="filter-panel" ref={ref}>
      <summary>
        <span>Filters{active > 0 ? ` (${active} active)` : ""}</span>
        <span aria-hidden>▾</span>
      </summary>
      {children}
    </details>
  );
}
