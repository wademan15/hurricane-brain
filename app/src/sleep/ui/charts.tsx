/**
 * Night charts: hypnogram, heart rate trend and position strip. Drawn from the stored night only;
 * an epoch that was not staged leaves a gap, nothing is interpolated.
 */
import type { NightResults, PositionLabel, SleepStage, StagedEpoch } from '../types';
import { POSITION_LABEL, STAGE_LABEL } from './labels';

const ROWS: SleepStage[] = ['wake', 'rem', 'light', 'deep'];

const clock = (startedAt: string, t: number, tStart: number) => {
  const d = new Date(new Date(startedAt).getTime() + (t - tStart) * 1000);
  return Number.isNaN(d.getTime()) ? `${Math.round((t - tStart) / 60)} min` : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
};

export function Hypnogram({ staged, startedAt, tStart }: { staged: StagedEpoch[]; startedAt: string; tStart: number }) {
  if (!staged.length) return <p className="dim">No epochs were recorded.</p>;
  const W = 640, H = 170, L = 56, R = 8, T = 8, rowH = 30;
  const t0 = staged[0].t0, t1 = staged[staged.length - 1].t1;
  const x = (t: number) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - R);
  const y = (s: SleepStage) => T + ROWS.indexOf(s) * rowH + rowH / 2;
  const segs: string[] = [];
  let cur = '';
  let prevY: number | null = null;
  for (const e of staged) {
    if (!e.stage) {
      if (cur) segs.push(cur);
      cur = '';
      prevY = null;
      continue;
    }
    const yy = y(e.stage);
    if (!cur) cur = `M${x(e.t0).toFixed(1)} ${yy}`;
    else if (prevY !== yy) cur += `L${x(e.t0).toFixed(1)} ${yy}`;
    cur += `L${x(e.t1).toFixed(1)} ${yy}`;
    prevY = yy;
  }
  if (cur) segs.push(cur);
  const confY = T + ROWS.length * rowH + 6;
  const ticks: number[] = [];
  for (let t = t0; t <= t1; t += 3600) ticks.push(t);
  const sum = ROWS.map((s) => `${STAGE_LABEL[s]} ${Math.round(staged.filter((e) => e.stage === s).length / 2)} min`).join(', ');
  return (
    <figure style={{ margin: '8px 0' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Hypnogram: ${sum}`}>
        {ROWS.map((s) => (
          <g key={s}>
            <line x1={L} x2={W - R} y1={y(s)} y2={y(s)} stroke="currentColor" strokeOpacity="0.12" />
            <text x={L - 6} y={y(s) + 4} textAnchor="end" fontSize="11" fill="currentColor">{STAGE_LABEL[s]}</text>
          </g>
        ))}
        {segs.map((d, i) => <path key={i} d={d} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" />)}
        {staged.map((e) => (e.stage ? <rect key={e.i} x={x(e.t0)} y={confY} width={Math.max(0.5, x(e.t1) - x(e.t0))} height="6" fill="var(--accent)" fillOpacity={0.15 + 0.85 * e.confidence} /> : null))}
        <text x={L - 6} y={confY + 6} textAnchor="end" fontSize="9" fill="currentColor">confidence</text>
        {ticks.map((t) => (
          <text key={t} x={x(t)} y={H - 4} textAnchor="middle" fontSize="10" fill="currentColor" fillOpacity="0.7">{clock(startedAt, t, tStart)}</text>
        ))}
      </svg>
      <figcaption className="small dim">Gaps are stretches with no usable signal. The strip under the chart is the per-epoch confidence (darker is surer).</figcaption>
    </figure>
  );
}

export function HrTrend({ r }: { r: NightResults }) {
  const pts = r.hrTrend;
  const vals = pts.map((p) => p.bpm).filter((v): v is number => v !== null);
  if (!vals.length) return <p className="small dim">Heart rate: not measured this night (no pulse readings).</p>;
  const W = 640, H = 90;
  const lo = Math.min(...vals) - 2, hi = Math.max(...vals) + 2;
  const t0 = pts[0].t0, t1 = pts[pts.length - 1].t1;
  const x = (t: number) => 4 + ((t - t0) / Math.max(1, t1 - t0)) * (W - 8);
  const y = (v: number) => H - 6 - ((v - lo) / Math.max(1e-9, hi - lo)) * (H - 14);
  const segs: string[] = [];
  let cur = '';
  for (const p of pts) {
    if (p.bpm === null) {
      if (cur) segs.push(cur);
      cur = '';
    } else cur += `${cur ? 'L' : 'M'}${x((p.t0 + p.t1) / 2).toFixed(1)} ${y(p.bpm).toFixed(1)}`;
  }
  if (cur) segs.push(cur);
  const usual = r.hrUsual.bpm;
  return (
    <figure style={{ margin: '8px 0' }}>
      <figcaption className="small"><strong>Heart rate through the night</strong> <span className="dim">(5 minute means, {Math.round(Math.min(...vals))} to {Math.round(Math.max(...vals))} bpm{usual !== null ? `; dashed line: usual ${Math.round(usual)} bpm` : ''})</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="Heart rate through the night" preserveAspectRatio="none">
        {usual !== null && usual > lo && usual < hi ? <line x1="0" x2={W} y1={y(usual)} y2={y(usual)} stroke="currentColor" strokeOpacity="0.3" strokeDasharray="4 4" /> : null}
        {segs.map((d, i) => <path key={i} d={d} fill="none" stroke="var(--accent)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />)}
      </svg>
    </figure>
  );
}

export function PositionStrip({ r }: { r: NightResults }) {
  const runs = r.positions;
  if (!runs.some((p) => p.label)) return <p className="small dim">Head position: not measured this night (the movement sensor gave no position).</p>;
  const t0 = runs[0].t0, t1 = runs[runs.length - 1].t1;
  const share = Object.entries(r.positionShare).map(([k, v]) => `${POSITION_LABEL[k as PositionLabel]} ${Math.round((v as number) * 100)}%`).join(', ');
  return (
    <div>
      <div className="small"><strong>Head position</strong> <span className="dim">{share}</span></div>
      <div style={{ display: 'flex', height: 22, borderRadius: 'var(--radius-sm)', overflow: 'hidden', border: '1px solid var(--border)', marginTop: 4 }} role="img" aria-label={`Head position over the night: ${share}`}>
        {runs.map((p, i) => (
          <div key={i} title={p.label ? POSITION_LABEL[p.label] : 'not measured'} style={{ flex: `${p.t1 - p.t0} 0 0`, background: p.label ? 'var(--surface-3)' : 'transparent', borderRight: '1px solid var(--border)', fontSize: 10, lineHeight: '22px', overflow: 'hidden', whiteSpace: 'nowrap', textAlign: 'center' }}>
            {p.label && (p.t1 - p.t0) / Math.max(1, t1 - t0) > 0.08 ? POSITION_LABEL[p.label] : ''}
          </div>
        ))}
      </div>
    </div>
  );
}
