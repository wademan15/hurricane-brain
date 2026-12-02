/**
 * Cascade dial: the measured spectrum drawn around a ring (log frequency clockwise, 1 to 45 Hz,
 * the gap at the bottom), height above the fitted background pushing outward. Each confirmed peak
 * is a point on the rim, and each measured cascade is a set of chords across the dial between its
 * member peaks: gold for golden ratio, violet for octave, bold while that state is active.
 * The centre is left clear for the page's own readout.
 *
 * Redraws only when a slow frame arrives or the size or look changes (rule 1).
 */
import { useEffect, useRef } from 'react';
import type { SlowFrame, Track } from '../engine/frames.ts';
import type { FrameSource } from './frameStore.ts';
import type { SpectrumTrace } from './SpectrumView.tsx';
import { cssVar } from './theme.ts';
import { VIZ_DIAL } from './params.ts';

const F_MIN = 1;
const F_MAX = 45;

export interface CascadeDialProps {
  source: FrameSource;
  site: string;
  trace?: SpectrumTrace;
  /** Frequency and band labels; off for the Calm picture. */
  labels?: boolean;
}

export function CascadeDial({ source, site, trace = 'area', labels = true }: CascadeDialProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    let frame: SlowFrame | null = null;
    let raf = 0;
    const draw = () => {
      raf = 0;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (!w || !h) return;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      drawDial(ctx, c, w, h, frame, site, trace, labels);
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(draw); };
    const off = source.subscribe((f) => {
      if (f.kind !== 'slow') return;
      frame = f;
      schedule();
    });
    const ro = new ResizeObserver(schedule);
    ro.observe(c);
    const mo = new MutationObserver(schedule);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-look', 'data-theme'] });
    schedule();
    return () => {
      off();
      ro.disconnect();
      mo.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [source, site, trace, labels]);
  return <canvas ref={ref} className="hb-dial" role="img" aria-label={`Cascade dial at ${site}: the spectrum around the ring, golden ratio and octave cascades as chords between their peaks`} />;
}

function drawDial(ctx: CanvasRenderingContext2D, el: Element, w: number, h: number, frame: SlowFrame | null, site: string, trace: SpectrumTrace, labels: boolean): void {
  const ink = cssVar(el, '--text', '#eee');
  const dim = cssVar(el, '--dim', '#999');
  const edge = cssVar(el, '--glass-edge', 'rgba(255,255,255,0.1)');
  const gold = cssVar(el, '--gold', '#E2BA68');
  const oct = cssVar(el, '--octave', '#8F8CEE');
  const font = cssVar(el, '--font-num', 'system-ui');
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w, h) / 2 - (labels ? 26 : 8);
  const r0 = R * 0.62; // the background line: 0 dB above background
  const sweep = (VIZ_DIAL.SWEEP_DEG * Math.PI) / 180;
  const a0 = Math.PI / 2 + (2 * Math.PI - sweep) / 2; // start at the lower left
  const A = (f: number) => a0 + ((Math.log(f) - Math.log(F_MIN)) / (Math.log(F_MAX) - Math.log(F_MIN))) * sweep;
  const P = (a: number, r: number): [number, number] => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  const Rof = (dbv: number) => r0 + Math.max(-0.25, Math.min(1, dbv / VIZ_DIAL.FULL_DB)) * (R - r0);

  // Rings: background line and the rim.
  ctx.strokeStyle = edge;
  ctx.lineWidth = 1;
  for (const r of [r0, R]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a0 + sweep);
    ctx.stroke();
  }
  ctx.font = `12px ${font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (labels) {
    ctx.fillStyle = dim;
    for (const f of [2, 4, 8, 13, 20, 30]) {
      const [x, y] = P(A(f), R + 14);
      ctx.fillText(`${f}`, x, y);
      const [x1, y1] = P(A(f), R);
      const [x2, y2] = P(A(f), R - 5);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    const [hx, hy] = P(a0 + sweep + 0.12, R + 14);
    ctx.fillText('Hz', hx, hy);
  }

  const spec = frame?.spectra.find((s) => s.site === site);
  if (!frame || !spec || spec.why !== 'ok' || !spec.flat.length) return;

  // The flattened spectrum around the ring, in the look's own style.
  const pts: { a: number; r: number }[] = [];
  spec.flat.forEach((v, i) => {
    const f = spec.f0 + i * spec.df;
    if (f < F_MIN || f > F_MAX) return;
    pts.push({ a: A(f), r: Rof(10 * Math.log10(Math.max(v, 1e-6))) });
  });
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  if (trace === 'dots') {
    for (const p of pts) {
      const [x, y] = P(p.a, p.r);
      ctx.globalAlpha = p.r >= r0 ? 0.95 : 0.4;
      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (trace === 'bars' || trace === 'curtain') {
    ctx.lineWidth = trace === 'bars' ? 2 : 1.4;
    for (const p of pts) {
      const [x1, y1] = P(p.a, trace === 'curtain' ? r0 * 0.9 : r0);
      const [x2, y2] = P(p.a, p.r);
      if (trace === 'curtain') {
        const g = ctx.createLinearGradient(x2, y2, x1, y1);
        g.addColorStop(0, ink);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.strokeStyle = g;
      }
      ctx.globalAlpha = p.r >= r0 ? 0.85 : 0.35;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  } else {
    ctx.beginPath();
    pts.forEach((p, k) => { const [x, y] = P(p.a, p.r); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    for (let k = pts.length - 1; k >= 0; k--) { const [x, y] = P(pts[k].a, r0); ctx.lineTo(x, y); }
    ctx.closePath();
    ctx.globalAlpha = trace === 'ridge' ? 0.18 : 0.28;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    pts.forEach((p, k) => { const [x, y] = P(p.a, p.r); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.stroke();
    if (trace === 'ridge') {
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      pts.forEach((p, k) => { const [x, y] = P(p.a, r0 + (p.r - r0) * 0.6); if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // Confirmed peaks on the rim.
  const confirmed = frame.tracks.filter((t) => t.state === 'confirmed' && t.freq.v !== null && t.freq.v >= F_MIN && t.freq.v <= F_MAX);
  const byId = new Map(confirmed.map((t) => [t.id, t]));
  const peakAt = (t: Track) => P(A(t.freq.v!), Rof(t.height_db.v ?? 0) + 6);
  ctx.fillStyle = ink;
  for (const t of confirmed) {
    const [x, y] = peakAt(t);
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Cascades as chords inside the dial, member to member.
  for (const kind of ['octave', 'phi'] as const) {
    const members = frame.cascades[kind].tracks.map((id) => byId.get(id)).filter((t): t is Track => !!t);
    if (members.length < 2) continue;
    const on = frame.states[kind].active;
    const col = kind === 'phi' ? gold : oct;
    const depth = kind === 'phi' ? 0.72 : 0.5; // how far toward the centre each chord bows
    ctx.strokeStyle = col;
    ctx.lineWidth = on ? 2.6 : 1.4;
    ctx.globalAlpha = on ? 1 : 0.7;
    for (let k = 0; k + 1 < members.length; k++) {
      const aa = A(members[k].freq.v!);
      const ab = A(members[k + 1].freq.v!);
      const [xa, ya] = P(aa, r0 - 4);
      const [xb, yb] = P(ab, r0 - 4);
      const [mx, my] = P((aa + ab) / 2, r0 * depth);
      ctx.beginPath();
      ctx.moveTo(xa, ya);
      ctx.quadraticCurveTo(mx, my, xb, yb);
      ctx.stroke();
    }
    for (const m of members) {
      const [x, y] = peakAt(m);
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.stroke();
      // a fine spoke joins the chord's end on the background ring to its peak on the rim
      const [sx, sy] = P(A(m.freq.v!), r0 - 4);
      ctx.save();
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
}
