/**
 * Sentic: feelings expressed by touch (Manfred Clynes' sentics).
 *
 * Two ways in: the Sentic cycle (a guided journey through feelings, one press per soft cue) and
 * Free touch (press any feeling and hear and see its shape answered). The headset is optional;
 * when it streams, each feeling's brain and heart measurements are kept for personal signatures.
 * Immersive copy only. The science lives in the "How it works" section (immersion rule).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Frame } from '../../engine/frames';
import {
  AreaRange, CYCLE_SETS, FEELINGS, SENTIC_INFO, SenticCycle, SenticVoice, SourceDetector, actonShape, applyCycle, recognise, resolveCycleSet, resolveSenticSettings,
  senticOf, senticSignature, targetShape, type Acton, type CycleSetId, type PhaseRecord, type PressSource, type SenticFeelingId, type SenticSettings,
} from '../../sentics';
import { F } from '../../training/programs/common';
import { deriveSeed } from '../../training';
import { Button, Card, Field, Note, PageHeader, Segmented } from '../components/kit';
import { SenticPad } from '../components/SenticPad';
import { simpleViewOn } from '../session/child';
import { useAppearance, useController, useProfile, useProfileInfo, useServices, useSettings } from '../state/app';

type Stage = 'intro' | 'before' | 'cycle' | 'after' | 'done' | 'free';
type CheckIn = { calm: number; energy: number };

/** In the kid view, free touch speaks in the weather words and never names hate or desire. */
const KID_WORD: Partial<Record<SenticFeelingId, SenticFeelingId>> = { anger: 'stormy', grief: 'rainy', love: 'hug', joy: 'bouncy', reverence: 'starry', awe: 'starry' };
const KID_CANDIDATES: SenticFeelingId[] = ['neutral', 'anger', 'grief', 'love', 'joy', 'reverence'];

const wall = () => performance.now() / 1000;
const today = () => new Date().toISOString().slice(0, 10);

function CheckInForm({ title, kid, value, onChange }: { title: string; kid: boolean; value: CheckIn; onChange: (v: CheckIn) => void }) {
  const scale = [1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }));
  return (
    <div className="stack">
      <h2>{title}</h2>
      <Field label={kid ? 'How calm is your body? (1 busy, 5 very calm)' : 'Calm (1 tense, 5 deeply calm)'} group>
        <Segmented label="Calm" value={value.calm} options={scale} onChange={(calm) => onChange({ ...value, calm })} />
      </Field>
      <Field label={kid ? 'How much energy? (1 sleepy, 5 full of beans)' : 'Energy (1 drained, 5 vibrant)'} group>
        <Segmented label="Energy" value={value.energy} options={scale} onChange={(energy) => onChange({ ...value, energy })} />
      </Field>
    </div>
  );
}

function SenticSettingsForm({ s, set, kid }: { s: SenticSettings; set: (p: Partial<SenticSettings>) => void; kid: boolean }) {
  return (
    <details>
      <summary>Adjust</summary>
      <div className="stack" style={{ marginTop: 12 }}>
        <Field label="Cycle" group>
          <Segmented label="Cycle" value={s.set} onChange={(v) => set({ set: v })} options={[{ value: 'auto', label: 'Automatic' }, { value: 'classic', label: CYCLE_SETS.classic.name }, { value: 'gentle', label: CYCLE_SETS.gentle.name }, { value: 'kid', label: CYCLE_SETS.kid.name }]} />
        </Field>
        <Field label="Minutes per feeling" group>
          <Segmented label="Minutes per feeling" value={s.phaseMin} onChange={(v) => set({ phaseMin: v })} options={[1, 2, 3, 4].map((n) => ({ value: n, label: String(n) }))} />
        </Field>
        <Field label="Time between invitations" group>
          <Segmented label="Time between invitations" value={`${s.cueMinS}-${s.cueMaxS}`} onChange={(v) => { const [a, b] = v.split('-').map(Number); set({ cueMinS: a, cueMaxS: b }); }}
            options={[{ value: '2-8', label: 'Brisk' }, { value: '3-12', label: 'Easy' }, { value: '3-15', label: 'Spacious' }]} />
        </Field>
        <Field label="Press depth from" group>
          <Segmented label="Press depth from" value={s.source} onChange={(v) => set({ source: v })} options={[{ value: 'auto', label: 'Automatic' }, { value: 'force', label: 'Force' }, { value: 'area', label: 'Fingertip size' }, { value: 'drag', label: 'Slide down' }]} />
        </Field>
        <Field label="Sound follows your finger" group>
          <Segmented label="Sound follows your finger" value={s.liveSound ? 'on' : 'off'} onChange={(v) => set({ liveSound: v === 'on' })} options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
        </Field>
        <Field label="Invitation" group>
          <Segmented label="Invitation" value={s.soundCue ? 'sound' : 'glow'} onChange={(v) => set({ soundCue: v === 'sound' })} options={[{ value: 'sound', label: 'Soft swell and glow' }, { value: 'glow', label: 'Glow only' }]} />
        </Field>
        <Field label="Show the shape to press along with" group>
          <Segmented label="Show the shape" value={s.showForm ? 'on' : 'off'} onChange={(v) => set({ showForm: v === 'on' })} options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
        </Field>
        <Field label={kid ? 'Ask how I feel' : 'Check in before and after'} group>
          <Segmented label="Check in" value={s.checkIn ? 'on' : 'off'} onChange={(v) => set({ checkIn: v === 'on' })} options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
        </Field>
        <Field label="Sound level">
          <input type="range" min={0} max={1} step={0.05} value={s.level} onChange={(e) => set({ level: Number(e.target.value) })} />
        </Field>
      </div>
    </details>
  );
}

function HowItWorks() {
  return (
    <details>
      <summary>How Sentic touch works</summary>
      <div className="stack" style={{ marginTop: 12 }}>
        <p>{SENTIC_INFO.howItWorks}</p>
        <p>{SENTIC_INFO.thePress}</p>
        <p>{SENTIC_INFO.theCycle}</p>
        <p>{SENTIC_INFO.withHeadset}</p>
        <p>{SENTIC_INFO.safety}</p>
        <details>
          <summary>The science</summary>
          <p>{SENTIC_INFO.science}</p>
        </details>
      </div>
    </details>
  );
}

const pct = (x: number | null) => (x === null ? null : `${Math.round(x * 100)}%`);

function delta(r: PhaseRecord, base: PhaseRecord | undefined, field: string): number | null {
  const a = r.physio[field], b = base?.physio[field];
  return a === null || a === undefined || b === null || b === undefined ? null : a - b;
}

export function Sentic({ navigate }: { navigate: (to: string) => void }) {
  const services = useServices();
  const st = useController();
  const profile = useProfile();
  const info = useProfileInfo();
  const appearance = useAppearance();
  const app = useSettings();
  const s = resolveSenticSettings((app as { sentic?: Partial<SenticSettings> }).sentic);
  const setS = (p: Partial<SenticSettings>) => services.settings.update({ sentic: { ...s, ...p } } as never);
  const kid = simpleViewOn(appearance, info.ageGroup);
  const setId: CycleSetId = resolveCycleSet(s, info.ageGroup);
  const headset = st.link?.kind === 'live' && st.engine === 'ready' && !st.link.heartOnly;

  const [stage, setStage] = useState<Stage>('intro');
  const [before, setBefore] = useState<CheckIn>({ calm: 3, energy: 3 });
  const [after, setAfter] = useState<CheckIn>({ calm: 3, energy: 3 });
  const [phase, setPhase] = useState<{ feeling: SenticFeelingId; index: number; endsAt: number } | null>(null);
  const [cueAt, setCueAt] = useState<number | null>(null);
  const [lastScore, setLastScore] = useState<number | null>(null);
  const [freeFeeling, setFreeFeeling] = useState<SenticFeelingId>('neutral');
  const [freeWord, setFreeWord] = useState<string | null>(null);
  const [records, setRecords] = useState<PhaseRecord[] | null>(null);
  const [clock, setClock] = useState(0);

  const voice = useRef<SenticVoice>(new SenticVoice());
  const detector = useMemo(() => new SourceDetector(s.source), [s.source]);
  const area = useRef(new AreaRange());
  const cycle = useRef<SenticCycle | null>(null);
  const t0 = useRef(0);
  const usedHeadset = useRef(false);
  const lastSource = useRef<PressSource>('area');
  const sentic = senticOf(profile);

  useEffect(() => () => { void voice.current.stop(); }, []);
  useEffect(() => { voice.current.setLevel(s.level); }, [s.level]);

  // Engine frames, while a cycle runs with the headset streaming.
  useEffect(() => {
    if (stage !== 'cycle' || !headset) return;
    usedHeadset.current = true;
    return services.view.subscribe((f: Frame) => cycle.current?.pushFrame(f, wall() - t0.current));
  }, [stage, headset, services.view]);

  // The cycle clock.
  useEffect(() => {
    if (stage !== 'cycle') return;
    const id = setInterval(() => {
      const c = cycle.current;
      if (!c) return;
      const t = wall() - t0.current;
      c.advance(t);
      setClock(t);
      for (const e of c.drainEvents()) {
        if (e.type === 'phase') { setPhase({ feeling: e.feeling, index: e.index, endsAt: e.endsAt }); setLastScore(null); }
        else if (e.type === 'cue') { setCueAt(wall()); if (handlers.current.soundCue) voice.current.cue(e.feeling); }
        else if (e.type === 'end') handlers.current.finish();
      }
    }, 200);
    return () => clearInterval(id);
  }, [stage]);

  const startCycle = async () => {
    await voice.current.start(s.level);
    const seed = deriveSeed(profile?.seed ?? 1, `sentic:${Date.now()}`);
    cycle.current = new SenticCycle({ set: setId, phaseS: s.phaseMin * 60, neutralS: s.neutralS, cueMinS: s.cueMinS, cueMaxS: s.cueMaxS, seed, personal: sentic.personal });
    usedHeadset.current = false;
    t0.current = wall();
    setStage('cycle');
  };

  const finish = () => {
    const c = cycle.current;
    if (!c) return;
    setRecords(c.phaseRecords());
    setStage(s.checkIn ? 'after' : 'done');
    if (!s.checkIn) void save(null);
  };

  const save = async (afterCheck: CheckIn | null) => {
    const c = cycle.current;
    if (!c || !profile) return;
    const at = new Date().toISOString();
    const next = applyCycle(profile, c, {
      id: `sentic_${at}`, at, day: today(), set: setId, withHeadset: usedHeadset.current, source: lastSource.current,
      before: s.checkIn ? before : null, after: afterCheck,
    });
    await services.profile.put(next);
  };

  const handlers = useRef({ finish, soundCue: s.soundCue });
  useEffect(() => { handlers.current = { finish, soundCue: s.soundCue }; });

  const skipFeeling = () => {
    const c = cycle.current;
    const cur = c?.current();
    if (!c || !cur) return;
    // Jump the clock to the end of this feeling.
    t0.current -= Math.max(0, cur.endT - (wall() - t0.current));
  };

  const pressStart = (f: SenticFeelingId) => { if (s.liveSound) voice.current.pressStart(f); };
  const pressMove = (v: number) => { if (s.liveSound) voice.current.follow(v); };

  const onCyclePress = (a: Acton, src: PressSource) => {
    lastSource.current = src;
    const fid = cycle.current?.press(a);
    if (fid) setLastScore(fid.score);
  };

  const onFreePress = (a: Acton, src: PressSource) => {
    lastSource.current = src;
    const r = kid ? recognise(actonShape(a), sentic.personal, KID_CANDIDATES) : recognise(actonShape(a), sentic.personal);
    const shown = kid ? KID_WORD[r.best] ?? r.best : r.best;
    setFreeFeeling(shown);
    setLastScore(r.score);
    setFreeWord(FEELINGS[shown].name);
  };

  const target = phase ? targetShape(phase.feeling, cycle.current?.personalForms()[phase.feeling] ?? null) : null;
  const feelings = CYCLE_SETS[setId].feelings;

  if (stage === 'cycle' && phase) {
    const fl = FEELINGS[phase.feeling];
    const left = Math.max(0, Math.round(phase.endsAt - clock));
    return (
      <div>
        <div className="row split" style={{ marginBottom: 8 }}>
          <span className="dim">{phase.index + 1} of {feelings.length}</span>
          <span className="dim" aria-live="off">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
        </div>
        <h1 style={{ marginTop: 0, fontSize: kid ? '2.2rem' : undefined }}>{fl.name}</h1>
        <p style={{ fontSize: kid ? '1.25rem' : undefined }}>{fl.invite}</p>
        <SenticPad
          feeling={phase.feeling} target={target} showForm={s.showForm} detector={detector} area={area.current} cueAt={cueAt} lastScore={lastScore} kid={kid}
          label={`Touch surface. Press when the glow swells, in the shape of ${fl.name}.`}
          onPressStart={() => pressStart(phase.feeling)} onPressMove={pressMove} onPress={onCyclePress} onPressEnd={() => { if (s.liveSound) voice.current.pressEnd(phase.feeling); }}
        />
        <div className="row split" style={{ marginTop: 12 }}>
          <Button variant="ghost" onClick={skipFeeling}>{kid ? 'Next feeling' : 'Move on'}</Button>
          <Button variant="ghost" onClick={() => { cycle.current?.end(); finish(); }}>{kid ? 'All done' : 'End here'}</Button>
        </div>
      </div>
    );
  }

  if (stage === 'free') {
    const fl = FEELINGS[freeFeeling];
    return (
      <div>
        <PageHeader title="Free touch" sub={kid ? 'Press any feeling. Your finger tells the story.' : 'Press any feeling and let it be answered.'} />
        <h2 aria-live="polite" style={{ minHeight: '1.5em' }}>{freeWord ?? ' '}</h2>
        <SenticPad
          feeling={freeFeeling} target={null} showForm={false} detector={detector} area={area.current} cueAt={null} lastScore={lastScore} kid={kid}
          label="Touch surface. Press with any feeling."
          onPressStart={() => pressStart(freeFeeling)} onPressMove={pressMove} onPress={onFreePress} onPressEnd={() => { if (s.liveSound) voice.current.pressEnd(fl.id); }}
        />
        <div className="row" style={{ marginTop: 12 }}>
          <Button onClick={() => { setStage('intro'); setFreeWord(null); setLastScore(null); }}>Back</Button>
        </div>
      </div>
    );
  }

  if (stage === 'before') {
    return (
      <div>
        <Card>
          <CheckInForm title={kid ? 'Before we start' : 'Before the cycle'} kid={kid} value={before} onChange={setBefore} />
          <div className="row" style={{ marginTop: 16 }}>
            <Button variant="primary" size="big" onClick={() => void startCycle()}>Begin</Button>
            <Button variant="ghost" onClick={() => setStage('intro')}>Back</Button>
          </div>
        </Card>
      </div>
    );
  }

  if (stage === 'after') {
    return (
      <div>
        <Card>
          <CheckInForm title={kid ? 'How do you feel now?' : 'After the cycle'} kid={kid} value={after} onChange={setAfter} />
          <div className="row" style={{ marginTop: 16 }}>
            <Button variant="primary" size="big" onClick={() => { void save(after); setStage('done'); }}>Save</Button>
          </div>
        </Card>
      </div>
    );
  }

  if (stage === 'done' && records) {
    const base = records.find((r) => r.feeling === 'neutral');
    const withHead = usedHeadset.current;
    return (
      <div>
        <PageHeader title={kid ? 'You did it' : 'Cycle complete'} sub={s.checkIn ? `Calm ${before.calm} to ${after.calm}, energy ${before.energy} to ${after.energy}.` : undefined} />
        <Card>
          <table className="table">
            <thead>
              <tr><th>Feeling</th><th>Presses</th><th>{kid ? 'Match' : 'Shape match'}</th><th>{kid ? 'Same each time' : 'Steadiness'}</th>{withHead ? <><th>Heart vs stillness</th><th>Alpha vs stillness</th><th>Signature</th></> : null}</tr>
            </thead>
            <tbody>
              {records.map((r) => {
                const sig = senticSignature(profile, r.feeling);
                const dh = delta(r, base, F.hr);
                const da = delta(r, base, F.alphaT);
                return (
                  <tr key={r.feeling}>
                    <td>{FEELINGS[r.feeling].name}</td>
                    <td>{r.presses}</td>
                    <td>{pct(r.meanFidelity) ?? '—'}</td>
                    <td>{pct(r.consistency) ?? '—'}</td>
                    {withHead ? <>
                      <td>{r.feeling === 'neutral' ? '—' : dh === null ? 'no reading' : `${dh > 0 ? '+' : ''}${dh.toFixed(1)} bpm`}</td>
                      <td>{r.feeling === 'neutral' ? '—' : da === null ? 'no reading' : `${da > 0 ? '+' : ''}${da.toFixed(1)} dB`}</td>
                      <td>{r.feeling === 'neutral' ? '—' : sig ? (sig.status === 'reliable' ? 'Reliable' : 'Forming') : 'Forming'}</td>
                    </> : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
        <div className="row">
          <Button variant="primary" onClick={() => { setStage('intro'); setRecords(null); }}>Done</Button>
          <Button variant="ghost" onClick={() => navigate('signatures')}>Signatures</Button>
        </div>
      </div>
    );
  }

  // Intro
  const sessions = sentic.sessions.length;
  return (
    <div>
      <PageHeader title="Sentic" sub={kid ? 'Feelings have shapes. Show them with your finger.' : 'Every feeling has a shape in time. Express it by touch, and hear it answered.'} />
      <Card>
        <h2>{CYCLE_SETS[setId].name}</h2>
        <p>{feelings.map((f) => FEELINGS[f].name).join(' · ')}</p>
        <p className="dim">
          About {Math.round((s.neutralS + (feelings.length - 1) * s.phaseMin * 60) / 60)} minutes. {headset ? (kid ? 'Your headband is listening too.' : 'Your headset is streaming: each feeling is woven into your signatures.') : (kid ? '' : 'Put on your headset to weave each feeling into your brain and heart signatures.')}
        </p>
        <div className="row">
          <Button variant="primary" size="big" onClick={() => (s.checkIn ? setStage('before') : void startCycle())} disabled={!profile}>Begin the cycle</Button>
          <Button size="big" onClick={async () => { await voice.current.start(s.level); setStage('free'); }}>Free touch</Button>
        </div>
        {!profile ? <Note>Set up a profile first.</Note> : null}
        {sessions ? <p className="dim" style={{ marginTop: 12 }}>{sessions} cycle{sessions === 1 ? '' : 's'} so far.</p> : null}
      </Card>
      <Card>
        <SenticSettingsForm s={s} set={setS} kid={kid} />
      </Card>
      <Card>
        <HowItWorks />
      </Card>
    </div>
  );
}
