import { StateSoundList } from '../components/SoundMixer';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_AUDIO_SETTINGS, mergeSettings, type AudioSettings } from '../../audio/settings';
import { sanitizeCueSettings, sanitizeHandsFree, sanitizeMediaFeedback, sanitizeVoiceGuide } from '../../cues';
import { VIZ_SMOOTHING } from '../../viz';
import { Button, Card, download, Field, Modal, Note, PageHeader, Segmented } from '../components/kit';
import { HEADPHONES, MIND_COPY, PHOTOSENSITIVITY, PRIVACY, PRIVACY_SENTENCE } from '../copy';
import { Storage, type ResponseSpeed } from '../../storage';
import { AppearanceSettings } from '../components/AppearanceSettings';
import { HeartSettings } from '../components/HeartSettings';
import { HeadsetLogPanel } from '../components/HeadsetLog';
import { CueSoundSettings, HandsFreeSettingsView, MediaFeedbackSettingsView, ReminderSettings, VoiceGuideSettingsView } from '../components/CueSettings';
import { fmtBytes } from '../measured';
import { CalibrationMindSettings } from '../components/MindSettings';
import { APP_VERSION } from '../session/controller';
import { useAsync, useController, useProfile, useServices, useSettings } from '../state/app';

interface Slider {
  key: keyof AudioSettings;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  help?: string;
}

const SMOOTHING: Slider[] = [
  { key: 'pitchTauS', label: 'Pitch smoothing', min: 0.02, max: 4, step: 0.01, unit: 's', help: 'The tone glides to a new pitch with this time constant.' },
  { key: 'toneLoudnessTauS', label: 'Tone loudness smoothing', min: 0.05, max: 2, step: 0.05, unit: 's' },
  { key: 'toneFadeS', label: 'Tone fade in and out', min: 1, max: 10, step: 0.5, unit: 's', help: 'How long a tone takes to fade when its peak is lost or found.' },
  { key: 'warmthTauS', label: 'Warmth smoothing', min: 1, max: 10, step: 0.5, unit: 's' },
  { key: 'steadyTauS', label: 'Steadiness smoothing', min: 1, max: 60, step: 1, unit: 's', help: 'How long alpha must hold before the bed settles into a warm body.' },
  { key: 'bedFadeS', label: 'Bed fade', min: 1, max: 10, step: 0.5, unit: 's' },
  { key: 'bloomTauS', label: 'Bloom rise', min: 1, max: 10, step: 0.5, unit: 's' },
  { key: 'bloomReleaseTauS', label: 'Bloom release', min: 1, max: 10, step: 0.5, unit: 's' },
  { key: 'thinFadeS', label: 'Thinning fade (artifact)', min: 1, max: 10, step: 0.5, unit: 's' },
];
const LEVELS: Slider[] = [
  { key: 'masterDb', label: 'Master volume', min: -60, max: 6, step: 1, unit: 'dB' },
];
const SPEEDS: { value: ResponseSpeed; label: string; cost: string }[] = [
  { value: 'quicker', label: 'Quicker (15 s)', cost: 'Follows changes sooner, but each reading is less certain: the uncertainty is wider, more pairs come back "unresolved", and the chance level is higher. It cannot make alignment easier to reach.' },
  { value: 'steady', label: 'Steady (30 s)', cost: 'The default. A slow, steady reading, matched to the slow warming of the sound.' },
  { value: 'slower', label: 'Slower (60 s)', cost: 'The most certain readings, but it takes about a minute to follow a change, and short alignments are missed.' },
];

function Range({ s, value, onChange }: { s: Slider; value: number; onChange: (v: number) => void }) {
  return (
    <Field label={`${s.label}: ${Number.isInteger(s.step) ? value : value.toFixed(2)}${s.unit ? ` ${s.unit}` : ''}`} hint={s.help}>
      <input type="range" min={s.min} max={s.max} step={s.step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </Field>
  );
}

function DataManagement() {
  const { storage, profile: pstore, controller } = useServices();
  const profile = useProfile();
  const usage = useAsync(() => storage.usage(), []);
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState('');
  const u = usage.data;
  return (
    <Card>
      <h2 data-info={PRIVACY_SENTENCE}>Your data</h2>
      {u ? (
        <dl className="kv">
          <dt>Recordings</dt><dd>{u.recordings} ({fmtBytes(u.recordingBytes)})</dd>
          <dt>Sessions</dt><dd>{u.sessions}</dd>
          <dt>People</dt><dd>{u.profiles}</dd>
          <dt>Browser storage in use</dt><dd>{u.usedBytes !== null ? `${fmtBytes(u.usedBytes)} of ${u.quotaBytes !== null ? fmtBytes(u.quotaBytes) : 'unknown'}` : 'not reported by this browser'}</dd>
        </dl>
      ) : null}
      {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
      <input ref={fileRef} type="file" hidden accept="application/json,.json" aria-label="Choose a profile file" onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        try {
          const text = await f.text();
          const p = await storage.importProfileJson(text);
          const look = Storage.appearanceOf(text);
          const known = pstore.all.get().some((x) => x.profile.userId === p.userId);
          await pstore.put(p);
          if (!known) pstore.rename(p.userId, { name: 'Imported person' });
          if (look) pstore.setAppearance(p.userId, look);
          pstore.switchTo(p.userId);
          setMsg({ tone: 'ok', text: known ? 'Profile imported. It replaced that person on this device.' : 'Profile imported as a new person. You can rename them in People.' });
        } catch (err) {
          setMsg({ tone: 'bad', text: err instanceof Error ? err.message : String(err) });
        }
      }} />
      <div className="row">
        <Button disabled={!profile} onClick={() => profile && download('hurricane-brain-profile.json', storage.exportProfileJson(profile, pstore.info(profile.userId).appearance), 'application/json')}>Export this person's profile</Button>
        <Button onClick={() => fileRef.current?.click()}>Import a profile</Button>
        <Button variant="danger" onClick={() => setConfirm(true)}>Delete everything</Button>
      </div>
      <p className="small dim">Recordings and session CSV files are exported from History.</p>
      {confirm ? (
        <Modal title="Delete everything?" onClose={() => setConfirm(false)} actions={<>
          <Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
          <Button variant="danger" disabled={typed !== 'DELETE'} onClick={async () => {
            await controller.disconnect().catch(() => undefined);
            await storage.deleteEverything();
            window.location.hash = '#/home';
            window.location.reload();
          }}>Delete all data</Button>
        </>}>
          <p className="dim">This removes every recording, session, profile, signature, anchor and setting from this device. It cannot be undone. Export first if you want a copy. Type DELETE to confirm.</p>
          <input type="text" aria-label="Type DELETE to confirm" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </Modal>
      ) : null}
    </Card>
  );
}

function StreamSettings() {
  const { settings } = useServices();
  const cfg = useSettings();
  const st = useController();
  const [url, setUrl] = useState(cfg.stream.url);
  const status = st.stream;
  const statusLabel = cfg.stream.enabled
    ? (status.state === 'open' ? 'Connected' : status.state === 'connecting' ? 'Connecting' : status.state === 'error' ? 'Error' : 'On')
    : 'Off';
  return (
    <FoldCard
      title="Live stream out"
      sub="Send live measurements to a local WebSocket"
      badge={statusLabel}
      defaultOpen={cfg.stream.enabled}
      info="Off by default. When on, the app sends its live measurements to a program you run on your own computer, at the address you enter below. Data leaves the app only to that address, and only while this is on."
    >
      <label className="check">
        <input type="checkbox" checked={cfg.stream.enabled} onChange={(e) => settings.update({ stream: { ...cfg.stream, enabled: e.target.checked, url } })} />
        <span><strong>Send live data to this address</strong></span>
      </label>
      <Field label="Address" hint="A WebSocket address such as ws://localhost:8765.">
        <input type="text" inputMode="url" autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)} onBlur={() => settings.update({ stream: { ...cfg.stream, url } })} />
      </Field>
      <label className="check">
        <input type="checkbox" checked={cfg.stream.rawEeg} onChange={(e) => settings.update({ stream: { ...cfg.stream, rawEeg: e.target.checked } })} />
        <span><strong>Also send the raw signal</strong><div className="small dim">The raw samples from the headset, as well as the engine's measurements.</div></span>
      </label>
      <p data-testid="stream-status" className="small">
        Status: {cfg.stream.enabled ? (status.state === 'open' ? 'connected' : status.state === 'connecting' ? 'connecting' : status.state === 'error' ? `not connected (${status.reason ?? 'unknown reason'})` : 'starting') : 'off'}
      </p>
    </FoldCard>
  );
}

const TOLERANCE_PLAIN: Record<string, string> = {
  tolerance: 'How close counts as aligned (in natural-log ratio)',
};

/** A tolerance override. Only a number above zero is accepted; anything else shows an error and is not applied. */
function TolField({ name, engine, value, onChange }: { name: string; engine: number; value: number | undefined; onChange: (n: number | null) => void }) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  const n = text.trim() === '' ? null : Number(text);
  const bad = n !== null && !(Number.isFinite(n) && n > 0 && n <= 1);
  const errId = `tol-err-${name}`;
  return (
    <Field label={`${TOLERANCE_PLAIN[name] ?? name} (engine value ${engine})`} hint={name !== 'tolerance' ? `Engine name: ${name}` : undefined}>
      <input type="number" step="any" min={0} max={1} value={text} placeholder={String(engine)} aria-invalid={bad} aria-describedby={bad ? errId : undefined} onChange={(e) => {
        setText(e.target.value);
        const m = e.target.value.trim() === '' ? null : Number(e.target.value);
        if (m === null) onChange(null);
        else if (Number.isFinite(m) && m > 0 && m <= 1) onChange(m);
      }} />
      {bad ? <span className="hint err" id={errId} role="alert">Enter a number above 0 and up to 1, or leave the box empty. This value is not being used.</span> : null}
    </Field>
  );
}

function EngineParams() {
  const { settings } = useServices();
  const st = useController();
  const cfg = useSettings();
  const info = st.engineInfo;
  if (!info) {
    return <p className="dim">The engine's parameters are shown once the engine is running, that is, when a headset is connected or a recording is open.</p>;
  }
  const entries = Object.entries(info.params).sort(([a], [b]) => a.localeCompare(b));
  const tol = entries.filter(([k, v]) => /tol/i.test(k) && typeof v === 'number');
  return (
    <div className="stack">
      <p className="small dim">Engine version {info.version}. These are the values in force for the current connection.</p>
      {tol.length ? (
        <div>
          <h4 data-info="How close a ratio must be to its target to count as aligned. These change measurements, so they apply from the next session and are stored with it. Leave the box empty to use the engine's value.">Tolerances</h4>
          {tol.map(([k, v]) => (
            <TolField key={k} name={k} engine={v as number} value={cfg.engineOverrides[k]} onChange={(n) => {
              const next = { ...cfg.engineOverrides };
              if (n === null) delete next[k];
              else next[k] = n;
              settings.update({ engineOverrides: next });
            }} />
          ))}
        </div>
      ) : null}
      <details>
        <summary>All {entries.length} parameters (read only)</summary>
        <div className="table-wrap" tabIndex={0} role="region" aria-label="All engine parameters, scrolls sideways">
          <table><tbody>{entries.map(([k, v]) => <tr key={k}><td>{k}</td><td className="mono">{String(v)}</td></tr>)}</tbody></table>
        </div>
      </details>
    </div>
  );
}

const SECTIONS = [
  { id: 'set-sound', label: 'Sound' },
  { id: 'set-appearance', label: 'Appearance' },
  { id: 'set-devices', label: 'Devices' },
  { id: 'set-practice', label: 'Practice' },
  { id: 'set-engine', label: 'Engine' },
  { id: 'set-account', label: 'People & data' },
] as const;

function SettingsSection({ id, title, sub, children }: { id: string; title: string; sub: string; children: ReactNode }) {
  return (
    <section className="settings-section" id={id} aria-labelledby={`${id}-h`}>
      <header className="settings-subhead">
        <h2 id={`${id}-h`} className="settings-subhead-title">{title}</h2>
        <p className="small dim">{sub}</p>
      </header>
      <div className="settings-group">{children}</div>
    </section>
  );
}

function FoldCard({ title, sub, badge, defaultOpen, info, children }: {
  title: string;
  sub?: string;
  badge?: string;
  defaultOpen?: boolean;
  info?: string;
  children: ReactNode;
}) {
  return (
    <Card className="settings-fold-card">
      <details className="settings-fold" open={defaultOpen}>
        <summary data-info={info}>
          <span className="settings-fold-text">
            <strong>{title}</strong>
            {sub ? <small className="dim">{sub}</small> : null}
          </span>
          {badge ? <span className="settings-fold-badge">{badge}</span> : null}
          <span className="settings-fold-chev" aria-hidden="true">›</span>
        </summary>
        <div className="settings-fold-body">{children}</div>
      </details>
    </Card>
  );
}

export function Settings() {
  return <SettingsBody />;
}

function SettingsBody() {
  const { settings } = useServices();
  const cfg = useSettings();
  const audio = mergeSettings(DEFAULT_AUDIO_SETTINGS, cfg.audio);
  const cues = sanitizeCueSettings(cfg.cues);
  const voice = sanitizeVoiceGuide(cfg.voiceGuide);
  const handsFree = sanitizeHandsFree(cfg.handsFree);
  const media = sanitizeMediaFeedback(cfg.mediaFeedback);
  const setA = (key: keyof AudioSettings, v: number) => settings.updateAudio({ [key]: v } as Partial<AudioSettings>);
  const [active, setActive] = useState<string>(SECTIONS[0].id);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const els = SECTIONS.map((s) => document.getElementById(s.id)).filter((el): el is HTMLElement => el !== null);
    if (!els.length) return;
    const obs = new IntersectionObserver(
      (entries) => {
        const hit = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (hit?.target.id) setActive(hit.target.id);
      },
      { rootMargin: '-84px 0px -65% 0px', threshold: 0 },
    );
    for (const el of els) obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const jumpTo = (id: string) => {
    setActive(id);
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="settings-page">
      <PageHeader title="Settings" sub="Grouped by sound, look, devices, practice, engine and data." />

      <div className="settings-nav-wrap">
        <nav className="settings-nav" aria-label="Settings sections">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" aria-current={active === s.id ? 'true' : undefined} onClick={() => jumpTo(s.id)}>
              {s.label}
            </button>
          ))}
        </nav>
      </div>

      <SettingsSection id="set-sound" title="Sound & audio" sub="Session audio, state instruments, gentle cues, voice and fine tuning.">
        <Card>
          <h2>Session sound</h2>
          <label className="check">
            <input type="checkbox" checked={cfg.soundOn} onChange={(e) => settings.update({ soundOn: e.target.checked })} />
            <span><strong>Play sound during sessions</strong><div className="small dim">Sound follows your measurements only. Nothing sounds without one.</div></span>
          </label>
          <Note>{HEADPHONES[0]} {HEADPHONES[1]}</Note>
          {LEVELS.map((s) => <Range key={s.key} s={s} value={audio[s.key] as number} onChange={(v) => setA(s.key, v)} />)}
          <h3 className="settings-sub" data-info="Each state plays the sound you choose for as long as you hold it, and fades when you leave. A training session plays only the state you are training.">Your state sounds</h3>
          <div className="settings-states"><StateSoundList /></div>
          <h3 className="settings-sub">Breath guide</h3>
          <label className="check">
            <input type="checkbox" checked={!!cfg.audio.breathGuide?.enabled} onChange={(e) => settings.updateAudio({ breathGuide: { enabled: e.target.checked } })} />
            <span><strong>Play a breath guide during paced-breathing blocks</strong><div className="small dim">A slow swell of soft air at the pacer rate. Off by default.</div></span>
          </label>
        </Card>

        <FoldCard title="Cue sounds" sub="Gentle tones for block transitions, fit checks and reminders" badge={cues.enabled ? 'On' : 'Off'}>
          <CueSoundSettings />
        </FoldCard>

        <FoldCard title="Spoken guidance" sub="Device voice, pace and pitch for prompts and sleep stories" badge={voice.on ? 'On' : 'Off'}>
          <VoiceGuideSettingsView />
        </FoldCard>

        <FoldCard title="Your own music" sub="Use a local audio file for feedback" badge={media.on ? 'On' : 'Off'}>
          <MediaFeedbackSettingsView />
        </FoldCard>

        <FoldCard title="Smoothing" sub="Audio and visual time constants" badge="Fine tuning">
          <p className="dim">Between a measurement and what you hear there is exactly one declared time constant per sound. They are stored with every session.</p>
          {SMOOTHING.map((s) => <Range key={s.key} s={s} value={audio[s.key] as number} onChange={(v) => setA(s.key, v)} />)}
          <Button variant="ghost" onClick={() => settings.resetAudio()}>Reset all sound settings</Button>
          <h3 className="settings-sub">Visual smoothing (fixed)</h3>
          <dl className="kv">
            <dt>Ramp to a new value</dt><dd>{VIZ_SMOOTHING.RAMP_S} s, straight line, never overshooting</dd>
            <dt>Slow frames count as no data after</dt><dd>{VIZ_SMOOTHING.SLOW_STALE_S} s</dd>
            <dt>Heart frames count as no data after</dt><dd>{VIZ_SMOOTHING.HEART_STALE_S} s</dd>
          </dl>
        </FoldCard>
      </SettingsSection>

      <SettingsSection id="set-appearance" title="Appearance & display" sub="Looks, readability, motion and screen behaviour.">
        <AppearanceSettings />

        <Card>
          <h2>Picture and screen</h2>
          <Field label="Picture quality" hint="Lower is lighter on a phone battery. It changes resolution only, not what is shown." group>
            <Segmented label="Picture quality" value={cfg.vizQuality} onChange={(v) => settings.update({ vizQuality: v })} options={[{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]} />
          </Field>
          <Field label="Reduced motion" hint="Slower, calmer movement. The default follows your device's setting." group>
            <Segmented label="Reduced motion" value={cfg.reducedMotion} onChange={(v) => settings.update({ reducedMotion: v })} options={[{ value: 'system', label: 'Follow device' }, { value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} />
          </Field>
          <label className="check">
            <input type="checkbox" checked={cfg.keepScreenOn} onChange={(e) => settings.update({ keepScreenOn: e.target.checked })} />
            <span>Keep the screen on during a session</span>
          </label>
          <details style={{ marginTop: 8 }}>
            <summary>Photosensitivity</summary>
            <ul>{PHOTOSENSITIVITY.map((t) => <li key={t} style={{ marginBottom: 6 }}>{t}</li>)}</ul>
          </details>
        </Card>
      </SettingsSection>

      <SettingsSection id="set-devices" title="Devices & sensors" sub="Headset tuning, headband fit check and Polar H10 chest strap.">
        <Card>
          <h2>Headset</h2>
          <div className="row">
            <a className="btn" href="#/lab" data-testid="settings-headset-signal">Headset &amp; signal</a>
            <a className="btn" href="#/first-contact" data-testid="settings-tune-in" data-info="A short guided check of a new headset: link, contact, alpha, heart and a drop. Its results and the recording can be saved and sent back.">Tune in step by step</a>
          </div>
          <h3 className="settings-sub">Headband fit check</h3>
          <label className="check">
            <input type="checkbox" checked={cfg.fitCoaching} onChange={(e) => settings.update({ fitCoaching: e.target.checked })} />
            <span><strong>Check the headband before every session</strong><div className="small dim">Shows each sensor's contact and waits for a steady signal. You can always skip it.</div></span>
          </label>
          {cfg.fitCoaching ? (
            <Field label={`Seconds of good signal needed: ${cfg.fitHoldS}`}>
              <input type="range" min={3} max={30} step={1} value={cfg.fitHoldS} onChange={(e) => settings.update({ fitHoldS: Number(e.target.value) })} />
            </Field>
          ) : null}
          <h3 className="settings-sub">Chest strap</h3>
          <label className="check" data-info="Adds Polar H10 chest strap support: exact heart rate and variability, and the programs that need the strap.">
            <input type="checkbox" checked={cfg.chestStrap} onChange={(e) => settings.update({ chestStrap: e.target.checked })} />
            <span><strong>Chest strap (beta)</strong><div className="small dim">Enable Polar H10 heart-rate and HRV pairing.</div></span>
          </label>
          <h3 className="settings-sub">Connection diagnostics</h3>
          <HeadsetLogPanel />
        </Card>
      </SettingsSection>

      <SettingsSection id="set-practice" title="Practice & routine" sub="Reminders, heart training goals, hands-free gestures and calibration.">
        <Card>
          <h2>Reminders</h2>
          <ReminderSettings />
        </Card>

        <HeartSettings />

        <FoldCard title="Hands-free" sub="Jaw-clench actions while your eyes are closed" badge={handsFree.on ? 'On' : 'Off'}>
          <HandsFreeSettingsView />
        </FoldCard>

        <FoldCard title="Calibration and mind" sub="Calibration minute, mind index thresholds and fit limits" badge={`${cfg.calibration.lengthS} s`} info={MIND_COPY.what}>
          <CalibrationMindSettings bare />
        </FoldCard>
      </SettingsSection>

      <SettingsSection id="set-engine" title="Engine & measurement" sub="Signal processing, chance driver, replay and live WebSocket output.">
        <Card>
          <h2>Measurement</h2>
          <Field label="Mains frequency" hint="The electrical supply frequency, removed from the signal. Auto detects it. Applies from the next connection." group>
            <Segmented label="Mains frequency" value={String(cfg.mains)} onChange={(v) => settings.update({ mains: v === 'auto' ? 'auto' : (Number(v) as 50 | 60) })} options={[{ value: 'auto', label: 'Auto' }, { value: '50', label: '50 Hz' }, { value: '60', label: '60 Hz' }]} />
          </Field>
          <Field label="Alignment response speed" hint="Applies from the next session and is stored with it." group>
            <Segmented label="Alignment response speed" value={cfg.responseSpeed} onChange={(v) => settings.update({ responseSpeed: v })} options={SPEEDS.map((x) => ({ value: x.value, label: x.label }))} />
          </Field>
          <p className="small dim" data-testid="speed-cost">{SPEEDS.find((x) => x.value === cfg.responseSpeed)?.cost}</p>
          <Field label="Which chance level drives the hurricane and the sounds" hint="Chance A (random peaks) places the same number of peaks at random. Chance B (your own usual pattern) shifts each peak's own history in time against the others. A is the default. Both are always shown in the readout." group>
            <Segmented label="Chance level" value={cfg.chanceDriver} onChange={(v) => settings.update({ chanceDriver: v })} options={[{ value: 'a', label: 'A (default)' }, { value: 'b', label: 'B' }]} />
          </Field>
          <label className="check">
            <input type="checkbox" checked={cfg.harmonicsCount} onChange={(e) => settings.update({ harmonicsCount: e.target.checked })} />
            <span><strong>Count harmonics toward octave alignment</strong><div className="small dim">Off by default: a peak at exactly twice another is often just its harmonic. If on, harmonic pairs are still marked as harmonic on screen. Applies from the next session.</div></span>
          </label>
          <h3 className="settings-sub">Replay</h3>
          <Field label="Replay speed" group>
            <Segmented label="Replay speed" value={String(cfg.replaySpeed)} onChange={(v) => settings.update({ replaySpeed: v === 'fast' ? 'fast' : (Number(v) as 1 | 4) })} options={[{ value: '1', label: '1x (with sound)' }, { value: '4', label: '4x' }, { value: 'fast', label: 'As fast as possible' }]} />
          </Field>
          <h3 className="settings-sub">The engine</h3>
          <EngineParams />
        </Card>

        <StreamSettings />
      </SettingsSection>

      <SettingsSection id="set-account" title="People, data & about" sub="Profiles on this device, backups, storage and privacy.">
        <Card>
          <h2 data-info="Everyone who trains on this device has their own calibration, history, signatures and anchors.">People</h2>
          <a className="btn" href="#/profiles">Manage people</a>
        </Card>

        <DataManagement />

        <Card>
          <h2>About</h2>
          <p>Cohereah {APP_VERSION}.</p>
          <h3 className="settings-sub">Privacy</h3>
          <ul>{PRIVACY.map((t) => <li key={t}>{t}</li>)}</ul>
          <p><a href="#/learn">Learn</a> holds the tutorial, the science behind every program, safety and wellbeing, and the precise terms.</p>
        </Card>
      </SettingsSection>
    </div>
  );
}
