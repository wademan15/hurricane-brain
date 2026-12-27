/**
 * Results of one session (app/src/results): mind zones, recoveries and rewards, heart rate with
 * the person's historical high and low, stillness, breath harmony bands, alignment, and the
 * "how refreshed" reflection. Pure layout over a SessionResults record. Every part that was not
 * measured says so; nothing is shown as zero in its place.
 */
import { TRAIN_STATE_BY_KEY } from '../train/states';
import type { SoundStateKey } from '../../audio/settings';
import type { KeyRow } from '../../storage';
import { AlignmentChart, hasAlignmentRows } from './AlignmentChart';
import { useState, type ReactNode } from 'react';
import type { SessionResults } from '../../results';
import { MIND_COPY, MIND_ZONE_WORDS, RESULTS_COPY } from '../copy';
import { fmtDuration } from '../measured';
import { calibrationLines } from './MindStatus';
import { Badge, Button, Card, FoldCard } from './kit';
import { SessionPortrait } from './SessionPortrait';
import { hasPortrait, portraitNotes } from '../session/portrait';
import { DepthResultsCard } from './DepthResultsCard';
import { AverageCard } from './AverageCard';

const pctText = (v: number | null | undefined) => (v === null || v === undefined ? RESULTS_COPY.notMeasured : `${Math.round(v)}%`);
const bpm = (v: number | null | undefined) => (v === null || v === undefined ? 'not measured' : `${Math.round(v)} bpm`);

const TIMELINE_FILL: Record<string, string> = { k: 'var(--surface-3)', c: 'var(--sig-alpha)', n: 'color-mix(in srgb, var(--text) 32%, transparent)', a: 'var(--sig-beta)', '-': 'var(--faint)' };
const TIMELINE_WORD: Record<string, string> = { k: 'calibrating', c: 'calm', n: 'neutral', a: 'active', '-': 'not measured' };

/** Runs of the same character, for drawing the timeline. */
export function timelineRuns(tl: string): { ch: string; start: number; len: number }[] {
  const out: { ch: string; start: number; len: number }[] = [];
  for (let i = 0; i < tl.length; i++) {
    const last = out[out.length - 1];
    if (last && last.ch === tl[i]) last.len++;
    else out.push({ ch: tl[i], start: i, len: 1 });
  }
  return out;
}

export function MindTimeline({ timeline, rewardTimes = [] }: { timeline: string; rewardTimes?: number[] }) {
  if (!timeline.length) return null;
  const runs = timelineRuns(timeline);
  const n = timeline.length;
  const label = runs.map((r) => `${TIMELINE_WORD[r.ch] ?? r.ch} ${fmtDuration(r.len)}`).join(', ');
  return (
    <div>
      <svg viewBox={`0 0 ${n} 12`} preserveAspectRatio="none" width="100%" height="28" role="img" aria-label={`Timeline: ${label}`} data-testid="mind-timeline">
        {runs.map((r) => <rect key={r.start} x={r.start} y={2} width={r.len} height={8} fill={TIMELINE_FILL[r.ch] ?? 'var(--faint)'} />)}
        {rewardTimes.map((t) => <rect key={`r${t}`} x={Math.max(0, t - 0.5)} y={0} width={Math.max(0.6, n / 300)} height={12} fill="var(--text)" opacity={0.6} />)}
      </svg>
      <div className="small dim row" style={{ gap: 12 }}>
        {(['k', 'c', 'n', 'a', '-'] as const).filter((c) => timeline.includes(c)).map((c) => (
          <span key={c}><svg width="10" height="10" aria-hidden="true"><rect width="10" height="10" fill={TIMELINE_FILL[c]} /></svg> {TIMELINE_WORD[c]}</span>
        ))}
        {rewardTimes.length ? <span>| reward</span> : null}
      </div>
    </div>
  );
}

function ZoneBar({ label, pct }: { label: string; pct: number | null }) {
  return (
    <div style={{ marginBottom: 6 }}>
      <div className="row split small"><span>{label}</span><span>{pctText(pct)}</span></div>
      <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct === null ? undefined : Math.round(pct)}>
        <i style={{ width: `${pct ?? 0}%` }} />
      </div>
    </div>
  );
}

export function ReflectionSlider({ initial, onSave }: { initial: number | null; onSave: (v: number | null) => void }) {
  const [v, setV] = useState<number>(initial ?? 50);
  const [touched, setTouched] = useState(initial !== null);
  return (
    <div data-testid="reflection">
      <label htmlFor="refreshed-slider" style={{ display: 'block', marginBottom: 6 }}>{RESULTS_COPY.refreshedQ}</label>
      <input id="refreshed-slider" type="range" min={0} max={100} step={1} value={v} aria-valuetext={touched ? `${v < 34 ? RESULTS_COPY.refreshedLo : v > 66 ? RESULTS_COPY.refreshedHi : RESULTS_COPY.refreshedMid}, ${v} of 100` : 'not answered'} onChange={(e) => { setV(Number(e.target.value)); setTouched(true); }} />
      <div className="row split small dim"><span>{RESULTS_COPY.refreshedLo}</span><span>{RESULTS_COPY.refreshedMid}</span><span>{RESULTS_COPY.refreshedHi}</span></div>
      <div className="row">
        <Button size="small" variant="primary" disabled={!touched} onClick={() => onSave(v)}>Save</Button>
        {initial !== null ? <Button size="small" variant="ghost" onClick={() => { setTouched(false); onSave(null); }}>Clear</Button> : null}
      </div>
    </div>
  );
}

/** Which section a session type leads with. */
const LEAD: Partial<Record<SessionResults['sessionType'], 'mind' | 'heart' | 'body' | 'breath' | 'focus'>> = { mind: 'mind', heart: 'heart', body: 'body', breath: 'breath', focus: 'focus', sleep: 'body' };

function mean(rows: KeyRow[] | null, col: string): number | null {
  if (!rows) return null;
  let sum = 0;
  let n = 0;
  for (const r of rows) { const v = r.cells[col]?.v; if (v != null && Number.isFinite(v)) { sum += v; n++; } }
  return n ? sum / n : null;
}
function chanceOf(rows: KeyRow[] | null, col: 'phi_chance_a' | 'oct_chance_a'): ReactNode {
  const a = mean(rows, col);
  return a === null ? null : <small className="gem-ch">chance {a.toFixed(2)}</small>;
}

const RARE = new Set(['phi', 'octave', 'both']);
/** An alignment session that held nothing: how near it came, when a chain began, and that this is the usual result. */
function rareLine(state: string, a: SessionResults['alignment']): string {
  const steps = state === 'octave' ? a?.maxOctaveSteps ?? 0 : a?.maxPhiSteps ?? 0;
  const near = steps > 0 ? `The longest chain linked ${steps + 1} rhythms. ` : '';
  return `${near}Alignment is rare, and most sessions end here.`;
}

/** A training session's headline: how long the trained state held, and the longest unbroken stretch. */
function TargetHero({ t, alignment }: { t: NonNullable<SessionResults['target']>; alignment: SessionResults['alignment'] }) {
  const name = TRAIN_STATE_BY_KEY[t.state as SoundStateKey]?.name ?? t.state;
  return (
    <div className="target-hero" data-testid="target-result" data-info={`Time ${name.toLowerCase()} was measured as held: the same time its sound played. Longest is the longest unbroken stretch.`}>
      {t.measuredS > 0 ? (
        <>
          <strong className="target-held">{fmtDuration(t.heldS)}</strong>
          <span className="target-sub">
            {name} held · longest {fmtDuration(t.longestS)}
            {t.previousBestLongestS != null && t.previousBestLongestS > 0 ? ` · prior best ${fmtDuration(t.previousBestLongestS)}` : ''}
          </span>
          {t.heldS === 0 && RARE.has(t.state) ? <span className="target-sub">{rareLine(t.state, alignment)}</span> : null}
          {t.newLongestBest ? <Badge tone="ok">New personal best unbroken hold</Badge> : null}
        </>
      ) : (
        <span className="target-sub">Not measured in this session. It needs a clear signal, and up to a minute to find your starting level.</span>
      )}
    </div>
  );
}

export function SessionResultsView({ results: r, onReflect, rows = null }: { results: SessionResults; onReflect?: (v: number | null) => void; rows?: KeyRow[] | null }) {
  const m = r.mind;
  const cal = m?.calibration ?? null;
  const lead = LEAD[r.sessionType] ?? 'mind';
  const trained = r.target ? TRAIN_STATE_BY_KEY[r.target.state as SoundStateKey] : undefined;
  const notes = rows ? portraitNotes(rows, trained?.name ?? null) : [];
  const open = (k: string) => k === LEAD[r.sessionType];
  const order = (['mind', 'heart', 'body', 'breath', 'focus'] as const).slice().sort((a, b) => (a === lead ? -1 : b === lead ? 1 : 0));
  const sections: Record<(typeof order)[number], ReactNode> = {
    // A section shows only when something in it was measured; the rest stays off the screen.
    mind: m && m.measuredS > 0 ? <MindCard key="mind" r={r} cal={cal} open={open('mind')} /> : null,
    heart: r.heart ? <HeartCard key="heart" r={r} open={open('heart')} /> : null,
    body: r.body ? <BodyCard key="body" r={r} open={open('body')} /> : null,
    breath: r.breath ? <BreathCard key="breath" r={r} open={open('breath')} /> : null,
    focus: r.focus ? <FocusCard key="focus" r={r} open={open('focus')} /> : null,
  };
  return (
    <div className="stack" data-testid="session-results" data-lead={lead}>
      <section className="reward-hero" aria-labelledby="reward-title">
        {r.completed ? <span className="eyebrow gold">Session complete</span> : null}
        <h2 id="reward-title" className="sr-only">{RESULTS_COPY.title}</h2>
        {r.target ? <TargetHero t={r.target} alignment={r.alignment} /> : null}
        {hasPortrait(rows) ? <SessionPortrait rows={rows} tint={trained?.tint} /> : null}
        {notes.length ? <ul className="portrait-notes" data-testid="portrait-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul> : null}
        <dl className="reward-gems">
          {r.alignment ? (
            <>
              <div className="gem phi" data-info="Time golden ratio alignment held above the chance level. Under it, the average closeness random peaks reached, measured the same way as yours."><dt>Golden ratio</dt><dd>{fmtDuration(r.alignment.phiS)}{chanceOf(rows, 'phi_chance_a')}</dd></div>
              <div className="gem oct" data-info="Time octave alignment held above the chance level. Under it, the average closeness random peaks reached, measured the same way as yours."><dt>Octave</dt><dd>{fmtDuration(r.alignment.octaveS)}{chanceOf(rows, 'oct_chance_a')}</dd></div>
              {r.alignment.bothS > 0 ? <div className="gem both" data-info="Time with both alignments at once."><dt>Both</dt><dd>{fmtDuration(r.alignment.bothS)}</dd></div> : null}
            </>
          ) : null}
          <div className="gem" data-info="How long the session ran."><dt>Length</dt><dd>{fmtDuration(r.durationS)}</dd></div>
        </dl>
      </section>
      {r.average ? <AverageCard average={r.average} before={r.averageBefore} /> : null}
      {order.map((k) => sections[k])}
      {r.depth ? <DepthResultsCard d={r.depth} /> : null}
      {r.spo2 ? (
        <FoldCard title={RESULTS_COPY.oxygen} sub={r.spo2.meanPct !== null ? `Average ${pctText(r.spo2.meanPct)}` : undefined}>
          <dl className="kv">
            <dt>Range</dt><dd>{r.spo2.minPct !== null && r.spo2.maxPct !== null ? `${Math.round(r.spo2.minPct)} to ${Math.round(r.spo2.maxPct)}%` : RESULTS_COPY.notMeasured}</dd>
            <dt>Average</dt><dd>{pctText(r.spo2.meanPct)}</dd>
            <dt>Read for</dt><dd>{fmtDuration(r.spo2.measuredS)}</dd>
          </dl>
        </FoldCard>
      ) : null}
      {hasAlignmentRows(rows) || (r.alignment && r.alignment.events > 0) ? (
        <FoldCard title="Alignment against chance" sub={r.alignment ? `Golden ratio ${fmtDuration(r.alignment.phiS)}, octave ${fmtDuration(r.alignment.octaveS)}` : undefined}>
          {hasAlignmentRows(rows) ? <AlignmentChart rows={rows} /> : null}
          {r.alignment && r.alignment.events > 0 ? (
            <dl className="kv">
              <dt>Golden ratio state</dt><dd>{fmtDuration(r.alignment.phiS)}, longest chain {r.alignment.maxPhiSteps + (r.alignment.maxPhiSteps ? 1 : 0)} peaks</dd>
              <dt>Octave state</dt><dd>{fmtDuration(r.alignment.octaveS)}, longest chain {r.alignment.maxOctaveSteps + (r.alignment.maxOctaveSteps ? 1 : 0)} peaks</dd>
              <dt>Both at once</dt><dd>{fmtDuration(r.alignment.bothS)}</dd>
            </dl>
          ) : null}
        </FoldCard>
      ) : null}
      {onReflect ? (
        <Card><ReflectionSlider initial={r.reflection?.feeling ?? null} onSave={onReflect} /></Card>
      ) : r.reflection?.label ? (
        <Card><p className="dim">You felt {r.reflection.label} afterwards ({r.reflection.feeling} of 100).</p></Card>
      ) : null}
    </div>
  );
}

function MindCard({ r, cal, open }: { r: SessionResults; open: boolean; cal: NonNullable<SessionResults['mind']>['calibration'] }) {
  const m = r.mind;
  return (
      <FoldCard title={MIND_COPY.heading} sub={m && m.measuredS > 0 ? `Calm ${pctText(m.pctCalm)}, active ${pctText(m.pctActive)}, read for ${fmtDuration(m.measuredS)}` : undefined} defaultOpen={open} info={MIND_COPY.what}>
        {m && m.measuredS > 0 ? (
          <>
            <ZoneBar label={MIND_ZONE_WORDS.calm} pct={m.pctCalm} />
            <ZoneBar label={MIND_ZONE_WORDS.neutral} pct={m.pctNeutral} />
            <ZoneBar label={MIND_ZONE_WORDS.active} pct={m.pctActive} />
            <MindTimeline timeline={m.timeline} rewardTimes={m.rewardTimes} />
            <dl className="kv">
              <dt>{MIND_COPY.recoveries}</dt><dd>{m.recoveries}</dd>
              <dt>{MIND_COPY.rewards}</dt><dd>{m.rewards}</dd>
              <dt>Longest calm stretch</dt><dd>{fmtDuration(m.longestCalmS)}</dd>
              <dt>Measured</dt><dd>{fmtDuration(m.measuredS)}{m.unmeasuredS ? `, not measured ${fmtDuration(m.unmeasuredS)}` : ''}{m.calibratingS ? `, calibrating ${fmtDuration(m.calibratingS)}` : ''}</dd>
            </dl>
          </>
        ) : (
          <p className="dim">Calm, neutral and active were {RESULTS_COPY.notMeasured}.</p>
        )}
        {cal ? <p className="small">{calibrationLines({ result: cal }).join(' ')}</p> : null}
      </FoldCard>
  );
}

function HeartCard({ r, open }: { r: SessionResults; open: boolean }) {
  const z = r.heart?.zones ?? null;
  return (
      <FoldCard title="Heart" sub={r.heart ? `Average ${bpm(r.heart.avgBpm)}` : undefined} defaultOpen={open} info={RESULTS_COPY.heartWhat}>
        {r.heart ? (
          <dl className="kv">
            <dt>Average</dt><dd>{bpm(r.heart.avgBpm)}</dd>
            <dt>High</dt><dd>{bpm(r.heart.highBpm)}{r.heart.newHigh ? ' (your highest so far)' : ''}</dd>
            <dt>Low</dt><dd>{bpm(r.heart.lowBpm)}{r.heart.newLow ? ' (your lowest so far)' : ''}</dd>
            <dt>Your earlier high and low</dt>
            <dd>{r.heart.history && r.heart.history.sessions > 0 ? `${bpm(r.heart.history.highBpm)} and ${bpm(r.heart.history.lowBpm)}, over ${r.heart.history.sessions} sessions` : 'this is the first session with heart rate'}</dd>
            {z ? (
              <>
                <dt>Below your calibration level</dt><dd>{pctText(z.pctLow)}</dd>
                <dt>New lows and low-rate rewards</dt><dd>{z.newLows + z.rewards}</dd>
                <dt>Back down from high</dt><dd>{z.recoveries}</dd>
              </>
            ) : null}
          </dl>
        ) : <p className="dim">Heart rate was {RESULTS_COPY.notMeasured}.</p>}
      </FoldCard>
  );
}

function BodyCard({ r, open }: { r: SessionResults; open: boolean }) {
  const z = r.body?.zones ?? null;
  return (
      <FoldCard title="Body" sub={r.body ? `Still ${pctText(r.body.pctStill)}` : undefined} defaultOpen={open} info={RESULTS_COPY.stillWhat}>
        {r.body ? (
          <dl className="kv">
            <dt>Still</dt><dd>{pctText(r.body.pctStill)}</dd>
            <dt>Back to still</dt><dd>{r.body.recoveries}</dd>
            {z ? (
              <>
                <dt>Relaxed</dt><dd>{pctText(z.pctRelaxed)}</dd>
                <dt>Stillness rewards</dt><dd>{z.rewards}</dd>
              </>
            ) : null}
          </dl>
        ) : <p className="dim">Stillness was {RESULTS_COPY.notMeasured}.</p>}
      </FoldCard>
  );
}

function BreathCard({ r, open }: { r: SessionResults; open: boolean }) {
  return (
        <FoldCard title="Breath harmony" sub={r.breath?.mean != null ? `Average ${Math.round(r.breath.mean * 100)}%` : undefined} defaultOpen={open} info={RESULTS_COPY.harmonyWhat}>
          {r.breath ? (
            <>
              <ZoneBar label="High (90% and up)" pct={r.breath.pctHigh} />
              <ZoneBar label="Medium (50 to 90%)" pct={r.breath.pctMedium} />
              <ZoneBar label="Low (under 50%)" pct={r.breath.pctLow} />
              <dl className="kv"><dt>Average harmony</dt><dd>{r.breath.mean !== null ? `${Math.round(r.breath.mean * 100)}%` : RESULTS_COPY.notMeasured}</dd></dl>
            </>
          ) : <p className="dim">Breath harmony was {RESULTS_COPY.notMeasured}.</p>}
        </FoldCard>
  );
}

function FocusCard({ r, open }: { r: SessionResults; open: boolean }) {
  const f = r.focus ?? null;
  return (
        <FoldCard title={RESULTS_COPY.focus} sub={r.focus?.score != null ? `${Math.round(r.focus.score)} of 100` : undefined} defaultOpen={open}>
          {f ? (
            <dl className="kv">
              <dt>Score</dt><dd>{f.score !== null ? `${Math.round(f.score)} of 100` : RESULTS_COPY.notMeasured}</dd>
              <dt>Peak</dt><dd>{f.peakLevel !== null ? `${Math.round(f.peakLevel)}` : RESULTS_COPY.notMeasured}</dd>
              <dt>Boosts</dt><dd>{f.boosts}</dd>
              <dt>Recoveries</dt><dd>{f.recoveries}</dd>
            </dl>
          ) : <p className="dim">Focus was {RESULTS_COPY.notMeasured}.</p>}
          <p className="small dim">{RESULTS_COPY.focusWhat}</p>
        </FoldCard>
  );
}
