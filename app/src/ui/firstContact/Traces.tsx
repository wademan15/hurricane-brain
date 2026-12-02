/**
 * Raw EEG per sensor for the Tune in screens, with a 1 s and a 50 µV scale mark. Drawn from the
 * device's own samples in the scope (nothing filtered or invented: a gap is a gap). Redraws only
 * when samples arrive.
 */
import { useEffect, useRef, useState } from 'react';
import { useServices } from '../state/app';
import { SCOPE_SECONDS } from '../state/scope';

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
  const ref = useRef<HTMLCanvasElement>(null);
  const [names, setNames] = useState<string[]>(scope.channels);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = 0;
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
      const nc = scope.channels.length;
      if (!nc || scope.head === 0) return;
      const rowH = h / nc;
      const ink = css(c, '--accent', '#6FE0D2');
      const grid = css(c, '--glass-edge', 'rgba(255,255,255,0.08)');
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
        // The row's own mean is removed so each trace sits on its line (display only).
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
  const nc = Math.max(1, names.length);
  // The marks are sized from the same scale the trace uses: 1 s of the SCOPE_SECONDS width, and
  // 50 µV of the row's ±TRACE_UV span.
  // The marks use the trace's own scale: 1 s of the SCOPE_SECONDS width, and 50 µV of a row's
  // ±TRACE_UV span (the canvas height is --fc-eeg-h).
  const markW = `${(MARK_S / SCOPE_SECONDS) * 100}%`;
  const markH = `calc(var(--fc-eeg-h) * ${(ROW_FILL * MARK_UV) / TRACE_UV / nc})`;
  return (
    <div className="fc-eeg" data-info="Your raw brainwaves at each sensor, the last four seconds. The dot is that sensor's contact.">
      <ul className="fc-eeg-names" aria-label="Sensor contact">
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
