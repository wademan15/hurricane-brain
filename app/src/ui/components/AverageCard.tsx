/**
 * The whole session averaged into one spectrum (results/average.ts): the rhythms that lasted, over
 * the background, with the same person's earlier sessions as a faint line behind. Gold and violet
 * ticks mark the golden and octave steps from the alpha peak, each read beside chance.
 */
import { AVERAGE_PARAMS, type AverageAlignment, type SessionAverage } from '../../results';
import { signalVar } from '../../viz/signals';
import { fmtDuration } from '../measured';
import { PORTRAIT_BANDS } from '../session/portrait';
import { Card } from './kit';

const W = 600;
const H = 170;
const PHI = (1 + Math.sqrt(5)) / 2;
/** Display only: least height of the scale, room above the top, how close two labels may stand, and how many. */
const VIEW = { minTopDb: 6, headDb: 1.5, floorDb: -1.5, labelGap: 0.09, labels: 6 } as const;

const { loHz, hiHz } = AVERAGE_PARAMS;
/** Position of a frequency, 0 to 1, equal distance per octave. */
const pos = (hz: number) => Math.max(0, Math.min(1, Math.log2(hz / loHz) / Math.log2(hiHz / loHz)));

/** The golden or octave steps from alpha that fall on the picture. */
export function ladder(alpha: number, ratio: number): number[] {
  const out: number[] = [];
  for (let k = -5; k <= 5; k++) {
    const hz = alpha * ratio ** k;
    if (k !== 0 && hz >= loHz && hz <= hiHz) out.push(hz);
  }
  return out;
}

const bandOf = (hz: number) => (PORTRAIT_BANDS.find((b) => hz >= b.lo && hz < b.hi) ?? PORTRAIT_BANDS[PORTRAIT_BANDS.length - 1]).band;

/** What the average says, in at most two plain sentences. */
export function averageNotes(a: SessionAverage, before: { sessions: number; alphaHz: number | null } | null): string[] {
  const out: string[] = [];
  const top = a.peaks.filter((p) => !p.electrical).sort((x, y) => y.db - x.db)[0];
  if (!top) return ['No single rhythm stood clear of the background across the whole session.'];
  out.push(`Your strongest lasting rhythm was ${top.hz.toFixed(1)} Hz, in ${bandOf(top.hz)}.`);
  if (a.alphaHz !== null && before?.alphaHz != null) {
    const n = before.sessions === 1 ? 'your earlier session' : `your ${before.sessions} earlier sessions`;
    out.push(`Your alpha peak was ${a.alphaHz.toFixed(1)} Hz, and ${before.alphaHz.toFixed(1)} Hz across ${n}.`);
  }
  return out;
}

function Score({ name, cls, s, of }: { name: string; cls: string; s: AverageAlignment; of: number }) {
  return (
    <div className={cls}>
      <dt>{name}</dt>
      <dd>{s.hits} of {of} <small>chance {s.chance.toFixed(1)}</small></dd>
    </div>
  );
}

export function AverageCard({ average: a, before = null }: { average: SessionAverage; before?: { sessions: number; db: number[]; alphaHz: number | null } | null }) {
  const peakTop = Math.max(...a.db, ...(before?.db ?? []));
  const top = Math.max(VIEW.minTopDb, peakTop) + VIEW.headDb;
  const y = (db: number) => H * (1 - (Math.max(VIEW.floorDb, db) - VIEW.floorDb) / (top - VIEW.floorDb));
  const hzAt = (i: number) => a.f0 + i * a.df;
  const curve = (db: readonly number[], from = 0, to = db.length - 1) => {
    let d = '';
    for (let i = from; i <= to; i++) d += `${i === from ? 'M' : 'L'}${(pos(hzAt(i)) * W).toFixed(1)},${y(db[i]).toFixed(1)}`;
    return d;
  };
  const base = y(0);
  const labels: SessionAverage['peaks'] = [];
  for (const p of [...a.peaks].sort((x, z) => z.db - x.db)) {
    if (labels.length < VIEW.labels && labels.every((q) => Math.abs(pos(q.hz) - pos(p.hz)) >= VIEW.labelGap)) labels.push(p);
  }
  const others = a.peaks.filter((p) => !p.electrical).length - 1;
  const notes = averageNotes(a, before);
  return (
    <Card>
      <h2 data-info="Every clear stretch of the session averaged into one curve. Slow rhythms are on the left, fast ones on the right, and height is how far each stood above your background. A number marks a rhythm that lasted. A hill without one came and went. The faint line is your earlier sessions.">Your whole session, averaged</h2>
      <figure className="average" data-testid="session-average">
        <div className="average-pic">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={a.peaks.length ? `Average spectrum with lasting rhythms at ${a.peaks.map((p) => `${p.hz.toFixed(1)} Hz`).join(', ')}` : 'Average spectrum with no lasting rhythm'}>
            <line className="av-base" x1={0} x2={W} y1={base} y2={base} />
            {before ? <path className="av-before" d={curve(before.db)} /> : null}
            {PORTRAIT_BANDS.map(({ band, lo, hi }) => {
              const from = Math.max(0, Math.round((lo - a.f0) / a.df));
              const to = Math.min(a.db.length - 1, Math.round((hi - a.f0) / a.df));
              if (to <= from) return null;
              const d = curve(a.db, from, to);
              return (
                <g key={band} style={{ color: signalVar(band) }}>
                  <path className="av-fill" d={`${d}L${(pos(hzAt(to)) * W).toFixed(1)},${base.toFixed(1)}L${(pos(hzAt(from)) * W).toFixed(1)},${base.toFixed(1)}Z`} />
                  <path className="av-line" d={d} />
                </g>
              );
            })}
          </svg>
          {labels.map((p) => (
            <span key={p.hz} className={`av-peak${p.electrical ? ' elec' : ''}`} style={{ left: `${pos(p.hz) * 100}%`, bottom: `${(1 - y(p.db) / H) * 100}%` }}>{p.electrical ? 'electrical' : p.hz.toFixed(1)}</span>
          ))}
        </div>
        {a.alphaHz !== null ? (
          <div className="av-steps" aria-hidden="true">
            {([['phi', PHI], ['oct', 2]] as const).map(([k, ratio]) => (
              <div key={k} className={k}>
                {ladder(a.alphaHz as number, ratio).map((hz) => <i key={hz} style={{ left: `${pos(hz) * 100}%` }} />)}
              </div>
            ))}
          </div>
        ) : null}
        <div className="av-axis" aria-hidden="true">{PORTRAIT_BANDS.map((b) => <span key={b.band} style={{ left: `${((pos(b.lo) + pos(b.hi)) / 2) * 100}%` }}>{b.band[0].toUpperCase() + b.band.slice(1)}</span>)}</div>
      </figure>
      <ul className="portrait-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul>
      {a.phi && a.octave ? (
        <dl className="av-scores" data-info="Gold and violet marks under the picture are the golden and octave steps from your alpha peak. The counts are how many of your other lasting rhythms sit on them. Chance is how many the same number of randomly placed rhythms would, counted the same way.">
          <Score name="On golden steps" cls="phi" s={a.phi} of={others} />
          <Score name="On octave steps" cls="oct" s={a.octave} of={others} />
        </dl>
      ) : null}
      <p className="small dim">From about {fmtDuration(a.seconds)} of clear signal.</p>
    </Card>
  );
}
