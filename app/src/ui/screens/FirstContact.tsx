/**
 * Tune in: the guided first contact with a Muse (the device engineer's ten-minute checklist,
 * team/reviews/muse-device-engineer.md), one step per screen. Each screen has one line, the live
 * measurement as its hero, a thin step indicator, Back and Skip. Every verdict is computed by the
 * pure judges in ../firstContact/judges.ts from engine frames and link events, timed with real
 * clocks: the engine's frame clock for the signal, the wall clock for the link.
 *
 * The raw recording of the connection starts at connect (the headset log keeps it), so "Save
 * recording" at the end holds the whole run. In simulator mode the result card says so.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { HeartFrame, SlowFrame } from '../../engine/frames';
import { SIM_DEVICE_NAME } from '../../device/sim/simMuse';
import { SenticVoice } from '../../sentics/sound';
import { FIRST_CONTACT_KEEP, type FirstContactRecord } from '../../storage';
import { Button, download, Icon } from '../components/kit';
import { HeadDiagram } from '../components/FitCoach';
import { saveHeadsetLog, useLinkInfo } from '../components/HeadsetLog';
import { visual } from '../direction';
import { allUsable, FIT_GAP_S } from '../state/fit';
import { useController, useServices, useSettings } from '../state/app';
import {
  alphaDb, judgeBlink, judgeDrop, judgeEar, judgeEyes, judgeFit, judgeFound, judgeHeart, judgeJaw, judgeTable,
  heartMean, keyNumber, namedSensor, NO_BLINK, NO_DROP, NO_EAR, NO_EYES, NO_FIT, NO_HEART, NO_JAW, NO_TABLE,
  stepBlink, stepDrop, stepEar, stepEyes, stepFit, stepHeart, stepJaw, stepTable, whereOf,
  type EyesPhase, type Outcome, type StepId, type StepResult,
} from '../firstContact/judges';
import { FC_PARAMS as P } from '../firstContact/params';
import { platformLines } from '../firstContact/platform';
import { AlphaPlot, type AlphaPoint, type PhaseMark } from '../firstContact/AlphaPlot';
import { FcTraces } from '../firstContact/Traces';
import './firstContact.css';

type Screen = 'prepare' | 'found' | 'table' | 'fit' | 'eyes' | 'heart' | 'drop' | 'done';
const SCREENS: Screen[] = ['prepare', 'found', 'table', 'fit', 'eyes', 'heart', 'drop', 'done'];
/** The results each screen produces (Skip marks these as skipped). */
const PRODUCES: Record<Screen, StepId[]> = {
  prepare: [], found: ['found'], table: ['table'], fit: ['fit', 'ear', 'jaw', 'blink'], eyes: ['eyes'], heart: ['heart'], drop: ['drop'], done: [],
};
const STEP_NAME: Record<StepId, string> = {
  prepare: 'Prepare', found: 'Found', table: 'On the table', fit: 'Fit', ear: 'Left ear lift', jaw: 'Jaw clench', blink: 'Blinks', eyes: 'Eyes closed', heart: 'Heart', drop: 'Drop and return',
};
const OUTCOME_WORD: Record<Outcome, string> = { pass: 'Pass', note: 'Note', fail: 'Fail', not_measured: 'Not measured', skipped: 'Skipped' };

const nowMs = () => performance.now();
const fmtS = (ms: number) => `${ms < 10_000 ? (ms / 1000).toFixed(1) : Math.round(ms / 1000)} s`;

// ---- small live pieces ---------------------------------------------------------------------------

/** The latest slow frame, dropped when frames stop for FIT_GAP_S (never shown as current when old). */
function useSlow(): SlowFrame | null {
  const { controller } = useServices();
  const [slow, setSlow] = useState<SlowFrame | null>(() => {
    const l = controller.hub.latest();
    return l.slow && l.slowAt !== null && nowMs() / 1000 - l.slowAt <= FIT_GAP_S ? l.slow : null;
  });
  useEffect(() => {
    let at = nowMs();
    const timer = setInterval(() => {
      if (nowMs() - at > FIT_GAP_S * 1000) setSlow(null);
    }, 500);
    const off = controller.hub.subscribe((f) => {
      if (f.kind !== 'slow') return;
      at = nowMs();
      setSlow(f);
    });
    return () => {
      clearInterval(timer);
      off();
    };
  }, [controller]);
  return slow;
}

/** Calls `fn` with every slow and heart frame while mounted (the latest `fn` is used). */
function useFrames(fn: (f: SlowFrame | HeartFrame) => void): void {
  const { controller } = useServices();
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => controller.hub.subscribe((f) => {
    if (f.kind === 'slow' || f.kind === 'heart') ref.current(f);
  }), [controller]);
}

/** Wall clock, ticking 4 times a second while `on` (for timers the person started). */
function useClock(on: boolean): number {
  const [t, setT] = useState(nowMs);
  useEffect(() => {
    if (!on) return;
    setT(nowMs());
    const id = setInterval(() => setT(nowMs()), 250);
    return () => clearInterval(id);
  }, [on]);
  return t;
}

/** A thin ring for a timer the person started; the number in it is the seconds left. */
function Ring({ frac, label, sub }: { frac: number; label: ReactNode; sub?: string }) {
  const c = 2 * Math.PI * 52;
  return (
    <div className="fc-ring" data-info="Time left in this step, on the clock of this device.">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle className="fc-ring-track" cx="60" cy="60" r="52" />
        <circle className="fc-ring-fill" cx="60" cy="60" r="52" strokeDasharray={`${Math.max(0, Math.min(1, frac)) * c} ${c}`} />
      </svg>
      <div className="fc-ring-text">
        <span className="fc-big">{label}</span>
        {sub ? <span className="fc-unit">{sub}</span> : null}
      </div>
    </div>
  );
}

/** The four sensors on the head, lit only from the engine's per-channel contact, and their raw traces. */
function LiveSensors({ slow, traces = true, head = true }: { slow: SlowFrame | null; traces?: boolean; head?: boolean }) {
  const usable = Object.fromEntries((slow?.quality ?? []).map((q) => [q.name, q.why === 'warming_up' || q.why === 'no_data' ? undefined : q.usable]));
  const Head = visual('HeadDiagram', HeadDiagram);
  return (
    <div className="fc-sensors">
      {head ? <div className="fc-head" data-info="Each sensor lights from its measured contact. Dim means not judged yet."><Head usable={usable} /></div> : null}
      {/* The trace is drawn only while frames are current: a lost link shows no signal, never the last seconds again. */}
      {traces ? slow ? <FcTraces sensors={slow.quality.map((q) => ({ name: q.name, usable: q.usable }))} /> : <div className="fc-nosignal">No EEG arriving</div> : null}
    </div>
  );
}

function Verdict({ r }: { r: Pick<StepResult, 'outcome' | 'line'> }) {
  return (
    <p className={`fc-verdict ${r.outcome}`} role="status" data-testid="fc-verdict" data-outcome={r.outcome}>
      <OutcomeMark outcome={r.outcome} />
      <span>{r.line}</span>
    </p>
  );
}

/** Shape and word, never colour alone. */
function OutcomeMark({ outcome }: { outcome: Outcome }) {
  const d = outcome === 'pass' ? 'M5 12.5l4.5 4.5L19 7.5' : outcome === 'fail' ? 'M7 7l10 10M17 7L7 17' : outcome === 'note' ? 'M12 6v8M12 18h.01' : 'M6 12h12';
  return (
    <span className="fc-mark">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
      <span className="fc-mark-word">{OUTCOME_WORD[outcome]}</span>
    </span>
  );
}

// ---- the flow -------------------------------------------------------------------------------------

interface StepProps {
  finish: (results: StepResult[]) => void;
  results: Partial<Record<StepId, StepResult>>;
}

export function FirstContact({ navigate }: { navigate: (to: string) => void }) {
  const { controller, settings: store } = useServices();
  const st = useController();
  const [screen, setScreen] = useState<Screen>(() => (controller.getState().muse.state === 'streaming' ? 'found' : 'prepare'));
  const [results, setResults] = useState<Partial<Record<StepId, StepResult>>>({});
  const idx = SCREENS.indexOf(screen);

  // Choosing to first sample, measured here: the headset log turns 'connecting' when a headset is
  // chosen in Chrome's list; the scope receives the first EEG sample. Both callbacks are synchronous.
  const timing = useRef<{ tapped: boolean; chooseAt: number | null; firstAt: number | null }>({ tapped: false, chooseAt: null, firstAt: null });
  const [chooseToFirst, setChooseToFirst] = useState<number | null>(null);
  useEffect(() => {
    const offInfo = controller.subscribeLinkInfo(() => {
      const t = timing.current;
      const s = controller.linkInfo().state;
      if (t.tapped && t.chooseAt === null && s === 'connecting') t.chooseAt = nowMs();
    });
    const offScope = controller.scope.subscribe(() => {
      const t = timing.current;
      if (t.chooseAt !== null && t.firstAt === null) {
        t.firstAt = nowMs();
        setChooseToFirst(Math.round(t.firstAt - t.chooseAt));
      }
    });
    return () => {
      offInfo();
      offScope();
    };
  }, [controller]);
  const tap = useCallback(() => {
    timing.current = { tapped: true, chooseAt: null, firstAt: null };
    setChooseToFirst(null);
  }, []);

  // A first connection made here moves on by itself once samples arrive.
  useEffect(() => {
    if (screen === 'prepare' && st.muse.state === 'streaming' && st.clockS !== null) setScreen('found');
  }, [screen, st.muse.state, st.clockS]);

  const finish = useCallback((rs: StepResult[]) => {
    setResults((prev) => {
      const next = { ...prev };
      for (const r of rs) next[r.id] = r;
      return next;
    });
  }, []);
  const go = (to: Screen) => {
    setScreen(to);
    document.getElementById('main')?.scrollTo?.({ top: 0 });
  };
  const skip = () => {
    const missing = PRODUCES[screen].filter((id) => !results[id]);
    if (missing.length) finish(missing.map((id) => ({ id, outcome: 'skipped' as const, line: 'Skipped', ms: null, numbers: {} })));
    go(SCREENS[Math.min(SCREENS.length - 1, idx + 1)]);
  };
  const back = () => (idx === 0 ? navigate('home') : go(SCREENS[idx - 1]));
  const done = PRODUCES[screen].length > 0 && PRODUCES[screen].every((id) => results[id]);

  // The guided steps hide the shell's tab bar and detail toggle (firstContact.css), so nothing
  // but the step is on screen. The result screen gives them back.
  const guided = screen !== 'done';
  useEffect(() => {
    if (!guided) return;
    document.body.classList.add('fc-guided');
    return () => document.body.classList.remove('fc-guided');
  }, [guided]);

  const props: StepProps = { finish, results };
  let body: ReactNode;
  switch (screen) {
    case 'prepare': body = <Prepare onTap={tap} />; break;
    case 'found': body = <Found {...props} chooseToFirstMs={chooseToFirst} />; break;
    case 'table': body = <Table {...props} />; break;
    case 'fit': body = <Fit {...props} />; break;
    case 'eyes': body = <Eyes {...props} />; break;
    case 'heart': body = <Heart {...props} />; break;
    case 'drop': body = <Drop {...props} />; break;
    default: body = <Done results={results} store={store} navigate={navigate} />;
  }

  return (
    <div className="fc" data-testid="first-contact" data-screen={screen}>
      <div className="fc-top">
        <ol className="fc-steps" aria-label={`Step ${idx + 1} of ${SCREENS.length}`}>
          {SCREENS.map((s, i) => <li key={s} className={i < idx ? 'past' : i === idx ? 'now' : ''} />)}
        </ol>
        <span className="eyebrow">Tune in · {idx + 1} / {SCREENS.length}</span>
      </div>
      <div className="fc-body screen-enter" key={screen}>{body}</div>
      {screen !== 'done' ? (
        <div className="fc-actions">
          <Button variant="ghost" onClick={back}>Back</Button>
          {screen === 'prepare' ? null : (
            <Button variant="primary" size="big" disabled={!done} onClick={() => go(SCREENS[idx + 1])} data-testid="fc-next">Next</Button>
          )}
          <Button variant="ghost" onClick={skip} data-testid="fc-skip">Skip</Button>
        </div>
      ) : null}
    </div>
  );
}

// ---- 1 Prepare -----------------------------------------------------------------------------------

function Prepare({ onTap }: { onTap: () => void }) {
  const { controller } = useServices();
  const st = useController();
  const info = useLinkInfo(controller);
  const [adapter, setAdapter] = useState<boolean | null>(null);
  const [hiVersion, setHiVersion] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void controller.checkAdapter().then((a) => alive && setAdapter(a));
    return () => {
      alive = false;
    };
  }, [controller, st.bluetoothOff]);
  useEffect(() => {
    const uad = (navigator as Navigator & { userAgentData?: { getHighEntropyValues?: (h: string[]) => Promise<{ platformVersion?: string }> } }).userAgentData;
    void uad?.getHighEntropyValues?.(['platformVersion']).then((v) => setHiVersion(v.platformVersion ?? null)).catch(() => {});
  }, []);
  const lines = platformLines(navigator.userAgent, hiVersion);
  const busy = ['requesting', 'connecting', 'starting'].includes(st.muse.state);
  const waitLine = st.muse.state === 'requesting' ? 'Choose your Muse in the list' : st.muse.state === 'connecting' ? 'Connecting' : st.muse.state === 'starting' ? 'Starting the stream' : null;
  const bt = !st.bluetooth ? { cls: 'bad', text: 'Open this in Chrome' } : adapter === false || info.bluetoothOff ? { cls: 'bad', text: 'Bluetooth is off' } : adapter === true ? { cls: 'ok', text: 'Bluetooth on' } : { cls: 'nm', text: 'Bluetooth' };
  return (
    <>
      <h1 className="fc-line" tabIndex={-1}>Close the Muse app. Bluetooth on.</h1>
      <div className="fc-hero">
        <LiveSensors slow={null} traces={false} />
      </div>
      <ul className="fc-checks">
        <li data-testid="fc-bluetooth" data-state={bt.cls} data-info="What the browser reports about this device's Bluetooth, live."><i className={`q-dot ${bt.cls}`} aria-hidden="true" />{bt.text}</li>
        {lines.windows ? <li><i className="q-dot nm" aria-hidden="true" />Remove Muse from Settings &gt; Bluetooth</li> : null}
        {lines.androidLocation ? <li><i className="q-dot nm" aria-hidden="true" />Location on</li> : null}
      </ul>
      {waitLine ? <p className="fc-wait" role="status">{waitLine}</p> : null}
      {st.notice && !busy ? <p className="fc-warn" role="alert">{st.notice}</p> : null}
      <div className="fc-primary">
        <Button
          variant="primary"
          size="big"
          block
          data-testid="fc-find"
          disabled={!st.bluetooth || busy || st.link?.kind === 'replay'}
          onClick={() => {
            // Nothing is awaited before the list opens: the tap must reach requestDevice.
            onTap();
            controller.connectMuse().catch(() => {});
          }}
        >
          {busy ? 'Finding' : 'Find my Muse'}
        </Button>
        <button
          type="button"
          className="fc-link"
          disabled={busy || st.link?.kind === 'replay'}
          onClick={() => {
            onTap();
            controller.connectMuse({ simulate: true }).catch(() => {});
          }}
          data-info="No headset at hand? The simulator streams through the real engine. Its results are marked as a simulator run."
        >
          Use the simulator
        </button>
      </div>
    </>
  );
}

// ---- 2 Found -------------------------------------------------------------------------------------

function Found({ finish, results, chooseToFirstMs }: StepProps & { chooseToFirstMs: number | null }) {
  const { controller } = useServices();
  const info = useLinkInfo(controller);
  const r = judgeFound({ chooseToFirstMs, tapToFirstMs: info.timeToFirstSampleMs });
  const ms = chooseToFirstMs ?? info.timeToFirstSampleMs;
  useEffect(() => {
    if (ms === null) return;
    const prev = results.found;
    if (prev && prev.line === r.line) return;
    finish([{ ...r, ms }]);
  }, [ms, r.line]); // eslint-disable-line react-hooks/exhaustive-deps -- the verdict follows the measured time
  return (
    <>
      <h1 className="fc-line" tabIndex={-1}>{info.name ?? 'Your Muse'}</h1>
      <div className="fc-hero fc-found">
        <div className="fc-stat" data-info={chooseToFirstMs !== null ? 'From choosing the headset in the list to its first brainwave sample, timed on this device.' : 'From the tap to the first brainwave sample, as the headset log timed it.'}>
          <span className="fc-big" data-testid="fc-first-sample">{ms !== null ? fmtS(ms).replace(' s', '') : '—'}</span>
          <span className="fc-unit">s to first sample</span>
        </div>
        <dl className="fc-facts">
          <div><dt>Battery</dt><dd>{info.battery !== null ? `${Math.round(info.battery)}%` : 'not reported yet'}</dd></div>
          <div><dt>Firmware</dt><dd>{info.firmware ?? 'no reply yet'}</dd></div>
          <div><dt>Hardware</dt><dd>{info.hardware ?? 'no reply yet'}</dd></div>
        </dl>
      </div>
      {ms !== null ? <Verdict r={r} /> : <p className="fc-wait" role="status">Waiting for the first sample</p>}
    </>
  );
}

// ---- 3 On the table ------------------------------------------------------------------------------

function Table({ finish, results }: StepProps) {
  const slow = useSlow();
  const start = useRef(nowMs());
  const acc = useRef(NO_TABLE);
  const finished = !!results.table;
  const now = useClock(!finished);
  useFrames((f) => {
    if (finished || f.kind !== 'slow') return;
    acc.current = stepTable(acc.current, f);
  });
  useEffect(() => {
    if (finished || now - start.current < P.tableS * 1000) return;
    finish([{ ...judgeTable(acc.current), ms: Math.round(now - start.current) }]);
  }, [now, finished, finish]);
  const left = Math.max(0, P.tableS - (now - start.current) / 1000);
  return (
    <>
      <h1 className="fc-line" tabIndex={-1}>Leave it on the table.</h1>
      <div className="fc-hero">
        <LiveSensors slow={slow} />
      </div>
      {results.table ? <Verdict r={results.table} /> : <div className="fc-probe"><Ring frac={left / P.tableS} label={Math.ceil(left)} sub="s" /></div>}
    </>
  );
}

// ---- 4 Put it on (fit, then three probes) --------------------------------------------------------

type FitPhase = 'fit' | 'ear' | 'back' | 'jaw' | 'blink' | 'done';
const FIT_LINE: Record<FitPhase, string> = {
  fit: 'Put it on.',
  ear: 'Lift the left ear pad.',
  back: 'Press it back.',
  jaw: 'Clench your jaw.',
  blink: 'Blink hard, ten times.',
  done: 'Well fitted.',
};

function Fit({ finish, results }: StepProps) {
  const settings = useSettings();
  const maxEmg = settings.fitCheck.maxEmgDb;
  const slow = useSlow();
  const already = !!(results.fit && results.ear && results.jaw && results.blink);
  const [phase, setPhase] = useState<FitPhase>(already ? 'done' : 'fit');
  const phaseAt = useRef(nowMs());
  const acc = useRef({ fit: NO_FIT, ear: NO_EAR, jaw: NO_JAW, blink: NO_BLINK });
  const now = useClock(phase !== 'done');
  const to = (p: FitPhase) => {
    phaseAt.current = nowMs();
    setPhase(p);
  };
  // Each probe's verdict is kept as soon as it is known, so Skip never loses a measured one.
  const record = (r: Omit<StepResult, 'ms'>) => finish([{ ...r, ms: Math.round(nowMs() - phaseAt.current) }]);
  useFrames((f) => {
    if (f.kind !== 'slow' || phase === 'done') return;
    const a = acc.current;
    if (phase !== 'jaw' && phase !== 'blink' && allUsable(f)) a.jaw = stepJaw(a.jaw, f, false, maxEmg);
    if (phase === 'fit') {
      a.fit = stepFit(a.fit, f);
      const r = judgeFit(a.fit, false);
      if (r) {
        record(r);
        to('ear');
      }
    } else if (phase === 'ear') {
      a.ear = stepEar(a.ear, f);
      const r = judgeEar(a.ear, false);
      if (r) {
        record(r);
        to('back');
      }
    } else if (phase === 'back') {
      if (allUsable(f)) to('jaw');
    } else if (phase === 'jaw') {
      a.jaw = stepJaw(a.jaw, f, true, maxEmg);
      const r = judgeJaw(a.jaw, false);
      if (r) {
        record(r);
        to('blink');
      }
    } else if (phase === 'blink') {
      a.blink = stepBlink(a.blink, f, maxEmg);
    }
  });
  // Timeouts, on the wall clock.
  useEffect(() => {
    const el = (now - phaseAt.current) / 1000;
    const a = acc.current;
    if (phase === 'fit' && el >= P.fitTimeoutS) {
      record(judgeFit(a.fit, true)!);
      to('ear');
    } else if (phase === 'ear' && el >= P.earTimeoutS) {
      record(judgeEar(a.ear, true)!);
      to('back');
    } else if (phase === 'back' && el >= P.earTimeoutS) {
      to('jaw');
    } else if (phase === 'jaw' && el >= P.jawTimeoutS) {
      record(judgeJaw(a.jaw, true)!);
      to('blink');
    } else if (phase === 'blink' && el >= P.blinkS) {
      record(judgeBlink(a.blink));
      to('done');
    }
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps -- runs on each clock tick

  const named = namedSensor(slow);
  const hint = phase === 'ear' && named ? `${whereOf(named).replace(/^./, (c) => c.toUpperCase())} named` : null;
  const el = (now - phaseAt.current) / 1000;
  const limit = phase === 'ear' || phase === 'back' ? P.earTimeoutS : phase === 'jaw' ? P.jawTimeoutS : phase === 'blink' ? P.blinkS : null;
  const shown = (['fit', 'ear', 'jaw', 'blink'] as StepId[]).map((id) => results[id]).filter((r): r is StepResult => !!r && r.outcome !== 'skipped');
  return (
    <>
      <h1 className="fc-line" tabIndex={-1} data-testid="fc-fit-phase" data-phase={phase}>{FIT_LINE[phase]}</h1>
      <div className="fc-hero">
        {/* Once fitted, the probe results take the head diagram's place. */}
        <LiveSensors slow={slow} head={phase !== 'done'} />
      </div>
      {phase !== 'done' ? (
        <div className="fc-probe">
          {phase === 'fit' ? (
            <div className="fc-stat" data-info="Time since this step began, until all four sensors are usable together.">
              <span className="fc-big">{Math.floor(el)}</span><span className="fc-unit">s</span>
            </div>
          ) : limit !== null ? (
            <Ring frac={1 - el / limit} label={Math.max(0, Math.ceil(limit - el))} sub={hint ?? 's'} />
          ) : null}
        </div>
      ) : null}
      {phase === 'done' && shown.length ? (
        <ul className="fc-mini">
          {shown.map((r) => (
            <li key={r.id}><OutcomeMark outcome={r.outcome} /><span className="fc-mini-name">{STEP_NAME[r.id]}</span><span className="fc-mini-line">{r.line}</span></li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

// ---- 5 Eyes --------------------------------------------------------------------------------------

const EYES_LINE: Record<EyesPhase | 'ready' | 'done', string> = {
  ready: 'Eyes open, then closed at the soft sound.',
  open: 'Eyes open.',
  closed: 'Close your eyes.',
  reopen: 'Open your eyes.',
  done: 'Alpha, measured.',
};
const EYES_S: Record<EyesPhase, number> = { open: P.eyesOpenS, closed: P.eyesClosedS, reopen: P.eyesReopenS };

/** One gentle cue: a soft swell, no beep. Starts only from a tap. */
function useCue() {
  const settings = useSettings();
  const voice = useRef<SenticVoice | null>(null);
  useEffect(() => () => {
    void voice.current?.stop();
  }, []);
  return {
    start: () => {
      if (!settings.soundOn) return;
      voice.current = voice.current ?? new SenticVoice();
      void voice.current.start(0.6);
    },
    cue: () => voice.current?.cue('reverence'),
  };
}

function Eyes({ finish, results }: StepProps) {
  const { controller } = useServices();
  const settings = useSettings();
  const slow = useSlow();
  const [phase, setPhase] = useState<EyesPhase | 'ready' | 'done'>(results.eyes ? 'done' : 'ready');
  const phaseAt = useRef(nowMs());
  const phaseT0 = useRef<number | null>(null);
  const started = useRef(nowMs());
  const acc = useRef(NO_EYES);
  const cue = useCue();
  const running = phase === 'open' || phase === 'closed' || phase === 'reopen';
  const now = useClock(running);
  // The plot: alpha of each slow frame on the frame clock, and where each phase began.
  const [points, setPoints] = useState<AlphaPoint[]>([]);
  const [marks, setMarks] = useState<PhaseMark[]>([]);
  const [endT, setEndT] = useState<number | null>(null);
  const to = (p: EyesPhase | 'done') => {
    phaseAt.current = nowMs();
    const t = controller.hub.latest().slow?.t ?? null;
    phaseT0.current = t;
    if (p === 'done') setEndT(t);
    else if (t !== null) setMarks((m) => [...m, { phase: p, t0: t }]);
    setPhase(p);
    cue.cue();
  };
  useFrames((f) => {
    if (f.kind !== 'slow') return;
    setPoints((ps) => {
      const keep = ps.length && f.t - ps[0].t > P.eyesPlotS ? ps.filter((x) => f.t - x.t <= P.eyesPlotS) : ps;
      return [...keep, { t: f.t, v: alphaDb(f) }];
    });
    if (!running) return;
    if (phaseT0.current === null) {
      phaseT0.current = f.t;
      setMarks((m) => (m.length ? m : [{ phase: phase as EyesPhase, t0: f.t }]));
    }
    acc.current = stepEyes(acc.current, f, phase, phaseT0.current);
  });
  useEffect(() => {
    if (!running || now - phaseAt.current < EYES_S[phase] * 1000) return;
    if (phase === 'open') to('closed');
    else if (phase === 'closed') to('reopen');
    else {
      to('done');
      finish([{ ...judgeEyes(acc.current), ms: Math.round(nowMs() - started.current) }]);
    }
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps -- runs on each clock tick
  const a = slow ? alphaDb(slow) : null;
  const left = running ? Math.max(0, EYES_S[phase] - (now - phaseAt.current) / 1000) : 0;
  const total = P.eyesOpenS + P.eyesClosedS + P.eyesReopenS;
  const newest = points.length ? points[points.length - 1].t : null;
  const begin = marks[0]?.t0 ?? null;
  // Before Begin the window follows the newest frame; from Begin it is fixed to the run.
  const from = begin ?? (newest !== null ? newest - total : 0);
  const until = begin !== null ? begin + total : newest ?? total;
  return (
    <>
      <h1 className="fc-line" tabIndex={-1} data-testid="fc-eyes-phase" data-phase={phase}>{phase === 'ready' && !settings.soundOn ? 'Eyes open, then closed when asked.' : EYES_LINE[phase]}</h1>
      <div className="fc-hero fc-alpha" data-info="Alpha: power between 8 and 12 Hz above the fitted background, at the ear sensors, over time. With eyes closed it usually rises.">
        {points.length ? (
          <AlphaPlot points={points} phases={marks} from={from} to={until} end={endT} rolling={begin === null} height={208} />
        ) : (
          <div className="fc-nosignal">No EEG arriving</div>
        )}
      </div>
      <div className="fc-probe fc-split">
        <div className="fc-stat" data-info="Alpha now: power between 8 and 12 Hz above the fitted background, at the ear sensors.">
          <span className="fc-big" data-testid="fc-alpha">{a !== null ? `${a >= 0 ? '+' : '−'}${Math.abs(a).toFixed(1)}` : '—'}</span>
          <span className="fc-unit">{a !== null ? 'dB alpha' : 'alpha not measured'}</span>
        </div>
        {running ? <Ring frac={left / EYES_S[phase as EyesPhase]} label={Math.ceil(left)} sub="s" /> : null}
      </div>
      {results.eyes ? <Verdict r={results.eyes} /> : null}
      {phase === 'ready' ? (
        <div className="fc-primary">
          <Button
            variant="gold"
            size="big"
            block
            data-testid="fc-begin"
            onClick={() => {
              cue.start();
              started.current = nowMs();
              acc.current = NO_EYES;
              setMarks([]);
              setEndT(null);
              to('open');
            }}
          >
            Begin
          </Button>
        </div>
      ) : null}
    </>
  );
}

// ---- 6 Heart -------------------------------------------------------------------------------------

function Heart({ finish, results }: StepProps) {
  const { controller } = useServices();
  const [phase, setPhase] = useState<'ready' | 'count' | 'enter' | 'done'>(results.heart ? 'done' : 'ready');
  const startAt = useRef(0);
  const entered = useRef(nowMs());
  const acc = useRef(NO_HEART);
  const [count, setCount] = useState<number | null>(null);
  const [sawHeart, setSawHeart] = useState(!!controller.hub.latest().heart);
  const cue = useCue();
  const now = useClock(phase === 'count');
  useFrames((f) => {
    if (f.kind !== 'heart') return;
    if (!sawHeart) setSawHeart(true);
    acc.current = stepHeart(acc.current, f);
  });
  useEffect(() => {
    if (phase === 'count' && now - startAt.current >= P.heartS * 1000) {
      setPhase('enter');
      cue.cue();
    }
  }, [now, phase]); // eslint-disable-line react-hooks/exhaustive-deps -- runs on each clock tick
  const left = Math.max(0, P.heartS - (now - startAt.current) / 1000);
  const r = results.heart;
  // Nothing is shown until the person acts: the first tap on an empty field starts at the stepper's
  // start value (not a measurement), later taps step from what is there.
  const bump = (d: number) => setCount((c) => (c === null ? P.heartStepStartBpm : Math.max(P.heartMinBpm, Math.min(P.heartMaxBpm, c + d))));
  return (
    <>
      <h1 className="fc-line" tabIndex={-1} data-testid="fc-heart-phase" data-phase={phase}>
        {phase === 'enter' ? 'Your count, doubled.' : phase === 'done' ? 'Heart, compared.' : 'Count your pulse at the wrist for 30 s.'}
      </h1>
      <div className="fc-hero fc-center">
        {phase === 'count' ? (
          <Ring frac={left / P.heartS} label={Math.ceil(left)} sub="s" />
        ) : phase === 'enter' ? (
          <div className="fc-stepper" data-info="Beats you counted in 30 seconds, times two.">
            <button type="button" className="fc-step-btn" aria-label="Two fewer" onClick={() => bump(-2)}>−</button>
            <input
              className="fc-big"
              type="number"
              inputMode="numeric"
              aria-label="Your count, doubled, beats a minute"
              data-testid="fc-count"
              placeholder="—"
              value={count ?? ''}
              onChange={(e) => {
                const v = Number.parseInt(e.target.value, 10);
                setCount(Number.isFinite(v) ? v : null);
              }}
            />
            <button type="button" className="fc-step-btn" aria-label="Two more" onClick={() => bump(2)}>+</button>
          </div>
        ) : r ? (
          <div className="fc-compare">
            <div className="fc-stat" data-info="The engine's heart rate, averaged over your 30 seconds.">
              <span className="fc-big">{r.numbers.engineBpm !== null && r.numbers.engineBpm !== undefined ? Math.round(r.numbers.engineBpm) : '—'}</span>
              <span className="fc-unit">{r.numbers.engineBpm !== null && r.numbers.engineBpm !== undefined ? 'bpm measured' : 'pulse not measured'}</span>
            </div>
            <div className="fc-stat">
              <span className="fc-big fc-dim">{r.numbers.countBpm ?? '—'}</span>
              <span className="fc-unit">bpm counted</span>
            </div>
          </div>
        ) : (
          <div className="fc-stat" data-info="A heart rate from the headset's pulse sensor or a chest strap. Shown after you count, so it cannot steer your count.">
            <span className="fc-big fc-dim fc-icon">{sawHeart ? <Icon name="heart" /> : '—'}</span>
            <span className="fc-unit">{sawHeart ? 'pulse arriving' : 'pulse not measured'}</span>
          </div>
        )}
      </div>
      {r ? <Verdict r={r} /> : null}
      {phase === 'ready' ? (
        <div className="fc-primary">
          <Button
            variant="gold"
            size="big"
            block
            data-testid="fc-heart-start"
            onClick={() => {
              cue.start();
              cue.cue();
              const t0 = controller.getState().clockS ?? controller.hub.latest().heart?.t ?? null;
              acc.current = { ...NO_HEART, t0, t1: t0 === null ? null : t0 + P.heartS };
              startAt.current = nowMs();
              setPhase('count');
            }}
          >
            Start
          </Button>
        </div>
      ) : phase === 'enter' ? (
        <div className="fc-primary">
          <Button
            variant="gold"
            size="big"
            block
            data-testid="fc-heart-check"
            onClick={() => {
              finish([{ ...judgeHeart(acc.current, count), ms: Math.round(nowMs() - entered.current) }]);
              setPhase('done');
            }}
          >
            {count === null ? 'No count' : 'Check'}
          </Button>
        </div>
      ) : null}
      {phase === 'count' && heartMean(acc.current) === null && !sawHeart ? <p className="fc-wait">Pulse not measured</p> : null}
    </>
  );
}

// ---- 7 Drop --------------------------------------------------------------------------------------

function Drop({ finish, results }: StepProps) {
  const { controller } = useServices();
  const st = useController();
  const slow = useSlow();
  const start = useRef(nowMs());
  const acc = useRef(NO_DROP);
  const finished = !!results.drop;
  const now = useClock(!finished);
  const [, force] = useState(0);
  useEffect(() => {
    if (finished) return;
    const sample = () => {
      const li = controller.linkInfo();
      acc.current = stepDrop(acc.current, { wallMs: nowMs(), state: li.state, gaps: controller.getState().gaps, gapSamples: li.stats?.eegGapSamples ?? null });
      const r = judgeDrop(acc.current, false);
      if (r) finish([{ ...r, ms: Math.round(nowMs() - start.current) }]);
      force((n) => n + 1);
    };
    sample();
    const a = controller.subscribeLinkInfo(sample);
    const b = controller.subscribe(sample);
    return () => {
      a();
      b();
    };
  }, [controller, finished, finish]);
  useEffect(() => {
    if (finished || now - start.current < P.dropTimeoutS * 1000) return;
    finish([{ ...judgeDrop(acc.current, true)!, ms: Math.round(now - start.current) }]);
  }, [now, finished, finish]);
  const a = acc.current;
  const nodes: { key: string; label: string; lit: boolean }[] = [
    { key: 'on', label: 'Streaming', lit: true },
    { key: 'off', label: 'Reconnecting', lit: a.sawReconnecting },
    { key: 'back', label: 'Streaming', lit: a.backAt !== null },
  ];
  const offMs = a.leftAt !== null ? (a.backAt ?? now) - a.leftAt : null;
  return (
    <>
      <h1 className="fc-line" tabIndex={-1}>Switch it off, count to ten, switch it on.</h1>
      <div className="fc-hero">
        <ol className="fc-link-path" data-info="The link as the headset reports it: streaming, then reconnecting while it is off, then streaming again." data-testid="fc-link-path">
          {nodes.map((n) => <li key={n.key} className={n.lit ? 'lit' : ''}><i aria-hidden="true" />{n.label}</li>)}
        </ol>
        <LiveSensors slow={slow} head={false} />
      </div>
      <div className="fc-probe fc-split">
        <div className="fc-stat" data-info="Time the headset was away, on this device's clock.">
          <span className="fc-big">{offMs !== null ? fmtS(offMs).replace(' s', '') : '—'}</span>
          <span className="fc-unit">s away</span>
        </div>
        <div className="fc-stat" data-info="Gaps the session clock counted. A gap is a stretch of samples that never arrived.">
          <span className="fc-big">{Math.max(0, st.gaps - (a.start?.gaps ?? st.gaps))}</span>
          <span className="fc-unit">gaps</span>
        </div>
      </div>
      {results.drop ? <Verdict r={results.drop} /> : null}
    </>
  );
}

// ---- 8 Done --------------------------------------------------------------------------------------

function Done({ results, store, navigate }: { results: Partial<Record<StepId, StepResult>>; store: ReturnType<typeof useServices>['settings']; navigate: (to: string) => void }) {
  const { controller } = useServices();
  const info = useLinkInfo(controller);
  const sim = controller.simulating || info.name === SIM_DEVICE_NAME;
  const order: StepId[] = ['found', 'table', 'fit', 'ear', 'jaw', 'blink', 'eyes', 'heart', 'drop'];
  const record = useMemo<FirstContactRecord>(() => ({
    at: new Date().toISOString(),
    simulator: sim,
    device: info.name,
    firmware: info.firmware,
    hardware: info.hardware,
    steps: order.map((id) => results[id] ?? { id, outcome: 'skipped', line: 'Skipped', ms: null, numbers: {} }),
  }), []); // eslint-disable-line react-hooks/exhaustive-deps -- the record is taken once, on arrival
  useEffect(() => {
    const prev = store.get().firstContact ?? {};
    store.update({ firstContact: { ...prev, offered: true, runs: [record, ...(prev.runs ?? [])].slice(0, FIRST_CONTACT_KEEP) } });
  }, [record, store]);
  const count = (o: Outcome) => record.steps.filter((s) => s.outcome === o).length;
  const passed = count('pass');
  // Every step is in the total; the others are named beside it, so nothing hides in the score.
  const rest = (['note', 'fail', 'not_measured', 'skipped'] as Outcome[])
    .map((o) => [o, count(o)] as const)
    .filter(([, n]) => n > 0)
    .map(([o, n]) => `${n} ${OUTCOME_WORD[o].toLowerCase()}`);
  return (
    <>
      <div className="fc-result" data-testid="fc-result" data-simulator={sim ? 'yes' : 'no'}>
        <div className="fc-result-head">
          {sim ? <span className="eyebrow gold" data-testid="fc-sim-label">Simulator run</span> : <span className="eyebrow">{info.firmware ? `Firmware ${info.firmware}` : 'Firmware not reported'}</span>}
          <h1 className="fc-line" tabIndex={-1}>{record.device ?? 'Headset'}</h1>
          <div className="fc-stat" data-testid="fc-score">
            <span className="fc-big">{passed}<span className="fc-of"> / {record.steps.length}</span></span>
            <span className="fc-unit">passed</span>
          </div>
          {rest.length ? <span className="fc-score-rest" data-testid="fc-score-rest">{rest.join(' · ')}</span> : null}
        </div>
        <ul className="fc-tiles">
          {record.steps.map((s) => (
            <li key={s.id} data-outcome={s.outcome} data-info={`${s.line}.${s.ms !== null ? ` The step took ${fmtS(s.ms)}.` : ''}`} aria-label={`${STEP_NAME[s.id as StepId]}: ${OUTCOME_WORD[s.outcome]}. ${s.line}.`}>
              <span className="fc-tile-name"><OutcomeMark outcome={s.outcome} />{STEP_NAME[s.id as StepId]}</span>
              <span className="fc-tile-num">{keyNumber(s as StepResult)}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="fc-primary fc-save">
        <Button variant="primary" size="big" block data-testid="fc-start" onClick={() => navigate('ready')}>
          Start a session
        </Button>
        <button
          type="button"
          className="fc-link"
          data-testid="fc-save-log"
          data-info="Saves the headset log with its raw recording, and this result, to this device."
          onClick={() => {
            // The headset log (with its raw recording when there is one), then this result.
            saveHeadsetLog(controller);
            download(`first-contact-${record.at.replace(/[-:.TZ]/g, '').slice(0, 14)}.json`, JSON.stringify(record, null, 2), 'application/json');
          }}
        >
          Save logs
        </button>
      </div>
    </>
  );
}
