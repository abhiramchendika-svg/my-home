// Geometry for the landing-page particle figure: a home outline plus a four-node
// "service path" (request → quote → visit → resolved). Coordinates are in a box
// 1.25 wide × 1 tall. Pure and deterministic, so the canvas animation and the static
// SVG fallback render the same composition.

export type Pt = { x: number; y: number };

const H = 1;
const SEGMENTS: [Pt, Pt][] = [
  // roof
  [{ x: 0.06, y: 0.46 }, { x: 0.46, y: 0.12 }],
  [{ x: 0.46, y: 0.12 }, { x: 0.86, y: 0.46 }],
  // chimney
  [{ x: 0.68, y: 0.27 }, { x: 0.68, y: 0.16 }],
  [{ x: 0.68, y: 0.16 }, { x: 0.75, y: 0.16 }],
  [{ x: 0.75, y: 0.16 }, { x: 0.75, y: 0.33 }],
  // walls
  [{ x: 0.14, y: 0.4 }, { x: 0.14, y: 0.88 }],
  [{ x: 0.78, y: 0.4 }, { x: 0.78, y: 0.88 }],
  // ground line, running on under the service path
  [{ x: 0.0, y: 0.88 * H }, { x: 1.18, y: 0.88 * H }],
  // door
  [{ x: 0.4, y: 0.88 }, { x: 0.4, y: 0.65 }],
  [{ x: 0.4, y: 0.65 }, { x: 0.52, y: 0.65 }],
  [{ x: 0.52, y: 0.65 }, { x: 0.52, y: 0.88 }],
  // windows
  [{ x: 0.22, y: 0.52 }, { x: 0.32, y: 0.52 }],
  [{ x: 0.32, y: 0.52 }, { x: 0.32, y: 0.62 }],
  [{ x: 0.32, y: 0.62 }, { x: 0.22, y: 0.62 }],
  [{ x: 0.22, y: 0.62 }, { x: 0.22, y: 0.52 }],
  [{ x: 0.6, y: 0.52 }, { x: 0.7, y: 0.52 }],
  [{ x: 0.7, y: 0.52 }, { x: 0.7, y: 0.62 }],
  [{ x: 0.7, y: 0.62 }, { x: 0.6, y: 0.62 }],
  [{ x: 0.6, y: 0.62 }, { x: 0.6, y: 0.52 }],
];

/** Service-path nodes, rising from the doorstep to the right. */
export const NODES: Pt[] = [
  { x: 0.92, y: 0.76 },
  { x: 1.04, y: 0.6 },
  { x: 1.1, y: 0.41 },
  { x: 1.2, y: 0.22 },
];

export const SHAPE_WIDTH = 1.25;

/** Evenly spaced points along the outline. */
export function outlinePoints(count: number): Pt[] {
  const lengths = SEGMENTS.map(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y));
  const total = lengths.reduce((s, l) => s + l, 0);
  const pts: Pt[] = [];
  SEGMENTS.forEach(([a, b], i) => {
    const n = Math.max(2, Math.round((lengths[i] / total) * count));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  });
  return pts;
}

/** Points along the dotted links between service-path nodes (door → node 1 → … → node 4). */
export function pathPoints(perLink: number): Pt[] {
  const chain: Pt[] = [{ x: 0.52, y: 0.8 }, ...NODES];
  const pts: Pt[] = [];
  for (let i = 0; i < chain.length - 1; i++) {
    const a = chain[i];
    const b = chain[i + 1];
    for (let k = 1; k < perLink; k++) {
      const t = k / perLink;
      pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return pts;
}

/** Deterministic pseudo-random generator so server and client agree. */
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
