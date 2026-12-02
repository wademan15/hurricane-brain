/**
 * Live EEG per sensor for the Tune in screens, with a 1 s and a 50 µV scale mark. Drawn from the
 * engine's wave frames (spec 9): the conditioned trace, gated stretches dimmed, an unusable channel
 * empty with its reason. Only while no wave frames are arriving (before the engine starts) does it
 * show the device's own samples from the scope, so the first seconds after connecting are not blank;
 * those go empty too within WAVE_STALE_S of the samples stopping. Redraws only when data arrives or stops.
 */
import { useEffect, useRef, useState } from 'react';
import { useServices } from '../state/app';
import { SCOPE_SECONDS } from '../state/scope';
import { drawWave, TRACE_SECONDS, useWave, WAVE_STALE_S, waveWhy } from '../state/wave';

/** ± this many µV fills 0.45 of a row (display only). */
const TRACE_UV = 100;
const ROW_FILL = 0.45;
/** The scale marks. */
const MARK_S = 1;
const MARK_UV = 50;

const css = (el: Element, name: string, dflt: string) => getComputedStyle(el).getPropertyValue(name).trim() || dflt;

export function FcTraces({ sensors }: { sensors: { name: string; usable: boolean }[] }) {
  const { controller } = useServices();
  const scope = controller.scope;
  const wave = useWave();
  const ref = useRef<HTMLCanvasElement>(null);
  const [rawNames, setRawNames] = useState<string[]>(scope.channels);
  /** Bumped when raw samples arrive or stop, only while no wave frames come. */
  const [rawTick, setRawTick] = useState(0);
  const [rawFresh, setRawFresh] = useState(false);
  const waveLive = wave.live;
  useEffect(() => {
    let at: number | null = null;
    const off = scope.subscribe(() => {
      at = scope.head === 0 ? null : performance.now();
      setRawFresh(at !== null);
      setRawNames((prev) => (prev.length === scope.channels.length && prev.every((p, i) => p === scope.channels[i]) ? prev : scope.channels.slice()));
      if (!waveLive) setRawTick((n) => n + 1);
    });
    const timer = setInterval(() => {
      if (at !== null && performance.now() - at > WAVE_STALE_S * 1000) {
        at = null;
        setRawFresh(false);
      }
    }, 250);
    return () => {
      off();
      clearInterval(timer);
    };
  }, [scope, waveLive]);
  const raw = !wave.live && wave.rows.length === 0 && rawFresh;
  const names = wave.rows.length ? wave.rows.map((r) => r.name) : rawNames;
  const key = names.join('|');
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!names.length) return;
    const ink = css(c, '--accent', '#6FE0D2');
    const grid = css(c, '--glass-edge', 'rgba(255,255,255,0.08)');
    if (!raw) {
      drawWave(ctx, w, h, wave, names, { ink, grid, dim: css(c, '--dim', '#9AA'), font: `11px ${css(c, '--font-num', 'system-ui')}`, uvScale: TRACE_UV, fill: ROW_FILL * 2, lineWidth: 1.2 });
      return;
    }
    // Before the engine's first wave frame: the device's own samples, each row's mean taken off.
    const nc = scope.channels.length;
    const rowH = h / nc;
    const usable = new Map(sensors.map((s) => [s.name, s.usable]));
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
      let sum = 0;
      let cnt = 0;
      for (let i = 0; i < n; i++) if (Number.isFinite(ring[i])) { sum += ring[i]; cnt++; }
      const mean = cnt ? sum / cnt : 0;
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.2;
      ctx.globalAlpha = usable.get(scope.channels[ch]) === false ? 0.35 : 0.95;
      ctx.beginPath();
      let pen = false;
      const start = scope.head - n;
      for (let i = 0; i < n; i++) {
        const idx = start + i;
        const v = idx < 0 ? NaN : ring[((idx % n) + n) % n];
        if (!Number.isFinite(v)) { pen = false; continue; }
        const x = (i / (n - 1)) * w;
        const y = mid - Math.max(-1, Math.min(1, (v - mean) / TRACE_UV)) * (rowH * ROW_FILL);
        if (pen) ctx.lineTo(x, y);
        else { ctx.moveTo(x, y); pen = true; }
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }, [wave, raw, rawTick, key, scope, sensors]); // eslint-disable-line react-hooks/exhaustive-deps -- names is keyed by key
  const quality = new Map(sensors.map((s) => [s.name, s.usable]));
  const whyOf = new Map(wave.rows.map((r) => [r.name, r.why]));
  const nc = Math.max(1, names.length);
  // The marks use the trace's own scale: 1 s of the window's width (TRACE_SECONDS of wave, or
  // SCOPE_SECONDS of raw samples), and 50 µV of a row's ±TRACE_UV span (the canvas height is --fc-eeg-h).
  const markW = `${(MARK_S / (raw ? SCOPE_SECONDS : TRACE_SECONDS)) * 100}%`;
  const markH = `calc(var(--fc-eeg-h) * ${(ROW_FILL * MARK_UV) / TRACE_UV / nc})`;
  return (
    <div className="fc-eeg" data-info="Your brainwaves at each sensor, the last four seconds, as the engine cleans them. Dimmed stretches are blinks, movement or muscle. The dot is that sensor's contact.">
      <ul className="fc-eeg-names" aria-label="Sensor contact">
        {names.map((n) => {
          const u = quality.get(n);
          const why = whyOf.get(n) ?? null;
          return (
            <li key={n}>
              <i className={`q-dot ${u === undefined ? 'nm' : u ? 'ok' : 'bad'}`} aria-hidden="true" />
              {n}
              <span className="sr-only">{u === undefined ? 'contact not measured' : u ? 'good contact' : 'poor contact'}{why ? `, trace empty: ${waveWhy(why)}` : ''}</span>
            </li>
          );
        })}
      </ul>
      <div className="fc-eeg-plot">
        <canvas ref={ref} className="fc-eeg-canvas" role="img" aria-label="Live EEG trace per sensor, 1 second and 50 microvolt scale marks" />
        <div className="fc-scale" aria-hidden="true">
          <span>{MARK_UV} µV</span>
          <span className="fc-scale-mark" style={{ width: markW, height: markH }} />
          <span>{MARK_S} s</span>
        </div>
      </div>
    </div>
  );
}
