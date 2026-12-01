/**
 * The golden field of the first run: points laid out on the golden angle (a sunflower head).
 * It moves only when something real moves (rule 1). Two inputs drive it:
 *  - the person's finger or mouse: points near it swell and part, drawn from the pointer's
 *    current position only (no easing, no decay, no timer);
 *  - the headset: each ring of points stands for a frequency, inner rings low and outer rings
 *    high, and glows by how far the measured spectrum stands above its own background.
 * With no pointer and no spectrum the field is still. Nothing here is a measurement itself.
 */
import { useEffect, useRef } from 'react';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const N = 377;

export interface FieldPointer { x: number; y: number }

export function GoldenField({ pointer, energy, kid = false }: { pointer: FieldPointer | null; energy: number[] | null; kid?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const size = useRef({ w: 0, h: 0, dpr: 1 });
  const inputs = useRef({ pointer, energy, kid });
  inputs.current = { pointer, energy, kid };

  const draw = () => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const { w, h, dpr } = size.current;
    if (!w || !h) return;
    const { pointer: p, energy: e, kid: k } = inputs.current;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2;
    const cy = h * 0.42;
    const reach = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)) * 0.98;
    const step = reach / Math.sqrt(N);
    const lens = Math.min(w, h) * 0.26;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 1; i <= N; i++) {
      const r = step * Math.sqrt(i);
      const a = i * GOLDEN_ANGLE;
      let x = cx + r * Math.cos(a);
      let y = cy + r * Math.sin(a);
      let glow = 0;
      if (e && e.length) {
        const bin = Math.min(e.length - 1, Math.floor((i / N) * e.length));
        glow = Math.max(glow, e[bin]);
      }
      if (p) {
        const dx = x - p.x;
        const dy = y - p.y;
        const d = Math.hypot(dx, dy) || 1;
        if (d < lens) {
          const f = 1 - d / lens;
          const push = f * f * lens * 0.22;
          x += (dx / d) * push;
          y += (dy / d) * push;
          glow = Math.max(glow, f);
        }
      }
      const base = 0.9 + (i / N) * 1.6;
      const rad = base * (1 + glow * 2.4);
      // gold for the field, a cooler violet in the outer rings; kids get a warmer, rounder palette
      // gold at the centre to violet at the rim (kids: coral to aqua), lifting toward cream as it glows
      const outer = i / N;
      const [c0, c1] = k ? [[255, 150, 120], [110, 220, 210]] : [[217, 178, 99], [154, 148, 224]];
      const mix = (j: number) => Math.round((c0[j] + (c1[j] - c0[j]) * outer) * (1 - glow * 0.35) + 246 * glow * 0.35);
      const rgb = `${mix(0)}, ${mix(1)}, ${mix(2)}`;
      const alpha = 0.3 + glow * 0.7;
      if (glow > 0.15) {
        ctx.fillStyle = `rgba(${rgb}, ${alpha * 0.2})`;
        ctx.beginPath();
        ctx.arc(x, y, rad * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = `rgba(${rgb}, ${alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  };

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const fit = () => {
      const r = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      size.current = { w: r.width, h: r.height, dpr };
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      draw();
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(c);
    return () => ro?.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- draw reads refs

  // Redraw once per change of input; nothing is scheduled beyond that frame.
  useEffect(() => {
    const id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  return <canvas ref={ref} className="gf-canvas" aria-hidden="true" data-testid="golden-field" />;
}

/**
 * Field energy from a slow frame: the spectrum over its fitted background, averaged over the
 * sites the engine could measure, in `bins` steps from 1 to 40 Hz, mapped to 0..1 (four times
 * the background or more is full glow). Null when no site was measured.
 */
export function fieldEnergy(spectra: { why: string; f0: number; df: number; flat: number[] }[] | undefined, bins = 34): number[] | null {
  const ok = (spectra ?? []).filter((s) => s.why === 'ok' && s.flat.length > 0 && s.df > 0);
  if (!ok.length) return null;
  const out: number[] = [];
  const lo = 1;
  const hi = 40;
  for (let b = 0; b < bins; b++) {
    const fa = lo + ((hi - lo) * b) / bins;
    const fb = lo + ((hi - lo) * (b + 1)) / bins;
    let sum = 0;
    let n = 0;
    for (const s of ok) {
      const ia = Math.max(0, Math.floor((fa - s.f0) / s.df));
      const ib = Math.min(s.flat.length - 1, Math.ceil((fb - s.f0) / s.df));
      for (let i = ia; i <= ib; i++) {
        const v = s.flat[i];
        if (Number.isFinite(v) && v > 0) {
          sum += Math.log2(v);
          n++;
        }
      }
    }
    out.push(n ? Math.max(0, Math.min(1, sum / n / 2)) : 0);
  }
  return out;
}
