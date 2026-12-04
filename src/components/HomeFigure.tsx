// Static dotted home + service path (same geometry as the landing animation's final state).
// Server-safe; used as the reduced-motion / pre-JS fallback and on the sign-in page.
import { NODES, SHAPE_WIDTH, outlinePoints, pathPoints } from "@/lib/homeShape";

const SAND = "230, 220, 203";
const MARIGOLD = "255, 107, 26";

export function HomeFigure({ className }: { className?: string }) {
  const outline = outlinePoints(220);
  const path = pathPoints(7);
  return (
    <svg className={className} viewBox={`-0.02 0 ${SHAPE_WIDTH + 0.04} 1`} preserveAspectRatio="xMidYMid meet" aria-hidden focusable="false">
      {outline.map((p, i) => (
        <circle key={`o${i}`} cx={p.x} cy={p.y} r={0.0042} fill={`rgb(${SAND})`} opacity={0.85} />
      ))}
      {path.map((p, i) => (
        <circle key={`p${i}`} cx={p.x} cy={p.y} r={0.0032} fill={`rgb(${SAND})`} opacity={0.55} />
      ))}
      <polyline points={NODES.map((n) => `${n.x},${n.y}`).join(" ")} fill="none" stroke={`rgb(${MARIGOLD})`} strokeOpacity={0.3} strokeWidth={0.002} />
      {NODES.map((n, i) => (
        <g key={`n${i}`}>
          <circle cx={n.x} cy={n.y} r={0.011} fill={`rgb(${MARIGOLD})`} />
          <circle cx={n.x} cy={n.y} r={0.026} fill="none" stroke={`rgb(${MARIGOLD})`} strokeOpacity={0.35} strokeWidth={0.002} />
        </g>
      ))}
    </svg>
  );
}
