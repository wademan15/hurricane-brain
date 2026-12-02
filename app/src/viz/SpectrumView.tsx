/**
 * Live spectrum for one site: measured spectrum with the fitted background, the flattened
 * spectrum (spectrum / background), confirmed peaks with frequency and uncertainty, band edges,
 * and the measured cascades: ×1.62 arcs and a ×2 rail between measured pairs only (bold while
 * that state is active, the step still forming dashed).
 *
 * Redraws only when a slow frame arrives (or the size changes). Nothing animates.
 * The frequency axis is logarithmic, so equal ratios are equal distances: a golden ratio
 * partner is always the same distance from its peak, and an octave partner a longer one.
 */
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import type { BandName, SlowFrame, Track } from '../engine/frames.ts';
import { FrameStore, type FrameSource } from './frameStore.ts';
import { VIZ_FORMING_CLOSENESS, VIZ_SMOOTHING } from './params.ts';
import { fmtNumber } from './readout.ts';
import { reasonText, type VizReason } from './reasons.ts';
import { cssVar } from './theme.ts';
import './viz.css';

export interface SpectrumViewProps {
  source: FrameSource;
  /** Channel name ('TP9', 'AF7', ...) or composite ('temporal', 'frontal', 'all'). */
  site: string;
  className?: string;
  style?: CSSProperties;
  /**
   * The text summary of the confirmed peaks (a table beside the canvas). 'hidden' (default) keeps
   * it for screen readers only; 'visible' shows it below the plot.
   */
  summary?: 'hidden' | 'visible';
  /** 'short' labels peaks with the frequency only and leaves the cascade header to the page (the uncertainty stays in the summary table). */
  labels?: 'full' | 'short';
  /**
   * How the flattened spectrum is drawn, so each look carries the data its own way. Every style
   * draws the same measured bins: a line, a filled area, bars, dots, a curtain (bars fading down)
   * or a ridge (the last few measured frames stacked, newest in front). Display only.
   */
  trace?: SpectrumTrace;
}

export type SpectrumTrace = 'line' | 'area' | 'ridge' | 'bars' | 'dots' | 'curtain';
/** Frames kept for the ridge style (display only; each row is a frame that was measured). */
const RIDGE_FRAMES = 6;

const PHI = (1 + Math.sqrt(5)) / 2;
/** Closeness at which an unaligned pair touching a chain is drawn as the step forming (display only). */
const FORMING_CLOSENESS = VIZ_FORMING_CLOSENESS;
const F_MIN = 1;
const F_MAX = 45;
interface SpecColors {
  bg: string;
  grid: string;
  axis: string;
  ink: string;
  psd: string;
  fit: string;
  flat: string;
  peak: string;
  phi: string;
  octave: string;
  band: [string, string];
  font: string;
}

/** All colours and the font come from CSS custom properties (viz.css), read at draw time. */
function readColors(el: Element): SpecColors {
  const v = (n: string, d: string) => cssVar(el, n, d);
  return {
    bg: v('--hb-bg', '#03060c'),
    grid: v('--hb-spec-grid', 'rgba(140,165,200,0.12)'),
    axis: v('--hb-ink-dim', '#7d8aa0'),
    ink: v('--hb-ink', '#c9d4e3'),
    psd: v('--hb-spec-psd', '#a9bedb'),
    fit: v('--hb-spec-fit', '#7d8aa0'),
    flat: v('--hb-spec-flat', '#d6e2f2'),
    peak: v('--hb-spec-peak', '#ffffff'),
    phi: v('--hb-gold', '#e2b86b'),
    octave: v('--hb-octave', '#6fc7c0'),
    band: [v('--hb-spec-band', 'rgba(120,140,190,0.07)'), 'rgba(0,0,0,0)'],
    font: `${v('--hb-font-size-small', '12px')} ${v('--hb-font', 'system-ui, sans-serif')}`,
  };
}

const now = (): number => performance.now() / 1000;

export function SpectrumView({ source, site, className, style, summary = 'hidden', labels = 'full', trace = 'line' }: SpectrumViewProps) {
  const summaryId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [frame, setFrame] = useState<SlowFrame | null>(null);
  const [stale, setStale] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0, dpr: 1 });
  const ridge = useRef<SlowFrame[]>([]);

  useEffect(() => {
    const store = new FrameStore(VIZ_SMOOTHING.PULSE_MIN_INTERVAL_S, now);
    const unsub = source.subscribe((f) => {
      if (f.kind !== 'slow') return;
      store.push(f);
      ridge.current = [f, ...ridge.current].slice(0, RIDGE_FRAMES);
      setFrame(f);
      setStale(false);
    });
    // Staleness check only: flips the view to "not measured" when frames stop arriving.
    const id = window.setInterval(() => {
      const s = store.snapshot();
      setStale(s.slowAt === null || now() - s.slowAt > VIZ_SMOOTHING.SLOW_STALE_S);
    }, 500);
    return () => {
      unsub();
      window.clearInterval(id);
    };
  }, [source]);

  useEffect(() => {
    const plot = canvasRef.current?.parentElement;
    if (!plot) return;
    const ro = new ResizeObserver(() => {
      const r = plot.getBoundingClientRect();
      setSize({ w: r.width, h: r.height, dpr: Math.min(window.devicePixelRatio || 1, 3) });
    });
    ro.observe(plot);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || size.w === 0) return;
    c.width = Math.round(size.w * size.dpr);
    c.height = Math.round(size.h * size.dpr);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    drawSpectrum(ctx, readColors(c), size.w, size.h, stale ? null : frame, site, frame === null ? 'no_data' : 'stale', labels, trace, ridge.current);
  }, [frame, stale, site, size, labels, trace]);

  const spec = frame?.spectra.find((s) => s.site === site);
  const label =
    !frame || stale
      ? `Spectrum at ${site}: not measured (no data)`
      : !spec || spec.why !== 'ok'
        ? `Spectrum at ${site}: not measured (${reasonText(spec?.why ?? 'not_available')})`
        : `Spectrum at ${site} with ${frame.tracks.filter((t) => t.state === 'confirmed').length} confirmed peaks`;

  const live = frame && !stale && spec && spec.why === 'ok' ? frame : null;
  const peaks = live ? live.tracks.filter((t) => t.state === 'confirmed' && t.freq.v !== null) : [];
  const fmtHz = (f: number) => (f >= F_MIN && f <= F_MAX ? `${f.toFixed(2)} Hz` : null);
  const partners = (f: number, k: number) => [fmtHz(f / k), fmtHz(f * k)].filter(Boolean).join(' and ') || 'outside 1 to 45 Hz';

  return (
    <div
      ref={wrapRef}
      className={`hb-spectrum${className ? ` ${className}` : ''}`}
      style={style}
      data-summary={summary}
    >
      <div className="hb-spectrum-plot">
        <canvas ref={canvasRef} role="img" aria-label={label} aria-describedby={summaryId} />
      </div>
      <div id={summaryId} className="hb-spectrum-summary">
        {!live ? (
          <p>{label}.</p>
        ) : (
          <table>
            <caption>
              Confirmed peaks at {site}. Background 1/f^{fmtNumber(spec!.bg_exponent.v ?? 0, spec!.bg_exponent.se, '')}
              {spec!.bg_exponent.v === null ? ' (not measured)' : ''}. Partner positions are where a golden ratio
              or octave partner would sit, not measurements.
            </caption>
            <thead>
              <tr>
                <th scope="col">Peak</th>
                <th scope="col">Frequency</th>
                <th scope="col">Height above background</th>
                <th scope="col">Band</th>
                <th scope="col">Strongest at</th>
                <th scope="col">Golden ratio partners would be at</th>
                <th scope="col">Octave partners would be at</th>
              </tr>
            </thead>
            <tbody>
              {peaks.length === 0 ? (
                <tr>
                  <td colSpan={7}>No confirmed peaks.</td>
                </tr>
              ) : (
                peaks.map((t) => (
                  <tr key={t.id}>
                    <th scope="row">Track {t.id}</th>
                    <td>{fmtNumber(t.freq.v!, t.freq.se, 'Hz')}</td>
                    <td>{t.height_db.v === null ? `not measured (${reasonText(t.height_db.why)})` : fmtNumber(t.height_db.v, t.height_db.se, 'dB')}</td>
                    <td>{t.band}</td>
                    <td>{t.site}</td>
                    <td>{partners(t.freq.v!, PHI)}</td>
                    <td>{partners(t.freq.v!, 2)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

const db = (x: number): number => 10 * Math.log10(x);

function drawSpectrum(
  ctx: CanvasRenderingContext2D,
  COL: SpecColors,
  w: number,
  h: number,
  frame: SlowFrame | null,
  site: string,
  missingWhy: VizReason,
  labels: 'full' | 'short' = 'full',
  trace: SpectrumTrace = 'line',
  history: SlowFrame[] = [],
): void {
  ctx.fillStyle = COL.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.font = COL.font;
  ctx.textBaseline = 'middle';

  const spec = frame?.spectra.find((s) => s.site === site) ?? null;
  const why: VizReason = !frame ? missingWhy : !spec ? 'not_available' : spec.why;
  if (!frame || !spec || spec.why !== 'ok' || spec.psd.length === 0) {
    ctx.fillStyle = COL.axis;
    ctx.textAlign = 'center';
    ctx.fillText(why === 'no_data' || why === 'stale' ? 'Waiting for the headset' : 'No spectrum yet', w / 2, h / 2 - 10);
    ctx.fillText(reasonText(why === 'ok' ? 'not_available' : why), w / 2, h / 2 + 10);
    return;
  }

  const padL = 44;
  const padR = 12;
  const padT = 22;
  const padB = 26;
  const gap = 18;
  const plotW = Math.max(10, w - padL - padR);
  const topH = Math.max(20, (h - padT - padB - gap) * (labels === 'short' ? 0.3 : 0.5));
  const botH = Math.max(20, h - padT - padB - gap - topH);
  const topY = padT;
  const botY = padT + topH + gap;

  const lx0 = Math.log(F_MIN);
  const lx1 = Math.log(F_MAX);
  const X = (f: number) => padL + ((Math.log(f) - lx0) / (lx1 - lx0)) * plotW;

  const freqs = spec.psd.map((_, i) => spec.f0 + i * spec.df);
  const idx = freqs.map((f, i) => [f, i] as const).filter(([f]) => f >= F_MIN && f <= F_MAX);

  // Band edges in force (shaded, labelled).
  const bandNames: BandName[] = ['delta', 'theta', 'alpha', 'beta', 'gamma'];
  bandNames.forEach((b, k) => {
    const [lo, hi] = frame.band_edges[b];
    const x0 = X(Math.max(lo, F_MIN));
    const x1 = X(Math.min(hi, F_MAX));
    ctx.fillStyle = COL.band[k % 2];
    ctx.fillRect(x0, topY, x1 - x0, botY + botH - topY);
    ctx.strokeStyle = COL.grid;
    ctx.beginPath();
    ctx.moveTo(x0, topY);
    ctx.lineTo(x0, botY + botH);
    ctx.stroke();
    ctx.fillStyle = COL.axis;
    ctx.textAlign = 'center';
    ctx.fillText(b, (x0 + x1) / 2, topY - 10);
  });

  // Top: power spectral density and fitted background, dB re 1 uV^2/Hz.
  const psdDb = idx.map(([, i]) => db(Math.max(spec.psd[i], 1e-12)));
  const exp = spec.bg_exponent.v;
  const off = spec.bg_offset.v;
  // The background actually divided out: psd / flat, bin by bin (so the drawn curve is the one the peaks are measured against).
  const bgDb = spec.flat.length === spec.psd.length
    ? idx.map(([, i]) => db(Math.max(spec.psd[i], 1e-12) / Math.max(spec.flat[i] ?? 1, 1e-6)))
    : exp !== null && off !== null ? idx.map(([f]) => 10 * (off - exp * Math.log10(f))) : null;
  const all = bgDb ? psdDb.concat(bgDb) : psdDb;
  const yMin = Math.floor(Math.min(...all) / 5) * 5;
  const yMax = Math.ceil(Math.max(...all) / 5) * 5;
  const YT = (v: number) => topY + topH - ((v - yMin) / Math.max(1e-6, yMax - yMin)) * topH;
  axisY(ctx, COL, padL, topY, topH, yMin, yMax, YT, 'dB µV²/Hz');
  line(ctx, idx.map(([f], k) => [X(f), YT(psdDb[k])]), COL.psd, 1.4);
  if (bgDb) {
    ctx.setLineDash([5, 4]);
    line(ctx, idx.map(([f], k) => [X(f), YT(bgDb[k])]), COL.fit, 1.2);
    ctx.setLineDash([]);
    ctx.fillStyle = COL.axis;
    ctx.textAlign = 'left';
    if (labels === 'full' && exp !== null) {
      ctx.fillText(`spectrum, and fitted background (dashed) 1/f^${fmtNumber(exp, spec.bg_exponent.se, '')}`, padL + 6, topY + topH - 8);
    }
  } else {
    ctx.fillStyle = COL.axis;
    ctx.textAlign = 'left';
    ctx.fillText(`background: not measured (${reasonText(spec.bg_exponent.why)})`, padL + 6, topY + topH - 8);
  }

  // Bottom: flattened spectrum, dB above the fitted background.
  const flatDb = idx.map(([, i]) => db(Math.max(spec.flat[i] ?? 1, 1e-6)));
  const confirmed = frame.tracks.filter((t) => t.state === 'confirmed' && t.freq.v !== null);
  // Headroom above the tallest peak, so a strong peak and its arcs never touch the top.
  const fMax = Math.max(6, ...flatDb, ...confirmed.map((t) => t.height_db.v ?? 0)) * 1.18 + 2;
  const fMin = Math.min(-2, ...flatDb);
  const YB = (v: number) => botY + botH - ((v - fMin) / (fMax + 2 - fMin)) * botH;
  axisY(ctx, COL, padL, botY, botH, fMin, fMax + 2, YB, 'dB above bg');
  ctx.strokeStyle = COL.grid;
  ctx.beginPath();
  ctx.moveTo(padL, YB(0));
  ctx.lineTo(padL + plotW, YB(0));
  ctx.stroke();

  if (trace === 'ridge') {
    // Older measured frames behind, each lifted a little and fainter; the newest is the front line.
    const lift = Math.min(10, botH / 10);
    history.slice(1).reverse().forEach((old) => {
      const k0 = history.indexOf(old);
      const os = old.spectra.find((x) => x.site === site);
      if (!os || os.why !== 'ok' || os.flat.length !== spec.flat.length) return;
      ctx.globalAlpha = 0.5 * (1 - k0 / RIDGE_FRAMES);
      const pts = idx.map(([f, i]) => [X(f), YB(db(Math.max(os.flat[i] ?? 1, 1e-6))) - k0 * lift] as [number, number]);
      area(ctx, pts, YB(fMin) - k0 * lift, COL.bg, null);
      line(ctx, pts, COL.flat, 1);
      ctx.globalAlpha = 1;
    });
  }
  drawTrace(ctx, idx.map(([f], k) => [X(f), YB(flatDb[k])]), YB(Math.max(fMin, 0)), botY + botH, trace, COL);

  // Confirmed peaks: marker, uncertainty bar (±1 standard error), label.
  ctx.textAlign = 'center';
  const placed: number[] = [];
  const members = new Set([...frame.cascades.phi.tracks, ...frame.cascades.octave.tracks]);
  for (const t of confirmed) {
    // In short mode a cascade member's frequency is in the chain line under the plot; its label would sit under the arcs.
    drawPeak(ctx, COL, t, site, X, YB, placed, labels, labels === 'short' && members.has(t.id));
  }

  drawCascades(ctx, COL, frame, confirmed, X, YB, botY, botH, padL, plotW, labels === 'full');

  // Frequency axis.
  ctx.fillStyle = COL.axis;
  ctx.textAlign = 'center';
  for (const f of [1, 2, 4, 6, 8, 10, 13, 20, 30, 45]) {
    ctx.fillText(`${f}`, X(f), botY + botH + 12);
  }
  ctx.textAlign = 'right';
  ctx.fillText('Hz', padL - 6, botY + botH + 12);

  // Legend.
  ctx.textAlign = 'left';
  const ly = botY + 9;
  if (labels === 'full') {
    ctx.fillStyle = COL.phi;
    ctx.fillText('×1.62 golden ratio', padL + 6, ly);
    ctx.fillStyle = COL.octave;
    ctx.fillText('×2 octave', padL + 126, ly);
  }
  ctx.fillStyle = COL.axis;
  if (labels === 'full') ctx.fillText('flattened: spectrum ÷ background', padL + 236, ly);
}

/**
 * The measured cascades (spec 8.3 to 8.5), drawn only from frame.cascades and frame.pairs:
 * golden ratio steps as arcs above the peaks labelled ×1.62, the octave chain on its own rail
 * below labelled ×2, bold while that state is active, each member ringed, and the step still
 * forming (the best unaligned pair that would extend the chain) dashed, its new peak open.
 * A header gives each chain's locked steps, hold time and chance level.
 */
function drawCascades(
  ctx: CanvasRenderingContext2D,
  COL: SpecColors,
  frame: SlowFrame,
  confirmed: Track[],
  X: (f: number) => number,
  YB: (v: number) => number,
  botY: number,
  botH: number,
  padL: number,
  plotW: number,
  withHeader: boolean,
): void {
  const byId = new Map(confirmed.map((t) => [t.id, t]));
  const yOf = (t: Track) => YB(t.height_db.v ?? 0);
  const fmtHold = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const header: { text: string; col: string }[] = [];
  for (const kind of ['phi', 'octave'] as const) {
    const cas = frame.cascades[kind];
    const active = frame.states[kind].active;
    const col = kind === 'phi' ? COL.phi : COL.octave;
    const label = kind === 'phi' ? '×1.62' : '×2';
    const members = cas.tracks.map((id) => byId.get(id)).filter((t): t is Track => !!t);
    const railY = botY + botH - 8;
    const link = (a: Track, b: Track, dashed: boolean) => {
      const xa = X(a.freq.v!);
      const xb = X(b.freq.v!);
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.globalAlpha = dashed ? 0.7 : active ? 1 : 0.7;
      ctx.lineWidth = dashed ? 1.2 : active ? 2.4 : 1.4;
      ctx.setLineDash(dashed ? [4, 4] : []);
      ctx.beginPath();
      let ly: number;
      if (kind === 'phi') {
        const ya = yOf(a) - 7;
        const yb = yOf(b) - 7;
        const top = Math.max(botY + 4, Math.min(ya, yb) - 26);
        ctx.moveTo(xa, ya);
        ctx.bezierCurveTo(xa, top, xb, top, xb, yb);
        ly = top - 2;
      } else {
        ctx.moveTo(xa, railY - 5);
        ctx.lineTo(xa, railY);
        ctx.lineTo(xb, railY);
        ctx.lineTo(xb, railY - 5);
        ly = railY - 8;
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.textAlign = 'center';
      if (withHeader) ctx.fillText(label, (xa + xb) / 2, Math.max(botY + 6, ly));
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1;
    };
    for (let k = 0; k + 1 < members.length; k++) link(members[k], members[k + 1], false);
    // Member rings.
    for (const m of members) {
      ctx.strokeStyle = col;
      ctx.lineWidth = active ? 2 : 1.4;
      ctx.beginPath();
      ctx.arc(X(m.freq.v!), yOf(m), 6.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    // The step still forming: the closest unaligned pair touching either end of the chain.
    if (members.length) {
      const ends = new Set([members[0].id, members[members.length - 1].id]);
      const inChain = new Set(members.map((m) => m.id));
      let best: { a: Track; b: Track; c: number } | null = null;
      for (const p of frame.pairs) {
        const sc = p.targets[kind];
        if (!sc || sc.aligned || p.harmonic) continue;
        const c = sc.closeness.v;
        if (c === null || c < FORMING_CLOSENESS) continue;
        const touches = (ends.has(p.lo) && !inChain.has(p.hi)) || (ends.has(p.hi) && !inChain.has(p.lo));
        const a = byId.get(p.lo);
        const b = byId.get(p.hi);
        if (!touches || !a || !b) continue;
        if (!best || c > best.c) best = { a, b, c };
      }
      if (best) {
        link(best.a, best.b, true);
        const fresh = inChain.has(best.a.id) ? best.b : best.a;
        ctx.strokeStyle = col;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.arc(X(fresh.freq.v!), yOf(fresh), 6.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    // The chance line (spec 8.5: the closeness 5% of random peak sets reach for this many steps); none without a cascade.
    const ch = cas.steps > 0 ? (cas.chance.a.ref_closeness?.v ?? null) : null;
    header.push({
      col,
      text: cas.steps > 0
        ? `${kind === 'phi' ? 'golden ratio' : 'octave'} ${cas.steps} step${cas.steps === 1 ? '' : 's'} · ${members.length} peaks · ${active ? 'locked ' : ''}${fmtHold(cas.held_s)}${ch !== null ? ` · chance ${ch.toFixed(2)}` : ''}`
        : `${kind === 'phi' ? 'golden ratio' : 'octave'}: no cascade yet${ch !== null ? ` · chance ${ch.toFixed(2)}` : ''}`,
    });
  }
  if (!withHeader) return;
  ctx.textAlign = 'right';
  header.forEach((h, i) => {
    ctx.fillStyle = h.col;
    ctx.fillText(h.text, padL + plotW - 4, botY + 9 + i * 14);
  });
  ctx.textAlign = 'left';
}

function drawPeak(
  ctx: CanvasRenderingContext2D,
  COL: SpecColors,
  t: Track,
  site: string,
  X: (f: number) => number,
  YB: (v: number) => number,
  placed: number[],
  labels: 'full' | 'short' = 'full',
  noLabel = false,
): void {
  const f = t.freq.v!;
  const se = t.freq.se ?? null;
  const hdb = t.height_db.v;
  const x = X(f);
  const y = hdb !== null ? YB(hdb) : YB(0);
  const here = t.site === site;
  ctx.globalAlpha = here ? 1 : 0.5;
  ctx.strokeStyle = COL.peak;
  ctx.fillStyle = COL.peak;
  if (se !== null && se > 0) {
    const x0 = X(Math.max(F_MIN, f - se));
    const x1 = X(f + se);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.moveTo(x0, y - 4);
    ctx.lineTo(x0, y + 4);
    ctx.moveTo(x1, y - 4);
    ctx.lineTo(x1, y + 4);
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  ctx.beginPath();
  ctx.arc(x, y, 3, 0, Math.PI * 2);
  ctx.fill();
  if (noLabel) { ctx.globalAlpha = 1; return; }
  // Stack labels that would overlap.
  let ly = y - 14;
  while (placed.some((p) => Math.abs(p - x) < (labels === 'short' ? 34 : 70)) && ly > 30) ly -= 14;
  placed.push(x);
  ctx.fillText(labels === 'short' ? f.toFixed(1) : `${fmtNumber(f, se, 'Hz')}${here ? '' : ` (${t.site})`}`, x, ly);
  ctx.globalAlpha = 1;
}

/** The flattened spectrum in the look's own style. `zeroY` is the background line, `floorY` the plot floor. */
function drawTrace(ctx: CanvasRenderingContext2D, pts: [number, number][], zeroY: number, floorY: number, trace: SpectrumTrace, COL: SpecColors): void {
  if (pts.length === 0) return;
  const step = pts.length > 1 ? Math.abs(pts[1][0] - pts[0][0]) : 4;
  if (trace === 'area' || trace === 'ridge') {
    area(ctx, pts, floorY, COL.bg, COL.flat);
    ctx.save();
    ctx.shadowColor = COL.flat;
    ctx.shadowBlur = 8;
    line(ctx, pts, COL.flat, trace === 'ridge' ? 1.6 : 1.8);
    ctx.restore();
  } else if (trace === 'bars' || trace === 'curtain') {
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i];
      const wBin = Math.max(1, Math.abs((pts[i + 1]?.[0] ?? x + step) - x) * (trace === 'bars' ? 0.62 : 0.9));
      const top = Math.min(y, zeroY);
      const hgt = Math.max(1, (trace === 'curtain' ? floorY : zeroY) - top);
      if (trace === 'curtain') {
        const g = ctx.createLinearGradient(0, top, 0, floorY);
        g.addColorStop(0, COL.flat);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.globalAlpha = 0.85;
      } else {
        ctx.fillStyle = COL.flat;
        ctx.globalAlpha = y <= zeroY ? 0.9 : 0.35;
      }
      ctx.fillRect(x - wBin / 2, top, wBin, hgt);
      ctx.globalAlpha = 1;
    }
    if (trace === 'curtain') line(ctx, pts, COL.flat, 1);
  } else if (trace === 'dots') {
    ctx.fillStyle = COL.flat;
    for (const [x, y] of pts) {
      ctx.globalAlpha = y <= zeroY ? 1 : 0.45;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1.2, Math.min(2.2, step * 0.35)), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else {
    line(ctx, pts, COL.flat, 1.4);
  }
}

/** Fill under a curve down to `floorY`, the measured colour fading to the background. */
function area(ctx: CanvasRenderingContext2D, pts: [number, number][], floorY: number, bg: string, col: string | null): void {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], floorY);
  for (const [x, y] of pts) ctx.lineTo(x, y);
  ctx.lineTo(pts[pts.length - 1][0], floorY);
  ctx.closePath();
  if (col) {
    const top = Math.min(...pts.map((p) => p[1]));
    const g = ctx.createLinearGradient(0, top, 0, floorY);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.globalAlpha *= 0.6;
    ctx.fill();
    ctx.globalAlpha /= 0.6;
  } else {
    ctx.fillStyle = bg;
    ctx.fill();
  }
}

function line(ctx: CanvasRenderingContext2D, pts: [number, number][], col: string, width: number): void {
  if (pts.length === 0) return;
  ctx.strokeStyle = col;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
  ctx.lineWidth = 1;
}

function axisY(
  ctx: CanvasRenderingContext2D,
  COL: SpecColors,
  x: number,
  y: number,
  hgt: number,
  lo: number,
  hi: number,
  Y: (v: number) => number,
  unit: string,
): void {
  ctx.fillStyle = COL.axis;
  ctx.textAlign = 'right';
  const step = niceStep((hi - lo) / 4);
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) {
    ctx.fillText(`${Math.round(v)}`, x - 6, Y(v));
  }
  ctx.save();
  ctx.translate(10, y + hgt / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.fillText(unit, 0, 0);
  ctx.restore();
}

function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-6)));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}
