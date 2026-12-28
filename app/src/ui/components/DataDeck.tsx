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
import { signalColour } from '../../viz/signals';
import { reasonPlain, type UiReason } from '../measured';
import { useServices } from '../state/app';
import { FIT_GAP_S } from '../state/fit';
import { signalOf, type Chain, type HarmonyLine as Harm, type LiveSignal } from '../state/liveSignal';
import { AlignTrio } from './AlignTrio';
import { BandStrip } from './BandStrip';
import { drawWave, TRACE_SECONDS, useWave, waveWhy } from '../state/wave';
import { heartNowOf, type HeartNow } from '../state/heartNow';

const fmtSpan = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min`);

const BANDS: BandName[] = ['delta', 'theta', 'alpha', 'beta', 'gamma'];
/** Band history kept for the over-time chart: this many slow frames. */
const HISTORY_FRAMES = 960; // four minutes at the 250 ms slow update
/** Trace scale: ± this many µV reaches ROW_FILL of half a row (display only). */
const TRACE_UV = 100;
const ROW_FILL = 0.9;
/** The vertical scale mark, µV. */
const MARK_UV = 50;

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

/**
 * Live EEG per sensor, the last TRACE_SECONDS, one row each, beside that sensor's contact. Drawn from
 * the engine's wave frames (spec 9): the conditioned trace at 128 Hz, gated stretches dimmed, an
 * unusable channel empty with its reason. With no wave frame for WAVE_STALE_S the rows go empty.
 */
export function EegTraces({ sensors }: { sensors: LiveSignal['sensors'] }) {
  const wave = useWave();
  const ref = useRef<HTMLCanvasElement>(null);
  const names = wave.rows.length ? wave.rows.map((r) => r.name) : sensors.map((s) => s.name);
  const key = names.join('|');
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const s = sizeCanvas(c);
    if (!s) return;
    const { ctx, w, h } = s;
    if (!names.length) return;
    // The bottom strip holds the scale, so it never sits on a wave.
    const scaleH = 16;
    const rowH = (h - scaleH) / names.length;
    const dim = css(c, '--dim', '#9AA');
    const view = wave.rows.length ? wave : { ...wave, rows: names.map((n) => ({ name: n, why: 'no_frame' as const, runs: [] })) };
    // Each sensor's contact dot and name sit in a strip at the left of its row, drawn here so they
    // never overprint. Short rows: the names step into two columns.
    const stagger = rowH < 13;
    const labelW = stagger ? 84 : 44;
    const fontPx = stagger ? 10 : Math.max(10, Math.min(12, rowH - 2));
    const usable = new Map(sensors.map((x) => [x.name, x.usable]));
    ctx.font = `${fontPx}px ${css(c, '--font-num', 'system-ui')}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    names.forEach((n, ch) => {
      const y = Math.max(fontPx / 2 + 1, rowH * ch + rowH / 2);
      const lx = stagger && ch % 2 ? 42 : 0;
      const u = usable.get(n);
      ctx.fillStyle = u === undefined ? dim : u ? css(c, '--ok', '#7FD6A2') : css(c, '--warn', '#E3B866');
      ctx.beginPath();
      ctx.arc(lx + 4, y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = dim;
      ctx.fillText(n, lx + 11, y);
    });
    ctx.save();
    ctx.translate(labelW, 0);
    drawWave(ctx, w - labelW, h - scaleH, view, names, {
      ink: css(c, '--accent', '#6FE0D2'),
      grid: css(c, '--glass-edge', 'rgba(255,255,255,0.08)'),
      dim,
      font: `11px ${css(c, '--font-num', 'system-ui')}`,
      uvScale: TRACE_UV,
      fill: ROW_FILL,
      lineWidth: 1.1,
      whyText: !stagger,
    });
    // Rows too short for text: one reason for the empty rows, once, in the middle.
    const firstWhy = stagger ? view.rows.find((r) => r.why)?.why : undefined;
    if (firstWhy) {
      const txt = waveWhy(firstWhy);
      ctx.font = `11px ${css(c, '--font-num', 'system-ui')}`;
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = css(c, '--surface', '#111');
      ctx.fillRect(4, (h - scaleH) / 2 - 8, tw + 8, 16);
      ctx.fillStyle = dim;
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, 8, (h - scaleH) / 2);
    }
    ctx.restore();
    // Scale: one second across, 50 µV up, from the trace's own TRACE_SECONDS and TRACE_UV, in its own strip.
    const sec = (w - labelW) / TRACE_SECONDS;
    const uv = (MARK_UV / TRACE_UV) * (rowH / 2) * ROW_FILL;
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
    ctx.fillText(uv > scaleH - 2 ? `${Math.round((MARK_UV * (scaleH - 2)) / uv)} µV` : `${MARK_UV} µV`, 9, h);
  }, [wave, key, sensors]); // eslint-disable-line react-hooks/exhaustive-deps -- names is keyed by key
  const quality = new Map(sensors.map((s) => [s.name, s.usable]));
  const whyOf = new Map(wave.rows.map((r) => [r.name, r.why]));
  return (
    <div className="deck-card deck-eeg" data-info="Your brainwaves at each sensor, the last four seconds, in microvolts, as the engine cleans them. Dimmed stretches are blinks, movement or muscle. The dot is that sensor's contact: lit when the signal is clean enough to measure.">
      <div className="deck-h">Live EEG</div>
      {names.length ? (
        <div className="eeg-wrap">
          <ul className="eeg-names" aria-label="Sensor contact">
            {names.map((n) => {
              const u = quality.get(n);
              const why = whyOf.get(n) ?? (wave.rows.length ? null : 'no_frame');
              return (
                <li key={n}>
                  <i className={`q-dot ${u === undefined ? 'nm' : u ? 'ok' : 'bad'}`} aria-hidden="true" />
                  {n}
                  <span className="sr-only">{u === undefined ? 'contact not measured' : u ? 'good contact' : 'poor contact'}{why ? `, trace empty: ${waveWhy(why)}` : ''}</span>
                </li>
              );
            })}
          </ul>
          <canvas ref={ref} className="eeg-canvas" role="img" aria-label="Live EEG trace per sensor, 1 second and 50 microvolt scale marks" />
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
    const colors = Object.fromEntries(BANDS.map((b) => [b, signalColour(c, b)])) as Record<BandName, string>;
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
    // Each line's latest measured value (the newest frame may carry none for a band).
    const lastOf = (b: BandName) => { for (let i = hist.length - 1; i >= Math.max(0, hist.length - 8); i--) { const v = hist[i]?.[b]; if (v !== null && v !== undefined) return v; } return null; };
    const ends = BANDS.map((b) => ({ b, v: lastOf(b) })).filter((e) => e.v !== null)
      .map((e) => ({ b: e.b, y: h - 4 - (Math.max(0, e.v!) / max) * (h - 8) })).sort((a, b2) => a.y - b2.y);
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 15) ends[i].y = ends[i - 1].y + 15;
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
    <div className="deck-card deck-bands" data-info="Each brainwave band's power above your own background, over the last four minutes. From deep water to high cloud: delta deep blue, theta light blue, alpha teal, beta green, gamma white.">
      <div className="deck-h">Bands over time{hist.length > 1 ? <span className="deck-sub"> · last {fmtSpan(hist.length * 0.25)}</span> : null}</div>
      <canvas ref={ref} className="bands-canvas" role="img" aria-label="Band power above background over time" />
      <ul className="bands-key" aria-hidden="true">
        {BANDS.map((b) => <li key={b} className={`band-${b}`}><i />{b}</li>)}
      </ul>
    </div>
  );
}

function useHeartNow(): HeartNow | null {
  const { controller } = useServices();
  const [h, setH] = useState<HeartNow | null>(null);
  useEffect(() => {
    let at = 0;
    const timer = setInterval(() => {
      if (at && performance.now() - at > FIT_GAP_S * 1000 * 3) setH({ hr: null, rmssd: null, hrWhy: 'stale', rmssdWhy: 'stale', rmssdNote: null });
    }, 1000);
    const off = controller.hub.subscribe((f) => {
      if (f.kind !== 'heart') return;
      at = performance.now();
      setH(heartNowOf(f));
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
  const v = (x: number | null | undefined, why: UiReason, note: string | null = null) =>
    x === null || x === undefined ? (
      <>
        <span aria-hidden="true">–</span>
        <small className="heart-why">{note ?? heartWhy(why)}</small>
      </>
    ) : (
      Math.round(x)
    );
  return (
    <div className="deck-card deck-heart" data-info="Heart rate in beats a minute, and heart rate variability (RMSSD, milliseconds): how much the gap between beats changes. Higher variability usually goes with a calmer body. A chest strap times each beat exactly, so the number shows here with a strap. Heart lab shows the reading from the headset's pulse.">
      <div className="heart-cell"><span className="heart-v">{v(h?.hr, h?.hrWhy ?? 'no_frame')}</span><span className="heart-l">Heart rate</span></div>
      <div className="heart-cell"><span className="heart-v">{v(h?.rmssd, h?.rmssdWhy ?? 'no_frame', h?.rmssdNote ?? null)}</span><span className="heart-l">HRV ms</span></div>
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

/** What a harmony line says when it has no level: waiting for alpha, building, steady, or every spacing at once. */
function harmonyWait(h: Harm): string {
  if (h.state === 'null') return h.why === 'not_confirmed' ? 'waiting for your alpha' : h.why === 'bad_contact' ? 'needs ear contact' : `not measured (${reasonPlain(h.why)})`;
  if (h.state === 'building') return `building ${hold(Math.min(h.spanS, 60))} of 1:00`;
  if (h.state === 'steady') return 'steady rhythms, no phase movement to read';
  if (h.state === 'broadband') return 'every spacing locks alike';
  return '';
}

/**
 * Harmony (spec 8.7): whether three bands summing in golden ratio (f1 + f2 = f3, anchored on your
 * alpha) move their phases as one. Separate from the cascades. The octave triplet and the chance
 * level, by the same procedure, sit beside it (CLAUDE.md rule 3).
 */
export function HarmonyLine({ h }: { h: Harm | null }) {
  const clocks = h?.clocks ? `${h.clocks.map((f) => f.toFixed(1)).join(' + ').replace(/ \+ ([^+]*)$/, ' = $1')} Hz` : '';
  const wait = h ? harmonyWait(h) : `not measured (${reasonPlain('no_frame')})`;
  return (
    <div className={`chain-line harm ${h?.locked ? 'locked' : ''}`} data-testid="harmony-line" data-info="Harmony: whether three of your rhythms in golden ratio, where the two lower ones add up to the third, move their phases as one. Anchored on your alpha. It builds over a minute of clean signal. Once they do, it measures the spacing they move at: 1.62 is golden. Beside it, the octave triplet and the chance level by the same measure.">
      <span className="chain-name">Harmony φ</span>
      <span className="chain-rungs harm-rungs" aria-hidden="true">
        {[0, 1, 2].map((i) => <i key={i} style={{ opacity: h?.level != null ? 0.35 + 0.65 * h.level : 0.35 }} />)}
      </span>
      <span className="chain-text">
        {clocks ? `${clocks}  ·  ` : ''}
        {h && h.level !== null ? `level ${h.level.toFixed(2)}${h.spacing !== null ? `  ·  spacing ${h.spacing.toFixed(2)}` : ''}${h.locked && h.heldS !== null ? `  ·  locked ${hold(h.heldS)}` : h.state === 'other_spacing' ? '  ·  in step, not golden' : ''}` : wait}
        {h && h.chance !== null ? `  ·  chance ${h.chance.toFixed(2)}` : ''}
        {h && (h.octLevel !== null || h.octLocked) ? `  ·  octave ${h.octLocked ? 'locked' : h.octLevel!.toFixed(2)}` : ''}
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
