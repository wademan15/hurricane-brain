/**
 * Live headband fit and contact coaching. Shows each sensor's contact from the engine's own
 * per-channel quality, with plain fixes for every failing channel and every kind of artifact
 * the engine saw, and a clear good-to-go state that needs the signal to stay usable for a
 * number of seconds. Pure layout: the hold logic is in state/fit.ts.
 */
import type { ChannelQuality, SlowFrame } from '../../engine/frames';
import { CHANNEL_HELP, FIT_COPY, FIX_BY_ARTIFACT, FIX_BY_REASON, GENERAL_FIT_TIPS, SMALL_HEAD_TIPS } from '../copy';
import { numberLine, reasonPlain } from '../measured';
import { muscleOk, type FitHold, type PulseView } from '../state/fit';
import { Badge, Card, Num } from './kit';

/** Pulse quality at or above this reads as "readable" on the fit screen (display wording only). */
export const PULSE_READABLE_AT = 0.5;

/** The headband, from above, with the four sensor positions. A diagram, not a measurement. */
export function HeadDiagram({ usable }: { usable: Record<string, boolean | undefined> }) {
  const dot = (name: string, x: number, y: number) => {
    const u = usable[name];
    const fill = u === undefined ? 'var(--diagram-unknown)' : u ? 'var(--diagram-ok)' : 'var(--diagram-bad)';
    return (
      <g key={name}>
        <circle cx={x} cy={y} r="11" fill={fill} />
        <text x={x} y={y + (y < 100 ? -18 : 28)} textAnchor="middle" fontSize="12" fill="currentColor">{name}</text>
      </g>
    );
  };
  return (
    <svg viewBox="0 0 240 200" width="240" role="img" aria-label="Top view of a head. Front sensors AF7 and AF8 are on the forehead, rear sensors TP9 and TP10 are behind the ears." style={{ maxWidth: '100%' }}>
      <ellipse cx="120" cy="100" rx="70" ry="84" fill="none" stroke="currentColor" strokeOpacity="0.5" strokeWidth="2" />
      <path d="M108 14 L120 2 L132 14" fill="none" stroke="currentColor" strokeOpacity="0.5" strokeWidth="2" />
      <ellipse cx="46" cy="104" rx="8" ry="16" fill="none" stroke="currentColor" strokeOpacity="0.5" strokeWidth="2" />
      <ellipse cx="194" cy="104" rx="8" ry="16" fill="none" stroke="currentColor" strokeOpacity="0.5" strokeWidth="2" />
      {dot('AF7', 88, 40)}
      {dot('AF8', 152, 40)}
      {dot('TP9', 58, 128)}
      {dot('TP10', 182, 128)}
    </svg>
  );
}

/** What to do about one channel, from its engine reason and the artifacts seen on it. */
export function fixesFor(q: ChannelQuality, maxEmgDb = Infinity): string[] {
  const out: string[] = [];
  if (!q.usable) {
    out.push(FIX_BY_REASON[q.why] ?? 'Check the fit of the band.');
    const help = CHANNEL_HELP[q.name];
    if (help && (q.why === 'bad_contact' || q.why === 'no_data')) out.push(help.tip);
  }
  if (!muscleOk(q, maxEmgDb)) out.push(FIT_COPY.tense(numberLine(q.emg_db, 'dB'), maxEmgDb));
  for (const a of q.artifacts) if (FIX_BY_ARTIFACT[a] && !out.includes(FIX_BY_ARTIFACT[a])) out.push(FIX_BY_ARTIFACT[a]);
  return out;
}

/** The headset pulse sensor's quality, when a pulse stream exists. */
export function PulseQuality({ pulse }: { pulse: PulseView }) {
  const v = pulse.quality.v;
  const tone = v === null ? 'default' : v >= PULSE_READABLE_AT ? 'ok' : 'warn';
  return (
    <div className="fit-ch" data-testid="pulse-quality">
      <span className={`dot ${tone === 'ok' ? 'ok' : tone === 'warn' ? 'bad' : ''}`} aria-hidden="true" />
      <div style={{ flex: 1 }}>
        <div className="row split">
          <strong>{FIT_COPY.pulseTitle} <span className="dim small">{pulse.source === 'headset_ppg' ? 'forehead, headset' : pulse.source.replace('_', ' ')}</span></strong>
          <Badge tone={tone}>{v === null ? 'not measured' : `quality ${Math.round(v * 100)}%`}</Badge>
        </div>
        <div className="small">{v === null ? `${FIT_COPY.pulseNone} ${reasonPlain(pulse.quality.why)}.` : v >= PULSE_READABLE_AT ? FIT_COPY.pulseGood : FIT_COPY.pulsePoor}</div>
      </div>
    </div>
  );
}

export function FitCoach({
  slow, hold, requiredS, good, smallHead, maxEmgDb = Infinity, pulse = null, required = false, lost = false,
}: { slow: SlowFrame | null; hold: FitHold; requiredS: number; good: boolean; smallHead: boolean; maxEmgDb?: number; pulse?: PulseView | null; required?: boolean; lost?: boolean }) {
  const byName = Object.fromEntries((slow?.quality ?? []).map((q) => [q.name, q.usable]));
  const waiting = !slow || slow.quality.length === 0;
  const progress = good ? 1 : Math.min(1, hold.goodForS / Math.max(1, requiredS));
  return (
    <div className="stack">
      <Card>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <HeadDiagram usable={byName} />
          <div style={{ flex: 1, minWidth: 220 }}>
            <h2 data-testid="fit-state">
              {good ? 'Good to go' : waiting && lost ? 'The signal stopped' : waiting ? 'Waiting for the first signal' : hold.goodSinceT !== null ? 'Hold still, almost there' : 'Some sensors need attention'}
            </h2>
            <p className="dim" aria-live="polite">
              {waiting && lost
                ? 'Nothing is arriving from the headset. Check it is switched on and close by. It reconnects by itself.'
                : waiting
                ? 'Nothing is measured yet. It takes a few seconds after the headset connects.'
                : good
                  ? 'Every sensor has been usable for long enough.'
                  : hold.goodSinceT !== null
                    ? `Every sensor is usable. Keep still for ${Math.max(0, Math.ceil(requiredS - hold.goodForS))} more seconds.`
                    : `Every sensor needs to be usable${Number.isFinite(maxEmgDb) ? ' and relaxed' : ''} for ${requiredS} seconds in a row. Fix the ones marked below.`}
            </p>
            {required && !good ? <p className="small" data-testid="fit-required">{FIT_COPY.required}</p> : null}
            <div className="meter" role="progressbar" aria-label="Seconds of good signal" aria-valuemin={0} aria-valuemax={requiredS} aria-valuenow={Math.round(progress * requiredS)}>
              <i style={{ width: `${progress * 100}%` }} />
            </div>
          </div>
        </div>
        {slow?.quality.map((q) => {
          const fixes = fixesFor(q, maxEmgDb);
          const relaxed = muscleOk(q, maxEmgDb);
          return (
            <div className="fit-ch" key={q.name}>
              <span className={`dot ${q.usable ? 'ok' : 'bad'}`} aria-hidden="true" />
              <div style={{ flex: 1 }}>
                <div className="row split">
                  <strong>
                    {q.name} <span className="dim small">{CHANNEL_HELP[q.name]?.where ?? ''}</span>
                  </strong>
                  <Badge tone={q.usable && relaxed ? 'ok' : q.usable ? 'warn' : 'bad'}>{!q.usable ? 'not usable' : relaxed ? 'usable' : 'tense'}</Badge>
                </div>
                {/* The most important fix or two; a wall of tips loses a newcomer. */}
                {fixes.slice(0, 2).map((f) => <div className="small" key={f}>{f}</div>)}
                <details className="small dim">
                  <summary>Numbers</summary>
                  {!q.usable ? <div>{reasonPlain(q.why)}.</div> : null}
                  Clean {Math.round(q.clean_fraction * 100)}% · noise level <Num v={q.sd_uv} unit="uV" /> · muscle {q.emg_db === null ? FIT_COPY.muscleNotMeasured : <Num v={q.emg_db} unit="dB" />}
                  {Number.isFinite(maxEmgDb) ? ` (limit ${maxEmgDb} dB)` : ''}
                  {q.artifacts.length ? ` · seen: ${q.artifacts.join(', ')}` : ''}
                </details>
              </div>
            </div>
          );
        })}
        {pulse ? <PulseQuality pulse={pulse} /> : null}
      </Card>
      <Card>
        <h3>Quick fit tips</h3>
        <ul>{GENERAL_FIT_TIPS.map((t) => <li key={t} style={{ marginBottom: 6 }}>{t}</li>)}</ul>
        <details open={smallHead}>
          <summary>Smaller heads and children</summary>
          <ul>{SMALL_HEAD_TIPS.map((t) => <li key={t} style={{ marginBottom: 6 }}>{t}</li>)}</ul>
        </details>
      </Card>
    </div>
  );
}
