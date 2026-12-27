/**
 * The sound mixer, opened from inside a live session. A shortcut, not a second engine: every
 * control here writes the same stored setting the Settings screen writes (`settings.audio` and
 * `settings.headsetFeedback`), and the running session hears it at once through
 * controller.applyAudioSettings. Nothing in the sheet moves on its own: a channel's light is lit
 * only while that state is measured as holding (rule 1).
 */
import { TRAINING_FALLBACK_SOUNDS } from '../train/states';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LIBRARY_CATEGORIES, libraryByCategory, librarySound, type LibraryCategory } from '../../audio/library/catalog';
import { libraryPreviewState, stopLibraryPreview, subscribeLibraryPreview, toggleLibraryPreview } from '../../audio/library/preview';
import { activePackage, SOUND_PACKAGES } from '../../audio/packages';
import { PackageArt } from './PackageArt';
import { activeListen, activeSoundPack, LISTEN_PRESETS, listenPatch, SOUND_PACK_PRESETS, soundPackPatch, soundReason } from '../../audio/presets';
import { DEFAULT_AUDIO_SETTINGS, mergeHeadsetFeedback, mergeSettings, STATE_SOUND_NAMES, type HeadsetFeedbackPatch, type SoundStateKey, type StateSoundId } from '../../audio/settings';
import type { ReinforceSettings } from '../../audio/library/beat-cycle';
import type { SessionType } from '../../mind';
import { modeAudioPatch } from '../session/feedback';
import { useAppearance, useProfile, useServices, useSettings } from '../state/app';

/** Which state is holding now, from the live readout ('' when none). */
export type HoldingState = '' | 'phi' | 'oct' | 'both';

/** A mixer row: one state, or the session's own goal. */
type RowKey = SoundStateKey | 'session';
const STATES: { k: RowKey; label: string; glyph: string; cls: string; hold: HoldingState | null; info: string }[] = [
  { k: 'alpha', label: 'Alpha', glyph: 'α', cls: 'alpha', hold: null, info: 'Plays while your alpha rhythm stands above your own baseline.' },
  { k: 'theta', label: 'Theta', glyph: 'θ', cls: 'theta', hold: null, info: 'Plays while a theta rhythm is confirmed and strong.' },
  { k: 'phi', label: 'Golden ratio', glyph: 'φ', cls: 'phi', hold: 'phi', info: 'Plays while your golden ratio cascade holds above chance.' },
  { k: 'octave', label: 'Octave', glyph: '2:1', cls: 'oct', hold: 'oct', info: 'Plays while your octave cascade holds above chance.' },
  { k: 'both', label: 'Harmony', glyph: 'φ·2', cls: 'both', hold: 'both', info: 'Plays while golden ratio and octave hold at the same time.' },
  { k: 'delta', label: 'Delta', glyph: 'δ', cls: 'delta', hold: null, info: 'Plays while a delta rhythm is confirmed and strong.' },
  { k: 'beta', label: 'Beta', glyph: 'β', cls: 'beta', hold: null, info: 'Plays while a beta rhythm is confirmed and strong.' },
  { k: 'gamma', label: 'Gamma', glyph: 'γ', cls: 'gamma', hold: null, info: 'Plays while a gamma rhythm is confirmed and strong.' },
  { k: 'flow', label: 'In the flow', glyph: '⇄', cls: 'flow', hold: null, info: 'Plays while your back-of-head spectrum leads your forehead with alpha, theta, or cascade alignment.' },
  { k: 'link', label: 'Brain-heart link', glyph: '∿', cls: 'link', hold: null, info: 'Plays while your slow brain waves lock with the heart rhythm near 0.1 Hz above chance.' },
  { k: 'sync', label: 'Hemisphere sync', glyph: '≡', cls: 'sync', hold: null, info: 'Plays while left and right ear alpha peaks lock on the same frequency with symmetric spectra.' },
  { k: 'blood', label: 'Blood flow', glyph: 'O₂', cls: 'blood', hold: null, info: 'Plays while prefrontal oxygenation holds above baseline on Muse S Athena.' },
  { k: 'session', label: 'Session goal', glyph: '◎', cls: 'goal', hold: null, info: 'Plays in Heart, Breath, Body, Mind, Focus and guided programs while you are meeting that session\'s own goal: a slower heart, breath in step, stillness, calm, focus, or the program\'s target.' },
];

const BEAT_NAMES: Record<string, string> = { alpha: 'Alpha', theta: 'Theta', beta: 'Beta', delta: 'Delta', phi: 'Golden ratio', octave: 'Octave' };
const BEAT_METHOD_NAMES: Record<string, string> = { binaural: 'binaural', isochronic: 'isochronic', monaural: 'monaural' };
const REINFORCE_STYLES: { value: ReinforceSettings['method']; label: string }[] = [
  { value: 'binaural', label: 'Binaural' },
  { value: 'isochronic', label: 'Isochronic' },
  { value: 'monaural', label: 'Monaural' },
];
const REINFORCE_LEVELS: { value: ReinforceSettings['strength']; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'medium', label: 'Medium' },
  { value: 'full', label: 'Full' },
];

/**
 * The first thing anyone meets about sound: a few picture cards, one tap each. The full mixer
 * appears only under "My own mix". `strip` is the sideways row on the Train page.
 */
export function SoundPackages({ strip, onOwn }: { strip?: boolean; onOwn?: () => void }) {
  const { settings } = useServices();
  const audio = useSettings().audio;
  const now = activePackage(audio);
  const prev = useSyncExternalStore(subscribeLibraryPreview, libraryPreviewState, libraryPreviewState);
  useEffect(() => () => stopLibraryPreview(), []);
  return (
    <>
      <div className={`pkgs${strip ? ' strip' : ''}`} role="radiogroup" aria-label="Sound package" data-testid="sound-packages">
        {SOUND_PACKAGES.map((p) => {
          const heard = p.sample !== undefined && prev.id === p.sample && prev.status !== 'idle';
          return (
            <div key={p.id} className={`pkg${now.id === p.id ? ' selected' : ''}`}>
              <PackageArt id={p.id} />
              <button type="button" role="radio" aria-checked={now.id === p.id} className="pkg-pick" data-testid={`package-${p.id}`}
                onClick={() => { stopLibraryPreview(); settings.updateAudio({ soundPackage: p.id }); if (p.id === 'own') onOwn?.(); }}>
                <strong>{p.label}</strong>
                <small>{p.line}</small>
              </button>
              {p.sample ? (
                <button type="button" className={`pkg-play${heard ? ' playing' : ''}`} aria-pressed={heard} aria-label={heard ? `Stop ${p.label}` : `Hear ${p.label}`} onClick={() => toggleLibraryPreview(p.sample!)}>
                  {heard ? (prev.status === 'loading' ? '…' : '■') : '▶'}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      {now.journey ? (
        <div className="mix-row toggle pkg-music">
          <span>
            Add music
            <small className="small dim" style={{ display: 'block', fontSize: '0.76rem' }}>An instrument joins the weather while you hold a state</small>
          </span>
          <Switch label="Add music" on={audio.packageMusic === true} onChange={(on) => settings.updateAudio({ packageMusic: on })} />
        </div>
      ) : null}
    </>
  );
}

/** One row per state: its level, quick preview play, and sound picker. Used in the session mixer and in Settings. */
export function StateSoundList({ holding = null, only }: { holding?: HoldingState | null; preview?: (id: StateSoundId | null) => void; only?: SoundStateKey }) {
  const { settings, controller } = useServices();
  const cfg = useSettings();
  const audio = mergeSettings(DEFAULT_AUDIO_SETTINGS, cfg.audio);
  const prev = useSyncExternalStore(subscribeLibraryPreview, libraryPreviewState, libraryPreviewState);
  const [open, setOpen] = useState<RowKey | null>(only ?? null);
  const [heldVoices, setHeldVoices] = useState<Set<string>>(() => new Set());
  useEffect(() => () => stopLibraryPreview(), []);
  useEffect(() => {
    const read = () => {
      if (!controller.hasAudio()) {
        setHeldVoices((prev) => (prev.size ? new Set() : prev));
        return;
      }
      const next = new Set<string>();
      for (const v of controller.getAudio().getDebug().library) {
        if (v.state !== 'preview' && v.held) next.add(v.state);
      }
      setHeldVoices(next);
    };
    read();
    const id = setInterval(read, 500);
    return () => clearInterval(id);
  }, [controller]);

  const currentPack = activeSoundPack(audio.stateSounds);
  const currentListen = activeListen(audio.stateSounds);
  const presetNote = [LISTEN_PRESETS.find((l) => l.id === currentListen)?.desc, currentPack && currentPack !== 'silence' ? SOUND_PACK_PRESETS.find((x) => x.id === currentPack)?.desc : null].filter(Boolean).join(' ');

  return (
    <>
      {!only ? (
        <>
          <p className="mix-preset-h">Listen for</p>
          <div className="mix-presets" role="group" aria-label="What to listen for" data-testid="listen-presets">
            {LISTEN_PRESETS.map((l) => {
              const active = currentListen === l.id;
              return (
                <button key={l.id} type="button" className={`mix-preset-btn${active ? ' active' : ''}`} aria-pressed={active} title={l.desc} data-testid={`listen-preset-${l.id}`}
                  onClick={() => { stopLibraryPreview(); settings.updateAudio(listenPatch(l.id, audio.stateSounds)); }}>
                  {l.label}
                </button>
              );
            })}
          </div>
          <p className="mix-preset-h">Sound world</p>
          <div className="mix-presets" role="group" aria-label="Sound presets" data-testid="sound-presets">
            {SOUND_PACK_PRESETS.map((pack) => {
              const active = currentPack === pack.id;
              return (
                <button key={pack.id} type="button" className={`mix-preset-btn${active ? ' active' : ''}`} aria-pressed={active} title={pack.desc} data-testid={`sound-preset-${pack.id}`}
                  onClick={() => { stopLibraryPreview(); settings.updateAudio(soundPackPatch(pack.id, audio.stateSounds)); }}>
                  {pack.label}
                </button>
              );
            })}
          </div>
          {presetNote ? <p className="mix-preset-note" data-testid="preset-note">{presetNote}</p> : null}
        </>
      ) : null}
      {ORDER.map((k) => STATES.find((c) => c.k === k)!).filter((c) => !only || c.k === only).map((c) => {
        const set = c.k === 'session' ? audio.sessionSound : audio.stateSounds[c.k];
        const change = (v: { sound?: StateSoundId; level?: number }) => settings.updateAudio(c.k === 'session' ? { sessionSound: v } : { stateSounds: { [c.k]: v } });
        const live = (c.hold !== null && holding === c.hold) || heldVoices.has(c.k);
        const isOpen = open === c.k;
        const canPreview = set.sound !== 'none' && librarySound(set.sound) !== null;
        const isPlaying = canPreview && prev.id === set.sound && prev.status !== 'idle';
        const isLoading = canPreview && prev.id === set.sound && prev.status === 'loading';
        const soundName = STATE_SOUND_NAMES[set.sound] ?? 'Silence';
        return (
          <div key={c.k} className="mix-state" data-info={c.info}>
            <div className={`mix-ch ${c.cls}${live ? ' holding' : ''}`}>
              <span className="mix-glyph" aria-hidden="true">{c.glyph}</span>
              <span className="mix-name">{c.label}{live ? <span className="sr-only"> (holding now)</span> : null}</span>
              <Level label={`${c.label} level`} value={set.level} max={1} disabled={set.sound === 'none'} onChange={(v) => change({ level: v })} />
              <button
                type="button"
                className={`mix-quick-play${isPlaying ? ' playing' : ''}`}
                disabled={!canPreview}
                aria-pressed={isPlaying}
                aria-label={canPreview ? (isPlaying ? `Stop ${soundName} preview` : `Quick play ${soundName} for ${c.label}`) : `${c.label} is silent`}
                title={canPreview ? (isPlaying ? `Stop ${soundName}` : `Preview ${soundName}`) : 'Pick a sound to preview'}
                data-testid={`quick-play-${c.k}`}
                onClick={() => canPreview && toggleLibraryPreview(set.sound, 6)}
              >
                {isLoading ? '…' : isPlaying ? '■' : '▶'}
              </button>
              <button type="button" className="mix-sound" aria-expanded={isOpen} aria-label={`${c.label} sound: ${soundName}`} onClick={() => setOpen(isOpen ? null : c.k)}>
                {soundName}
              </button>
            </div>
            {c.k !== 'session' && cfg.audio?.stateSounds?.[c.k]?.sound === undefined && set.sound === 'none' ? <span className="small dim mix-train-note">Training {c.label} plays {STATE_SOUND_NAMES[TRAINING_FALLBACK_SOUNDS[c.k]]}</span> : null}
            {isOpen && soundReason(c.k, set.sound) ? <p className="mix-reason">{soundReason(c.k, set.sound)}</p> : null}
            {isOpen ? <SoundPicker value={set.sound} onPick={(id) => change({ sound: id })} /> : null}
          </div>
        );
      })}
    </>
  );
}
const ORDER: RowKey[] = ['session', 'delta', 'theta', 'alpha', 'beta', 'gamma', 'octave', 'phi', 'both', 'flow', 'link', 'sync', 'blood'];

const TABS: { value: LibraryCategory; label: string }[] = LIBRARY_CATEGORIES.map((c) => ({ value: c.id, label: c.name }));

/**
 * The list a state's sound is chosen from. Selecting a sound and previewing it are separate taps:
 * tapping the sound name picks it; tapping Play previews it on its own AudioContext without
 * changing your selection.
 */
function SoundPicker({ value, onPick }: { value: StateSoundId; onPick: (id: StateSoundId) => void }) {
  const current = librarySound(value);
  const [tab, setTab] = useState<LibraryCategory>(current ? current.category : 'music');
  const prev = useSyncExternalStore(subscribeLibraryPreview, libraryPreviewState, libraryPreviewState);
  const options = libraryByCategory(tab).map((x) => ({ id: x.id, name: x.name, desc: x.desc }));
  useEffect(() => () => stopLibraryPreview(), []);
  return (
    <div className="mix-pick">
      <Chips label="Kind of sound" value={tab} options={TABS} onChange={setTab} />
      <div className="mix-opts" role="radiogroup" aria-label="Sound">
        <button type="button" role="radio" aria-checked={value === 'none'} className="mix-opt" onClick={() => { onPick('none'); stopLibraryPreview(); }}>
          <span>Silence</span>
        </button>
        {options.map((o) => {
          const active = prev.id === o.id && prev.status !== 'idle';
          const loading = prev.id === o.id && prev.status === 'loading';
          return (
            <div key={o.id} className={`mix-opt-row${value === o.id ? ' selected' : ''}${active ? ' heard' : ''}`}>
              <button
                type="button"
                role="radio"
                aria-checked={value === o.id}
                className="mix-opt-pick"
                onClick={() => onPick(o.id)}
              >
                <span>{o.name}</span>
                {o.desc ? <small>{o.desc}</small> : null}
              </button>
              <button
                type="button"
                className={`mix-opt-play${active ? ' playing' : ''}`}
                aria-pressed={active}
                aria-label={active ? `Stop preview of ${o.name}` : `Preview ${o.name}`}
                onClick={() => toggleLibraryPreview(o.id)}
              >
                {loading ? 'Loading…' : active ? 'Stop' : 'Play'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A row of pill choices; the chosen one is filled. Scrolls sideways when it is wider than the sheet. */
function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  // Long rows scroll sideways; the chosen one is brought into view when the sheet opens.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    const row = ref.current;
    if (el && row && row.scrollWidth > row.clientWidth) row.scrollLeft = Math.max(0, el.offsetLeft - 24);
  }, []);
  return (
    <div ref={ref} className={`mix-chips${options.length > 4 ? ' long' : ''}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="mix-switch" onClick={() => onChange(!on)}>
      <i aria-hidden="true" />
    </button>
  );
}

function Level({ label, value, max = 2, disabled, onChange }: { label: string; value: number; max?: number; disabled?: boolean; onChange: (v: number) => void }) {
  return (
    <input className="mix-level" type="range" aria-label={label} min={0} max={max} step={0.05} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
  );
}

function Group({ title, sub, info, children }: { title: string; sub?: ReactNode; info?: string; children: ReactNode }) {
  return (
    <section className="mix-group" data-info={info}>
      <h3 className="mix-h">{title}{sub ? <span>{sub}</span> : null}</h3>
      {children}
    </section>
  );
}

export interface SoundMixerProps {
  /** null for a replay (no sound switch). */
  soundOn: boolean | null;
  onSound: () => void;
  onClose: () => void;
  /** The session's type and name, to name the training sound and its choices. */
  sessionType: SessionType | null;
  sessionName: string | null;
  holding: HoldingState;
  /** Portal to document.body when opened from scrolling screens inside `.screen-enter` (escapes transform containing block). */
  portal?: boolean;
}

export function SoundMixer(p: SoundMixerProps) {
  const { settings, profile: profileStore } = useServices();
  const prof = useProfile();
  const ap = useAppearance();
  const cfg = useSettings();
  const audio = mergeSettings(DEFAULT_AUDIO_SETTINGS, cfg.audio);
  const hf = mergeHeadsetFeedback(cfg.headsetFeedback);
  const setFb = (patch: HeadsetFeedbackPatch) => settings.update({ headsetFeedback: mergeHeadsetFeedback(settings.get().headsetFeedback, patch) });
  const setStateLights = (on: boolean) => {
    if (prof) profileStore.setAppearance(prof.userId, { stateLights: on });
    else settings.update({ appearanceBase: { ...(settings.get().appearanceBase ?? {}), stateLights: on } });
  };

  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') p.onClose(); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [p]);

  const { controller } = useServices();
  const [audioPaused, setAudioPaused] = useState(() => controller.soundStatus().ctxState === 'suspended');
  useEffect(() => {
    const check = () => setAudioPaused(controller.soundStatus().ctxState === 'suspended');
    check();
    const id = setInterval(check, 500);
    return () => clearInterval(id);
  }, [controller]);

  // Binaural & isochronic live-peak beat readout from the running audio engine.
  const [beat, setBeat] = useState<{ phase: 'idle' | 'on' | 'rest'; state: string | null; rateHz: number | null; method: string | null; liveAlphaHz: number | null } | null>(null);
  const reinforceOn = audio.reinforce.enabled;
  useEffect(() => {
    if (!reinforceOn) return;
    const read = () => {
      if (!controller.hasAudio()) { setBeat(null); return; }
      const au = controller.getAudio();
      const r = au.getReinforce?.();
      const rates = au.getLiveRates?.();
      setBeat(
        r
          ? {
              phase: r.phase,
              state: r.beat && r.beat.env > 0 ? r.beat.state : null,
              rateHz: r.beat && r.beat.env > 0 ? r.beat.rateHz : null,
              method: r.beat && r.beat.env > 0 ? r.beat.method : null,
              liveAlphaHz: rates?.alpha ?? null,
            }
          : null,
      );
    };
    read();
    const id = setInterval(read, 500);
    return () => clearInterval(id);
  }, [reinforceOn, controller]);
  const beatText = !beat || !reinforceOn
    ? ''
    : beat.rateHz !== null
      ? `${BEAT_NAMES[beat.state ?? ''] ?? ''} · ${beat.rateHz.toFixed(1)} Hz ${BEAT_METHOD_NAMES[beat.method ?? ''] ?? ''}`
      : beat.phase === 'rest'
        ? 'Resting'
        : beat.liveAlphaHz !== null
          ? `Listening · peak ${beat.liveAlphaHz.toFixed(1)} Hz`
          : '';
  // The scene's sample: half a minute from storm to open eye (the person's own tap, not a measurement).
  const [eyeSample, setEyeSample] = useState(false);
  const sampleEye = () => {
    void controller.unlockAudio();
    const au = controller.hasAudio() ? controller.getAudio() : null;
    if (!au) return;
    au.previewEye(!eyeSample);
    setEyeSample(!eyeSample);
  };
  useEffect(() => {
    if (!eyeSample) return;
    const t = setInterval(() => {
      const au = controller.hasAudio() ? controller.getAudio() : null;
      if (!au || !au.eyePreviewing()) setEyeSample(false);
    }, 500);
    return () => clearInterval(t);
  }, [eyeSample, controller]);
  useEffect(() => () => { if (controller.hasAudio()) controller.getAudio().previewEye(false); }, [controller]);

  const type = p.sessionType ?? 'free';
  const mode = modeAudioPatch(type, null).feedback?.mode ?? hf.mode;
  const muted = p.soundOn === false;
  const own = activePackage(cfg.audio).id === 'own';
  // Master volume as 0..1 on the slider, -40..+6 dB underneath (the Settings slider's own range, top part).
  const volPos = (audio.masterDb + 40) / 46;

  const sheet = (
    <>
      <div className="mix-scrim" onClick={p.onClose} aria-hidden="true" />
      <div className="mix-sheet" role="dialog" aria-label="Sound" data-testid="sound-mixer">
        <header className="mix-head">
          <strong>Sound</strong>
          {p.soundOn !== null ? <Switch label="Sound" on={!muted} onChange={() => p.onSound()} /> : null}
          <button type="button" className="btn small" onClick={p.onClose}>Done</button>
        </header>
        <div className="mix-body" aria-disabled={muted}>
          {!muted && audioPaused ? (
            <div className="mix-unlock" role="status">
              <span>Sound is paused by the browser.</span>
              <button type="button" className="btn small primary" onClick={() => void controller.unlockAudio().then((ok) => ok && setAudioPaused(false))}>Tap to enable sound</button>
            </div>
          ) : null}
          <div className="mix-master" data-info="How loud everything is. The ceiling in Settings still caps the loudest moment.">
            <span className="sr-only">Volume</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10H4z" /><path d="M16 9a4 4 0 0 1 0 6" /><path d="M18.5 6.5a7.5 7.5 0 0 1 0 11" /></svg>
            <Level label="Volume" value={volPos} max={1} onChange={(v) => settings.updateAudio({ masterDb: Math.round(v * 46 - 40) })} />
          </div>

          <SoundPackages />

          {own ? (<>
          <Group title="State sounds" info="Tap a preset for a whole sound family, tap Play on any row to hear that sound right away, or tap a sound name to swap it. Nothing plays without a measured state.">
            <StateSoundList holding={p.holding} />
            <div className="mix-row toggle" data-info="Show a row of live indicator lights on screen so you can see which state just lit up when its sound plays.">
              <span>
                Live state lights
                <small className="small dim" style={{ display: 'block', fontSize: '0.76rem' }}>Light up active state badges on screen</small>
              </span>
              <Switch label="Live state lights" on={ap.stateLights} onChange={setStateLights} />
            </div>
          </Group>

          <Group title="Eye of the storm" info="An optional scene in sound, made from real recordings. You sit in the eye of a storm. With no cascade measured the storm is close around you. As your golden ratio or octave cascade locks, the storm falls back, the rain circles wide and begins to sing on your alpha note, and the sounds you chose above take their places in the circle. The circle turns only while your alpha rhythm is measured, and swells with your breath when it is measured.">
            <div className="mix-ch eye">
              <span className="mix-name">Scene</span>
              <Level label="Eye of the storm level" value={audio.eye.level} max={1} disabled={!audio.eye.on} onChange={(v) => settings.updateAudio({ eye: { level: v } })} />
              <Switch label="Eye of the storm" on={audio.eye.on} onChange={(on) => settings.updateAudio({ eye: { on } })} />
            </div>
            <div className="mix-row stack">
              <span>Listening on</span>
              <Chips label="Listening on" value={audio.eye.output} options={[{ value: 'headphones', label: 'Headphones' }, { value: 'speakers', label: 'Speakers' }]} onChange={(v) => settings.updateAudio({ eye: { output: v } })} />
            </div>
            {audio.eye.output === 'headphones' ? (
              <div className="mix-row" data-info="The storm stays put in the room as you turn your head. Uses the headset's motion sensor.">
                <span>Follow my head</span>
                <Switch label="Follow my head" on={audio.eye.headTracking} onChange={(on) => settings.updateAudio({ eye: { headTracking: on } })} />
              </div>
            ) : null}
            <div className="mix-row">
              <span>Sample</span>
              <button type="button" className="btn small" aria-pressed={eyeSample} onClick={sampleEye}>{eyeSample ? 'Stop' : 'Hear it'}</button>
            </div>
          </Group>

          <Group title="Binaural & isochronic" info="Off unless you turn it on. Once you hold a measured rhythm (delta, theta, alpha, or beta up to 20 Hz), a soft beat at your exact live peak frequency joins that state's sound. Pure tones use a clean left-right stereo carrier split for binaural; recorded music uses gentle single-sideband shifting; nature sounds use an isochronic swell. The beat rests periodically and tags frames so your scores stay clean. Leave off if you have epilepsy or a history of seizures.">
            <div className="mix-row toggle">
              <span data-testid="reinforce-now">
                Match live brainwave peak
                {beatText ? <small className="mix-now"> {beatText}</small> : null}
              </span>
              <Switch label="Binaural and isochronic beat" on={audio.reinforce.enabled} onChange={(on) => settings.updateAudio({ reinforce: { enabled: on } })} />
            </div>
            {audio.reinforce.enabled ? (
              <>
                <div className="mix-row stack">
                  <span>Beat type</span>
                  <Chips label="Beat type" value={audio.reinforce.method} options={REINFORCE_STYLES} onChange={(v) => settings.updateAudio({ reinforce: { method: v } })} />
                </div>
                <div className="mix-row toggle" data-info="Smoothly retune the binaural or isochronic beat in real time as your measured peak frequency drifts.">
                  <span>Follow live peak shifts</span>
                  <Switch label="Follow live peak shifts" on={audio.reinforceTrackLive} onChange={(on) => settings.updateAudio({ reinforceTrackLive: on })} />
                </div>
                <div className="mix-row stack">
                  <span>Strength</span>
                  <Chips label="Reinforce strength" value={audio.reinforce.strength} options={REINFORCE_LEVELS} onChange={(v) => settings.updateAudio({ reinforce: { strength: v } })} />
                </div>
              </>
            ) : null}
          </Group>
          </>) : null}

          {mode === 'heart' || mode === 'combined' ? (
            <Group title="Heart">
              <div className="mix-row stack">
                <span>Beat</span>
                <Chips label="Heartbeat voice" value={hf.heartSound} options={[{ value: 'crickets', label: 'Soft note' }, { value: 'pulse', label: 'Soft pulse' }]} onChange={(v) => setFb({ heartSound: v })} />
              </div>
            </Group>
          ) : null}
        </div>
      </div>
    </>
  );
  return p.portal && typeof document !== 'undefined' ? createPortal(sheet, document.body) : sheet;
}
