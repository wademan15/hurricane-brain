/**
 * Sessions: the headset modes (Mind, Heart, Body, Breath, Focus, Timer) with a length and, for
 * Breath, a pattern; plus the ways into free sessions, programs and sleep. One tap starts.
 * Layout only: the controller starts the session and sets the sound.
 */
import { useState } from 'react';
import type { BreathPatternId } from '../../audio/settings';
import { Button, Card, Field, Icon, Note, PageHeader, Segmented } from '../components/kit';
import { MODE_ICON, MODE_TINT } from '../components/modeLook';
import { BREATH_PATTERN_LABEL, MODE_TAGS, SESSION_MODE_COPY, SESSIONS_COPY } from '../copy';
import { MODE_DURATION_LIMITS_MIN, MODE_DURATIONS_MIN, MODE_NAMES, SESSION_MODE_IDS, type SessionModeId } from '../session/plan';
import { modeAvailability } from '../state/modes';
import { useController } from '../state/app';
import { useStarter } from '../state/start';

const PATTERNS: BreathPatternId[] = ['resonance', 'box', 'balanced', '478', 'custom'];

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
      {SESSION_MODE_IDS.every((m) => avail[m] !== null) && avail.mind ? (
        <div className="connect-hint">
          <span>{avail.mind}</span>
          <Button size="small" variant="primary" onClick={() => navigate('home')}>Connect</Button>
        </div>
      ) : null}
      <div className="mode-grid">
        {SESSION_MODE_IDS.map((m) => (
          <Card key={m} className="mode-card" >
            <div className="mode-head" style={{ ['--tile' as string]: MODE_TINT[m] }}>
              <span className="mode-icon"><Icon name={MODE_ICON[m]} /></span>
              <div>
                <h2 data-info={SESSION_MODE_COPY[m].line}>{SESSION_MODE_COPY[m].title}</h2>
                <span className="dim small">{MODE_TAGS[m]}</span>
              </div>
            </div>
            {m === 'breath' ? (
              <Field label={SESSIONS_COPY.pattern} group>
                <Segmented label={SESSIONS_COPY.pattern} value={pattern} onChange={setPattern} options={PATTERNS.map((p) => ({ value: p, label: BREATH_PATTERN_LABEL[p] }))} />
              </Field>
            ) : null}
            <Button variant="primary" size="big" block disabled={avail[m] !== null || busy !== null} onClick={() => void start(m)} data-testid={`start-${m}`}>
              {SESSIONS_COPY.start(MODE_NAMES[m])}
            </Button>
            {avail[m] && !SESSION_MODE_IDS.every((k) => avail[k] !== null) ? <p className="small dim">{avail[m]}</p> : null}
          </Card>
        ))}
      </div>
      <Card>
        <h2>{SESSIONS_COPY.more}</h2>
        <div className="stack">
          <div className="row split">
            <strong data-info={SESSIONS_COPY.freeLine}>{SESSIONS_COPY.free}</strong>
            <Button disabled={avail.mind !== null || busy !== null} onClick={() => void begin({ kind: 'free' }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))}>{SESSIONS_COPY.free}</Button>
          </div>
          <div className="row split">
            <strong data-info={SESSIONS_COPY.programsLine}>{SESSIONS_COPY.programs}</strong>
            <Button onClick={() => navigate('programs')}>{SESSIONS_COPY.programs}</Button>
          </div>
          <div className="row split">
            <strong data-info={SESSIONS_COPY.sleepLine}>{SESSIONS_COPY.sleep}</strong>
            <Button onClick={() => navigate('sleep')}>{SESSIONS_COPY.sleep}</Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
