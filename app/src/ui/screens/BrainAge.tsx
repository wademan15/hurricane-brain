/**
 * Brain age (#/brain-age): three quiet minutes with eyes closed, then one number with its range
 * and how it moves over time. Everything is read on this device (app/src/brain-age).
 */
import { useEffect, useRef, useState } from 'react';
import { BRAIN_AGE_PARAMS, BrainAgeReader, shownAge, type BrainAge as Reading, type BrainAgeEntry } from '../../brain-age';
import { dayOf } from '../../progress';
import { Bar, DotSeries } from '../components/HeartCharts';
import { Button, Card, Note, PageHeader } from '../components/kit';
import { useProfileInfo, useProgress, useServices } from '../state/app';
import { useConnectThen } from '../state/connectThen';
import { allUsable } from '../state/fit';

/** The scale the number is drawn on, years. */
const SCALE = { from: 10, to: 80 };
const pct = (years: number) => ((Math.min(SCALE.to, Math.max(SCALE.from, years)) - SCALE.from) / (SCALE.to - SCALE.from)) * 100;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** The number, the range it stands for, and that range drawn on a line of ages. */
export function AgeReading({ r, of }: { r: Reading; of?: number }) {
  const [low, age, high] = [r.low, r.age, r.high].map(Math.round);
  return (
    <div className="brain-age" data-testid="brain-age-reading">
      <div className="brain-age-n"><strong>{age}</strong><span>most likely between {low} and {high}</span></div>
      <div className="brain-age-line" role="img" aria-label={`Brain age ${age}, on a line from ${SCALE.from} to ${SCALE.to}. Range ${low} to ${high}.`}>
        <i style={{ left: `${pct(r.low)}%`, width: `${pct(r.high) - pct(r.low)}%` }} />
        <b style={{ left: `${pct(r.age)}%` }} />
      </div>
      <div className="row split small dim" aria-hidden="true"><span>{SCALE.from}</span><span>{SCALE.to}</span></div>
      {of ? <p className="small dim">{of === 1 ? 'From one reading. It settles as you add more.' : `The average of your last ${of} readings.`}</p> : null}
    </div>
  );
}

export function BrainAgeTrend({ entries }: { entries: BrainAgeEntry[] }) {
  if (entries.length < 2) return null;
  const v = entries.map((e) => e.age);
  return <DotSeries label="Brain age, each reading" points={entries.map((e) => ({ day: e.day, value: e.age }))} fmt={(x) => x.toFixed(0)} lo={Math.min(20, ...v)} hi={Math.max(70, ...v)} />;
}

type Phase = 'idle' | 'reading' | 'done' | 'unclear';

export function BrainAge() {
  const { controller, cues, progress } = useServices();
  const info = useProfileInfo();
  const entries = useProgress()?.brainAge ?? [];
  const [phase, setPhase] = useState<Phase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [result, setResult] = useState<Reading | null>(null);
  const [practice, setPractice] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const young = info.ageGroup === 'child' || info.ageGroup === 'teen';

  const begin = () => {
    stop.current?.();
    void cues.prepare();
    const reader = new BrainAgeReader();
    setSeconds(0);
    setResult(null);
    setSaveError(false);
    setPhase('reading');
    // The headset's index restarts when it is connected again; a reading never spans two connections.
    let last = -1;
    const off = controller.subscribeRaw((tap) => {
      if (tap.kind !== 'eeg' || tap.link !== 'live') return;
      if (tap.firstIndex < last) { finish(null); return; }
      last = tap.firstIndex;
      reader.push(tap.firstIndex, tap.samples, tap.channels, tap.rateHz, allUsable(controller.hub.latest().slow));
      setSeconds(Math.floor(reader.seconds));
      if (reader.seconds >= BRAIN_AGE_PARAMS.durationS) finish(reader.result());
    });
    stop.current = off;
    const finish = (r: Reading | null) => {
      off();
      stop.current = null;
      void cues.play('session_end');
      const sim = controller.simulating;
      setPractice(sim);
      setResult(r);
      setPhase(r ? 'done' : 'unclear');
      // The simulator's brainwaves are not this person's, so they stay out of the history.
      if (r && !sim) {
        const now = new Date();
        progress.addBrainAge({ day: dayOf(now), at: now.toISOString(), age: Math.round(r.age * 10) / 10 }).catch(() => setSaveError(true));
      }
    };
  };
  const link = useConnectThen(begin);
  useEffect(() => () => stop.current?.(), []);

  const reading = phase === 'reading';
  useEffect(() => {
    if (!reading) return;
    let lock: { release(): Promise<void> } | null = null;
    let over = false;
    const nav = navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } };
    nav.wakeLock?.request('screen').then((l) => { if (over) void l.release(); else lock = l; }).catch(() => {});
    return () => { over = true; void lock?.release().catch(() => {}); };
  }, [reading]);

  const shown = shownAge(entries);
  const cancel = () => { stop.current?.(); stop.current = null; setPhase('idle'); };

  if (reading) {
    return (
      <div>
        <PageHeader title="Brain age" />
        <Card className="brain-age-card">
          <h2>Close your eyes and rest</h2>
          <p className="dim">Let your face go soft. A warm sound tells you when it is done.</p>
          <p className="brain-age-clock" data-testid="brain-age-clock">{clock(Math.max(0, BRAIN_AGE_PARAMS.durationS - seconds))}</p>
          <Bar share={seconds / BRAIN_AGE_PARAMS.durationS} label="Time read" />
          <Button variant="ghost" onClick={cancel}>Stop</Button>
        </Card>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Brain age" sub="Three quiet minutes with your eyes closed, read against how resting brainwaves change from 20 to 70." />
      {phase === 'unclear' ? <Note tone="warn">Not measured: the signal was clear for less than half of the three minutes. Settle the band, let your jaw and forehead relax, and try again.</Note> : null}
      {saveError ? <Note tone="bad">This reading could not be saved on this device.</Note> : null}
      {phase === 'done' && result && (practice || saveError || entries.length > 1) ? (
        <Card>
          <h2 className="h-sm">{practice ? "The simulator's reading" : 'This reading'}</h2>
          <AgeReading r={result} />
          {practice ? <p className="small dim">Made from simulated brainwaves, so it is not added to your history.</p> : null}
        </Card>
      ) : null}
      {shown ? (
        <Card>
          <h2 className="h-sm">Your brain age</h2>
          <AgeReading r={shown} of={shown.of} />
          <BrainAgeTrend entries={entries} />
        </Card>
      ) : null}
      <Card>
        {young ? <p>This reads adults from 20 to 70. For someone younger the number does not mean an age.</p> : null}
        {!shown && phase !== 'done' ? <p>Sit comfortably with the headband on and your eyes closed for three minutes. You get one number and the range it stands for.</p> : null}
        {link.error ? <Note tone="bad">{link.error}</Note> : null}
        {link.waiting ? <Note>Connecting your headset. The reading starts as soon as the signal is ready.</Note> : null}
        <div className="row">
          <Button variant="primary" onClick={link.start} aria-busy={link.waiting} data-testid="brain-age-start">{shown || phase !== 'idle' ? 'Read again' : 'Start'}</Button>
          {!link.ready && !link.waiting ? <Button variant="ghost" onClick={() => void controller.connectMuse({ simulate: true }).catch(() => {})}>Use the simulator</Button> : null}
          <a href="#/learn/brain-age">How it works</a>
        </div>
      </Card>
    </div>
  );
}
