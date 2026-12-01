/**
 * The four raw EEG traces of the connect screen: the last 3 seconds per sensor, straight from the
 * headset's samples (the controller's scope), each with its mean taken off so it sits on its row.
 * A lifted pad shows as a fat mains band or a flat line; a blink as a spike on the brow rows.
 * Nothing is filtered or invented: a gap is a gap, and with no data the rows are empty (rule 1).
 */
import { useEffect, useRef } from 'react';
import { useServices } from '../state/app';
import type { PadState } from './Headband';

export const TRACE_LABEL: Record<string, string> = { TP9: 'Left ear', AF7: 'Left brow', AF8: 'Right brow', TP10: 'Right ear' };
const ORDER = ['TP9', 'AF7', 'AF8', 'TP10'];
const SECONDS = 3;
/** ± this many µV fills a row (display scale only). */
const ROW_UV = 60;

export function RawTraces({ pads }: { pads: Record<string, PadState> }) {
  const { controller } = useServices();
  const ref = useRef<HTMLCanvasElement>(null);
  const padsRef = useRef(pads);
  padsRef.current = pads;

  useEffect(() => {
    const scope = controller.scope;
    let raf = 0;
    const draw = () => {
      raf = 0;
      const c = ref.current;
      if (!c) return;
      const r = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) {
        c.width = Math.round(r.width * dpr);
        c.height = Math.round(r.height * dpr);
      }
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, r.width, r.height);
      const rowH = r.height / ORDER.length;
      const left = 78;
      const w = r.width - left;
      ctx.font = '500 10px Inter, system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ORDER.forEach((name, row) => {
        const y0 = rowH * row + rowH / 2;
        const state = padsRef.current[name] ?? 'unknown';
        ctx.fillStyle = state === 'ok' ? 'rgba(236, 211, 159, 0.9)' : 'rgba(246, 241, 230, 0.45)';
        ctx.fillText(TRACE_LABEL[name].toUpperCase(), 0, y0);
        ctx.strokeStyle = 'rgba(246, 241, 230, 0.07)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(left, y0);
        ctx.lineTo(r.width, y0);
        ctx.stroke();
        const ch = scope.channels.indexOf(name);
        if (ch < 0 || scope.head === 0) return;
        const ring = scope.rings[ch];
        const n = Math.min(ring.length, Math.round(scope.rate * SECONDS));
        const start = scope.head - n;
        let sum = 0;
        let cnt = 0;
        for (let i = 0; i < n; i++) {
          const v = ring[(((start + i) % ring.length) + ring.length) % ring.length];
          if (Number.isFinite(v)) { sum += v; cnt++; }
        }
        if (!cnt) return;
        const mean = sum / cnt;
        ctx.strokeStyle = state === 'ok' ? 'rgba(236, 211, 159, 0.95)' : state === 'bad' ? 'rgba(232, 185, 166, 0.85)' : 'rgba(246, 241, 230, 0.55)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        let pen = false;
        const half = rowH * 0.46;
        for (let i = 0; i < n; i++) {
          const idx = start + i;
          if (idx < 0) { pen = false; continue; }
          const v = ring[idx % ring.length];
          if (!Number.isFinite(v)) { pen = false; continue; }
          const x = left + (i / (n - 1)) * w;
          const y = y0 - Math.max(-1, Math.min(1, (v - mean) / ROW_UV)) * half;
          if (pen) ctx.lineTo(x, y);
          else { ctx.moveTo(x, y); pen = true; }
        }
        ctx.stroke();
      });
    };
    draw();
    // Redraw when samples arrive (at most once per display frame), never on a timer of our own.
    const off = scope.subscribe(() => {
      if (!raf) raf = requestAnimationFrame(draw);
    });
    return () => {
      off();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [controller]);

  return <canvas ref={ref} className="ob-traces" role="img" aria-label="Live raw signal from each of the four sensors" data-testid="raw-traces" data-info="traces" />;
}
