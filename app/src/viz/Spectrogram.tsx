/**
 * Full-bleed spectrogram: frequency up the side (log, 1 to 45 Hz), measured slow frames across,
 * newest at the right. Brightness is the flattened spectrum (dB above the fitted background); the
 * golden ratio and octave cascade members of each frame are marked in their colours, so a cascade
 * shows as gold or violet lines that hold across time.
 *
 * A column is added only when a slow frame arrives (rule 1). A frame with no spectrum adds an
 * empty column: a gap, never a held value. Colours come from the look's tokens.
 */
import { useEffect, useRef } from 'react';
import type { SlowFrame } from '../engine/frames.ts';
import type { FrameSource } from './frameStore.ts';
import { cssRgb, cssVar } from './theme.ts';
import { VIZ_GRAM } from './params.ts';

const F_MIN = 1;
const F_MAX = 45;
const ROWS = 180;

type RGB = [number, number, number];

export interface SpectrogramProps {
  source: FrameSource;
  site: string;
  /** Frequency and time labels; off for the Calm picture. */
  axes?: boolean;
  /** Draw only frames at or after this time on the frame clock (the session's start). */
  since?: number | null;
}

interface Column { t: number; v: Float32Array | null; phi: number[]; oct: number[]; phiOn: boolean; octOn: boolean }

function columnOf(f: SlowFrame, site: string): Column {
  const sp = f.spectra.find((s) => s.site === site);
  const freqOf = (id: number) => f.tracks.find((t) => t.id === id)?.freq.v ?? null;
  const ids = (k: 'phi' | 'octave') => f.cascades[k].tracks.map(freqOf).filter((x): x is number => x !== null);
  let v: Float32Array | null = null;
  if (sp && sp.why === 'ok' && sp.flat.length) {
    v = new Float32Array(ROWS);
    for (let r = 0; r < ROWS; r++) {
      const fr = Math.exp(Math.log(F_MIN) + (r / (ROWS - 1)) * (Math.log(F_MAX) - Math.log(F_MIN)));
      const i = Math.round((fr - sp.f0) / sp.df);
      const x = sp.flat[i];
      v[r] = x !== undefined && x > 0 ? 10 * Math.log10(x) : 0;
    }
  }
  return { t: f.t, v, phi: ids('phi'), oct: ids('octave'), phiOn: f.states.phi.active, octOn: f.states.octave.active };
}

/**
 * Each source keeps its spectrogram columns for the life of the page, so switching density or
 * look shows what was already measured instead of starting empty. Columns are added only when a
 * slow frame arrives.
 */
interface History { cols: Column[]; listeners: Set<() => void>; lastT: number }
const histories = new WeakMap<FrameSource, Map<string, History>>();
/** Start keeping a source's spectrogram from now (the live screen calls it when a session opens). */
export function startSpectrogram(source: FrameSource, site: string): void {
  historyOf(source, site);
}

function historyOf(source: FrameSource, site: string): History {
  let bySite = histories.get(source);
  if (!bySite) { bySite = new Map(); histories.set(source, bySite); }
  let h = bySite.get(site);
  if (!h) {
    const hist: History = { cols: [], listeners: new Set(), lastT: -Infinity };
    source.subscribe((f) => {
      if (f.kind !== 'slow') return;
      // A new session (or replay) starts its clock again: start a fresh picture.
      if (f.t < hist.lastT) hist.cols.length = 0;
      hist.lastT = f.t;
      hist.cols.push(columnOf(f, site));
      if (hist.cols.length > VIZ_GRAM.COLUMNS) hist.cols.splice(0, hist.cols.length - VIZ_GRAM.COLUMNS);
      hist.listeners.forEach((l) => l());
    });
    bySite.set(site, hist);
    h = hist;
  }
  return h;
}

export function Spectrogram({ source, site, axes = true, since = null }: SpectrogramProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const hist = historyOf(source, site);
    const all = hist.cols;
    let raf = 0;
    let off2: HTMLCanvasElement | null = null;
    const draw = () => {
      raf = 0;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (!w || !h) return;
      const cols = since === null ? all : all.filter((c2) => c2.t >= since);
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const bg: RGB = cssRgb(c, '--bg', [0.02, 0.03, 0.06]);
      const lo: RGB = cssRgb(c, '--gram-lo', cssRgb(c, '--octave', [0.4, 0.4, 0.8]));
      const hi: RGB = cssRgb(c, '--gram-hi', cssRgb(c, '--text', [1, 1, 1]));
      const gold = cssVar(c, '--gold', '#E2BA68');
      const oct = cssVar(c, '--octave', '#8F8CEE');
      const dim = cssVar(c, '--dim', '#999');
      ctx.fillStyle = `rgb(${bg.map((x) => Math.round(x * 255)).join(',')})`;
      ctx.fillRect(0, 0, w, h);
      const padL = axes ? 34 : 0;
      const padB = axes ? 20 : 0;
      const pw = w - padL;
      const ph = h - padB;
      const n = VIZ_GRAM.COLUMNS;
      const cw = pw / n;
      const Y = (f: number) => ph - ((Math.log(f) - Math.log(F_MIN)) / (Math.log(F_MAX) - Math.log(F_MIN))) * ph;
      // The heat map, one pixel per row and column, scaled up by the browser.
      const img = new ImageData(n, ROWS);
      const px = img.data;
      const lerp = (x: number, y: number, k: number) => Math.round((x + (y - x) * k) * 255);
      const start = n - cols.length;
      cols.forEach((col, k) => {
        if (!col.v) return;
        const xi = start + k;
        for (let r = 0; r < ROWS; r++) {
          const t = Math.max(0, Math.min(1, col.v[r] / VIZ_GRAM.FULL_DB));
          if (t <= 0.02) continue;
          const [p, q, u] = t < 0.5 ? [bg, lo, t * 2] : [lo, hi, (t - 0.5) * 2];
          const o = ((ROWS - 1 - r) * n + xi) * 4;
          px[o] = lerp(p[0], q[0], u);
          px[o + 1] = lerp(p[1], q[1], u);
          px[o + 2] = lerp(p[2], q[2], u);
          px[o + 3] = 255;
        }
      });
      if (!off2 || off2.width !== n) { off2 = document.createElement('canvas'); off2.width = n; off2.height = ROWS; }
      off2.getContext('2d')?.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off2, padL, 0, pw, ph);
      const x0 = padL + pw - cols.length * cw;
      // Cascade members, frame by frame: a cascade that holds draws a steady line.
      cols.forEach((col, k) => {
        const x = x0 + k * cw;
        for (const [list, on, colr] of [[col.phi, col.phiOn, gold], [col.oct, col.octOn, oct]] as const) {
          ctx.fillStyle = colr;
          ctx.globalAlpha = on ? 1 : 0.55;
          for (const f of list) ctx.fillRect(x, Y(f) - (on ? 1.5 : 1), cw + 0.6, on ? 3 : 2);
        }
        ctx.globalAlpha = 1;
      });
      if (!axes) return;
      ctx.font = `12px ${cssVar(c, '--font-num', 'system-ui')}`;
      ctx.fillStyle = dim;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const f of [2, 4, 8, 13, 20, 30]) ctx.fillText(`${f}`, padL - 6, Y(f));
      ctx.save();
      ctx.translate(10, ph / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.fillText('Hz', 0, 0);
      ctx.restore();
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText('now', w - 8, h - 4);
      // The oldest column shown, labelled with its real age (from the frames' own clock),
      // only where it clears the "now" label.
      if (cols.length > 1) {
        const age = cols[cols.length - 1].t - cols[0].t;
        const txt = age >= 60 ? `${Math.floor(age / 60)} min ago` : `${Math.round(age)} s ago`;
        const ax = Math.max(padL + 2, x0);
        if (ax + ctx.measureText(txt).width + 12 <= w - 8 - ctx.measureText('now').width) {
          ctx.textAlign = 'left';
          ctx.fillText(txt, ax, h - 4);
        }
      }
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(draw); };
    hist.listeners.add(schedule);
    const off = () => hist.listeners.delete(schedule);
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
  }, [source, site, axes, since]);
  return <canvas ref={ref} className="hb-gram" role="img" aria-label={`Spectrogram at ${site}: brightness is power above your background, gold and violet lines are the golden ratio and octave cascade peaks`} />;
}
