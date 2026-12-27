/**
 * Train: the one place every kind of practice starts.
 *
 *  1. Free play: open-ended or timed multi-state session where ALL enabled sound alerts in the
 *     Sound Mixer play and harmonise together, with direct access to the Custom Dashboard.
 *  2. Twelve 1-tap state trainers across Brainwaves, Alignment, and Flow / Heart / Blood Flow.
 *  3. Heart, breath and body headset modes, Rest and sleep, and Go deeper courses.
 */
import { useEffect, useRef, useState } from 'react';
import type { BreathPatternId, SoundStateKey } from '../../audio/settings';
import { Button, Card, Icon, Note, PageHeader, Segmented } from '../components/kit';
import { SoundMixer, SoundPackages } from '../components/SoundMixer';
import { BREATH_PATTERN_LABEL, MODE_TAGS, SESSION_MODE_COPY } from '../copy';
import { MODE_ICON } from '../components/modeLook';
import { MODE_NAMES, type SessionModeId } from '../session/plan';
import { modeAvailability } from '../state/modes';
import { useController, useServices, useSettings } from '../state/app';
import { describeError } from '../../device';
import { useConnectThen } from '../state/connectThen';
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
  const [want, setWant] = useState<SoundStateKey | 'free' | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** A tap whose connect failed: it carries on if a headset or the simulator connects next. */
  const missed = useRef<SoundStateKey | 'free' | null>(null);
  const ready = st.link?.kind === 'live' && st.engine === 'ready' && /streaming/.test(st.muse.state) && !st.link.heartOnly;
  const go = (k: SoundStateKey | 'free') => {
    setError(null);
    const m = trainMinutes();
    const durationS = m === null ? null : m * 60;
    if (k === 'free') {
      begin({ kind: 'free', durationS }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
      return;
    }
    setLastTrained(k);
    begin({ kind: 'train', req: { target: k, durationS } }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  };
  useEffect(() => {
    const k = want ?? missed.current;
    if (k && ready && !st.session) {
      missed.current = null;
      setWant(null);
      go(k);
    }
  }, [want, ready]); // eslint-disable-line react-hooks/exhaustive-deps -- start once, when the headset becomes ready
  const begins = (k: SoundStateKey | 'free') => {
    if (st.session) { navigate('session'); return; }
    controller.primeAudio();
    missed.current = null;
    if (ready) { go(k); return; }
    setWant(k);
    setError(null);
    controller.connectMuse(st.rememberedMuse ? { remembered: true } : {}).catch((e: unknown) => {
      missed.current = k;
      setWant(null);
      setError(describeError(e));
    });
  };
  const start = (k: SoundStateKey) => begins(k);
  const startFreePlay = () => begins('free');
  return { start, startFreePlay, error, waiting: want === 'free' ? null : want, waitingFree: want === 'free', ready };
}

export function Train({ navigate }: { navigate: (to: string) => void }) {
  const st = useController();
  const settings = useSettings();
  const { controller, settings: settingsStore } = useServices();
  const { begin } = useStarter(navigate);
  const { start, startFreePlay, error, waiting, waitingFree } = useTrainStart(navigate);
  const [minutes, setMinutes] = useState<number | null>(trainMinutes());
  const [pattern, setPattern] = useState<BreathPatternId>('resonance');
  const [modeError, setModeError] = useState<string | null>(null);
  const [mixOpen, setMixOpen] = useState(false);
  const avail = modeAvailability(st);

  const [wantMode, setWantMode] = useState<SessionModeId | null>(null);
  const modeLink = useConnectThen(() => {
    if (!wantMode) return;
    setWantMode(null);
    // The headset is in: say so if this mode needs a sensor it does not have.
    const why = avail[wantMode];
    if (why) setModeError(why);
    else startMode(wantMode);
  });
  const startMode = (mode: SessionModeId) => {
    setModeError(null);
    if (!modeLink.ready) { setWantMode(mode); modeLink.start(); return; }
    begin({ kind: 'mode', req: { mode, durationS: minutes === null ? null : minutes * 60, ...(mode === 'breath' ? { breathPattern: pattern } : {}) } })
      .catch((e: unknown) => setModeError(e instanceof Error ? e.message : String(e)));
  };

  return (
    <div>
      <PageHeader title="Train" sub="Pick a state for focused training, or launch Free play to hear every chosen indicator harmonise at once." />
      {st.session ? (
        <Note>A session is running. <Button size="small" variant="primary" onClick={() => navigate('session')}>Return to it</Button></Note>
      ) : null}
      <div className="train-len">
        <span>Minutes</span>
        <Segmented
          label="Session length"
          value={minutes === null ? 'open' : minutes}
          onChange={(v) => { const m = v === 'open' ? null : Number(v); setMinutes(m); setTrainMinutes(m); }}
          options={TRAIN_LENGTHS_MIN.map((m) => ({ value: m === null ? 'open' : m, label: m === null ? 'Open' : String(m) }))}
        />
      </div>
      {waiting || waitingFree ? <Note>Connecting your headset. The session starts as soon as the signal is ready.</Note> : null}
      {error && error !== st.notice ? <Note tone="bad">{error}</Note> : null}

      <div className="section-title"><h2>Sound</h2><Button size="small" variant="ghost" onClick={() => setMixOpen(true)} data-testid="train-sound-alerts">Volume and more</Button></div>
      <SoundPackages strip onOwn={() => setMixOpen(true)} />

      <Card className="free-play-card" data-testid="free-play-card">
        <div className="row split">
          <div style={{ flex: '1 1 220px' }}>
            <span className="eyebrow gold">Multi-state sandbox</span>
            <h2 style={{ margin: '0 0 4px' }}>Free play</h2>
            <p className="small dim" style={{ margin: 0 }}>
              Your sound follows your brainwaves, flow, heart link and blood flow as they move.
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <Button variant="primary" onClick={startFreePlay} aria-busy={waitingFree} data-testid="start-free-play">
              Start free play
            </Button>
            <Button size="small" variant="ghost" onClick={() => navigate('dashboard')} data-testid="train-open-dashboard">
              Custom dashboard
            </Button>
          </div>
        </div>
      </Card>

      <div className="section-title"><h2>Brainwaves</h2></div>
      <TrainTiles group="wave" onStart={start} busy={waiting} />

      <div className="section-title"><h2>Alignment</h2></div>
      <TrainTiles group="align" onStart={start} busy={waiting} />

      <div className="section-title"><h2>Flow, heart & blood flow</h2></div>
      <TrainTiles group="bridge" onStart={start} busy={waiting} />
      <div className="train-list">
        <Row icon="programs" title="Flow" line="Eyes open, while you play, draw or write" to="programs/flow" navigate={navigate} />
        <Row icon="sleep" title="Drift" line="Eyes closed, before you create" to="programs/alpha_theta_twilight" navigate={navigate} />
      </div>

      <div className="section-title"><h2>Heart, breath and body</h2></div>
      {modeError ?? modeLink.error ? <Note tone="bad">{modeError ?? modeLink.error}</Note> : null}
      {modeLink.waiting ? <Note>Connecting your headset. The session starts as soon as the signal is ready.</Note> : null}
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
        <Row icon="heart" title="Compassion" line="Warm wishes for others and yourself" to="programs/compassion" navigate={navigate} />
      </div>

      <div className="section-title"><h2>Rest and sleep</h2></div>
      <div className="train-list">
        <Row icon="sleep" title="Sleep" line="Overnight, with smart fade and a gentle wake-up" to="sleep" navigate={navigate} />
        <Row icon="sleep" title="Night sounds" line="Sounds and stories for nights without the headband" to="sounds" navigate={navigate} />
      </div>

      <div className="section-title"><h2>Go deeper</h2></div>
      <div className="train-list">
        <Row icon="progress" title="Brain age" line="Three quiet minutes, one number, and how it moves over time" to="brain-age" navigate={navigate} />
        <Row icon="programs" title="Guided programs" line="Block-by-block courses with adaptive targets" to="programs" navigate={navigate} />
        <Row icon="discover" title="Find your way in" line="Calibration, and which techniques move your brain" to="discover" navigate={navigate} />
        <Row icon="sentic" title="Feelings" line="Express a feeling by touch and see its shape" to="sentic" navigate={navigate} />
        <Row icon="anchor" title="Personal anchors" line="Your own sound signatures for your best states" to="signatures" navigate={navigate} />
        <Row icon="lab" title="Open Lab instruments" line="Custom dashboard, blood flow studio, room hum scanner, and heart-brain lab" to="lab" navigate={navigate} />
      </div>

      {mixOpen ? (
        <SoundMixer
          soundOn={settings.soundOn}
          onSound={() => {
            const next = !settings.soundOn;
            settingsStore.update({ soundOn: next });
            controller.setSoundOn(next);
          }}
          onClose={() => setMixOpen(false)}
          sessionType="free"
          sessionName="Free play"
          holding=""
          portal
        />
      ) : null}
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
