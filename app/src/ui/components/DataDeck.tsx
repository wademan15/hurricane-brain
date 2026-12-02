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
import { reasonPlain, type UiReason } from '../measured';
import { useServices } from '../state/app';
import { FIT_GAP_S } from '../state/fit';
import { signalOf, type Chain, type LiveSignal } from '../state/liveSignal';
import { AlignTrio } from './AlignTrio';
import { BandStrip } from './BandStrip';

const BANDS: BandName[] = ['delta', 'theta', 'alpha', 'beta', 'gamma'];
/** Band history kept for the over-time chart: this many slow frames. */
const HISTORY_FRAMES = 120;
/** Trace scale: ± this many µV fills a row (display only). */
const TRACE_UV = 100;

const css = (el: Element, name: string, dflt: string) => getComputedStyle(el).getPropertyValue(name).trim() || dflt;

function sizeCanvas(c: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } | null {
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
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
      if (!nc || scope.head === 0) return;
      const rowH = h / nc;
      const ink = css(c, '--accent', '#6FE0D2');
      const grid = css(c, '--glass-edge', 'rgba(255,255,255,0.08)');
      for (let ch = 0; ch < nc; ch++) {
        const ring = scope.rings[ch];
        const n = ring.length;
        const mid = rowH * ch + rowH / 2;
        ctx.strokeStyle = grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, mid);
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
          const x = (i / (n - 1)) * w;
          const y = mid - Math.max(-1, Math.min(1, (v - mean) / TRACE_UV)) * (rowH * 0.45);
          if (pen) ctx.lineTo(x, y);
          else { ctx.moveTo(x, y); pen = true; }
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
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

/** Each band's power above background over the last HISTORY_FRAMES slow frames. */
function useBandHistory(): (Record<BandName, number | null> | null)[] {
  const { controller } = useServices();
  const [hist, setHist] = useState<(Record<BandName, number | null> | null)[]>([]);
  useEffect(
    () =>
      controller.hub.subscribe((f) => {
        if (f.kind !== 'slow') return;
        const b = signalOf(f as SlowFrame).bands;
        setHist((h) => (h.length >= HISTORY_FRAMES ? [...h.slice(h.length - HISTORY_FRAMES + 1), b] : [...h, b]));
      }),
    [controller],
  );
  return hist;
}

export function BandHistory() {
  const hist = useBandHistory();
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const s = sizeCanvas(c);
    if (!s || hist.length < 2) return;
    const { ctx, w, h } = s;
    let max = 6;
    for (const r of hist) if (r) for (const b of BANDS) if (r[b] !== null && r[b]! > max) max = r[b]!;
    const step = w / (HISTORY_FRAMES - 1);
    const x0 = w - (hist.length - 1) * step;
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
  }, [hist]);
  return (
    <div className="deck-card deck-bands" data-info="Each brainwave band's power above your own background, over the last couple of minutes. Gold is alpha, violet is delta, lilac is theta, teal is beta, green is gamma.">
      <div className="deck-h">Bands over time</div>
      <canvas ref={ref} className="bands-canvas" role="img" aria-label="Band power above background over time" />
      <ul className="bands-key" aria-hidden="true">
        {BANDS.map((b) => <li key={b} className={`band-${b}`}><i />{b}</li>)}
      </ul>
    </div>
  );
}

interface HeartNow { hr: number | null; rmssd: number | null; hrWhy: UiReason; rmssdWhy: UiReason }
const fin = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : v);

function useHeartNow(): HeartNow | null {
  const { controller } = useServices();
  const [h, setH] = useState<HeartNow | null>(null);
  useEffect(() => {
    let at = 0;
    const timer = setInterval(() => {
      if (at && performance.now() - at > FIT_GAP_S * 1000 * 3) setH({ hr: null, rmssd: null, hrWhy: 'stale', rmssdWhy: 'stale' });
    }, 1000);
    const off = controller.hub.subscribe((f) => {
      if (f.kind !== 'heart') return;
      at = performance.now();
      setH({ hr: fin(f.hr_bpm.v), rmssd: fin(f.rmssd_ms.v), hrWhy: f.hr_bpm.why, rmssdWhy: f.rmssd_ms.why });
    });
    return () => {
      clearInterval(timer);
      off();
    };
  }, [controller]);
  return h;
}

/** Short reason under a heart dash; anything not listed uses the plain engine reason. */
const HEART_WHY: Partial<Record<UiReason, string>> = {
  ok: 'waiting',
  no_frame: 'waiting',
  stale: 'no signal',
  no_data: 'no pulse sensor',
  warming_up: 'finding pulse',
  weak: 'pulse too faint',
  artifact: 'moving',
  gap: 'no recent beat',
  too_few_beats: 'needs a minute',
  insufficient_clean: 'too few clean beats',
  too_many_corrections: 'irregular beats',
};
const heartWhy = (why: UiReason) => HEART_WHY[why] ?? reasonPlain(why);

export function HeartRow() {
  const h = useHeartNow();
  // A null shows its reason under the dash (CLAUDE.md rule 1: null with a reason, never a bare dash).
  const v = (x: number | null | undefined, why: UiReason) =>
    x === null || x === undefined ? (
      <>
        <span aria-hidden="true">–</span>
        <small className="heart-why">{heartWhy(why)}</small>
      </>
    ) : (
      Math.round(x)
    );
  return (
    <div className="deck-card deck-heart" data-info="Heart rate in beats a minute, and heart rate variability (RMSSD, milliseconds): how much the gap between beats changes. Higher variability usually goes with a calmer body.">
      <div className="heart-cell"><span className="heart-v">{v(h?.hr, h?.hrWhy ?? 'no_frame')}</span><span className="heart-l">Heart rate</span></div>
      <div className="heart-cell"><span className="heart-v">{v(h?.rmssd, h?.rmssdWhy ?? 'no_frame')}</span><span className="heart-l">HRV ms</span></div>
    </div>
  );
}

const hold = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** One measured chain under the spectrum: a rung per member peak, its steps, hold time and chance. */
function ChainLine({ kind, chain, chance }: { kind: 'phi' | 'oct'; chain: Chain | null; chance: number | null }) {
  const name = kind === 'phi' ? 'Golden ratio' : 'Octave';
  const steps = chain && chain.peaks.length > 1 ? chain.peaks.length - 1 : 0;
  return (
    <div className={`chain-line ${kind} ${chain?.locked ? 'locked' : ''}`}>
      <span className="chain-name">{name} {kind === 'phi' ? '×1.62' : '×2'}</span>
      <span className="chain-rungs" aria-hidden="true">
        {(chain?.peaks ?? []).map((f, i) => <i key={i} title={`${f.toFixed(2)} Hz`} />)}
      </span>
      <span className="chain-text">
        {steps ? `${chain!.peaks.map((f) => f.toFixed(1)).join(' · ')} Hz  ·  ${steps} step${steps === 1 ? '' : 's'}  ·  ${chain!.locked ? 'locked ' : ''}${hold(chain!.heldS)}` : 'no aligned pair'}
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
