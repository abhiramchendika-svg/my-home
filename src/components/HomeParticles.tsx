"use client";
// Landing-page signature moment: particles drift in scattered, then gather into a home
// outline and a four-node service path. Pointer movement gently scatters nearby particles,
// which drift back. Canvas 2D, no dependencies.
//
// Accessibility & performance:
// - prefers-reduced-motion: the animation never starts; the static SVG (same geometry) stays.
// - Pauses when the hero is off-screen or the tab is hidden; DPR capped at 2.
// - Fewer particles on small screens; purely decorative (aria-hidden, pointer-events: none).
import { useEffect, useRef } from "react";
import { NODES, SHAPE_WIDTH, outlinePoints, pathPoints, seeded, type Pt } from "@/lib/homeShape";
import { HomeFigure } from "./HomeFigure";

type P = { x: number; y: number; vx: number; vy: number; tx: number; ty: number; r: number; a: number; delay: number; kind: 0 | 1 | 2; phase: number };

const SAND = "230, 220, 203";
const MARIGOLD = "255, 107, 26";

/** Where the figure sits inside the hero, as fractions of its size. Mirrors .hero-figure CSS. */
function figureBox(w: number, h: number) {
  if (w >= 960) {
    // Never wider than 42% of the hero, so it can't run behind the headline.
    const height = Math.min(h * 0.62, 520, (w * 0.42) / SHAPE_WIDTH);
    const width = height * SHAPE_WIDTH;
    return { x: w * 0.93 - width, y: h * 0.12, w: width, h: height };
  }
  const height = Math.min(w * 0.62, 300);
  const width = height * SHAPE_WIDTH;
  return { x: (w - width) / 2, y: 76, w: width, h: height };
}

export function HomeParticles() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (reduce.matches) return; // static SVG fallback stays visible
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let particles: P[] = [];
    let nodes: Pt[] = [];
    let raf = 0;
    let running = false;
    let visible = true;
    let start = performance.now();
    const pointer = { x: -9999, y: -9999, active: false };
    const rand = seeded(7);

    function build() {
      const rect = wrap!.getBoundingClientRect();
      w = rect.width;
      h = rect.height;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas!.width = Math.round(w * dpr);
      canvas!.height = Math.round(h * dpr);
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      const small = w < 640;
      const box = figureBox(w, h);
      const map = (p: Pt) => ({ x: box.x + (p.x / SHAPE_WIDTH) * box.w, y: box.y + p.y * box.h });
      const outline = outlinePoints(small ? 150 : 260).map(map);
      const path = pathPoints(small ? 5 : 7).map(map);
      nodes = NODES.map(map);
      const ambient = small ? 34 : 80;
      const prev = particles;
      particles = [];
      const add = (t: Pt, kind: 0 | 1 | 2) => {
        const old = prev[particles.length];
        particles.push({
          x: old ? old.x : rand() * w,
          y: old ? old.y : rand() * h,
          vx: (rand() - 0.5) * 0.6,
          vy: (rand() - 0.5) * 0.6,
          tx: t.x,
          ty: t.y,
          r: kind === 2 ? 3.2 : kind === 1 ? 1.3 : 1.15 + rand() * 0.7,
          a: kind === 0 ? 0.55 + rand() * 0.4 : kind === 1 ? 0.55 : 1,
          delay: rand() * 900,
          kind,
          phase: rand() * Math.PI * 2,
        });
      };
      outline.forEach((p) => add(p, 0));
      path.forEach((p) => add(p, 1));
      nodes.forEach((p) => add(p, 2));
      for (let i = 0; i < ambient; i++) add({ x: rand() * w, y: rand() * h }, 1);
      // Ambient particles keep drifting; mark them by giving them no fixed target.
      particles.slice(particles.length - ambient).forEach((p) => {
        p.delay = Infinity;
        p.a = 0.18 + rand() * 0.18;
      });
    }

    function frame(now: number) {
      if (!running) return;
      const t = now - start;
      ctx!.clearRect(0, 0, w, h);
      const settle = Math.min(1, Math.max(0, (t - 600) / 2200));

      // Faint links between service-path nodes once the figure has formed.
      if (settle > 0.6) {
        ctx!.strokeStyle = `rgba(${MARIGOLD}, ${0.22 * (settle - 0.6) * 2.5})`;
        ctx!.lineWidth = 1;
        ctx!.beginPath();
        nodes.forEach((n, i) => (i ? ctx!.lineTo(n.x, n.y) : ctx!.moveTo(n.x, n.y)));
        ctx!.stroke();
      }

      for (const p of particles) {
        if (p.delay === Infinity) {
          p.x += p.vx * 0.35;
          p.y += p.vy * 0.35;
          if (p.x < 0) p.x = w;
          if (p.x > w) p.x = 0;
          if (p.y < 0) p.y = h;
          if (p.y > h) p.y = 0;
        } else if (t < 600 + p.delay) {
          p.x += p.vx;
          p.y += p.vy;
        } else {
          const breathe = Math.sin(now / 1400 + p.phase) * 0.6;
          const k = 0.045 + 0.04 * settle;
          p.vx = (p.vx + (p.tx + breathe - p.x) * k) * 0.82;
          p.vy = (p.vy + (p.ty + breathe * 0.5 - p.y) * k) * 0.82;
        }
        // Pointer scatter: push particles away from the cursor; they spring back.
        if (pointer.active) {
          const dx = p.x - pointer.x;
          const dy = p.y - pointer.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 9000 && d2 > 0.01) {
            const f = (1 - d2 / 9000) * 3.2;
            const d = Math.sqrt(d2);
            p.vx += (dx / d) * f;
            p.vy += (dy / d) * f;
          }
        }
        if (p.delay !== Infinity && t >= 600 + p.delay) {
          p.x += p.vx;
          p.y += p.vy;
        }
        const color = p.kind === 2 ? MARIGOLD : SAND;
        ctx!.fillStyle = `rgba(${color}, ${p.a})`;
        ctx!.beginPath();
        ctx!.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx!.fill();
        if (p.kind === 2 && settle > 0.5) {
          ctx!.strokeStyle = `rgba(${MARIGOLD}, ${0.35 * settle})`;
          ctx!.beginPath();
          ctx!.arc(p.x, p.y, 8 + Math.sin(now / 900 + p.phase) * 1.5, 0, Math.PI * 2);
          ctx!.stroke();
        }
      }
      if (t > 500) wrap!.classList.add("live");
      raf = requestAnimationFrame(frame);
    }

    function play() {
      if (running || !visible || document.hidden) return;
      running = true;
      raf = requestAnimationFrame(frame);
    }
    function pause() {
      running = false;
      cancelAnimationFrame(raf);
    }

    build();
    start = performance.now();
    play();

    const ro = new ResizeObserver(() => build());
    ro.observe(wrap);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) play();
      else pause();
    });
    io.observe(wrap);
    const onVis = () => (document.hidden ? pause() : play());
    document.addEventListener("visibilitychange", onVis);
    const hero = wrap.parentElement!;
    const onMove = (e: PointerEvent) => {
      const r = wrap.getBoundingClientRect();
      pointer.x = e.clientX - r.left;
      pointer.y = e.clientY - r.top;
      pointer.active = true;
    };
    const onLeave = () => {
      pointer.active = false;
    };
    hero.addEventListener("pointermove", onMove);
    hero.addEventListener("pointerleave", onLeave);
    const onReduce = () => {
      if (reduce.matches) {
        pause();
        wrap.classList.remove("live");
        ctx.clearRect(0, 0, w, h);
      }
    };
    reduce.addEventListener("change", onReduce);

    return () => {
      pause();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      hero.removeEventListener("pointermove", onMove);
      hero.removeEventListener("pointerleave", onLeave);
      reduce.removeEventListener("change", onReduce);
    };
  }, []);

  return (
    <div className="hero-visual" ref={wrapRef} aria-hidden>
      <HomeFigure className="fallback hero-figure" />
      <canvas ref={canvasRef} />
    </div>
  );
}
