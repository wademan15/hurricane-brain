/**
 * Sessions: the headset modes (Mind, Heart, Body, Breath, Focus, Timer) with a length and, for
 * Breath, a pattern; plus the ways into free sessions, programs and sleep. One tap starts.
 * Layout only: the controller starts the session and sets the sound.
 */
import { useState } from 'react';
import type { BreathPatternId } from '../../audio/settings';
import { Button, Card, Field, Note, PageHeader, Segmented } from '../components/kit';
import { BREATH_PATTERN_LABEL, SESSION_MODE_COPY, SESSIONS_COPY } from '../copy';
import { MODE_DURATION_LIMITS_MIN, MODE_DURATIONS_MIN, MODE_NAMES, SESSION_MODE_IDS, type SessionModeId } from '../session/plan';
import { useController } from '../state/app';
import { useStarter } from '../state/start';

const PATTERNS: BreathPatternId[] = ['resonance', 'box', 'balanced', '478', 'custom'];

/** Which modes the connected headset can run, and why not. Pure. */
export function modeAvailability(st: Pick<ReturnType<typeof useController>, 'link' | 'engine' | 'muse' | 'strap' | 'streams' | 'session'>): Record<SessionModeId, string | null> {
  const museOn = /streaming|reconnecting/.test(st.muse.state);
  const ready = st.link?.kind === 'live' && st.engine === 'ready' && museOn && !st.link.heartOnly && !st.session;
  const out = {} as Record<SessionModeId, string | null>;
  for (const m of SESSION_MODE_IDS) out[m] = ready ? null : SESSIONS_COPY.connectFirst;
  if (ready) {
    const strapOn = /streaming|reconnecting/.test(st.strap.state);
    if (!st.streams?.ppg && !strapOn) out.heart = SESSIONS_COPY.heartNeedsPulse;
    if (!(st.streams?.ppg?.channels ?? []).some((c) => /NIR/i.test(c))) out.focus = SESSIONS_COPY.focusNeedsAthena;
  }
  return out;
}

export function Sessions({ navigate }: { navigate: (to: string) => void }) {
  const st = useController();
  const { begin } = useStarter(navigate);
  const [minutes, setMinutes] = useState<number | 'custom'>(10);
  const [custom, setCustom] = useState(45);
  const [pattern, setPattern] = useState<BreathPatternId>('resonance');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const avail = modeAvailability(st);
  const lengthS = (minutes === 'custom' ? custom : minutes) * 60;

  const start = async (mode: SessionModeId) => {
    setBusy(mode);
    setError(null);
    try {
      await begin({ kind: 'mode', req: { mode, durationS: lengthS, ...(mode === 'breath' ? { breathPattern: pattern } : {}) } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <PageHeader title={SESSIONS_COPY.title} sub={SESSIONS_COPY.sub} />
      {error ? <Note tone="bad">{error}</Note> : null}
      <Card>
        <Field label={SESSIONS_COPY.length} group>
          <Segmented
            label={SESSIONS_COPY.length}
            value={minutes}
            onChange={setMinutes}
            options={[...MODE_DURATIONS_MIN.map((m) => ({ value: m as number | 'custom', label: `${m} min` })), { value: 'custom', label: SESSIONS_COPY.custom }]}
          />
        </Field>
        {minutes === 'custom' ? (
          <Field label={SESSIONS_COPY.customMinutes}>
            <input
              type="number"
              inputMode="numeric"
              min={MODE_DURATION_LIMITS_MIN[0]}
              max={MODE_DURATION_LIMITS_MIN[1]}
              value={custom}
              onChange={(e) => {
                const v = Math.round(Number(e.target.value));
                if (Number.isFinite(v)) setCustom(Math.min(MODE_DURATION_LIMITS_MIN[1], Math.max(MODE_DURATION_LIMITS_MIN[0], v)));
              }}
            />
          </Field>
        ) : null}
      </Card>
      <div className="mode-grid">
        {SESSION_MODE_IDS.map((m) => (
          <Card key={m} className="mode-card">
            <h2>{SESSION_MODE_COPY[m].title}</h2>
            <p className="dim">{SESSION_MODE_COPY[m].line}</p>
            {m === 'breath' ? (
              <Field label={SESSIONS_COPY.pattern} group>
                <Segmented label={SESSIONS_COPY.pattern} value={pattern} onChange={setPattern} options={PATTERNS.map((p) => ({ value: p, label: BREATH_PATTERN_LABEL[p] }))} />
              </Field>
            ) : null}
            <Button variant="primary" size="big" block disabled={avail[m] !== null || busy !== null} onClick={() => void start(m)} data-testid={`start-${m}`}>
              {SESSIONS_COPY.start(MODE_NAMES[m])}
            </Button>
            {avail[m] ? <p className="small dim">{avail[m]}</p> : null}
          </Card>
        ))}
      </div>
      <Card>
        <h2>{SESSIONS_COPY.more}</h2>
        <div className="stack">
          <div className="row split">
            <div><strong>{SESSIONS_COPY.free}</strong><div className="small dim">{SESSIONS_COPY.freeLine}</div></div>
            <Button disabled={avail.mind !== null || busy !== null} onClick={() => void begin({ kind: 'free' }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))}>{SESSIONS_COPY.free}</Button>
          </div>
          <div className="row split">
            <div><strong>{SESSIONS_COPY.programs}</strong><div className="small dim">{SESSIONS_COPY.programsLine}</div></div>
            <Button onClick={() => navigate('programs')}>{SESSIONS_COPY.programs}</Button>
          </div>
          <div className="row split">
            <div><strong>{SESSIONS_COPY.sleep}</strong><div className="small dim">{SESSIONS_COPY.sleepLine}</div></div>
            <Button onClick={() => navigate('sleep')}>{SESSIONS_COPY.sleep}</Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
