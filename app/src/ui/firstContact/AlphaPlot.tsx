/**
 * Alpha over time for the Eyes step: the engine's 8-12 Hz power above the fitted background, one
 * point per slow frame, on the frame clock. The open and closed phases are shaded where they
 * actually began. A frame with no measured alpha is a gap in the line, never a zero.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { EyesPhase } from './judges';

export interface AlphaPoint {
  t: number;
  v: number | null;
}
export interface PhaseMark {
  phase: EyesPhase;
  /** Frame time the phase began. */
  t0: number;
}

const PHASE_WORD: Record<EyesPhase, string> = { open: 'open', closed: 'closed', reopen: 'open' };
const PAD = { l: 36, r: 8, t: 22, b: 24 };

function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Nice tick step for a span, from 1, 2, 5 x 10^k, aiming at about three ticks. */
function tickStep(span: number): number {
  const raw = span / 3;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : 5) * p;
}

/**
 * `from`..`to`: the frame-time window drawn. `phases`: when each phase began (the last runs to
 * `end`, or to the newest point). `rolling`: the window follows the newest frame, and the time
 * axis counts back from now; otherwise it counts up from `from`. `height`: px.
 */
export function AlphaPlot({ points, phases, from, to, end, rolling = false, height = 200 }: { points: AlphaPoint[]; phases: PhaseMark[]; from: number; to: number; end: number | null; rolling?: boolean; height?: number }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const vs = points.filter((p) => p.t >= from && p.t <= to && p.v !== null).map((p) => p.v as number);
  // The vertical range always holds 0 dB (the background) and widens with the data.
  let lo = Math.min(0, ...vs);
  let hi = Math.max(6, ...vs);
  const step = tickStep(hi - lo);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const iw = Math.max(1, w - PAD.l - PAD.r);
  const ih = height - PAD.t - PAD.b;
  const x = (t: number) => PAD.l + ((t - from) / Math.max(1e-9, to - from)) * iw;
  const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * ih;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
  // The line, broken where a frame had no measured alpha.
  const segs: string[] = [];
  let cur = '';
  for (const p of points) {
    if (p.t < from || p.t > to) continue;
    if (p.v === null) {
      if (cur) segs.push(cur);
      cur = '';
      continue;
    }
    cur += `${cur ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
  }
  if (cur) segs.push(cur);
  const last = [...points].reverse().find((p) => p.t >= from && p.t <= to);
  const timeTicks: { t: number; label: string; anchor: 'start' | 'middle' | 'end' }[] = rolling
    ? [60, 30, 0].filter((s) => to - s >= from).map((s) => ({ t: to - s, label: s ? `−${s} s` : 'now', anchor: s ? 'middle' : 'end' }))
    : [0, 30, 60].filter((s) => from + s <= to).map((s) => ({ t: from + s, label: `${s} s`, anchor: s ? 'middle' : 'start' }));
  return (
    <div ref={ref} className="fc-alpha-plot" style={{ height }}>
      {w > 0 ? (
        <svg width={w} height={height} role="img" aria-label="Alpha power above background over time, with the eyes open and eyes closed phases shaded">
          {phases.map((ph, i) => {
            const a = Math.max(from, ph.t0);
            const b = Math.min(to, phases[i + 1]?.t0 ?? end ?? last?.t ?? to);
            if (b <= a) return null;
            return (
              <g key={`${ph.phase}-${ph.t0}`} className={`fc-ph fc-ph-${ph.phase}`}>
                <rect x={x(a)} y={PAD.t} width={x(b) - x(a)} height={ih} rx={4} />
                <text x={(x(a) + x(b)) / 2} y={PAD.t - 7} textAnchor="middle">{PHASE_WORD[ph.phase]}</text>
              </g>
            );
          })}
          {ticks.map((v) => (
            <g key={v} className="fc-tick">
              <line x1={PAD.l} x2={PAD.l + iw} y1={y(v)} y2={y(v)} className={v === 0 ? 'zero' : undefined} />
              <text x={PAD.l - 6} y={y(v) + 4} textAnchor="end">{v}</text>
            </g>
          ))}
          <text className="fc-axis-unit" x={PAD.l - 6} y={PAD.t - 7} textAnchor="end">dB</text>
          {timeTicks.map((k) => (
            <text key={k.label} className="fc-tick-t" x={x(k.t)} y={height - 6} textAnchor={k.anchor}>{k.label}</text>
          ))}
          {segs.map((d, i) => <path key={i} className="fc-alpha-line" d={d} />)}
          {last && last.v !== null ? <circle className="fc-alpha-dot" cx={x(last.t)} cy={y(last.v)} r={4} /> : null}
        </svg>
      ) : null}
    </div>
  );
}
