/**
 * Sleep screens: start a night (with its settings), the quiet in-progress view, past nights, and
 * the night's results. Layout only: every number comes from the stored night or the adapter.
 */
import { Fragment, useState } from 'react';
import { Button, Card, download, Field, Note, PageHeader } from '../../ui/components/kit';
import { fmtDateTime } from '../../ui/measured';
import { useAsync, useController, useProfile, useServices, useSettings } from '../../ui/state/app';
import type { SleepSettings } from '../../storage/types';
import type { SleepNight } from '../session';
import { sleepNightCsv } from '../store';
import type { Res } from '../types';
import { Hypnogram, HrTrend, PositionStrip } from './charts';
import { SLEEP_SOUNDSCAPES, STAGE_LABEL } from './labels';
import { sleepAdapterFor, useSleepState } from './hooks';


const REASON: Record<string, string> = {
  ok: '', no_sleep: 'no sleep was detected', insufficient_clean: 'not enough usable signal', no_body_data: 'no movement sensor readings',
  no_heart_data: 'no pulse readings', not_set: 'no usual heart rate yet', no_data: 'no data',
};
const mins = (s: number) => `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')} min`;

function ResVal({ r, fmt }: { r: Res; fmt: (v: number) => string }) {
  if (r.v !== null) return <span className="val">{fmt(r.v)}</span>;
  return <span className="nm">not measured<small>{REASON[r.why] ?? r.why}</small></span>;
}

function Check({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><strong>{label}</strong>{hint ? <div className="small dim">{hint}</div> : null}</span>
    </label>
  );
}

function NumberField({ label, value, min, max, step = 1, onChange, hint }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <Field label={label} hint={hint}>
      <input type="number" min={min} max={max} step={step} value={value} onChange={(e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v)));
      }} />
    </Field>
  );
}

export function SleepSettingsForm() {
  const { settings } = useServices();
  const s = useSettings().sleep;
  const set = (p: Partial<SleepSettings>) => settings.update({ sleep: { ...s, ...p } });
  return (
    <div className="stack">
      <Field label="Soundscape for the night">
        <select value={s.soundscape} onChange={(e) => set({ soundscape: e.target.value })}>
          {SLEEP_SOUNDSCAPES.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </Field>
      <Check label="Smart fade" hint="The soundscape fades out when you fall asleep and comes back softly if you wake." checked={s.smartFade} onChange={(v) => set({ smartFade: v })} />
      {s.smartFade ? <NumberField label="Fade length (minutes)" value={s.fadeMin} min={1} max={60} onChange={(v) => set({ fadeMin: v })} /> : null}
      <Check label="Smart wake-up" hint="Inside your wake window, a gentle rise starts when you are in light sleep, or at the end of the window." checked={s.smartWake} onChange={(v) => set({ smartWake: v })} />
      {s.smartWake ? (
        <div className="grid2">
          <Field label="Wake by"><input type="time" value={s.wakeAt} onChange={(e) => e.target.value && set({ wakeAt: e.target.value })} /></Field>
          <NumberField label="Wake window (minutes)" value={s.wakeWindowMin} min={0} max={90} onChange={(v) => set({ wakeWindowMin: v })} />
          <NumberField label="Rise length (minutes)" value={s.riseMin} min={1} max={30} onChange={(v) => set({ riseMin: v })} />
        </div>
      ) : null}
      <Check label="Keep the raw overnight recording" hint="Large. Off keeps only the 30-second summaries the results are built from." checked={s.keepRaw} onChange={(v) => set({ keepRaw: v })} />
      <NumberField label="Sleep goal (hours, for the score)" value={s.targetHours} min={4} max={12} step={0.5} onChange={(v) => set({ targetHours: v })} />
      <Check label="Show night signals in the results" hint="Lucid-dream windows, the drift into sleep, sleep cycles, slow-wave rhythm and spindles." checked={s.showFrontier} onChange={(v) => set({ showFrontier: v })} />
      <Check label="Mark lucid-dream windows during the night" hint="Marked in the night's timeline. No sound plays for it." checked={s.lucidCue} onChange={(v) => set({ lucidCue: v })} />
    </div>
  );
}

export function SleepHome({ navigate }: { navigate: (to: string) => void }) {
  const services = useServices();
  const { controller } = services;
  const adapter = sleepAdapterFor(services);
  const sl = useSleepState(adapter);
  const st = useController();
  const profile = useProfile();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nights = useAsync(() => adapter.store.list(profile?.userId), [profile?.userId, sl.lastNightId]);
  const headset = st.link?.kind === 'live' && !st.link.heartOnly && /streaming|reconnecting/.test(st.muse.state) && st.engine === 'ready';

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await adapter.prepare();
      const sl = services.settings.get().sleep;
      await controller.startSleep(adapter, { soundscape: sl.soundscape, fadeS: sl.fadeMin * 60 });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const end = async () => {
    setBusy(true);
    try {
      await controller.stop();
      const id = adapter.getState().lastNightId;
      if (id) navigate(`sleep/${id}`);
    } finally {
      setBusy(false);
    }
  };

  if (sl.running) {
    const o = sl.output;
    const elapsed = o && sl.tStart !== null ? o.t - sl.tStart : 0;
    return (
      <div>
        <PageHeader title="Night in progress" sub="Put the screen face down. Everything is recorded on this device." />
        {error ? <Note tone="bad">{error}</Note> : null}
        <Card>
          <dl className="kv">
            <dt>Recorded</dt><dd>{mins(elapsed)} ({o?.epochs ?? 0} thirty-second epochs)</dd>
            <dt>Stage now</dt><dd>{o?.stage ? `${STAGE_LABEL[o.stage]}, confidence ${Math.round(o.confidence * 100)}%` : <span className="nm">not measured<small>waiting for usable signal</small></span>}</dd>
            <dt>Asleep</dt><dd>{o?.asleep === null || !o ? <span className="nm">not known<small>no usable signal yet</small></span> : o.asleep ? 'Yes' : 'Not yet'}</dd>
            <dt>Smart wake-up</dt><dd>{sl.windowEndT === null ? 'Off' : o && o.wakeRise > 0 ? `Rising (${Math.round(o.wakeRise * 100)}%)` : 'Waiting for the window'}</dd>
          </dl>
        </Card>
        <Button variant="primary" size="big" block disabled={busy} onClick={() => void end()}>End the night and see results</Button>
      </div>
    );
  }

  return (
    <div>
      <PageHeader title="Sleep" sub="Your night, read from the headband: stages, heart, stillness and position, with smart fade and smart wake-up." />
      {error ? <Note tone="bad">{error}</Note> : null}
      {sl.error ? <Note tone="bad">{sl.error}</Note> : null}
      <Card>
        <h2>Tonight</h2>
        <SleepSettingsForm />
        {!headset ? <Note tone="warn">Connect the headband on Home first. A soft fit (Muse S band) works best for sleep.</Note> : null}
        {st.session ? <Note tone="warn">A session is running. End it before starting a night.</Note> : null}
        <Button variant="primary" size="big" block disabled={!headset || busy || !!st.session} onClick={() => void start()}>Start sleep tracking</Button>
      </Card>
      <SleepInfo />
      <Card>
        <h2>Past nights</h2>
        {nights.data && nights.data.length ? (
          <div className="stack">
            {nights.data.map((n) => (
              <a key={n.id} className="row split" href={`#/sleep/${encodeURIComponent(n.id)}`}>
                <span>{fmtDateTime(n.startedAt)}</span>
                <span>{n.timeAsleepS !== null ? mins(n.timeAsleepS) : 'no sleep detected'} · score {n.score ?? 'none'}</span>
              </a>
            ))}
          </div>
        ) : <p className="empty">No nights yet.</p>}
      </Card>
    </div>
  );
}

export function SleepResults({ id, navigate }: { id: string; navigate: (to: string) => void }) {
  const services = useServices();
  const adapter = sleepAdapterFor(services);
  const showFrontier = useSettings().sleep.showFrontier;
  const night = useAsync(() => adapter.store.get(id), [id]);
  if (night.loading) return <p className="dim">Loading…</p>;
  const n: SleepNight | null = night.data;
  if (!n) {
    return (
      <div>
        <PageHeader title="Night not found" />
        <Button onClick={() => navigate('sleep')}>Back to Sleep</Button>
      </div>
    );
  }
  return <NightView n={n} showFrontier={showFrontier} onBack={() => navigate('sleep')} onDelete={() => void adapter.store.delete(n.id).then(() => navigate('sleep'))} />;
}

/** One night's results. Pure layout over the stored night. */
export function NightView({ n, showFrontier, onBack, onDelete }: { n: SleepNight; showFrontier: boolean; onBack: () => void; onDelete: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const r = n.results;
  const pct = (v: number) => `${Math.round(v)}%`;
  const f = r.frontier;
  return (
    <div>
      <PageHeader title={`Night of ${fmtDateTime(n.startedAt)}`} sub="Read from forehead and ear EEG, the pulse sensor and the movement sensor." actions={<Button size="small" variant="ghost" onClick={onBack}>Back</Button>} />
      <Card>
        <div className="row split">
          <h2>Sleep score</h2>
        </div>
        <p style={{ fontSize: '2.4rem', margin: '4px 0' }}><ResVal r={r.score} fmt={(v) => `${v} / 100`} /></p>
        {r.scoreParts ? (
          <p className="small dim">
            Duration {r.scoreParts.duration.toFixed(1)} of 40, efficiency {r.scoreParts.efficiency.toFixed(1)} of 20, deep {r.scoreParts.deep.toFixed(1)} of 15, REM {r.scoreParts.rem.toFixed(1)} of 15, few wake-ups {r.scoreParts.continuity.toFixed(1)} of 10.
          </p>
        ) : null}
      </Card>
      <Card>
        <h2>Stages</h2>
        <Hypnogram staged={n.staged} startedAt={n.startedAt} tStart={n.tStart} />
        <dl className="kv">
          {(['wake', 'light', 'deep', 'rem'] as const).map((s) => <Fragment key={s}><dt>{STAGE_LABEL[s]}</dt><dd>{mins(r.stageS[s])}{s !== 'wake' && r.stageShare[s] !== null ? ` (${Math.round((r.stageShare[s] as number) * 100)}% of sleep)` : ''}</dd></Fragment>)}
          {r.stageS.unknown ? <><dt>No usable signal</dt><dd>{mins(r.stageS.unknown)}</dd></> : null}
          <dt>Mean confidence</dt><dd>{r.meanConfidence !== null ? pct(r.meanConfidence * 100) : <span className="nm">not measured<small>no epoch could be staged</small></span>}</dd>
        </dl>
      </Card>
      <Card>
        <h2>The night in numbers</h2>
        <dl className="kv">
          <dt>Time asleep</dt><dd><ResVal r={r.timeAsleepS} fmt={mins} /></dd>
          <dt>Time in bed</dt><dd>{mins(r.timeInBedS)}</dd>
          <dt>Falling asleep took</dt><dd><ResVal r={r.onsetLatencyS} fmt={(v) => `${Math.round(v / 60)} min`} /></dd>
          <dt>Woke up</dt><dd><ResVal r={r.wakeCount} fmt={(v) => `${v} time${v === 1 ? '' : 's'}`} /></dd>
          <dt>Awake after falling asleep</dt><dd><ResVal r={r.wasoS} fmt={(v) => `${Math.round(v / 60)} min`} /></dd>
          <dt>Sleep efficiency</dt><dd><ResVal r={r.efficiency} fmt={(v) => pct(v * 100)} /></dd>
          <dt>Stillness</dt><dd><ResVal r={r.stillnessPct} fmt={pct} /></dd>
          <dt>Deep sleep points</dt><dd><ResVal r={r.deepPoints} fmt={(v) => `${v} (one per minute of deep sleep)`} /></dd>
          <dt>Heart rate, average</dt><dd><ResVal r={r.hrAvg} fmt={(v) => `${v.toFixed(0)} bpm`} /></dd>
          <dt>Heart rate, lowest</dt><dd><ResVal r={r.hrLowest} fmt={(v) => `${v.toFixed(0)} bpm (30 s mean)`} /></dd>
          <dt>Below usual heart rate</dt><dd><ResVal r={r.hrBelowUsualPct} fmt={(v) => `${pct(v)} of sleep${r.hrUsual.bpm !== null ? ` (usual ${Math.round(r.hrUsual.bpm)} bpm, from ${r.hrUsual.source === 'profile' ? 'earlier nights' : 'this night before sleep'})` : ''}`} /></dd>
        </dl>
        <HrTrend r={r} />
        <PositionStrip r={r} />
      </Card>
      {showFrontier ? (
        <Card>
          <h2>Night signals</h2>
          <dl className="kv">
            <dt>Lucid-dream windows</dt><dd>{f.lucidWindows.length ? f.lucidWindows.map((w) => `${Math.round((w.t1 - w.t0) / 60)} min`).join(', ') + ' (late-night REM with dense eye movements)' : 'none found'}</dd>
            <dt>Falling asleep (hypnagogic)</dt><dd>{f.hypnagogic.durationS !== null ? `${Math.round(f.hypnagogic.durationS / 60)} min from alpha fading to light sleep, ${f.hypnagogic.thetaBursts ?? 0} theta bursts` : <span className="nm">not measured<small>no alpha-to-theta change before light sleep</small></span>}</dd>
            <dt>Sleep cycles</dt><dd>{f.cycles.length ? `${f.cycles.length} (${f.cycles.map((c) => `${Math.round((c.t1 - c.t0) / 60)} min`).join(', ')})` : 'none found'}</dd>
            <dt>Slow-wave activity by hour</dt><dd>{f.swaByHour.length ? f.swaByHour.map((v) => (v === null ? '–' : `${v.toFixed(1)} dB`)).join(', ') + (f.swaSlopeDbPerH !== null ? ` (trend ${f.swaSlopeDbPerH.toFixed(1)} dB per hour)` : '') : <span className="nm">not measured<small>no sleep detected</small></span>}</dd>
            <dt>Spindle-like activity in light sleep</dt><dd>{f.spindleDensity !== null ? pct(f.spindleDensity * 100) + ' of the time' : <span className="nm">not measured<small>no light sleep</small></span>}</dd>
          </dl>
        </Card>
      ) : null}
      <Card>
        <h2>This night's data</h2>
        <p className="small dim">{n.rawKept ? 'The raw recording was kept.' : 'Only the 30-second summaries were kept.'} Method {n.paramsId}.</p>
        <div className="row">
          <Button onClick={() => download(`sleep_${n.id}.csv`, sleepNightCsv(n), 'text/csv')}>Export CSV</Button>
          <Button onClick={() => download(`sleep_${n.id}.json`, JSON.stringify(n), 'application/json')}>Export JSON</Button>
          <Button variant="danger" onClick={() => setConfirm(true)}>Delete night</Button>
        </div>
        {confirm ? (
          <Note tone="warn">
            Delete this night from this device?{' '}
            <Button size="small" variant="danger" onClick={onDelete}>Delete</Button>{' '}
            <Button size="small" onClick={() => setConfirm(false)}>Keep</Button>
          </Note>
        ) : null}
      </Card>
    </div>
  );
}

/**
 * Info section: the one place in the app where the method and its limits are spelled out
 * (owner rule: caveats live here and in the docs, not on the immersive screens).
 */
export function SleepInfo() {
  return (
    <Card>
      <details>
        <summary><strong>How sleep tracking works</strong></summary>
        <div className="stack small" style={{ marginTop: 8 }}>
          <p>Every 30 seconds the app reads the headband's forehead and ear sensors, the pulse sensor and the movement sensor, and scores the stretch as awake, light, deep or REM using rules modelled on the sleep-lab scoring manual: slow waves for deep sleep, spindles and K-complexes for light sleep, eye movements with the lowest muscle tone for REM, alpha rhythm, muscle and movement for waking. Each stretch carries a confidence.</p>
          <p>A sleep lab uses more sensors in other places on the head, so these stages are an estimate, not a medical sleep test, and nothing here is a diagnosis. The method has not yet been compared with a sleep lab or tuned on real nights.</p>
          <p>The night signals (lucid-dream windows, the drift into sleep, sleep cycles, slow-wave rhythm, spindles) are exploratory readings with no established accuracy. A lucid-dream window is a stretch of late-night REM with dense eye movements, where lucid dreams are most often reported; it is only marked, never acted on.</p>
          <p>The sleep score adds duration (40 points against your sleep goal), efficiency (20), deep sleep share (15, full at 20%), REM share (15, full at 22%) and few wake-ups (10). The weights are a design choice, and deep sleep naturally falls with age.</p>
          <p>Everything stays on this device. With the raw recording setting off, only the 30-second summaries are stored.</p>
        </div>
      </details>
    </Card>
  );
}
