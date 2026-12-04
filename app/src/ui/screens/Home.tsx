import { useState } from 'react';
import { TrainTiles } from '../train/TrainTiles';
import { TRAIN_STATE_BY_KEY } from '../train/states';
import { lastTrained } from '../train/prefs';
import { useTrainStart } from './Train';
import { Badge, Button, Card, Note } from '../components/kit';
import { visual } from '../direction';
import { BandStrip } from '../components/BandStrip';
import { DataDeck } from '../components/DataDeck';
import { SimScenePicker } from '../components/SimScene';
import { LiveOrb } from '../components/LiveOrb';
import { useLiveSignal } from '../state/liveSignal';
import { dayOf, streaks, weekProgress } from '../../progress';
import { progressSettings } from '../../storage';
import { toLite } from './Progress';
import { deviceText } from '../components/bits';
import { BLUETOOTH_UNAVAILABLE, HOME_COPY, WIRED_NOTE } from '../copy';
import { BLUETOOTH_OFF_TEXT } from '../../device';
import { fmtDateTime } from '../measured';
import { useAppearance, useController, useProfile, useProfileInfo, useServices, useSettings, useAsync } from '../state/app';
import { InterruptedSessions } from '../components/Interrupted';

/** What went wrong, in words a person can act on. The technical text goes to the console. */
function friendlyError(action: string, e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  console.warn(`[home] ${action}:`, e);
  if (action === 'replay') {
    return /no longer on this device/.test(msg) ? msg : 'That file could not be opened as a recording. It may be damaged, cut short, or a different kind of file.';
  }
  return msg;
}

export function Home({ navigate }: { navigate: (to: string) => void }) {
  const { controller, storage } = useServices();
  const st = useController();
  const profile = useProfile();
  const info = useProfileInfo();
  const settings = useSettings();
  const { settings: settingsStore } = useServices();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ at: string; text: string } | null>(null);
  const sessions = useAsync(() => storage.listSessions(profile?.userId), [st.finished?.sessionId, profile?.userId]);

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (e) {
      // Connect failures are already shown as the device notice below the buttons.
      if (!['muse', 'strap', 'heart'].includes(name)) setError({ at: name, text: friendlyError(name, e) });
    } finally {
      setBusy(null);
    }
  };

  const ready = st.link?.kind === 'live' && st.engine === 'ready';
  const waiting = st.link?.kind === 'live' && st.engine !== 'ready' && (st.muse.state === 'streaming' || st.strap.state === 'streaming');
  const museBusy = ['requesting', 'connecting', 'starting'].includes(st.muse.state);
  const strapBusy = ['requesting', 'connecting', 'starting'].includes(st.strap.state);
  const muse = deviceText(st.muse, 'Headset');
  const strap = deviceText(st.strap, 'Chest strap');

  const train = useTrainStart(navigate);
  const again = lastTrained() ?? 'alpha';
  const sig = useLiveSignal();
  const ap = useAppearance();
  const Orb = visual('Orb', LiveOrb);
  const lite = (sessions.data ?? []).map(toLite);
  const today = dayOf(new Date());
  const ps = progressSettings(settings);
  const streak = streaks(lite.filter((x) => x.completed).map((x) => x.day), today, ps.streakGraceDays);
  const week = weekProgress(lite, today, ps);
  const weekGoal = Math.max(1, ps.weeklyMinutes);
  const weekFrac = Math.min(1, week.minutes / weekGoal);
  const connected = st.muse.state === 'streaming' || st.strap.state === 'streaming';
  const status = !st.bluetooth
    ? HOME_COPY.noBluetooth
    : st.link?.kind === 'replay'
      ? HOME_COPY.replay
      : ready
        ? sig && sig.sensors.some((x) => x.usable)
          ? HOME_COPY.ready
          : sig
            ? HOME_COPY.noContact
            : HOME_COPY.waiting
        : waiting
          ? HOME_COPY.waiting
          : st.muse.state === 'requesting'
            ? HOME_COPY.choosing
            : museBusy
              ? HOME_COPY.connecting
              : muse.tone === 'bad' || muse.tone === 'warn'
                ? muse.text
                : HOME_COPY.rest;
  // Single unified primary action shared by the orb (when shown) and the CTA button (when live data replaces the orb).
  const primaryAction = st.session
    ? {
        label: 'Return',
        sublabel: 'to session',
        btnText: 'Return to the session',
        disabled: false,
        testId: 'home-return-session',
        onClick: () => navigate('session'),
      }
    : connected
      ? {
          label: `Train ${TRAIN_STATE_BY_KEY[again].name}`,
          sublabel: ready ? 'Tap to start' : 'Warming up',
          btnText: `Train ${TRAIN_STATE_BY_KEY[again].name}`,
          disabled: !ready || busy !== null,
          testId: 'home-train-again',
          onClick: () => train.start(again),
        }
      : st.rememberedMuse && !museBusy
        ? {
            label: 'Reconnect',
            sublabel: st.rememberedMuse,
            btnText: `Reconnect ${st.rememberedMuse}`,
            disabled: !st.bluetooth || busy !== null,
            testId: 'home-connect-orb',
            onClick: () => void run('muse', () => controller.connectMuse({ remembered: true })),
          }
        : {
            label: museBusy ? 'Connecting' : 'Connect',
            sublabel: museBusy ? 'headset…' : 'headset',
            btnText: museBusy ? 'Connecting' : 'Connect headset',
            disabled: !st.bluetooth || museBusy || busy !== null,
            testId: 'home-connect-orb',
            onClick: () => void run('muse', () => controller.connectMuse()),
          };
  // With data flowing and more than Calm chosen, the measurements take the orb's place, under the start button.
  const showData = !!sig && ap.readouts !== 'minimal';
  const hour = new Date().getHours();
  const greet = hour < 5 ? 'Good night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <div>
      <section className="home-hero">
        <span className="eyebrow" data-testid="active-person">
          {greet}, <strong>{info.name}</strong>
          <span className="sr-only"> (Training as {info.name})</span>
        </span>
        {!st.session ? <InterruptedSessions onChange={() => { sessions.reload(); }} /> : null}
        {showData ? null : (
          <div data-info="Your live orb. Tap to connect your headset or start training. Each arc of the ring is one sensor on the headset and lights when it touches skin. The gold point glows with golden ratio alignment, the violet halo with octave alignment.">
            <Orb
              sig={sig}
              state={sig ? 'live' : museBusy || waiting ? 'busy' : 'rest'}
              onClick={primaryAction.onClick}
              label={primaryAction.label}
              sublabel={primaryAction.sublabel}
              disabled={primaryAction.disabled}
              testId={primaryAction.testId}
            />
          </div>
        )}
        <h1 tabIndex={-1} className="grad-text">{ready ? 'Ready when you are' : connected ? 'Almost there' : 'Be here'}</h1>
        <p className="status" role="status">{status}</p>
        {showData ? (
          <div className="cta">
            <Button
              variant="primary"
              size="big"
              block
              disabled={primaryAction.disabled}
              onClick={primaryAction.onClick}
              data-testid={primaryAction.testId}
            >
              {connected && !st.session ? <span aria-hidden="true">▶ </span> : null}
              {primaryAction.btnText}
            </Button>
          </div>
        ) : null}
        <div className="device-pills">
          <button
            type="button"
            className={`pill pill-btn ${muse.tone}`}
            onClick={() => navigate('lab')}
            data-testid="home-headset-pill"
            data-info={`${muse.text}. Tap to check headband fit, inspect raw signal, tune in, or record calibration data. ${WIRED_NOTE}`}
          >
            <i className="led" aria-hidden="true" />
            {st.muse.name ?? 'Headset'}
            {st.muse.battery !== null ? ` · ${Math.round(st.muse.battery)}%` : ''}
            <span className="pill-chev" aria-hidden="true">›</span>
          </button>
          {!settings.chestStrap && (st.strap.state === 'none' || st.strap.state === 'idle') ? null : st.strap.state === 'none' || st.strap.state === 'idle' ? (
            <Button size="small" variant="ghost" disabled={!st.bluetooth || strapBusy || busy !== null} onClick={() => run('strap', () => controller.connectStrap())} data-info="A Polar H10 chest strap adds exact heart rate and heart rate variability. Optional.">
              + Connect chest strap
            </Button>
          ) : (
            <span className={`pill ${strap.tone}`} data-info={strap.text}>
              <i className="led" aria-hidden="true" />
              {st.strap.name ?? 'Chest strap'}
              {st.strap.battery !== null ? ` · ${Math.round(st.strap.battery)}%` : ''}
            </span>
          )}
          {connected && !st.session ? (
            <Button size="small" variant="ghost" onClick={() => run('disc', () => controller.disconnect())}>Disconnect</Button>
          ) : null}
          {settings.chestStrap && st.bluetooth && st.muse.state === 'none' && st.strap.state === 'none' ? (
            <Button size="small" variant="ghost" onClick={() => run('heart', () => controller.connectStrap({ heartOnly: true }))} data-info="Train with the chest strap alone: heart rate, variability and breath, no headset.">
              Heart only
            </Button>
          ) : null}
          {(st.muse.state === 'none' || st.muse.state === 'idle' || st.muse.state === 'stopped' || st.muse.state === 'failed') && busy === null ? (
            <Button size="small" variant="ghost" onClick={() => run('muse', () => controller.connectMuse({ simulate: true }))} data-info="No headset? The simulator streams a realistic brain and pulse through the real engine, so you can try every screen and theme.">
              Try the simulator
            </Button>
          ) : null}
        </div>
        {/* Tune in: offered once, after the first connection to a real headset. */}
        {!settings.firstContact?.offered && st.link?.kind === 'live' && st.muse.state === 'streaming' && !controller.simulating ? (
          <div className="note row split" data-testid="home-tune-in">
            <span>New headset? Tune in, step by step.</span>
            <span className="row" style={{ gap: 4 }}>
              <Button size="small" variant="gold" onClick={() => { settingsStore.update({ firstContact: { ...settings.firstContact, offered: true } }); navigate('first-contact'); }}>Tune in</Button>
              <Button size="small" variant="ghost" aria-label="Not now" onClick={() => settingsStore.update({ firstContact: { ...settings.firstContact, offered: true } })}>Not now</Button>
            </span>
          </div>
        ) : null}
        <SimScenePicker />
        {showData && sig ? (
          <div className={`home-data ${ap.readouts === 'full' ? 'full' : ''}`}>
            {ap.readouts === 'full' ? <DataDeck sig={sig} /> : <BandStrip bands={sig.bands} />}
          </div>
        ) : null}
        {!st.bluetooth && controller.simScene === null ? <Note tone="warn">{BLUETOOTH_UNAVAILABLE}</Note> : null}
        {st.bluetooth && st.bluetoothOff && !connected ? <Note tone="warn">{BLUETOOTH_OFF_TEXT}</Note> : null}
        {error && error.at !== 'replay' ? <Note tone="bad">{error.text}</Note> : null}
        {st.notice ? (
          <Note tone="warn">
            {st.notice}{' '}
            <Button size="small" variant="ghost" onClick={() => controller.dismissNotice()}>Dismiss</Button>
          </Note>
        ) : null}
        {st.engine === 'error' ? <Badge tone="bad">Engine problem</Badge> : null}
      </section>

      <div className="stat-row">
        <div className="stat flame" data-info="Practice streak: days in a row with a session. A rest day now and then does not break it.">
          <span className="n">{streak.current}</span>
          <span className="l">day streak</span>
        </div>
        <div className="stat" data-info={`Minutes this week, toward your weekly goal of ${weekGoal}. Change the goal in Progress.`}>
          <svg className="ring" viewBox="0 0 40 40" aria-hidden="true">
            <circle className="track" cx="20" cy="20" r="16" />
            <circle className="fill" cx="20" cy="20" r="16" strokeDasharray={`${weekFrac * 100.5} 100.5`} />
          </svg>
          <span className="l">{Math.round(week.minutes)} / {weekGoal} min</span>
        </div>
        <div className="stat" data-info="Sessions you have finished on this device.">
          <span className="n">{lite.filter((x) => x.completed).length}</span>
          <span className="l">sessions</span>
        </div>
      </div>

      <div className="section-title"><h2>Train</h2><a href="#/train" className="small">Everything</a></div>
      <TrainTiles compact groups={['wave', 'align']} onStart={train.start} busy={train.waiting} />
      {train.waiting ? <Note>Connecting your headset. The session starts as soon as the signal is ready.</Note> : null}
      {train.error ? <Note tone="bad">{train.error}</Note> : null}

      {sessions.data && sessions.data.length ? (
        <Card>
          <h2>Last time</h2>
          <div className="row split">
            <div>
              <div>{sessions.data[0].programName}</div>
              <div className="small dim">{fmtDateTime(sessions.data[0].startedAt)}</div>
            </div>
            <Button size="small" onClick={() => navigate(`history/${sessions.data?.[0].id}`)}>
              Open
            </Button>
          </div>
        </Card>
      ) : null}
      <p className="small dim build-stamp" data-testid="build-stamp">Build {__BUILD_STAMP__}</p>
    </div>
  );
}
