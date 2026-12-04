/**
 * Train: the one place every kind of practice starts.
 *
 *  1. The eight states (delta, theta, alpha, beta, gamma, octave, golden ratio, harmony). One tap
 *     starts a session that trains that state: the storm on screen, the person's sound for that
 *     state playing while it holds, silence when it does not.
 *  2. Heart, breath and body: the headset modes, same length, one tap.
 *  3. Rest and sleep, and the deeper practices (guided programs, heart and brain together,
 *     finding your way in, feelings, personal anchors).
 *
 * Layout only: the controller starts the session and sets the sound.
 */
import { useEffect, useState } from 'react';
import type { SoundStateKey } from '../../audio/settings';
import type { BreathPatternId } from '../../audio/settings';
import { Button, Icon, Note, PageHeader, Segmented } from '../components/kit';
import { BREATH_PATTERN_LABEL, MODE_TAGS, SESSION_MODE_COPY } from '../copy';
import { MODE_ICON } from '../components/modeLook';
import { MODE_NAMES, type SessionModeId } from '../session/plan';
import { modeAvailability } from '../state/modes';
import { useController, useServices } from '../state/app';
import { useStarter } from '../state/start';
import { TrainTiles } from '../train/TrainTiles';
import { TRAIN_LENGTHS_MIN } from '../train/states';
import { setLastTrained, setTrainMinutes, trainMinutes } from '../train/prefs';

const BODY_MODES: SessionModeId[] = ['heart', 'breath', 'body', 'mind', 'focus', 'timer'];
const PATTERNS: BreathPatternId[] = ['resonance', 'box', 'balanced', '478'];

/** Start a training session, connecting the headset first when it is not connected yet (one tap either way). */
export function useTrainStart(navigate: (to: string) => void) {
  const st = useController();
  const { controller } = useServices();
  const { begin } = useStarter(navigate);
  const [want, setWant] = useState<SoundStateKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = st.link?.kind === 'live' && st.engine === 'ready' && /streaming/.test(st.muse.state) && !st.link.heartOnly;
  const go = (k: SoundStateKey) => {
    setError(null);
    setLastTrained(k);
    const m = trainMinutes();
    begin({ kind: 'train', req: { target: k, durationS: m === null ? null : m * 60 } }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  useEffect(() => {
    if (want && ready && !st.session) {
      const k = want;
      setWant(null);
      go(k);
    }
  }, [want, ready]); // eslint-disable-line react-hooks/exhaustive-deps -- start once, when the headset becomes ready
  const start = (k: SoundStateKey) => {
    if (st.session) { navigate('session'); return; }
    if (ready) { go(k); return; }
    // Not connected: this same tap connects (Bluetooth needs the tap), and the session starts once the signal is ready.
    setWant(k);
    setError(null);
    const remembered = !!st.rememberedMuse;
    controller.connectMuse(remembered ? { remembered: true } : {}).catch((e: unknown) => { setWant(null); setError(e instanceof Error ? e.message : String(e)); });
  };
  return { start, error, waiting: want, ready };
}

export function Train({ navigate }: { navigate: (to: string) => void }) {
  const st = useController();
  const { begin } = useStarter(navigate);
  const { start, error, waiting } = useTrainStart(navigate);
  const [minutes, setMinutes] = useState<number | null>(trainMinutes());
  const [pattern, setPattern] = useState<BreathPatternId>('resonance');
  const [modeError, setModeError] = useState<string | null>(null);
  const avail = modeAvailability(st);

  const startMode = (mode: SessionModeId) => {
    setModeError(null);
    begin({ kind: 'mode', req: { mode, durationS: minutes === null ? null : minutes * 60, ...(mode === 'breath' ? { breathPattern: pattern } : {}) } })
      .catch((e: unknown) => setModeError(e instanceof Error ? e.message : String(e)));
  };

  return (
    <div>
      <PageHeader title="Train" sub="Pick a state. One tap and the storm begins." />
      {st.session ? (
        <Note>A session is running. <Button size="small" variant="primary" onClick={() => navigate('session')}>Return to it</Button></Note>
      ) : null}
      <div className="train-len">
        <span>Length</span>
        <Segmented
          label="Session length"
          value={minutes === null ? 'open' : minutes}
          onChange={(v) => { const m = v === 'open' ? null : Number(v); setMinutes(m); setTrainMinutes(m); }}
          options={TRAIN_LENGTHS_MIN.map((m) => ({ value: m === null ? 'open' : m, label: m === null ? 'Open' : `${m} min` }))}
        />
      </div>
      {waiting ? <Note>Connecting your headset. The session starts as soon as the signal is ready.</Note> : null}
      {error ? <Note tone="bad">{error}</Note> : null}

      <div className="section-title"><h2>Brainwaves</h2></div>
      <TrainTiles group="wave" onStart={start} busy={waiting} />
      <div className="section-title"><h2>Alignment</h2></div>
      <TrainTiles group="align" onStart={start} busy={waiting} />

      <div className="section-title"><h2>Heart, breath and body</h2></div>
      {modeError ? <Note tone="bad">{modeError}</Note> : null}
      <div className="train-list">
        {BODY_MODES.map((m) => (
          <div key={m}>
            <button type="button" className="train-row" disabled={avail[m] !== null && avail[m] !== avail.mind} onClick={() => startMode(m)} data-testid={`start-${m}`} data-info={SESSION_MODE_COPY[m].line}>
              <Icon name={MODE_ICON[m]} />
              <span><strong>{MODE_NAMES[m]}</strong><small>{avail[m] && avail[m] !== avail.mind ? avail[m] : MODE_TAGS[m]}</small></span>
              <span className="chev" aria-hidden="true">▶</span>
            </button>
            {m === 'breath' ? (
              <div style={{ padding: '6px 0 8px 54px' }}>
                <Segmented label="Breath pattern" value={pattern} onChange={setPattern} options={PATTERNS.map((p) => ({ value: p, label: BREATH_PATTERN_LABEL[p] }))} />
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <div className="section-title"><h2>Rest and sleep</h2></div>
      <div className="train-list">
        <Row icon="sleep" title="Sleep" line="Overnight, with smart fade and a gentle wake-up" to="sleep" navigate={navigate} />
        <Row icon="sleep" title="Night sounds" line="Sounds and stories for nights without the headband" to="sounds" navigate={navigate} />
      </div>

      <div className="section-title"><h2>Go deeper</h2></div>
      <div className="train-list">
        <Row icon="programs" title="Guided programs" line="Block-by-block courses with adaptive targets" to="programs" navigate={navigate} />
        <Row icon="discover" title="Find your way in" line="Calibration, and which techniques move your brain" to="discover" navigate={navigate} />
        <Row icon="sentic" title="Feelings" line="Express a feeling by touch and see its shape" to="sentic" navigate={navigate} />
        <Row icon="anchor" title="Personal anchors" line="Your own sound signatures for your best states" to="signatures" navigate={navigate} />
      </div>

      <div className="section-title"><h2>Explore live</h2></div>
      <div className="train-list">
        <Row icon="coupling" title="Heart and brain together" line="Every heart and brain rhythm on one line, with golden and octave arcs" to="coupling" navigate={navigate} />
        <Row icon="heart" title="Heart lab" line="Vagal tone, coherence and the heart-brain ratio map" to="heart" navigate={navigate} />
        <Row icon="depths" title="Depths" line="Richness, layering, the edge and nesting, against your own start" to="depths" navigate={navigate} />
      </div>
    </div>
  );
}

function Row({ icon, title, line, to, navigate }: { icon: string; title: string; line: string; to: string; navigate: (to: string) => void }) {
  return (
    <button type="button" className="train-row" onClick={() => navigate(to)}>
      <Icon name={icon} />
      <span><strong>{title}</strong><small>{line}</small></span>
      <span className="chev" aria-hidden="true">›</span>
    </button>
  );
}
