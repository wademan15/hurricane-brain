/** Progress at a glance: the person's own alpha across sessions, against where they started. */
import { useMemo } from 'react';
import { alphaTrend, dayOf, type AlphaTrend } from '../../progress';
import type { RecordingMeta, StoredSession } from '../../storage';
import type { SessionResults } from '../../results';
import { Button, Card } from './kit';

const W = 320, H = 130, L = 10, R = 10, T = 12, B = 14;

/** A session on the simulator is practice with the app, not a measurement of the person. */
const simulated = (s: StoredSession, headsets: Map<string, string | null>) => s.simulated === true || /simulator/i.test(headsets.get(s.recordingId ?? '') ?? '');

const shortDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

const WORDS: Record<Exclude<AlphaTrend['verdict'], 'need_more'>, string> = {
  higher: 'Your alpha is higher than when you started.',
  same: 'Your alpha is about where you started.',
  lower: 'Your alpha is lower than when you started.',
};

function Chart({ t }: { t: AlphaTrend }) {
  const all = t.points.flatMap((p) => [p.db, p.line ?? p.db]).concat(t.start ?? []);
  const lo = Math.min(...all), hi = Math.max(...all), pad = Math.max(1, (hi - lo) * 0.12);
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo + pad) / (hi - lo + 2 * pad));
  const x = (i: number) => (t.points.length === 1 ? W / 2 : L + ((W - L - R) * i) / (t.points.length - 1));
  const line = t.points.map((p, i) => (p.line === null ? null : `${x(i).toFixed(1)},${y(p.line).toFixed(1)}`)).filter(Boolean);
  const last = t.points[t.points.length - 1]!;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxWidth: 640 }} role="img" aria-label={`Alpha in ${t.points.length} sessions, ${shortDay(t.points[0]!.day)} to ${shortDay(last.day)}.`}>
      {t.start !== null ? (
        <>
          <path d={`M${L},${y(t.start)}H${W - R}`} stroke="var(--dim)" strokeWidth={1} strokeDasharray="3 4" />
          <text x={W - R} y={y(t.start) + 11} fontSize={9} fill="var(--dim)" textAnchor="end">where you started</text>
        </>
      ) : null}
      {line.length > 1 ? <path d={`M${line.join('L')}`} fill="none" stroke="var(--sig-alpha)" strokeWidth={2.6} strokeLinejoin="round" strokeLinecap="round" /> : null}
      {t.points.map((p, i) => <circle key={p.id} cx={x(i)} cy={y(p.db)} r={2.8} fill="var(--sig-alpha)" opacity={line.length > 1 ? 0.45 : 1} />)}
    </svg>
  );
}

export function AlphaTrendCard({ sessions, results, recordings, navigate }: { sessions: StoredSession[]; results: SessionResults[]; recordings: RecordingMeta[]; navigate: (to: string) => void }) {
  const { t, left } = useMemo(() => {
    const headsets = new Map(recordings.map((r) => [r.id, r.headset]));
    const asleep = new Set(results.filter((r) => r.sessionType === 'sleep').map((r) => r.sessionId));
    // A Reinforce beat can lift alpha by itself, so those sessions never enter a baseline (spec 16).
    const own = sessions.filter((s) => !s.reinforced && !asleep.has(s.id));
    const real = own.filter((s) => !simulated(s, headsets));
    return { t: alphaTrend(real, dayOf), left: own.length - real.length };
  }, [sessions, results, recordings]);
  const n = t.points.length;
  return (
    <Card className="alpha-trend">
      <h2 className="h-sm" data-info="Each dot is one session: how far alpha, the 8 to 13 Hz rhythm, stood above the background in the middle of its measured seconds. The line follows three sessions at a time. The dashed line is your first three sessions. Alpha is far stronger with eyes closed, so compare sessions done the same way.">Your alpha over time</h2>
      {t.verdict === 'need_more' ? (
        <>
          <p>{n === 0 ? 'Your line starts with your first session.' : `${n} session${n === 1 ? '' : 's'} so far. ${t.need} more to see which way you are going.`}</p>
          {n ? <Chart t={t} /> : null}
          <div className="row split">
            <span className="small dim">{`Sessions with a minute or more of clear signal count.${left ? ' Simulator sessions do not.' : ''}`}</span>
            <Button size="small" variant="primary" onClick={() => navigate('train')}>Train</Button>
          </div>
        </>
      ) : (
        <>
          <p className="alpha-trend-word" data-testid="alpha-verdict">{WORDS[t.verdict]}</p>
          <Chart t={t} />
          <div className="row split small dim"><span>{shortDay(t.points[0]!.day)}</span><span>{n} sessions</span><span>{shortDay(t.points[n - 1]!.day)}</span></div>
        </>
      )}
    </Card>
  );
}
