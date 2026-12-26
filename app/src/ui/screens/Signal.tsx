/**
 * Signal: the headset's raw view. Live EEG traces for every sensor, a spectrogram, band powers
 * per sensor, the pulse sensor and the movement sensors, all drawn from the samples and frames
 * as they arrive. Nothing moves between samples: a trace advances only when new samples land.
 */

import { ConnectHere } from '../components/ConnectHere';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BandName, SlowFrame } from '../../engine/frames';
import type { RawTap } from '../session/controller';
import { Card, PageHeader, Segmented } from '../components/kit';
import { useServices } from '../state/app';

const BANDS: BandName[] = ['delta', 'theta', 'alpha', 'beta', 'gamma'];
const BAND_LABEL: Record<BandName, string> = { delta: 'Delta', theta: 'Theta', alpha: 'Alpha', beta: 'Beta', gamma: 'Gamma' };
const SITES = ['TP9', 'AF7', 'AF8', 'TP10', 'temporal', 'frontal'] as const;
const TRACE_S = 5;
const SPEC_COLS = 160;
const SPEC_HI_HZ = 45;
const SITE_SHORT: Record<(typeof SITES)[number], string> = { TP9: 'TP9', AF7: 'AF7', AF8: 'AF8', TP10: 'TP10', temporal: 'Ears', frontal: 'Brow' };

/** A ring of the last `n` values per channel, with a gentle display-only high-pass to remove drift. */
class Rings {
  data: Float32Array[] = [];
  head = 0;
  filled = 0;
  private hp: { x: number; y: number }[] = [];
  n: number;
  channels: number;
  private hpCoef: number;
  constructor(n: number, channels: number, hpCoef: number) {
    this.n = n;
    this.channels = channels;
    this.hpCoef = hpCoef;
    this.reset(channels);
  }
  reset(channels: number): void {
    this.channels = channels;
    this.data = Array.from({ length: channels }, () => new Float32Array(this.n));
    this.hp = Array.from({ length: channels }, () => ({ x: 0, y: 0 }));
    this.head = 0;
    this.filled = 0;
  }
  push(interleaved: Float32Array, nChannels: number): void {
    if (nChannels !== this.channels) this.reset(nChannels);
    const ns = interleaved.length / nChannels;
    for (let i = 0; i < ns; i++) {
      for (let c = 0; c < nChannels; c++) {
        const x = interleaved[i * nChannels + c];
        const h = this.hp[c];
        const y = Number.isFinite(x) ? this.hpCoef * (h.y + x - h.x) : 0;
        h.x = Number.isFinite(x) ? x : h.x;
        h.y = y;
        this.data[c][this.head] = y;
      }
      this.head = (this.head + 1) % this.n;
      this.filled = Math.min(this.n, this.filled + 1);
    }
  }
}

function css(name: string, el: Element): string {
  return getComputedStyle(el).getPropertyValue(name).trim() || '#888';
}

/** A tidy scale: the next 1, 2 or 5 times a power of ten at or above `x`. */
export function niceScale(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 2, 5, 10]) if (m * p >= x) return m * p;
  return 10 * p;
}

/** A scale label with at most three significant figures. */
export function scaleLabel(x: number, unit: string): string {
  const v = Number(x.toPrecision(3));
  const t = Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}k` : String(v);
  return `±${t}${unit ? ` ${unit}` : ''}`;
}

const GUTTER = 52;

/** One decimal with a sign, and never a negative zero. */
export function signedDb(db: number): string {
  const t = db.toFixed(1);
  return Number(t) === 0 ? '0.0' : `${db > 0 ? '+' : ''}${t}`;
}

function drawTraces(cv: HTMLCanvasElement, r: Rings, labels: string[], scale: number, unit: string) {
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth;
  const h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr)) cv.width = Math.round(w * dpr);
  if (cv.height !== Math.round(h * dpr)) cv.height = Math.round(h * dpr);
  const g = cv.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const top = 20;
  const lane = (h - top) / Math.max(1, r.channels);
  const line = css('--accent', cv);
  const dim = css('--dim', cv);
  const plotW = w - GUTTER - 6;
  g.font = '12px system-ui, sans-serif';
  g.textBaseline = 'middle';
  for (let c = 0; c < r.channels; c++) {
    const mid = top + lane * (c + 0.5);
    g.strokeStyle = css('--border', cv);
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(GUTTER, mid);
    g.lineTo(w, mid);
    g.stroke();
    // Channel names sit in their own gutter, never on the trace.
    g.fillStyle = dim;
    g.textAlign = 'left';
    g.fillText(labels[c] ?? `ch ${c + 1}`, 4, mid);
    if (r.filled < 2) continue;
    g.save();
    g.beginPath();
    g.rect(GUTTER, top + lane * c, plotW + 6, lane);
    g.clip();
    g.strokeStyle = line;
    g.lineWidth = 1.25;
    g.beginPath();
    const n = r.filled;
    const start = (r.head - n + r.n) % r.n;
    for (let i = 0; i < n; i++) {
      const v = r.data[c][(start + i) % r.n];
      const x = GUTTER + ((r.n - n + i) / (r.n - 1)) * plotW;
      const y = mid - Math.max(-1, Math.min(1, v / scale)) * (lane * 0.45);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.restore();
  }
  g.fillStyle = dim;
  g.textAlign = 'right';
  g.fillText(scaleLabel(scale, unit), w - 4, 10);
}

/** Deep night to teal to gold to near-white: quiet where there is no rhythm, bright where there is. */
const STOPS: [number, number, number, number][] = [[0, 8, 14, 30], [0.35, 18, 78, 102], [0.62, 64, 160, 150], [0.82, 226, 182, 92], [1, 255, 244, 214]];
function heat(u: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, u));
  for (let i = 1; i < STOPS.length; i++) {
    const [b, ...hi] = STOPS[i];
    const [a, ...lo] = STOPS[i - 1];
    if (t <= b) {
      const k = (t - a) / (b - a);
      return [Math.round(lo[0] + (hi[0] - lo[0]) * k), Math.round(lo[1] + (hi[1] - lo[1]) * k), Math.round(lo[2] + (hi[2] - lo[2]) * k)];
    }
  }
  return [255, 244, 214];
}

function drawSpectrogram(cv: HTMLCanvasElement, cols: (Float32Array | null)[], df: number, f0: number) {
  const w = SPEC_COLS;
  const h = Math.round((SPEC_HI_HZ - f0) / df) + 1;
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  const g = cv.getContext('2d');
  if (!g) return;
  const img = g.createImageData(w, h);
  for (let x = 0; x < w; x++) {
    const col = cols[x];
    for (let y = 0; y < h; y++) {
      const i = (h - 1 - y) * w + x;
      const k = i * 4;
      // Columns not yet measured are the quiet ground colour, so the panel is dark from the start.
      const [r, gg, b] = col ? heat((col[y] + 2) / 14) : heat(0);
      img.data[k] = r;
      img.data[k + 1] = gg;
      img.data[k + 2] = b;
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}

export function Signal() {
  const { controller, view } = useServices();
  const eegCv = useRef<HTMLCanvasElement>(null);
  const ppgCv = useRef<HTMLCanvasElement>(null);
  const motCv = useRef<HTMLCanvasElement>(null);
  const specCv = useRef<HTMLCanvasElement>(null);
  const [scale, setScale] = useState(100);
  const [site, setSite] = useState<(typeof SITES)[number]>('temporal');
  const [slow, setSlow] = useState<SlowFrame | null>(view.latest().slow);
  const [has, setHas] = useState({ eeg: false, ppg: false, motion: false });
  const state = useMemo(() => ({
    eeg: new Rings(256 * TRACE_S, 4, 0.988),
    ppg: new Rings(64 * TRACE_S, 3, 0.95),
    motion: new Rings(52 * TRACE_S, 6, 1),
    labels: ['TP9', 'AF7', 'AF8', 'TP10'] as string[],
    cols: Array<Float32Array | null>(SPEC_COLS).fill(null),
    df: 0.25,
    f0: 1,
    dirty: { eeg: false, ppg: false, motion: false, spec: false },
  }), []);

  useEffect(() => {
    const off = controller.subscribeRaw((e: RawTap) => {
      if (e.kind === 'eeg') {
        if (state.eeg.n !== Math.round(e.rateHz * TRACE_S)) state.eeg = new Rings(Math.round(e.rateHz * TRACE_S), e.nChannels, 0.988);
        if (e.channels.length) state.labels = e.channels;
        state.eeg.push(e.samples, e.nChannels);
        state.dirty.eeg = true;
      } else if (e.kind === 'ppg') {
        state.ppg.push(e.samples, e.nChannels);
        state.dirty.ppg = true;
      } else {
        const both = new Float32Array(6);
        both.set(e.acc.subarray(0, 3), 0);
        both.set(e.gyro.subarray(0, 3), 3);
        state.motion.push(both, 6);
        state.dirty.motion = true;
      }
    });
    const offFrames = view.subscribe((f) => {
      if (f.kind !== 'slow') return;
      setSlow(f);
      const sp = f.spectra.find((x) => x.site === site);
      state.cols.shift();
      if (sp && sp.why === 'ok' && sp.psd.length) {
        const n = Math.round((SPEC_HI_HZ - sp.f0) / sp.df) + 1;
        const col = new Float32Array(n);
        const off = sp.bg_offset.v;
        const ex = sp.bg_exponent.v;
        for (let j = 0; j < n; j++) {
          const fq = sp.f0 + j * sp.df;
          const p = sp.psd[j] ?? 0;
          // Above the fitted background where a fit exists, else relative power.
          const bg = off !== null && ex !== null ? 10 ** off / fq ** ex : 1;
          col[j] = p > 0 && bg > 0 ? 10 * Math.log10(p / bg) : -6;
        }
        state.df = sp.df;
        state.f0 = sp.f0;
        state.cols.push(col);
      } else state.cols.push(null);
      state.dirty.spec = true;
    });
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const d = state.dirty;
      if (d.eeg && eegCv.current) drawTraces(eegCv.current, state.eeg, state.labels, scale, 'µV');
      if (d.ppg && ppgCv.current) drawTraces(ppgCv.current, state.ppg, ['Pulse 1', 'Pulse 2', 'Pulse 3'], niceScale(Math.max(1, autoScale(state.ppg))), '');
      if (d.motion && motCv.current) drawTraces(motCv.current, state.motion, ['Acc X', 'Acc Y', 'Acc Z', 'Gyro X', 'Gyro Y', 'Gyro Z'], niceScale(Math.max(0.05, autoScale(state.motion))), '');
      if (d.spec && specCv.current) drawSpectrogram(specCv.current, state.cols, state.df, state.f0);
      if (d.eeg || d.ppg || d.motion) {
        const now = { eeg: state.eeg.filled > 0, ppg: state.ppg.filled > 0, motion: state.motion.filled > 0 };
        setHas((h) => (h.eeg === now.eeg && h.ppg === now.ppg && h.motion === now.motion ? h : now));
      }
      state.dirty = { eeg: false, ppg: false, motion: false, spec: false };
    };
    raf = requestAnimationFrame(loop);
    return () => {
      off();
      offFrames();
      cancelAnimationFrame(raf);
    };
  }, [controller, view, state, scale, site]);

  const sp = slow?.spectra.find((x) => x.site === site) ?? null;
  return (
    <div className="signal">
      <PageHeader title="Signal" sub="Every sensor, live." />
      <ConnectHere>Connect the headset here to see each sensor live.</ConnectHere>
      <Card>
        <div className="row split">
          <h2>Brainwaves</h2>
          <Segmented label="Scale" value={scale} onChange={setScale} options={[50, 100, 200].map((v) => ({ value: v, label: `±${v}` }))} />
        </div>
        <canvas ref={eegCv} className="signal-trace eeg" role="img" aria-label="Live brainwave traces for each sensor" />
      </Card>
      <Card>
        <h2>Spectrogram</h2>
        <div className="signal-sites">
          <Segmented label="Sensor" value={site} onChange={setSite} options={SITES.map((s) => ({ value: s, label: SITE_SHORT[s] }))} />
        </div>
        <div className="signal-spec">
          <canvas ref={specCv} role="img" aria-label="Spectrogram, power above background from 1 to 45 Hz over time" />
          <div className="signal-spec-axis" aria-hidden="true">{[45, 30, 20, 13, 8, 4].map((f) => <span key={f} className={f === 45 ? 'top' : undefined} style={{ top: `${((SPEC_HI_HZ - f) / (SPEC_HI_HZ - 1)) * 100}%` }}>{f} Hz</span>)}</div>
        </div>
      </Card>
      <Card>
        <h2>Band power</h2>
        <p className="small dim signal-bands-unit">Above the background, dB</p>
        <table className="signal-bands">
          <thead><tr><th scope="col"><span className="sr-only">Sensor</span></th>{BANDS.map((b) => <th key={b} scope="col">{BAND_LABEL[b]}</th>)}</tr></thead>
          <tbody>
            {SITES.map((s) => {
              const x = slow?.spectra.find((y) => y.site === s);
              return (
                <tr key={s} aria-current={s === site ? 'true' : undefined}>
                  <th scope="row">{SITE_SHORT[s]}</th>
                  {BANDS.map((b) => {
                    const m = x && x.why === 'ok' ? x.bands[b] : null;
                    const db = m?.above_bg_db.v ?? null;
                    const pw = m?.power.v ?? null;
                    // The cell fills in proportion to the rise over the background (0 to 15 dB).
                    const fill = db === null ? 0 : Math.max(0, Math.min(1, db / 15));
                    return (
                      <td key={b} title={pw === null ? undefined : `${pw.toFixed(1)} µV²`} style={{ ['--fill' as string]: `${(fill * 100).toFixed(0)}%` }}>
                        {db === null ? '—' : signedDb(db)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
        {sp && sp.why === 'ok' && sp.bg_exponent.v !== null ? <p className="small dim">Background slope at {site === 'temporal' ? 'the ears' : site === 'frontal' ? 'the forehead' : site}: {sp.bg_exponent.v.toFixed(2)}</p> : null}
      </Card>
      <Card>
        <h2>Pulse sensor</h2>
        <canvas ref={ppgCv} className="signal-trace ppg" role="img" aria-label="Live pulse sensor traces" />
        {!has.ppg ? <p className="dim small">Appears when the headset's pulse sensor is streaming.</p> : null}
      </Card>
      <Card>
        <h2>Movement</h2>
        <canvas ref={motCv} className="signal-trace motion" role="img" aria-label="Live accelerometer and gyroscope traces" />
        {!has.motion ? <p className="dim small">Appears when the headset's movement sensors are streaming.</p> : null}
      </Card>
    </div>
  );
}

function autoScale(r: Rings): number {
  let m = 0;
  for (const ch of r.data) for (let i = 0; i < r.filled; i++) m = Math.max(m, Math.abs(ch[i]));
  return m * 1.1;
}
