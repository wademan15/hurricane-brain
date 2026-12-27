import { useMemo, useState } from 'react';
import {
  getProgram, getStrategy, instantiateProgram, LADDER, planDiscoverySession, PROGRAMS, strategiesFor,
  type Posture, type Program, type UserProfile, type VarValue, type VariableSpec,
} from '../../training';
import { Badge, Button, Card, Field, Note, PageHeader } from '../components/kit';
import { fmtDuration } from '../measured';
import { useController, useProfile, useProfileInfo, useSettings } from '../state/app';
import { bpmOf, getPattern, hasHold } from '../../heart-training';
import { heartTrainingSettings } from '../../storage';
import type { AgeGroup } from '../../storage';
import { programNeeds, useConnectThen } from '../state/connectThen';
import { useStarter } from '../state/start';

const GROUPS: { title: string; blurb: string; families: Program['family'][] }[] = [
  { title: 'Getting started', blurb: 'Teach the app your signals and find what suits you.', families: ['calibration', 'profiling'] },
  { title: 'Calm and stillness', blurb: 'Quieten the body and raise calm alpha.', families: ['stillness', 'alpha'] },
  { title: 'Deeper states', blurb: 'Slower rhythms, drowsy and dreamlike states.', families: ['theta', 'alpha_theta', 'sleep_onset'] },
  { title: 'Focus, flow and gamma', blurb: 'Flow while you do something you love, and your own low beta, bright beta and gamma.', families: ['flow', 'beta', 'gamma'] },
  { title: 'Alignment', blurb: 'Golden ratio, octave and left-right balance. Always shown with the chance level.', families: ['alignment', 'hemisphere', 'asymmetry'] },
  { title: 'Daily checks', blurb: 'Morning readiness, the vagal brake test and the heartbeat counting trainer. Measured with the headset\'s pulse sensor.', families: ['assessment'] },
  { title: 'Heart', blurb: 'Breathing rate, heart rhythm, coherence and variability.', families: ['heart', 'brain_heart'] },
  { title: 'Feelings, signatures and anchors', blurb: 'Personal states, learned from your own marked blocks.', families: ['emotion', 'signature', 'anchor'] },
];

export function lockedReason(_p: Program, profile: UserProfile | null, _ageGroup: AgeGroup | null = null): string | null {
  // Nothing is locked. Only a missing profile stops a start, and the first run always makes one.
  return profile ? null : 'Set up a profile first.';
}

/**
 * The step a program begins with when it works on something the person has not made yet: Signature
 * Practice and the anchor programs need a personal signature (and an anchor). They open anyway; the
 * start button runs the step that makes it, and the page shows the path.
 */
export function firstStep(p: Program, profile: UserProfile | null): { programId: string; label: string; path: string[] } | null {
  if (!profile) return null;
  const hasSig = profile.signatures.some((s) => s.status === 'reliable');
  const hasAnchor = profile.anchors.some((a) => !a.retired);
  const path = [
    'Record your feeling: Emotional State Practice teaches the app what your feeling looks like in your measurements. A few sessions make the signature reliable.',
    ...(p.requires.anchor ? ['Pick your anchor sound in Personal anchors once the signature is reliable.'] : []),
    `Then ${p.name} runs on it.`,
  ];
  if (p.requires.signature && !hasSig) return { programId: 'emotional_state_practice', label: 'Start step 1: record your feeling', path };
  if (p.requires.anchor && !hasAnchor) return { programId: '', label: 'Make your anchor sound', path: path.slice(1) };
  return null;
}

function ProgramCard({ p, profile, ageGroup, strap }: { p: Program; profile: UserProfile | null; ageGroup: AgeGroup | null; strap: boolean }) {
  const locked = lockedReason(p, profile, ageGroup);
  return (
    <section className="card prog-card">
      <div className="row split">
        <h3 style={{ margin: 0 }}>
          <a href={`#/programs/${p.id}`} className="stretch">{p.name}</a>
        </h3>
      </div>
      <p className="dim" style={{ margin: '6px 0' }}>{p.summary}</p>
      <div className="tag-row">
        {p.requires.eeg ? <Badge>Headset</Badge> : null}
        {strap && p.requires.heart === 'required' ? <Badge>Chest strap needed</Badge> : null}
        {locked ? <Badge tone="warn">{locked}</Badge> : firstStep(p, profile) ? <Badge>Starts by recording your feeling</Badge> : null}
      </div>
    </section>
  );
}

export function ProgramList(_props: { navigate: (to: string) => void }) {
  const profile = useProfile();
  const info = useProfileInfo();
  const strap = useSettings().chestStrap;
  return (
    <div>
      <PageHeader title="Programs" sub="Practices that adapt to you as you go. The science behind each one is in Learn." />
      {GROUPS.map((g) => {
        const items = PROGRAMS.filter((p) => g.families.includes(p.family) && (strap || p.requires.heart !== 'required'));
        if (!items.length) return null;
        return (
          <div key={g.title}>
            <h2 data-info={g.blurb}>{g.title}</h2>
            {items.map((p) => (
              <ProgramCard key={p.id} p={p} profile={profile} ageGroup={info.ageGroup} strap={strap} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** A number box that says so when the value is out of range, and pulls it into range when you leave it. */
function RangeNumber({ label, min, max, step, value, onChange }: { label: string; min: number; max: number; step: number; value: string; onChange: (v: string) => void }) {
  const n = Number(value);
  const bad = value !== '' && !(Number.isFinite(n) && n >= min && n <= max);
  const id = `rn-${label.replace(/\W+/g, '-')}`;
  return (
    <Field label={label}>
      <input
        type="number" min={min} max={max} step={step} value={value} aria-invalid={bad} aria-describedby={bad ? id : undefined}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => { if (bad) onChange(String(Math.min(max, Math.max(min, Number.isFinite(n) ? n : min)))); }}
      />
      {bad ? <span className="hint err" id={id} role="alert">Use a number from {min} to {max}.</span> : null}
    </Field>
  );
}

function VariableInput({ v, value, onChange }: { v: VariableSpec; value: VarValue; onChange: (x: VarValue) => void }) {
  if (v.kind === 'boolean') {
    return (
      <label className="check">
        <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        <span>
          <strong>{v.label}</strong>
          <div className="small dim">{v.description}</div>
        </span>
      </label>
    );
  }
  if (v.kind === 'choice') {
    return (
      <Field label={v.label} hint={v.description}>
        <select value={String(value)} onChange={(e) => onChange(typeof v.options?.[0]?.value === 'number' ? Number(e.target.value) : e.target.value)}>
          {v.options?.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
    );
  }
  return (
    <Field label={`${v.label}: ${String(value)}${v.unit ? ` ${v.unit}` : ''}`} hint={v.description}>
      <input type="range" min={v.min} max={v.max} step={v.step ?? 1} value={Number(value)} onChange={(e) => onChange(Number(e.target.value))} />
    </Field>
  );
}

export function ProgramDetail({ id, navigate }: { id: string; navigate: (to: string) => void }) {
  const program = getProgram(id);
  if (!program) {
    return (
      <Card>
        <h2>Program not found</h2>
        <Button onClick={() => navigate('programs')}>Back to programs</Button>
      </Card>
    );
  }
  return <ProgramPage key={program.id} program={program} navigate={navigate} />;
}

function ProgramPage({ program, navigate }: { program: Program; navigate: (to: string) => void }) {
  const { begin } = useStarter(navigate);
  const st = useController();
  const profile = useProfile();
  const info = useProfileInfo();
  const [values, setValues] = useState<Record<string, VarValue>>({});
  const allowHolds = heartTrainingSettings(useSettings()).allowBreathHolds;
  const [level, setLevel] = useState<number | null>(null);
  const [strategy, setStrategy] = useState('');
  const [posture, setPosture] = useState<Posture>('upright');
  const [anchorId, setAnchorId] = useState('');
  const [caffeine, setCaffeine] = useState(false);
  const [sleepHours, setSleepHours] = useState('');
  const [mood, setMood] = useState('');
  const [energy, setEnergy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const merged = useMemo(() => {
    const m: Record<string, VarValue> = {};
    for (const v of program.variables) m[v.id] = values[v.id] ?? v.default;
    return m;
  }, [program, values]);

  const plannedS = useMemo(() => {
    if (!profile) return null;
    try {
      const plan = instantiateProgram(program, {
        values: merged,
        level: program.ladder ? (level ?? profile.programs[program.id]?.level ?? 1) : undefined,
        strategySlots: program.id === 'discovery_sampler' ? planDiscoverySession(profile).strategies : undefined,
        probeOrder: program.id === 'anchor_probe' ? Array.from({ length: Number(merged.probe_pairs ?? 3) * 2 }, (_, i) => (i % 2 ? 'control' : 'anchor')) : undefined,
      });
      return plan.blocks.reduce((a, b) => a + b.durationS, 0);
    } catch {
      return null;
    }
  }, [program, profile, merged, level]);

  const locked = lockedReason(program, profile, info.ageGroup);
  const step = firstStep(program, profile);
  const usesUserChoice = JSON.stringify(program.blocks).includes('"user_choice"');
  const stateId = program.state.replace(/\$\{(\w+)\}/g, (_m, n: string) => String(merged[n] ?? ''));
  const strategyOptions = strategiesFor(stateId);
  const currentLevel = level ?? profile?.programs[program.id]?.level ?? 1;
  const anchors = (profile?.anchors ?? []).filter((a) => !a.retired);
  const recommended = program.strategies.recommended.map((sid) => getStrategy(sid)).filter((s) => !!s);
  const cautions = [...new Set(recommended.flatMap((s) => s?.cautions ?? []))];

  // Most programs ask for a posture themselves; the general question is for the ones that do not.
  const ownPosture = program.variables.some((v) => v.id === 'posture');

  const needs = programNeeds(program, st);
  const blocker = locked ?? (needs.connect ? null : needs.why);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const sh = Number(sleepHours);
      if (step && !step.programId) { navigate('signatures'); return; }
      await begin({ kind: 'program', req: {
        programId: step?.programId || program.id,
        values,
        level: program.ladder ? currentLevel : undefined,
        userStrategy: strategy || undefined,
        posture: ownPosture ? (merged.posture as Posture) : posture,
        anchorId: anchorId || undefined,
        checkIn: { caffeine, ...(sleepHours && Number.isFinite(sh) ? { sleepHours: sh } : {}), ...(mood ? { mood: Number(mood) } : {}), ...(energy ? { energy: Number(energy) } : {}) },
      } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const link = useConnectThen(() => void start());

  return (
    <div>
      <nav aria-label="Breadcrumb"><a className="crumb" href="#/programs">Programs</a></nav>
      <PageHeader title={program.name} sub={program.summary} />
      <div className="tag-row">
        {program.requires.eeg ? <Badge>Headset</Badge> : null}
        {program.requires.heart === 'required' ? <Badge>Chest strap needed</Badge> : null}
        {plannedS !== null ? <Badge>About {fmtDuration(plannedS)}</Badge> : null}
      </div>
      {locked ? <Note tone="warn">{locked}</Note> : null}
      {step ? (
        <Card>
          <h2>Your path</h2>
          <ol className="stack">{step.path.map((x) => <li key={x}>{x}</li>)}</ol>
        </Card>
      ) : null}

      <Card>
        <h2 data-info={['Before you start:', ...program.safetyNotes, ...program.contraindications, ...cautions].join(' ')}>What it is</h2>
        <p>{program.description}</p>
        <p className="small"><a href={`#/learn/programs/${program.id}`}>The science behind {program.name}</a></p>
      </Card>

      {error ? <Note tone="bad">{error}</Note> : null}
      {blocker ? <p className="dim" role="status">{blocker}</p> : link.waiting ? <p className="dim" role="status">Connecting your headset. The program starts as soon as the signal is ready.</p> : needs.connect ? <p className="dim">{needs.why}</p> : null}
      <Button variant="primary" size="big" block disabled={!!blocker || busy || link.waiting} onClick={() => (needs.connect ? link.start() : void start())}>
        {busy ? 'Starting' : step ? step.label : 'Start this program'}
      </Button>

      <Card className="gap-top">
        <details>
        <summary>Change the settings</summary>
        {program.ladder ? (
          <Field label={`Level: ${LADDER[currentLevel - 1].name}`} hint="Level 1 is fully guided. Higher levels give less guidance and test whether the skill holds without the sound. The app moves you up when your sessions meet the criterion.">
            <select value={currentLevel} onChange={(e) => setLevel(Number(e.target.value))}>
              {LADDER.map((l) => (
                <option key={l.level} value={l.level}>{l.level}. {l.name}</option>
              ))}
            </select>
          </Field>
        ) : null}
        {program.variables.map((v) => {
          // Breath patterns: hide patterns with holds unless allowed, and set the pacer rate from the pattern.
          const vv = v.id === 'breath_pattern' && !allowHolds ? { ...v, options: v.options?.filter((o) => { const pt = getPattern(String(o.value)); return !pt || !hasHold(pt); }) } : v;
          return (
            <VariableInput key={v.id} v={vv} value={merged[v.id]} onChange={(x) => setValues((s) => {
              const next = { ...s, [v.id]: x };
              const pt = v.id === 'breath_pattern' ? getPattern(String(x)) : undefined;
              if (pt) next.pacer_bpm = Math.round(bpmOf(pt, profile?.resonance?.bpm ?? null) * 10) / 10;
              return next;
            })} />
          );
        })}
        {usesUserChoice ? (
          <Field label="Technique" hint="Which way you bring on the state. Leave on 'best so far' to use what your profile has found.">
            <select value={strategy} onChange={(e) => setStrategy(e.target.value)}>
              <option value="">Best so far (from your profile)</option>
              {strategyOptions.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </Field>
        ) : null}
        {program.requires.anchor ? (
          <Field label="Anchor">
            <select value={anchorId} onChange={(e) => setAnchorId(e.target.value)}>
              <option value="">The anchor for this state</option>
              {anchors.map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.state})</option>
              ))}
            </select>
          </Field>
        ) : null}
        {ownPosture ? null : <Field label="Posture">
          <select value={posture} onChange={(e) => setPosture(e.target.value as Posture)}>
            <option value="upright">Sitting upright</option>
            <option value="reclined">Reclined</option>
            <option value="lying">Lying down</option>
          </select>
        </Field>}
        <details>
          <summary>Optional check-in (helps you read your history later)</summary>
          <label className="check"><input type="checkbox" checked={caffeine} onChange={(e) => setCaffeine(e.target.checked)} /> <span>I have had caffeine today</span></label>
          <div className="grid2">
            <RangeNumber label="Hours slept (0 to 16)" min={0} max={16} step={0.5} value={sleepHours} onChange={setSleepHours} />
            <RangeNumber label="Mood (1 to 5)" min={1} max={5} step={1} value={mood} onChange={setMood} />
            <RangeNumber label="Energy (1 to 5)" min={1} max={5} step={1} value={energy} onChange={setEnergy} />
          </div>
        </details>
        </details>
      </Card>
    </div>
  );
}
