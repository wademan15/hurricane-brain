import { TRAIN_STATE_BY_KEY } from '../train/states';
import { useTrainStart } from './Train';
import type { SoundStateKey } from '../../audio/settings';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { HurricaneView, SpectrumView, StormView, stormForced, subscribeStormForced } from '../../viz';
import type { RatingKey } from '../../training';
import { BlockTable } from '../components/BlockTable';
import { CascadeStates, StateStrip } from '../components/Cascades';
import { JournalForm } from '../components/Journal';
import { GLOSSARY, PHOTOSENSITIVITY } from '../copy';
import { Button, Card, Modal, Note, PageHeader, Segmented, StateIcon } from '../components/kit';
import { StateLadderPanel } from '../components/StateLadder';
import { AlignmentDetails, AlignmentTrio, HeartLine, PeaksLine, SignalLine, useLive } from '../components/LiveReadout';
import { AlignmentBars, CascadeChips, OneLine, StepStones, WordsTrio } from '../components/LiveVariants';
import { plainSentence } from '../stateStatus';
import { layoutOf, sessionPalette, useResolvedMode } from '../themes';
import { HemisphereTable, PairTable } from '../components/LiveDetails';
import { LiveInstrument, useLostFor, usePhone } from '../components/LiveInstrument';
import { lookOf } from '../looks';
import { useLiveSignal } from '../state/liveSignal';
import { summarizeSignal, fmtDuration } from '../measured';
import { useAppearance, useController, useCoupling, useProfileInfo, useServices, useSettings } from '../state/app';
import { simpleViewOn } from '../session/child';
import { deviceText } from '../components/bits';
import { calibrationLines, MindStatus, SessionNotices } from '../components/MindStatus';
import { FirstSession } from '../components/FirstSession';
import type { FirstCue } from '../state/firstCues';
import { SessionResultsView } from '../components/ResultsView';
import { LiveHeadset } from '../components/LiveHeadset';
import { batteryLevel, useContactWatch } from '../state/fit';

type Panel = 'none' | 'spectrum' | 'details' | 'signal';

/**
 * After this much session time with no mains frequency, the line says none was found rather than
 * "detecting". The engine decides within its own detection window (hb-engine `mains_detect_s`,
 * 4 s); this allows two and a half of those.
 */
const MAINS_NOT_FOUND_AFTER_S = 10;

function mainsText(slow: { t: number; mains_hz: number | null } | null): string {
  if (slow?.mains_hz != null) return `Mains ${slow.mains_hz} Hz`;
  if (slow && slow.t >= MAINS_NOT_FOUND_AFTER_S) return 'No mains line found';
  return 'Mains: detecting';
}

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

/** Dims the screen after a quiet spell and brings it back on any touch, key or pointer move. */
function useDim(afterS: number | null, active: boolean): boolean {
  const [dimmed, setDimmed] = useState(false);
  useEffect(() => {
    if (!active || afterS === null) return;
    let t: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(t);
      t = setTimeout(() => setDimmed(true), afterS * 1000);
    };
    const wake = () => {
      setDimmed(false);
      arm();
    };
    arm();
    const ev = ['pointerdown', 'pointermove', 'keydown', 'touchstart'] as const;
    ev.forEach((e) => window.addEventListener(e, wake, { passive: true }));
    return () => {
      clearTimeout(t);
      ev.forEach((e) => window.removeEventListener(e, wake));
    };
  }, [afterS, active]);
  return dimmed && active && afterS !== null;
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
  return (
    <div className="stack">
      <PageHeader title="Session finished" />
      <Card>
        <p className="dim" data-testid="finished-summary">
          {f.programName} · {fmtDuration(f.elapsedS)}
          {f.stored ? ' · saved on this device' : ''}
        </p>
        {f.record ? <BlockTable record={f.record} /> : null}
        {st.notice ? <Note tone="warn">{st.notice}</Note> : null}
      </Card>
      {f.results ? <SessionResultsView results={f.results} rows={f.keyRows} onReflect={f.stored ? (v) => void controller.submitReflection(v) : undefined} /> : null}
      {f.stored && f.journalOpen ? (
        <Card>
          <JournalForm nowIso={() => new Date().toISOString()} onSave={(j) => void controller.submitJournal(j)} onSkip={() => void controller.submitJournal(null)} />
        </Card>
      ) : f.journal ? (
        <Card><p className="dim">Journal saved with the session.</p></Card>
      ) : null}
      <div className="row">
        {again ? (
          <Button variant="primary" onClick={() => { controller.dismissFinished(); train.start(again); }} data-testid="train-again">Train {TRAIN_STATE_BY_KEY[again].name} again</Button>
        ) : null}
        {f.stored ? (
          <Button variant={again ? undefined : 'primary'} onClick={() => { controller.dismissFinished(); navigate(`history/${f.sessionId}`); }}>Open in Journey</Button>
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
  const info = useProfileInfo();
  const live = useLive();
  const liveSig = useLiveSignal();
  // Kept mounted: the coupling service runs while the session screen is open.
  useCoupling();
  const ap = useAppearance();
  const mode = useResolvedMode(ap.mode);
  const [panel, setPanel] = useState<Panel>('none');
  const [site, setSite] = useState('temporal');
  const [eyesClosed, setEyesClosed] = useState(() => settings.soundOnly);
  const [confirmStop, setConfirmStop] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [showNumbers, setShowNumbers] = useState(false);
  const [details, setDetails] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const eyesBtn = useRef<HTMLButtonElement>(null);
  const eyesOpener = useRef<HTMLElement | null>(null);
  const s = st.session;
  const replay = st.replay;
  const fin = st.finished;
  useWakeLock(!!s && settings.keepScreenOn);
  const lostContact = useContactWatch(settings.fitCheck.contactLossS, !!s);
  const running = !!s || !!replay;
  const lostS = useLostFor(liveSig, !!s);
  // The first session's cues keep the screen bright until "Close your eyes.".
  const [firstCue, setFirstCue] = useState<FirstCue | null>(null);
  const guiding = !!s?.firstRun && !s.finished && firstCue !== 'eyes' && firstCue !== 'done';
  const dimmed = useDim(ap.dim === 'off' ? null : Number(ap.dim), running && !guiding);

  // The live screen is the only thing in the tab order, and it takes focus when it opens.
  useEffect(() => {
    if (running) titleRef.current?.focus({ preventScroll: true });
  }, [running]);

  // Eyes closed: focus goes to the overlay, Escape leaves it, and focus returns to what opened it.
  useEffect(() => {
    if (eyesClosed) {
      eyesOpener.current = (document.activeElement as HTMLElement | null) ?? null;
      eyesBtn.current?.focus();
    }
  }, [eyesClosed]);
  const leaveEyesClosed = () => {
    setEyesClosed(false);
    setTimeout(() => {
      const t = eyesOpener.current;
      if (t && t.isConnected && t !== document.body) t.focus();
      else titleRef.current?.focus();
    }, 0);
  };
  // Escape closes the open panel and returns to its tab; in eyes closed it leaves that mode.
  // One listener for the life of the screen, reading the latest state from a ref, so a stream of
  // re-renders from the engine can never leave a gap in which Escape is not heard.
  const escRef = useRef<() => boolean>(() => false);
  useEffect(() => {
    escRef.current = () => {
    if (eyesClosed) {
      leaveEyesClosed();
      return true;
    }
    if (panel !== 'none') {
      const id = `panel-tab-${panel}`;
      setPanel('none');
      setTimeout(() => document.getElementById(id)?.focus(), 0);
      return true;
    }
    return false;
  };
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      if (escRef.current()) e.preventDefault();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const sig = summarizeSignal(live.slow);
  const motion = settings.reducedMotion === 'on' ? 'reduced' : settings.reducedMotion === 'off' ? 'full' : 'auto';
  // The storm model is the live picture. The earlier procedural hurricane is kept only as the
  // fallback for a device that cannot run the model.
  const hurricane = useMemo(
    () => <HurricaneView source={view} quality={settings.vizQuality} chance={settings.chanceDriver} motion={motion} showFieldNames={ap.technicalNames} />,
    [view, settings.vizQuality, settings.chanceDriver, motion, ap.technicalNames],
  );
  // Test rigs with a software renderer set this so the picture under test is never swapped out.
  const forceVortex = useSyncExternalStore(subscribeStormForced, stormForced, () => false);
  // Test rigs with a software renderer also set a floor on storm steps per drawn frame, so a storm can form in the time a test has.
  const stormFloor = useMemo(() => { try { return Math.max(1, Math.min(10, Number(localStorage.getItem('cohereah.storm.floor')) || 1)); } catch { return 1; } }, []);
  // On a phone the vortex has a page to itself: no frequency labels on the picture (they are on the other pages).
  const phone = usePhone();
  const vortexDensity = ap.readouts === 'minimal' ? 'calm' : ap.readouts === 'full' && !phone ? 'data' : 'balanced';
  const picture = useMemo(
    () => (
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
    [view, controller, vortexDensity, settings.vizQuality, settings.chanceDriver, motion, hurricane, forceVortex, stormFloor],
  );

  // A live session that has ended shows its summary and journal. A replay keeps the live screen.
  if (!s && !replay) {
    return fin ? <FinishedPanel navigate={navigate} /> : (
      <NoSession navigate={navigate} />
    );
  }

  const isReplay = s ? s.mode === 'replay' : true;
  // Finished only when the engine has stopped sending frames (replay.ended), not when the recording's own end note was read: a backlog may still be draining.
  const replayDone = !s && !!replay && replay.ended;
  const out = s?.output ?? null;
  const block = out?.block ?? null;
  const museState = deviceText(st.muse, 'Headset');
  const reconnecting = st.muse.state === 'reconnecting' || st.strap.state === 'reconnecting';
  const heartExpected = st.strap.state === 'streaming' || st.strap.state === 'reconnecting' || (st.streams?.chest_strap ?? null) !== null;
  const title = replayDone ? 'Replay finished' : s ? (s.blockTitle ?? s.programName) : (replay?.label ?? 'Replay');
  const elapsed = s ? s.elapsedS : (fin?.elapsedS ?? null);
  const simple = simpleViewOn(ap, info.ageGroup);
  const plain = plainSentence(live, sig.level);
  const layout = layoutOf(ap.theme);
  const instrument = !simple;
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
      {s?.mind && settings.mind.enabled ? <MindStatus mind={s.mind} showNumbers={showNumbers || ap.readouts === 'full'} /> : null}
      {s ? <LiveHeadset heart={live.heart} sessionType={s.sessionType ?? null} /> : null}
      {s?.mind?.result && s.mind.result.status !== 'off' && s.elapsedS - (s.mind.result.tEnd - s.tStart) < 30
        ? <Note>{calibrationLines(s.mind).join(' ')}</Note> : null}
      {s ? <SessionNotices lost={lostContact} battery={batteryLevel(st.muse.battery, settings.fitCheck.lowBatteryPct)} batteryPct={st.muse.battery} /> : null}
      {reconnecting ? <Note tone="warn">Reconnecting to the device ({museState.text}). Values show as not measured until data returns.</Note> : null}
      {s?.checkFit ? (
        <Note tone="warn">
          The signal has been poor for a while. Check the fit of the band.{' '}
          <Button size="small" onClick={() => { setShowNumbers(true); setPanel('signal'); }}>
            Show signal check
          </Button>
        </Note>
      ) : null}
      {s?.guideOffNotice ? <Note>This block breathes at {s.pacerBpm} breaths a minute. Turn on the guide sound in Settings to hear it.</Note> : s?.pacerBpm ? <Note>Breath guide: {s.pacerBpm} breaths a minute.</Note> : null}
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

  const numbers = (
    <>
      {panel === 'spectrum' ? (
        <div>
          <div className="row" style={{ marginBottom: 6 }}>
            <Segmented label="Spectrum site" value={site} onChange={setSite} options={['temporal', 'frontal', 'all', 'TP9', 'AF7', 'AF8', 'TP10'].map((v) => ({ value: v, label: v }))} />
          </div>
          <div className="live-panel">
            <SpectrumView source={controller.hub} site={site} />
          </div>
        </div>
      ) : null}
      {panel === 'details' ? (
        <div className="stack" style={{ marginBottom: 8 }}>
          <h2 className="h-sm">Pairs and the controls</h2>
          <PairTable slow={live.slow} harmonicsCount={settings.harmonicsCount} />
          <h2 className="h-sm">Left and right</h2>
          <HemisphereTable slow={live.slow} />
          <p className="small live-sub">
            {mainsText(live.slow)} · individual alpha {live.slow?.iaf_hz != null ? `${live.slow.iaf_hz.toFixed(2)} Hz` : 'not set'} · the hurricane and blooms follow chance {settings.chanceDriver.toUpperCase()}.
          </p>
        </div>
      ) : null}
      {panel === 'signal' ? (
        <div className="stack" style={{ marginBottom: 8 }}>
          {sig.channels.length ? (
            sig.channels.map((c) => (
              <div key={c.name} className="small">
                <strong>{c.name}</strong>: {c.usable ? 'usable' : `${c.reason}. ${c.fix ?? ''}`}
              </div>
            ))
          ) : (
            <p className="live-sub">Signal not measured (no frames arriving).</p>
          )}
        </div>
      ) : null}

      {ap.readouts === 'minimal' ? (
        <OneLine live={live} words={!ap.showNumbers} driver={settings.chanceDriver} />
      ) : layout === 'grid' ? (
        <>
          <AlignmentBars live={live} words={!ap.showNumbers} />
          <CascadeChips live={live} />
        </>
      ) : layout === 'tile' ? (
        <>
          <OneLine live={live} words={!ap.showNumbers} driver={settings.chanceDriver} />
          <StepStones live={live} />
        </>
      ) : layout === 'window' ? (
        <>
          <p className="window-sentence" role="status">{plain.line}</p>
          <OneLine live={live} words={!ap.showNumbers} driver={settings.chanceDriver} />
        </>
      ) : (
        <AlignmentTrio live={live} words={!ap.showNumbers} driver={settings.chanceDriver} />
      )}
      {ap.readouts === 'minimal' ? null : (
        <>
      <details className="live-details" open={details} onToggle={(e) => setDetails((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>Details: states, chance and the precise terms</summary>
        <div className="stack">
          <CascadeStates live={live} tStart={s?.tStart ?? null} />
          <AlignmentDetails live={live} chanceDriver={settings.chanceDriver} />
          <dl className="small live-glossary">
            {GLOSSARY.map((g) => <div key={g.term}><dt>{g.term}</dt><dd>{g.text}</dd></div>)}
          </dl>
        </div>
      </details>
      {ap.readouts === 'full' ? (
        <div className="chips" style={{ marginTop: 8 }}>
          <PeaksLine live={live} harmonicsCount={settings.harmonicsCount} />
          <HeartLine live={live} heartExpected={heartExpected} />
        </div>
      ) : null}
        </>
      )}

      <div className="live-tabs" role="group" aria-label="Panels">
        {(['spectrum', 'details', 'signal'] as const).map((p) => (
          <button key={p} id={`panel-tab-${p}`} type="button" aria-pressed={panel === p} onClick={() => setPanel(panel === p ? 'none' : p)}>
            {p === 'spectrum' ? 'Spectrum' : p === 'details' ? 'Pairs' : 'Signal'}
          </button>
        ))}
      </div>
      {s && out && out.feedback && s.kind === 'program' ? (
        <p className="small" style={{ color: 'var(--live-subtle)' }}>
          Reward level {Math.round(out.reward.level * 100)}%{out.reward.gated ? `, withheld (${out.reward.why ?? 'gated'})` : ''} (from your measurements, smoothed over {out.reward.tauS} s).
        </p>
      ) : null}
      {replayDone && fin?.record ? <BlockTable record={fin.record} /> : null}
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
    </div>
  ) : null;

  return (
    <div className="live" data-testid="live-session" data-state={replayDone ? 'finished' : 'running'} data-view={simple ? 'simple' : 'standard'} data-layout={layout} data-readouts={ap.readouts} data-pal={sessionPalette(ap.session, mode)}>
      {instrument ? (
        <div inert={eyesClosed}>
          <LiveInstrument
            sig={liveSig}
            name={<>{isReplay && !replayDone ? 'Replay: ' : ''}{title}</>}
            time={`${elapsed !== null ? fmtDuration(elapsed) : ''}${s?.durationS ? ` of ${fmtDuration(s.durationS)}` : ''}`}
            target={s?.target ? { name: TRAIN_STATE_BY_KEY[s.target]?.name ?? s.target, holding: !!s.targetHolding, heldS: s.targetHeldS ?? 0, measured: !!s.targetMeasured } : null}
            titleRef={titleRef}
            view={ap.readouts === 'minimal' ? 'calm' : ap.readouts === 'standard' ? 'balanced' : 'full'}
            layout={look.layout}
            trace={look.trace}
            light={look.light}
            picture={<div className="inst-storm" key={ap.look}>{picture}</div>}
            tStart={s && !isReplay ? s.tStart : null}
            overlay={s?.firstRun ? <FirstSession tStart={s.tStart} onCue={setFirstCue} /> : null}
            stop={stopButton}
            soundOn={s && !isReplay ? st.soundOn : null}
            onSound={() => controller.setSoundOn(!st.soundOn)}
            onEyesClosed={() => setEyesClosed(true)}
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
        </div>
      ) : (
      <>
      <div className="live-stage" inert={eyesClosed}>
        {picture}
        <div className="live-top">
          {stopButton}
          <h1 className="title" tabIndex={-1} ref={titleRef}>
            {isReplay && !replayDone ? 'Replay: ' : ''}
            {title}
            <small>
              {elapsed !== null ? fmtDuration(elapsed) : ''}
              {s?.durationS ? ` of ${fmtDuration(s.durationS)}` : ''}
              {block ? ` · block ${block.index + 1}${out?.blockRemainingS != null ? `, ${fmtDuration(out.blockRemainingS)} left` : ''}` : ''}
              {block && !block.feedback ? ' · sound is not following you in this block' : ''}
            </small>
          </h1>
          <Button size="small" onClick={() => setEyesClosed(true)} aria-label="Eyes closed mode: dim the screen">
            Eyes closed
          </Button>
        </div>
        <div className="live-guide" aria-live="polite">
          {s?.tether ? <div className="tether">{s.tether}</div> : null}
          {s?.guidance}
        </div>
        {s?.firstRun ? <FirstSession tStart={s.tStart} onCue={setFirstCue} /> : null}
      </div>

      <div className="live-dock" inert={eyesClosed}>
        <div className="live-strip">
          <SignalLine live={live} compact />
          <StateStrip live={live} tStart={s?.tStart ?? null} />
        </div>
        {simple ? (
          <div className="simple-view" data-testid="simple-view">
            <div className="simple-word" role="status">
              {plain.icon ? <StateIcon kind={plain.icon} /> : null}
              <span>{plain.word}</span>
            </div>
            <p className="simple-line">{plain.line}</p>
            <WordsTrio live={live} driver={settings.chanceDriver} />
            {notes}
            <div className="simple-actions">
              {stopButton}
              {s && !isReplay ? (
                <Button aria-pressed={!st.soundOn} onClick={() => controller.setSoundOn(!st.soundOn)}>{st.soundOn ? 'Sound on' : 'Sound off'}</Button>
              ) : null}
              <Button onClick={() => setEyesClosed(true)}>Eyes closed</Button>
              <Button aria-expanded={showNumbers} onClick={() => setShowNumbers(!showNumbers)}>{showNumbers ? 'Hide the numbers' : 'Show the numbers'}</Button>
            </div>
            {showNumbers ? <div className="simple-numbers">{numbers}</div> : null}
          </div>
        ) : (
          <>
            {notes}
            {numbers}
          </>
        )}
        {!simple ? actions : null}
      </div>
      </>
      )}

      {dimmed && !eyesClosed && !instrument ? <div className="dim-veil" data-testid="dim-veil" aria-hidden="true" /> : null}

      {eyesClosed ? (
        <button
          type="button"
          ref={eyesBtn}
          className="eyes-closed"
          style={{ opacity: 1 - Math.min(0.5, settings.eyesClosedLevel) }}
          onClick={leaveEyesClosed}
          aria-label="Screen is dark. Tap anywhere, or press Enter or Escape, to look at the screen again."
        >
          <span className="sr-only">Look at the screen again</span>
        </button>
      ) : null}

      {!settings.photoNoticeSeen && !eyesClosed ? (
        <Modal
          title="Before the picture"
          onClose={() => settingsStore.update({ photoNoticeSeen: true })}
          actions={
            <>
              <Button onClick={() => { settingsStore.update({ photoNoticeSeen: true, soundOnly: true }); setEyesClosed(true); }}>Sound only, screen dark</Button>
              <Button variant="primary" onClick={() => settingsStore.update({ photoNoticeSeen: true })}>Continue</Button>
            </>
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
