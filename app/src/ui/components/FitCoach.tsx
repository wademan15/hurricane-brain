/**
 * Live headband fit and contact coaching. Shows each sensor's contact from the engine's own
 * per-channel quality, with plain fixes for every failing channel and every kind of artifact
 * the engine saw, and a clear good-to-go state that needs the signal to stay usable for a
 * number of seconds. Pure layout: the hold logic is in state/fit.ts.
 */
import type { ChannelQuality, EmgChannel, SlowFrame } from '../../engine/frames';
import { CHANNEL_HELP, FIT_COPY, FIX_BY_ARTIFACT, FIX_BY_REASON, GENERAL_FIT_TIPS, SMALL_HEAD_TIPS } from '../copy';
import { numberLine, reasonPlain } from '../measured';
import { AUX_NOT_IN_FIT, isFitChannel, muscleOk, type FitHold, type PulseView } from '../state/fit';
import { Badge, Card, Num } from './kit';
import { visual, type HeadDiagramProps } from '../direction';

/** Pulse quality at or above this reads as "readable" on the fit screen (display wording only). */
export const PULSE_READABLE_AT = 0.5;

/** The headband, from above, with the four sensor positions. A diagram, not a measurement: each
 * sensor node lights only from the engine's own per-channel quality. */
export function HeadDiagram({ usable }: HeadDiagramProps) {
  const node = (name: string, x: number, y: number, below: boolean) => {
    const u = usable[name];
    const state = u === undefined ? 'unknown' : u ? 'ok' : 'bad';
    return (
      <g key={name} className={`hd-node ${state}`}>
        <circle className="hd-halo" cx={x} cy={y} r="15" />
        <circle className="hd-ring" cx={x} cy={y} r="8.5" />
        <circle className="hd-core" cx={x} cy={y} r="4.2" />
        <text className="hd-label" x={x} y={below ? y + 26 : y - 18} textAnchor="middle">{name}</text>
      </g>
    );
  };
  return (
    <svg className="head-diagram" viewBox="0 0 260 240" width="260" role="img" aria-label="Top view of a head. Front sensors AF7 and AF8 are on the forehead, rear sensors TP9 and TP10 are behind the ears." style={{ maxWidth: '100%' }}>
      <defs>
        <radialGradient id="hd-skin" cx="50%" cy="38%" r="65%">
          <stop offset="0" stopColor="var(--surface-3)" stopOpacity="0.95" />
          <stop offset="1" stopColor="var(--bg)" stopOpacity="0.6" />
        </radialGradient>
        <linearGradient id="hd-band" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="var(--gold)" stopOpacity="0.15" />
          <stop offset="0.5" stopColor="var(--gold)" stopOpacity="0.75" />
          <stop offset="1" stopColor="var(--gold)" stopOpacity="0.15" />
        </linearGradient>
      </defs>
      {/* head: a soft egg, nose at the top, ears at the sides */}
      <path className="hd-head" d="M130 22 C 182 22 214 64 214 118 C 214 172 180 214 130 214 C 80 214 46 172 46 118 C 46 64 78 22 130 22 Z" fill="url(#hd-skin)" />
      <path className="hd-line" d="M122 23 Q130 10 138 23" />
      <path className="hd-line" d="M46 104 C 36 106 34 136 46 140" />
      <path className="hd-line" d="M214 104 C 224 106 226 136 214 140" />
      {/* contour lines, like a scalp map */}
      <ellipse className="hd-contour" cx="130" cy="122" rx="56" ry="62" />
      <ellipse className="hd-contour" cx="130" cy="124" rx="30" ry="34" />
      <line className="hd-contour" x1="130" y1="30" x2="130" y2="206" />
      {/* the band: across the forehead, down to the pods behind the ears */}
      <path className="hd-band" d="M58 136 C 54 92 76 50 130 46 C 184 50 206 92 202 136" stroke="url(#hd-band)" />
      {node('AF7', 94, 58, false)}
      {node('AF8', 166, 58, false)}
      {node('TP9', 60, 138, true)}
      {node('TP10', 200, 138, true)}
    </svg>
  );
}

function FitHead(p: HeadDiagramProps) {
  const V = visual('HeadDiagram', HeadDiagram);
  return <V {...p} />;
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
          <strong>{FIT_COPY.pulseTitle} <span className="dim small">{pulse.source === 'headset_ppg' ? 'forehead, headset' : pulse.source === 'none' ? 'waiting for the headset\'s pulse sensor' : pulse.source.replace('_', ' ')}</span></strong>
          <Badge tone={tone}>{v === null ? 'not measured' : `quality ${Math.round(v * 100)}%`}</Badge>
        </div>
        <div className="small">{v === null ? `${FIT_COPY.pulseNone} ${reasonPlain(pulse.quality.why)}.` : v >= PULSE_READABLE_AT ? FIT_COPY.pulseGood : FIT_COPY.pulsePoor}</div>
      </div>
    </div>
  );
}

/**
 * FlameInMind's contact noise per sensor (engine cascade frames): green under 10 %, red over.
 * A separate check from blinks and jaw clenches. Nothing is shown until the engine measures it.
 */
export function ContactNoise({ ch }: { ch: EmgChannel | undefined }) {
  const m = ch?.noise_pct;
  if (!ch || !m) return null;
  if (m.v === null) return <div className="small dim" data-testid={`noise-${ch.name}`}>Contact noise: not measured ({reasonPlain(m.why)})</div>;
  const ok = ch.noise_ok === true;
  return (
    <div className="small" data-testid={`noise-${ch.name}`}>
      <span className={`dot ${ok ? 'ok' : 'bad'}`} aria-hidden="true" style={{ display: 'inline-block', marginRight: 6 }} />
      Contact noise {m.v < 10 ? m.v.toFixed(1) : Math.round(m.v)}% {ok ? '(under 10%, good)' : '(over 10%: wet the sensors, move away from chargers)'}
    </div>
  );
}

export function FitCoach({
  slow, hold, requiredS, good, smallHead, maxEmgDb = Infinity, pulse = null, required = false, lost = false, noise = [],
}: { slow: SlowFrame | null; hold: FitHold; requiredS: number; good: boolean; smallHead: boolean; maxEmgDb?: number; pulse?: PulseView | null; required?: boolean; lost?: boolean; noise?: EmgChannel[] }) {
  const byName = Object.fromEntries((slow?.quality ?? []).map((q) => [q.name, q.usable]));
  const waiting = !slow || slow.quality.length === 0;
  const progress = good ? 1 : Math.min(1, hold.goodForS / Math.max(1, requiredS));
  return (
    <div className="stack">
      <Card>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <FitHead usable={byName} />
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
          if (!isFitChannel(q.name) && slow.quality.some((c) => isFitChannel(c.name))) {
            return (
              <div className="fit-ch" key={q.name} data-aux="true">
                <span className={`dot ${q.usable ? 'ok' : 'bad'}`} aria-hidden="true" />
                <div style={{ flex: 1 }}>
                  <div className="row split">
                    <strong>{q.name}</strong>
                    <Badge>{AUX_NOT_IN_FIT}</Badge>
                  </div>
                </div>
              </div>
            );
          }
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
                <ContactNoise ch={noise.find((n) => n.name === q.name)} />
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
          <summary>Smaller heads</summary>
          <ul>{SMALL_HEAD_TIPS.map((t) => <li key={t} style={{ marginBottom: 6 }}>{t}</li>)}</ul>
        </details>
      </Card>
    </div>
  );
}
