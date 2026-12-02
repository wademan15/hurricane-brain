/**
 * The Full data view: everything measured, at once. Spectrum with confirmed peaks and the measured
 * golden ratio and octave pairs, the alignment trio with the chance level (rule 3), live EEG per
 * sensor with its contact, band power over time, and heart rate and HRV.
 *
 * Every mark here is drawn from a measured value. Canvases redraw only when new data arrives.
 */
import { useEffect, useRef, useState } from 'react';
import type { BandName, SlowFrame } from '../../engine/frames';
import { SpectrumView } from '../../viz';
import { reasonText } from '../../viz/reasons';
import { useServices } from '../state/app';
import { FIT_GAP_S } from '../state/fit';
import { signalOf, type Chain, type LiveSignal } from '../state/liveSignal';
import { AlignTrio } from './AlignTrio';
import { BandStrip } from './BandStrip';
import { SCOPE_SECONDS } from '../state/scope';

const fmtSpan = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min`);

const BANDS: BandName[] = ['delta', 'theta', 'alpha', 'beta', 'gamma'];
/** Band history kept for the over-time chart: this many slow frames. */
const HISTORY_FRAMES = 960; // four minutes at the 250 ms slow update
/** Trace scale: ± this many µV fills a row (display only). */
const TRACE_UV = 100;

const css = (el: Element, name: string, dflt: string) => getComputedStyle(el).getPropertyValue(name).trim() || dflt;

function sizeCanvas(c: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } | null {
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const w = c.clientWidth;
  const h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

/** Raw EEG per sensor, the last few seconds, one row each, beside that sensor's contact. */
export function EegTraces({ sensors }: { sensors: LiveSignal['sensors'] }) {
  const { controller } = useServices();
  const scope = controller.scope;
  const ref = useRef<HTMLCanvasElement>(null);
  const [names, setNames] = useState<string[]>(scope.channels);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = 0;
      const c = ref.current;
      if (!c) return;
      const s = sizeCanvas(c);
      if (!s) return;
      const { ctx, w, h } = s;
      const nc = scope.channels.length;
      // No measured frame now (headset lost): the old waves go, rather than freeze on screen.
      if (!nc || scope.head === 0 || sensors.length === 0) return;
      // The bottom strip holds the scale, so it never sits on a wave.
      const scaleH = 16;
      const rowH = (h - scaleH) / nc;
      // Short rows: the names step into two columns, so neighbours never overprint.
      const stagger = rowH < 13;
      const labelW = stagger ? 84 : 44;
      const fontPx = stagger ? 10 : Math.max(10, Math.min(12, rowH - 2));
      const ink = css(c, '--accent', '#6FE0D2');
      const grid = css(c, '--glass-edge', 'rgba(255,255,255,0.08)');
      for (let ch = 0; ch < nc; ch++) {
        const ring = scope.rings[ch];
        const n = ring.length;
        const mid = rowH * ch + rowH / 2;
        // The sensor's name and contact dot at the row's left, inside the row.
        const u = sensors.find((x) => x.name === scope.channels[ch])?.usable;
        ctx.fillStyle = u === undefined ? css(c, '--dim', '#999') : u ? css(c, '--ok', '#7FD6A2') : css(c, '--warn', '#E3B866');
        const lx = stagger && ch % 2 ? 42 : 0;
        ctx.beginPath();
        ctx.arc(lx + 4, Math.max(fontPx / 2 + 1, mid), 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = css(c, '--dim', '#999');
        ctx.font = `${fontPx}px ${css(c, '--font-num', 'system-ui')}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(scope.channels[ch] ?? '', lx + 11, Math.max(fontPx / 2 + 1, mid));
        ctx.strokeStyle = grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(labelW, mid);
        ctx.lineTo(w, mid);
        ctx.stroke();
        // Remove the row's own mean so each trace sits on its line (display only).
        let sum = 0;
        let cnt = 0;
        for (let i = 0; i < n; i++) if (Number.isFinite(ring[i])) { sum += ring[i]; cnt++; }
        const mean = cnt ? sum / cnt : 0;
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.1;
        ctx.globalAlpha = sensors[ch]?.usable === false ? 0.35 : 0.95;
        ctx.beginPath();
        let pen = false;
        const start = scope.head - n;
        for (let i = 0; i < n; i++) {
          const idx = start + i;
          const v = idx < 0 ? NaN : ring[((idx % n) + n) % n];
          if (!Number.isFinite(v)) { pen = false; continue; }
          const x = labelW + (i / (n - 1)) * (w - labelW);
          const y = mid - Math.max(-1, Math.min(1, (v - mean) / TRACE_UV)) * (rowH * 0.45);
          if (pen) ctx.lineTo(x, y);
          else { ctx.moveTo(x, y); pen = true; }
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      // Scale: one second across, 50 µV up (display only, from SCOPE_SECONDS and TRACE_UV), in its own strip.
      const sec = (w - labelW) / SCOPE_SECONDS;
      const uv = (50 / TRACE_UV) * (rowH * 0.45);
      const dim = css(c, '--dim', '#9AA');
      const yb = h - 3;
      ctx.strokeStyle = dim;
      ctx.fillStyle = dim;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(w - 2 - sec, yb);
      ctx.lineTo(w - 2, yb);
      ctx.moveTo(4, yb);
      ctx.lineTo(4, yb - Math.min(uv, scaleH - 2));
      ctx.stroke();
      ctx.font = `12px ${css(c, '--font-num', 'system-ui')}`;
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'right';
      ctx.fillText('1 s', w - 8 - sec, h);
      ctx.textAlign = 'left';
      ctx.fillText(uv > scaleH - 2 ? `${Math.round((50 * (scaleH - 2)) / uv)} µV` : '50 µV', 9, h);
    };
    const off = scope.subscribe(() => {
      setNames((prev) => (prev.length === scope.channels.length && prev.every((p, i) => p === scope.channels[i]) ? prev : scope.channels.slice()));
      if (!raf) raf = requestAnimationFrame(draw);
    });
    draw();
    return () => {
      off();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [scope, sensors]);
  const quality = new Map(sensors.map((s) => [s.name, s.usable]));
  return (
    <div className="deck-card deck-eeg" data-info="Your raw brainwaves at each sensor, the last four seconds, in microvolts. The dot is that sensor's contact: lit when the signal is clean enough to measure.">
      <div className="deck-h">Live EEG</div>
      {names.length ? (
        <div className="eeg-wrap">
          <ul className="eeg-names" aria-label="Sensor contact">
            {names.map((n) => {
              const u = quality.get(n);
              return (
                <li key={n}>
                  <i className={`q-dot ${u === undefined ? 'nm' : u ? 'ok' : 'bad'}`} aria-hidden="true" />
                  {n}
                  <span className="sr-only">{u === undefined ? 'contact not measured' : u ? 'good contact' : 'poor contact'}</span>
                </li>
              );
            })}
          </ul>
          <canvas ref={ref} className="eeg-canvas" role="img" aria-label="Live EEG trace per sensor" />
        </div>
      ) : (
        <p className="deck-nm">No EEG arriving</p>
      )}
    </div>
  );
}

/**
 * Each band's power above background over the last HISTORY_FRAMES slow frames. Kept per frame
 * source for the life of the page (a new session's clock starting again clears it), so changing
 * density or look shows what was already measured.
 */
type BandRow = { t: number; b: Record<BandName, number | null> | null };
const bandStores = new WeakMap<object, { rows: BandRow[]; lastT: number; listeners: Set<() => void> }>();
function bandStore(hub: { subscribe: (f: (fr: { kind: string }) => void) => () => void }) {
  let st = bandStores.get(hub);
  if (!st) {
    const s2 = { rows: [] as BandRow[], lastT: -Infinity, listeners: new Set<() => void>() };
    hub.subscribe((f) => {
      if (f.kind !== 'slow') return;
      const fr = f as SlowFrame;
      if (fr.t < s2.lastT) s2.rows = [];
      s2.lastT = fr.t;
      s2.rows = s2.rows.length >= HISTORY_FRAMES ? [...s2.rows.slice(s2.rows.length - HISTORY_FRAMES + 1), { t: fr.t, b: signalOf(fr).bands }] : [...s2.rows, { t: fr.t, b: signalOf(fr).bands }];
      s2.listeners.forEach((l) => l());
    });
    bandStores.set(hub, s2);
    st = s2;
  }
  return st;
}
function useBandHistory(since: number | null): (Record<BandName, number | null> | null)[] {
  const { controller } = useServices();
  const st = bandStore(controller.hub);
  const pick = () => st.rows.filter((r) => since === null || r.t >= since).map((r) => r.b);
  const [hist, setHist] = useState(pick);
  useEffect(() => {
    const on = () => setHist(pick());
    st.listeners.add(on);
    on();
    return () => { st.listeners.delete(on); };
  }, [st, since]); // eslint-disable-line react-hooks/exhaustive-deps -- pick reads st and since
  return hist;
}

export function BandHistory({ since = null }: { since?: number | null }) {
  const hist = useBandHistory(since);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const s = sizeCanvas(c);
    if (!s || hist.length < 2) return;
    const { ctx, w, h } = s;
    let max = 6;
    for (const r of hist) if (r) for (const b of BANDS) if (r[b] !== null && r[b]! > max) max = r[b]!;
    // Fills from the left: until four minutes are measured the lines span what there is.
    const plotW = w - 50;
    const step = plotW / Math.max(hist.length - 1, 40);
    const x0 = 0;
    const colors: Record<BandName, string> = {
      delta: css(c, '--octave', '#8F8CEE'),
      theta: css(c, '--both', '#CDB2F8'),
      alpha: css(c, '--gold', '#E2BA68'),
      beta: css(c, '--accent', '#6FE0D2'),
      gamma: css(c, '--ok', '#7FD6A2'),
    };
    for (const b of BANDS) {
      ctx.strokeStyle = colors[b];
      ctx.lineWidth = b === 'alpha' ? 1.8 : 1.3;
      ctx.beginPath();
      let pen = false;
      hist.forEach((r, i) => {
        const v = r?.[b] ?? null;
        if (v === null) { pen = false; return; }
        const x = x0 + i * step;
        const y = h - 4 - (Math.max(0, v) / max) * (h - 8);
        if (pen) ctx.lineTo(x, y);
        else { ctx.moveTo(x, y); pen = true; }
      });
      ctx.stroke();
    }
    // Each line named at its latest value when there is room; otherwise the key below names them.
    if (h < 5 * 13) return;
    const last = hist[hist.length - 1];
    const ends = BANDS.map((b) => ({ b, v: last?.[b] ?? null })).filter((e) => e.v !== null)
      .map((e) => ({ b: e.b, y: h - 4 - (Math.max(0, e.v!) / max) * (h - 8) })).sort((a, b2) => a.y - b2.y);
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 12) ends[i].y = ends[i - 1].y + 12;
    const over = ends.length ? Math.max(0, ends[ends.length - 1].y - (h - 6)) : 0;
    ctx.font = `12px ${css(c, '--font-body', 'system-ui')}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const e of ends) {
      ctx.fillStyle = colors[e.b];
      ctx.fillText(e.b, x0 + (hist.length - 1) * step + 6, Math.max(7, e.y - over));
    }
  }, [hist]);
  return (
    <div className="deck-card deck-bands" data-info="Each brainwave band's power above your own background, over the last four minutes. Gold is alpha, violet is delta, lilac is theta, teal is beta, green is gamma.">
      <div className="deck-h">Bands over time{hist.length > 1 ? <span className="deck-sub"> · last {fmtSpan(hist.length * 0.25)}</span> : null}</div>
      <canvas ref={ref} className="bands-canvas" role="img" aria-label="Band power above background over time" />
      <ul className="bands-key" aria-hidden="true">
        {BANDS.map((b) => <li key={b} className={`band-${b}`}><i />{b}</li>)}
      </ul>
    </div>
  );
}

interface HeartNow { hr: number | null; rmssd: number | null; hrWhy: string | null; rmssdWhy: string | null }
const fin = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : v);

function useHeartNow(): HeartNow | null {
  const { controller } = useServices();
  const [h, setH] = useState<HeartNow | null>(null);
  useEffect(() => {
    let at = 0;
    const timer = setInterval(() => {
      if (at && performance.now() - at > FIT_GAP_S * 1000 * 3) setH(null);
    }, 1000);
    const off = controller.hub.subscribe((f) => {
      if (f.kind !== 'heart') return;
      at = performance.now();
      setH({ hr: fin(f.hr_bpm.v), rmssd: fin(f.rmssd_ms.v), hrWhy: f.hr_bpm.v === null ? reasonText(f.hr_bpm.why) : null, rmssdWhy: f.rmssd_ms.v === null ? reasonText(f.rmssd_ms.why) : null });
    });
    return () => {
      clearInterval(timer);
      off();
    };
  }, [controller]);
  return h;
}

export function HeartRow() {
  const h = useHeartNow();
  const v = (x: number | null | undefined) => (x === null || x === undefined ? <span aria-label="not measured">–</span> : Math.round(x));
  return (
    <div className="deck-card deck-heart" data-info="Heart rate in beats a minute, and heart rate variability (RMSSD, milliseconds): how much the gap between beats changes. Higher variability usually goes with a calmer body.">
      <div className="heart-cell"><span className="heart-v">{v(h?.hr)}</span><span className="heart-l">Heart rate</span>{h?.hrWhy || !h ? <span className="heart-why">{h?.hrWhy ?? 'no pulse yet'}</span> : null}</div>
      <div className="heart-cell"><span className="heart-v">{v(h?.rmssd)}</span><span className="heart-l">HRV ms</span>{h?.rmssdWhy ? <span className="heart-why">{h.rmssdWhy}</span> : null}</div>
    </div>
  );
}

const hold = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** One measured chain under the spectrum: a rung per member peak, its steps, hold time and chance. */
export function ChainLine({ kind, chain, chance }: { kind: 'phi' | 'oct'; chain: Chain | null; chance: number | null }) {
  const name = kind === 'phi' ? 'Golden ratio' : 'Octave';
  const steps = chain && chain.peaks.length > 1 ? chain.peaks.length - 1 : 0;
  return (
    <div className={`chain-line ${kind} ${chain?.locked ? 'locked' : ''}`}>
      <span className="chain-name">{name} {kind === 'phi' ? '×1.62' : '×2'}</span>
      <span className="chain-rungs" aria-hidden="true">
        {(chain?.peaks ?? []).map((f, i) => <i key={i} title={`${f.toFixed(2)} Hz`} />)}
      </span>
      <span className="chain-text">
        {steps ? `${chain!.peaks.map((f) => f.toFixed(1)).join(' · ')} Hz  ·  ${steps} step${steps === 1 ? '' : 's'}  ·  ${chain!.locked ? 'locked ' : ''}${hold(chain!.heldS)}` : 'no cascade yet'}
        {chance !== null ? `  ·  chance ${chance.toFixed(2)}` : ''}
      </span>
    </div>
  );
}

/** The whole Full data view. `sig` is the latest slow-frame signal (null while not measured). */
export function DataDeck({ sig, site = 'temporal' }: { sig: LiveSignal | null; site?: string }) {
  const { controller } = useServices();
  return (
    <section className="data-deck" aria-label="Full data">
      <div className="deck-card deck-spectrum" data-info="Your brainwave spectrum. Each white dot is a peak confirmed against your background. A gold bridge marked φ joins two peaks in golden ratio, a violet bridge marked 2:1 joins an octave pair; bold means that alignment is active now.">
        <div className="deck-h">Spectrum</div>
        <div className="deck-spec-plot">
          <SpectrumView source={controller.hub} site={site} labels="short" />
        </div>
        <ChainLine kind="phi" chain={sig?.chains.phi ?? null} chance={sig?.align.chancePhi ?? null} />
        <ChainLine kind="oct" chain={sig?.chains.oct ?? null} chance={sig?.align.chanceOct ?? null} />
      </div>
      <AlignTrio align={sig?.align ?? { phi: null, oct: null, chancePhi: null, chanceOct: null, phiSteps: 0, octSteps: 0 }} />
      <EegTraces sensors={sig?.sensors ?? []} />
      <div className="deck-card"><div className="deck-h">Bands now</div><BandStrip bands={sig?.bands ?? null} /></div>
      <BandHistory />
      <HeartRow />
    </section>
  );
}
