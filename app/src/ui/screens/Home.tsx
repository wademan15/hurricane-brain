import { useRef, useState } from 'react';
import { getProgram, recommendPrograms } from '../../training';
import { Badge, Button, Card, Icon, Note, Segmented } from '../components/kit';
import { visual } from '../direction';
import { BandStrip } from '../components/BandStrip';
import { DataDeck } from '../components/DataDeck';
import { SimScenePicker } from '../components/SimScene';
import { LiveOrb } from '../components/LiveOrb';
import { MODE_ICON, MODE_TINT } from '../components/modeLook';
import { useLiveSignal } from '../state/liveSignal';
import { dayOf, streaks, weekProgress } from '../../progress';
import { progressSettings } from '../../storage';
import { toLite } from './Progress';
import { MODE_NAMES, SESSION_MODE_IDS } from '../session/plan';
import { deviceText } from '../components/bits';
import { BLUETOOTH_UNAVAILABLE, HOME_COPY, MODE_TAGS, SESSION_MODE_COPY, WIRED_NOTE } from '../copy';
import { BLUETOOTH_OFF_TEXT } from '../../device';
import { fmtDateTime, fmtDuration } from '../measured';
import { useAppearance, useController, useProfile, useProfileInfo, useServices, useSettings, useAsync } from '../state/app';
import { useStarter } from '../state/start';
import { NEEDS_IAF_TEXT, needsIaf, isChild } from '../session/child';
import { ReadinessCard } from './Progress';
import { InterruptedSessions } from '../components/Interrupted';
import { heartTrainingSettings } from '../../storage';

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
  const { begin } = useStarter(navigate);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ at: string; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const recs = useAsync(() => storage.listRecordings(), []);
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
  const rec = profile ? recommendPrograms(profile)[0] : undefined;
  const recProgram = rec ? getProgram(rec.programId) : undefined;
  const muse = deviceText(st.muse, 'Headset');
  const strap = deviceText(st.strap, 'Chest strap');

  const openFile = async (file: File) => {
    await run('replay', async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await controller.startReplay(bytes, { label: file.name });
      navigate('session');
    });
  };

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
  const orbTap = () => {
    if (ready && !st.session && busy === null) void run('quick', () => begin({ kind: 'free' }));
    else if (st.bluetooth && !connected && !museBusy && busy === null) void run('muse', () => controller.connectMuse());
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
        {!st.session ? <InterruptedSessions onChange={() => { sessions.reload(); recs.reload(); }} /> : null}
        {showData ? null : (
          <div data-info="Your live orb. Each arc of the ring is one sensor on the headset and lights when it touches skin. The gold point glows with golden ratio alignment, the violet halo with octave alignment. When nothing is measured it rests.">
            <Orb sig={sig} state={sig ? 'live' : museBusy || waiting ? 'busy' : 'rest'} onClick={orbTap} />
          </div>
        )}
        <h1 tabIndex={-1} className="grad-text">{ready ? 'Ready when you are' : connected ? 'Almost there' : 'Be here'}</h1>
        <p className="status" role="status">{status}</p>
        <div className="cta">
          {st.session ? (
            <Button variant="primary" size="big" block onClick={() => navigate('session')}>Return to the session</Button>
          ) : connected ? (
            <Button variant="primary" size="big" block disabled={!ready || busy !== null} onClick={() => run('quick', () => begin({ kind: 'free' }))}>
              <span aria-hidden="true">▶ </span>Quick start: free session
            </Button>
          ) : st.rememberedMuse && !museBusy ? (
            <Button variant="primary" size="big" block disabled={!st.bluetooth || busy !== null} onClick={() => run('muse', () => controller.connectMuse({ remembered: true }))}>
              Reconnect {st.rememberedMuse}
            </Button>
          ) : (
            <Button variant="primary" size="big" block disabled={!st.bluetooth || museBusy || busy !== null} onClick={() => run('muse', () => controller.connectMuse())}>
              {museBusy ? 'Connecting' : 'Connect headset'}
            </Button>
          )}
        </div>
        <div className="device-pills">
          <span className={`pill ${muse.tone}`} data-info={`${muse.text}. ${WIRED_NOTE}`}>
            <i className="led" aria-hidden="true" />
            {st.muse.name ?? 'Headset'}
            {st.muse.battery !== null ? ` · ${Math.round(st.muse.battery)}%` : ''}
          </span>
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

      <div className="section-title"><h2>Sessions</h2><a href="#/sessions" className="small">All</a></div>
      <div className="mode-tiles">
        {SESSION_MODE_IDS.map((m) => (
          <button key={m} type="button" className="mode-tile" style={{ ['--tile' as string]: MODE_TINT[m] }} onClick={() => navigate('sessions')} data-info={SESSION_MODE_COPY[m].line}>
            <Icon name={MODE_ICON[m]} />
            <strong>{MODE_NAMES[m]}</strong>
            <span>{MODE_TAGS[m]}</span>
          </button>
        ))}
      </div>

      {/* The morning reading follows. */}
      {heartTrainingSettings(settings).readinessCard && !isChild(info.ageGroup) && !st.session ? <ReadinessCard navigate={navigate} /> : null}

      {recProgram && rec ? (
        <Card className="interactive">
          <span className="eyebrow gold">Recommended next</span>
          <h2 data-info={rec.reason}>{recProgram.name}</h2>
          {needsIaf(recProgram, info.ageGroup, profile) ? <p className="dim" role="status">{NEEDS_IAF_TEXT}</p> : null}
          <div className="row">
            <Button
              variant="gold"
              disabled={!ready || busy !== null || !!st.session || needsIaf(recProgram, info.ageGroup, profile)}
              onClick={() => run('prog', () => begin({ kind: 'program', req: { programId: recProgram.id } }))}
            >
              Start
            </Button>
            <Button variant="ghost" onClick={() => navigate(`programs/${recProgram.id}`)}>Open and adjust</Button>
          </div>
        </Card>
      ) : null}

      <Card>
        <h2 data-info="Replay runs a recorded session through the real engine, by the same path as a live headset. No device needed. Faster speeds play without sound.">Replay a recording</h2>
        <input
          ref={fileRef}
          type="file"
          hidden
          aria-label="Choose a recording file"
          accept=".hbraw,application/octet-stream"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void openFile(f);
          }}
        />
        <div className="row">
          <Button disabled={busy !== null || !!st.session} onClick={() => fileRef.current?.click()}>
            Open a recording file
          </Button>
          <Segmented
            label="Replay speed"
            value={settings.replaySpeed}
            onChange={(v) => settingsStore.update({ replaySpeed: v })}
            options={[{ value: 1, label: '1x with sound' }, { value: 4, label: '4x' }, { value: 'fast', label: 'As fast as possible' }]}
          />
        </div>
        {error && error.at === 'replay' ? <Note tone="bad">{error.text}</Note> : null}
        {recs.data && recs.data.length ? (
          <div className="stack" style={{ marginTop: 14 }}>
            <h4>Recorded on this device</h4>
            {recs.data.slice(0, 5).map((r) => (
              <div key={r.id} className="row split">
                <div>
                  <div>{r.label}</div>
                  <div className="small dim">
                    {fmtDateTime(r.createdAt)} · {fmtDuration(r.durationS)} · {r.sessions.map((s) => s.programName).join(', ') || 'no session'}
                  </div>
                </div>
                <Button
                  size="small"
                  disabled={busy !== null || !!st.session}
                  onClick={() =>
                    run('replay', async () => {
                      const bytes = await storage.getRecordingBytes(r.id);
                      if (!bytes) throw new Error('That recording is no longer on this device.');
                      await controller.startReplay(bytes, { label: r.label, sessionId: r.sessions[0]?.sessionId ?? null });
                      navigate('session');
                    })
                  }
                >
                  Replay
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </Card>

      {sessions.data && sessions.data.length ? (
        <Card>
          <h2>Last session</h2>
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
    </div>
  );
}
