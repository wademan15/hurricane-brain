import { TRAIN_STATE_BY_KEY } from '../train/states';
import { useTrainStart } from './Train';
import type { SoundStateKey } from '../../audio/settings';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { HurricaneView, StormView, stormForced, subscribeStormForced } from '../../viz';
import { getProgram, type RatingKey } from '../../training';
import { BlockTable } from '../components/BlockTable';
import { JournalForm } from '../components/Journal';
import { QuietGlow } from '../components/QuietGlow';
import { ZoneRating } from '../components/ZoneRating';
import { PHOTOSENSITIVITY } from '../copy';
import { Button, Card, FoldCard, Modal, Note, PageHeader } from '../components/kit';
import { StateLadderPanel } from '../components/StateLadder';
import { useLive } from '../components/LiveReadout';
import { layoutOf, sessionPalette, useResolvedMode } from '../themes';
import { LiveInstrument, useLostFor, usePhone } from '../components/LiveInstrument';
import { LivePicture, usePicture } from '../components/PicturePicker';
import { lookOf } from '../looks';
import { useLiveSignal } from '../state/liveSignal';
import { fmtDuration } from '../measured';
import { useAppearance, useController, useCoupling, useServices, useSettings } from '../state/app';
import { deviceText } from '../components/bits';
import { calibrationLines, MindStatus, SessionNotices } from '../components/MindStatus';
import { FirstSession } from '../components/FirstSession';
import { SessionResultsView } from '../components/ResultsView';
import { LiveHeadset } from '../components/LiveHeadset';
import { batteryLevel, useContactWatch } from '../state/fit';

const RATING_TEXT: Record<RatingKey, { q: string; lo: string; hi: string }> = {
  ease: { q: 'How easy was that?', lo: 'hard', hi: 'easy' },
  depth: { q: 'How deep did it feel?', lo: 'shallow', hi: 'deep' },
  pleasantness: { q: 'How pleasant was it?', lo: 'unpleasant', hi: 'pleasant' },
  emotion_intensity: { q: 'How strongly did you feel it?', lo: 'barely', hi: 'strongly' },
  calm: { q: 'How calm do you feel?', lo: 'not calm', hi: 'very calm' },
  alertness: { q: 'How alert do you feel?', lo: 'drowsy', hi: 'alert' },
  heartbeat_count: { q: 'How many heartbeats did you count?', lo: '', hi: '' },
};

function RatingSheet({ keys, onDone }: { keys: RatingKey[]; onDone: (r: Partial<Record<RatingKey, number>>) => void }) {
  const [vals, setVals] = useState<Partial<Record<RatingKey, number>>>({});
  const set = (k: RatingKey, v: number) => {
    setVals({ ...vals, [k]: v });
  };
  const complete = keys.every((x) => vals[x] !== undefined);
  return (
    <div className="stack" role="group" aria-label="Rate the last block">
      {keys.map((k) => k === 'heartbeat_count' ? (
        <label key={k} className="stack" style={{ gap: 6 }}>
          <span>{RATING_TEXT[k].q}</span>
          <input type="number" inputMode="numeric" min={0} max={400} step={1} data-testid="heartbeat-count"
            value={vals[k] ?? ''} onChange={(e) => { const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n) && n >= 0) set(k, Math.round(n)); }} />
          <span className="small" style={{ color: 'var(--live-subtle)' }}>Your own count, without touching your pulse. A guess is fine.</span>
        </label>
      ) : (
        <div key={k}>
          <div style={{ marginBottom: 6 }}>{RATING_TEXT[k].q}</div>
          <div className="ratebtns">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" aria-pressed={vals[k] === n} aria-label={`${RATING_TEXT[k].q} ${n} of 5`} onClick={() => set(k, n)}>
                {n}
              </button>
            ))}
          </div>
          <div className="row split small" style={{ color: 'var(--live-subtle)' }}>
            <span>1 {RATING_TEXT[k].lo}</span>
            <span>5 {RATING_TEXT[k].hi}</span>
          </div>
        </div>
      ))}
      <div className="row">
        <Button variant="primary" disabled={!complete} onClick={() => onDone(vals)}>Done</Button>
        <Button variant="ghost" onClick={() => onDone(vals)}>{Object.keys(vals).length ? 'Save what I answered' : 'Skip'}</Button>
      </div>
    </div>
  );
}

function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    const get = async () => {
      try {
        const l = await nav.wakeLock?.request('screen');
        if (l && !cancelled) lock = l;
        else await l?.release();
      } catch {
        /* not available or refused: the screen may dim, which is fine */
      }
    };
    void get();
    const onVis = () => document.visibilityState === 'visible' && void get();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release();
    };
  }, [on]);
}

/** The screen shown after a live session: what happened, and the short journal. */
function FinishedPanel({ navigate }: { navigate: (to: string) => void }) {
  const { controller } = useServices();
  const st = useController();
  const train = useTrainStart(navigate);
  const f = st.finished;
  if (!f) return null;
  const target = f.results?.target?.state as SoundStateKey | undefined;
  const again = target && TRAIN_STATE_BY_KEY[target] ? target : null;
  const asksZone = Boolean(f.stored && f.programId && getProgram(f.programId)?.asksZone);
  return (
    <div className="stack">
      <PageHeader title={f.programName} sub={<span data-testid="finished-summary">{fmtDuration(f.elapsedS)}{f.stored ? ', saved on this device' : ''}</span>} />
      {st.notice ? <Note tone="warn">{st.notice}</Note> : null}
      {asksZone ? (
        <Card>
          <ZoneRating value={f.zone ?? null} onRate={(v) => void controller.submitZone(v)} />
        </Card>
      ) : null}
      {f.results ? <SessionResultsView results={f.results} rows={f.keyRows} onReflect={f.stored && !asksZone ? (v) => void controller.submitReflection(v) : undefined} /> : null}
      {f.record ? <FoldCard title="Blocks" sub="Each part of the program, with its measures"><BlockTable record={f.record} /></FoldCard> : null}
      {!asksZone && f.stored && f.journalOpen ? (
        <Card>
          <JournalForm nowIso={() => new Date().toISOString()} onSave={(j) => void controller.submitJournal(j)} onSkip={() => void controller.submitJournal(null)} />
        </Card>
      ) : !asksZone && f.journal ? (
        <Card><p className="dim">Journal saved with the session.</p></Card>
      ) : null}
      <div className="ready-bar">
        {again ? (
          <Button variant="primary" onClick={() => { controller.dismissFinished(); train.start(again); }} data-testid="train-again">Train again</Button>
        ) : null}
        {f.stored ? (
          <Button variant={again ? undefined : 'primary'} onClick={() => { controller.dismissFinished(); navigate(`history/${f.sessionId}`); }}>Journey</Button>
        ) : null}
        <Button onClick={() => { controller.dismissFinished(); navigate('home'); }}>Done</Button>
      </div>
    </div>
  );
}

export function Session({ navigate }: { navigate: (to: string) => void }) {
  const { controller, view, settings: settingsStore } = useServices();
  const st = useController();
  const settings = useSettings();
  const live = useLive();
  const liveSig = useLiveSignal();
  // Kept mounted: the coupling service runs while the session screen is open.
  useCoupling();
  const ap = useAppearance();
  const mode = useResolvedMode(ap.mode);
  const [confirmStop, setConfirmStop] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [glowOpen, setGlowOpen] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const s = st.session;
  const replay = st.replay;
  const fin = st.finished;
  const sessionId = s?.id ?? null;
  useWakeLock(!!s && settings.keepScreenOn);
  const lostContact = useContactWatch(settings.fitCheck.contactLossS, !!s);
  const running = !!s || !!replay;
  const lostS = useLostFor(liveSig, !!s);

  // Never open the glow by itself when a new session starts.
  useEffect(() => {
    setGlowOpen(false);
  }, [sessionId]);

  // The live screen is the only thing in the tab order, and it takes focus when it opens.
  useEffect(() => {
    if (running) titleRef.current?.focus({ preventScroll: true });
  }, [running]);

  const motion = settings.reducedMotion === 'on' ? 'reduced' : settings.reducedMotion === 'off' ? 'full' : 'auto';
  // The storm model is the live picture. The earlier procedural hurricane is kept only as the
  // fallback for a device that cannot run the model.
  const hurricane = useMemo(
    () => <HurricaneView source={view} quality={settings.vizQuality} chance={settings.chanceDriver} motion={motion} showFieldNames={ap.technicalNames} />,
    [view, settings.vizQuality, settings.chanceDriver, motion, ap.technicalNames],
  );
  // Test rigs or users clicking "Run the storm model anyway" force the model without slow fallback.
  const forceVortex = useSyncExternalStore(subscribeStormForced, stormForced, () => false);
  // Test rigs with a software renderer also set a floor on storm steps per drawn frame, so a storm can form in the time a test has.
  const stormFloor = useMemo(() => { try { return Math.max(1, Math.min(10, Number(localStorage.getItem('cohereah.storm.floor')) || 1)); } catch { return 1; } }, []);
  // On a phone the vortex has a page to itself: no frequency labels on the picture (they are on the other pages).
  const phone = usePhone();
  const vortexDensity = ap.readouts === 'minimal' ? 'calm' : ap.readouts === 'full' && !phone ? 'data' : 'balanced';
  const chosen = usePicture();
  const picture = useMemo(
    () => chosen !== 'storm' ? (
      <LivePicture id={chosen} source={view} hub={controller.hub} density={vortexDensity} quality={settings.vizQuality} chance={settings.chanceDriver} motion={motion} fallback={hurricane} />
    ) : (
      <StormView
        key={forceVortex ? 'forced' : 'auto'}
        source={view}
        depth={view}
        link={controller.hub}
        density={vortexDensity}
        quality={settings.vizQuality}
        chance={settings.chanceDriver}
        motion={motion}
        fallback={hurricane}
        fallbackWhenSlow={!forceVortex}
        minStepsPerDraw={stormFloor}
      />
    ),
    [chosen, view, controller, vortexDensity, settings.vizQuality, settings.chanceDriver, motion, hurricane, forceVortex, stormFloor],
  );

  // A live session that has ended shows its summary and journal. A replay keeps the live screen.
  if (!s && !replay) {
    return fin ? <FinishedPanel navigate={navigate} /> : (
      <NoSession navigate={navigate} />
    );
  }

  const isReplay = s ? s.mode === 'replay' : true;
  const canGlow = !!s && !isReplay && s.programId === 'flow';
  const still = settings.reducedMotion === 'on'
    || (settings.reducedMotion === 'system' && typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  // Finished only when the engine has stopped sending frames (replay.ended), not when the recording's own end note was read: a backlog may still be draining.
  const replayDone = !s && !!replay && replay.ended;
  const museState = deviceText(st.muse, 'Headset');
  const reconnecting = st.muse.state === 'reconnecting' || st.strap.state === 'reconnecting';
  const title = replayDone ? 'Replay finished' : s ? (s.blockTitle ?? s.programName) : (replay?.label ?? 'Replay');
  const elapsed = s ? s.elapsedS : (fin?.elapsedS ?? null);
  const layout = layoutOf(ap.theme);
  const look = lookOf(ap.look);
  const exitReplay = () => {
    void controller.closeReplay();
    navigate('home');
  };
  const stopButton = replayDone ? (
    <Button size="small" variant="primary" onClick={exitReplay} aria-label="Exit the replay">Exit</Button>
  ) : (
    <Button size="small" variant="danger" onClick={() => setConfirmStop(true)} aria-label={isReplay ? 'Close replay' : 'Stop session'}>
      {isReplay ? 'Close' : 'Stop'}
    </Button>
  );

  const notes = (
    <>
      {replayDone ? (
        <div className="live-banner" data-testid="replay-finished" role="status">
          <strong>{replay?.error ? 'The recording could not be played.' : 'The recording has ended.'}</strong>{' '}
          <span className="live-sub">
            {replay?.error ? replay.error : 'Frames have stopped, so the picture is still and nothing is measured now. The numbers below show not measured.'}
          </span>
          <div className="row" style={{ marginTop: 8 }}>
            <Button size="small" variant="primary" onClick={exitReplay}>Exit</Button>
            <span className="live-sub small">Play again:</span>
            <Button size="small" onClick={() => void controller.replayAgain(1)}>1x with sound</Button>
            <Button size="small" onClick={() => void controller.replayAgain(4)}>4x</Button>
            <Button size="small" onClick={() => void controller.replayAgain('fast')}>As fast as possible (no sound)</Button>
          </div>
        </div>
      ) : null}
      {s?.mind && settings.mind.enabled ? <MindStatus mind={s.mind} showNumbers={ap.readouts === 'full'} /> : null}
      {s ? <LiveHeadset heart={live.heart} sessionType={s.sessionType ?? null} /> : null}
      {s?.mind?.result && s.mind.result.status !== 'off' && s.elapsedS - (s.mind.result.tEnd - s.tStart) < 30
        ? <Note>{calibrationLines(s.mind).join(' ')}</Note> : null}
      {s ? <SessionNotices lost={lostContact} battery={batteryLevel(st.muse.battery, settings.fitCheck.lowBatteryPct)} batteryPct={st.muse.battery} /> : null}
      {reconnecting ? <Note tone="warn">Reconnecting to the device ({museState.text}). Values show as not measured until data returns.</Note> : null}
      {s?.checkFit ? (
        <Note tone="warn">
          The signal has been poor for a while. Check the fit of the band.
        </Note>
      ) : null}
      {s?.guideOffNotice ? <Note>Follow the breath bar at {s.pacerBpm} breaths a minute. The guide sound is off; Settings turns it on.</Note> : null}
      {ap.stateLadder !== 'off' ? (
        <StateLadderPanel names={ap.stateLadder} coreg={false} simple={false} />
      ) : null}
      {s?.ratingRequest && !isReplay ? (
        <div style={{ margin: '8px 0 12px' }}>
          <RatingSheet keys={s.ratingRequest.keys} onDone={(r) => controller.rate(r)} />
        </div>
      ) : null}
    </>
  );

  const actions = s && !isReplay ? (
    <div className="live-actions" role="group" aria-label="Session controls">
      <button type="button" onClick={() => setNoteOpen(true)}>Mark moment</button>
      {s.kind === 'program' ? <button type="button" onClick={() => controller.skipBlock()}>Skip block</button> : null}
      <button type="button" aria-pressed={!st.soundOn} onClick={() => controller.setSoundOn(!st.soundOn)}>
        {st.soundOn ? 'Sound on' : 'Sound off'}
      </button>
      {s.kind === 'free' ? (
        <button type="button" aria-pressed={s.pacerBpm !== null} onClick={() => controller.setFreeBreathGuide(s.pacerBpm === null ? 6 : null)}>
          {s.pacerBpm === null ? 'Breath guide (6/min)' : 'Breath guide on'}
        </button>
      ) : null}
      <button type="button" onClick={() => navigate('dashboard')}>Custom dashboard</button>
    </div>
  ) : null;

  return (
    <div className="live" data-testid="live-session" data-state={replayDone ? 'finished' : 'running'} data-view="standard" data-layout={layout} data-readouts={ap.readouts} data-pal={sessionPalette(ap.session, mode)}>
      <LiveInstrument
        sig={liveSig}
        name={<>{isReplay && !replayDone ? 'Replay: ' : ''}{title}</>}
        time={`${elapsed !== null ? fmtDuration(elapsed) : ''}${s?.durationS ? ` / ${fmtDuration(s.durationS)}` : ''}`}
        target={s?.target ? { name: TRAIN_STATE_BY_KEY[s.target]?.name ?? s.target, holding: !!s.targetHolding, heldS: s.targetHeldS ?? 0, longestS: s.targetLongestS ?? 0, measured: !!s.targetMeasured, approach: s.targetApproach ?? null, tint: TRAIN_STATE_BY_KEY[s.target]?.tint } : null}
        opening={!isReplay ? s?.opening ?? null : null}
        titleRef={titleRef}
        view={ap.readouts === 'minimal' ? 'calm' : ap.readouts === 'standard' ? 'balanced' : 'full'}
        layout={look.layout}
        trace={look.trace}
        light={look.light}
        picture={<div className="inst-storm" key={ap.look}>{picture}</div>}
        tStart={s && !isReplay ? s.tStart : null}
        breathing={!!s?.breathGuide && !isReplay}
        extra={canGlow ? <button type="button" className="btn small" data-testid="open-glow" onClick={() => setGlowOpen(true)} data-info="Fills the screen with a soft light that follows this session and your breathing. Tap it to come back.">Glow</button> : null}
        overlay={s?.firstRun ? <FirstSession tStart={s.tStart} /> : null}
        stop={stopButton}
        soundOn={s && !isReplay ? st.soundOn : null}
        onSound={() => controller.setSoundOn(!st.soundOn)}
        tuning={s?.mind?.phase === 'calibrating' && s.mind.calibration.plannedS ? Math.min(1, s.mind.calibration.elapsedS / s.mind.calibration.plannedS) : null}
        lostS={isReplay ? 0 : lostS}
        onReconnect={() => { void controller.connectMuse().catch(() => {}); }}
        onEnd={() => setConfirmStop(true)}
        urgent={
          <>
            {s?.ratingRequest && !isReplay ? <div className="inst-urgent"><RatingSheet keys={s.ratingRequest.keys} onDone={(r) => controller.rate(r)} /></div> : null}
            {replayDone ? <div className="inst-urgent">{notes}</div> : null}
          </>
        }
        more={
          <div className="stack">
            {replayDone ? null : notes}
            {actions}
            {s?.tether || s?.guidance ? <p className="live-sub">{s?.tether} {s?.guidance}</p> : null}
          </div>
        }
      />

      {canGlow && glowOpen && !s?.ratingRequest ? (
        <QuietGlow controller={controller} level={lostS > 0 ? null : s?.output?.reward.level ?? null} still={still} onClose={() => setGlowOpen(false)} />
      ) : null}

      {!settings.photoNoticeSeen ? (
        <Modal
          title="Before the picture"
          onClose={() => settingsStore.update({ photoNoticeSeen: true })}
          actions={
            <Button variant="primary" onClick={() => settingsStore.update({ photoNoticeSeen: true })}>Continue</Button>
          }
        >
          <ul>{PHOTOSENSITIVITY.map((t) => <li key={t} style={{ marginBottom: 8 }}>{t}</li>)}</ul>
        </Modal>
      ) : null}

      {noteOpen ? (
        <Modal
          title="Mark this moment"
          onClose={() => setNoteOpen(false)}
          actions={
            <>
              <Button variant="ghost" onClick={() => setNoteOpen(false)}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() => {
                  controller.addNote(noteText.trim() || 'marked moment');
                  setNoteText('');
                  setNoteOpen(false);
                }}
              >
                Save mark
              </Button>
            </>
          }
        >
          <input type="text" aria-label="Note" placeholder="Leave empty to just mark the time" value={noteText} onChange={(e) => setNoteText(e.target.value)} />
        </Modal>
      ) : null}

      {confirmStop ? (
        <Modal
          title={isReplay ? 'Close the replay?' : 'Stop the session?'}
          onClose={() => setConfirmStop(false)}
          actions={
            <>
              <Button variant="ghost" onClick={() => setConfirmStop(false)}>Keep going</Button>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmStop(false);
                  if (isReplay) exitReplay();
                  else void controller.stop();
                }}
              >
                {isReplay ? 'Close replay' : 'Stop and save'}
              </Button>
            </>
          }
        >
          <p className="dim">{isReplay ? 'Nothing from a replay is saved.' : 'What was measured so far is saved on this device.'}</p>
        </Modal>
      ) : null}
    </div>
  );
}

/** Shown at #/session with nothing running. If the page was reloaded or stopped mid-session, says where the data went. */
function NoSession({ navigate }: { navigate: (to: string) => void }) {
  const { storage } = useServices();
  const [cut, setCut] = useState(false);
  useEffect(() => {
    let live = true;
    storage.listRecordings().then((rs) => {
      const last = rs.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      if (live && last && last.sessions.some((x) => x.tEnd === null)) setCut(true);
    }, () => {});
    return () => { live = false; };
  }, [storage]);
  return (
    <div>
      <PageHeader title={cut ? 'Your last session was cut short' : 'No session running'} />
      <Card>
        {cut ? <p>The page closed or reloaded during the session. Everything recorded up to then is kept in History, under Recordings, and can be replayed.</p> : null}
        <p className="dim">Start a free session or a program from Home, or open a recording to replay.</p>
        <div className="row">
          <Button variant="primary" onClick={() => navigate('home')}>Go to Home</Button>
          {cut ? <Button onClick={() => navigate('history')}>Open History</Button> : null}
        </div>
      </Card>
    </div>
  );
}
