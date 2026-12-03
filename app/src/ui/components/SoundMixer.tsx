/**
 * The sound mixer, opened from inside a live session. A shortcut, not a second engine: every
 * control here writes the same stored setting the Settings screen writes (`settings.audio` and
 * `settings.headsetFeedback`), and the running session hears it at once through
 * controller.applyAudioSettings. Nothing in the sheet moves on its own: a channel's light is lit
 * only while that state is measured as holding (rule 1).
 */
import { TRAINING_FALLBACK_SOUNDS } from '../train/states';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { LIBRARY_CATEGORIES, libraryByCategory, librarySound, type LibraryCategory } from '../../audio/library/catalog';
import { DEFAULT_AUDIO_SETTINGS, mergeHeadsetFeedback, mergeSettings, SOUNDSCAPE_IDS, STATE_SOUND_NAMES, type HeadsetFeedbackPatch, type RewardSound, type SoundStateKey, type StateSoundId } from '../../audio/settings';
import type { ReinforceSettings } from '../../audio/library/beat-cycle';
import { CHARACTERS, SOUND_CHARACTER_IDS } from '../../audio/timbre';
import type { SessionType } from '../../mind';
import { modeAudioPatch } from '../session/feedback';
import { useServices, useSettings } from '../state/app';
import { SOUNDSCAPE_LABEL } from './HeadsetSoundSettings';

/** Which state is holding now, from the live readout ('' when none). */
export type HoldingState = '' | 'phi' | 'oct' | 'both';

const REWARDS: { value: RewardSound; label: string }[] = [
  { value: 'harp', label: 'Harp' },
  { value: 'swell', label: 'Swell' },
  { value: 'bowl', label: 'Bowl' },
  { value: 'none', label: 'None' },
];

const STATES: { k: SoundStateKey; label: string; cls: string; hold: HoldingState | null; info: string }[] = [
  { k: 'alpha', label: 'Alpha', cls: 'alpha', hold: null, info: 'Plays while your alpha rhythm stands above your own baseline.' },
  { k: 'theta', label: 'Theta', cls: 'theta', hold: null, info: 'Plays while a theta rhythm is confirmed and strong.' },
  { k: 'phi', label: 'Golden ratio', cls: 'phi', hold: 'phi', info: 'Plays while your golden ratio cascade holds above chance.' },
  { k: 'octave', label: 'Octave', cls: 'oct', hold: 'oct', info: 'Plays while your octave cascade holds above chance.' },
  { k: 'both', label: 'Harmony', cls: 'both', hold: 'both', info: 'Plays while golden ratio and octave hold at the same time.' },
  { k: 'delta', label: 'Delta', cls: 'delta', hold: null, info: 'Plays while a delta rhythm is confirmed and strong.' },
  { k: 'beta', label: 'Beta', cls: 'beta', hold: null, info: 'Plays while a beta rhythm is confirmed and strong.' },
  { k: 'gamma', label: 'Gamma', cls: 'gamma', hold: null, info: 'Plays while a gamma rhythm is confirmed and strong.' },
];

const BEAT_NAMES: Record<string, string> = { alpha: 'Alpha', theta: 'Theta', beta: 'Beta', delta: 'Delta', phi: 'Golden ratio', octave: 'Octave' };
const REINFORCE_STYLES: { value: ReinforceSettings['method']; label: string }[] = [
  { value: 'binaural', label: 'Headphones' },
  { value: 'monaural', label: 'Speakers' },
  { value: 'isochronic', label: 'Swell' },
];
const REINFORCE_LEVELS: { value: ReinforceSettings['strength']; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'medium', label: 'Medium' },
  { value: 'full', label: 'Full' },
];

/** One row per state: its level and its sound, with the picker under the open row. Used in the session mixer and in Settings. */
export function StateSoundList({ holding = null, preview, only }: { holding?: HoldingState | null; preview: (id: StateSoundId | null) => void; only?: SoundStateKey }) {
  const { settings } = useServices();
  const cfg = useSettings();
  const audio = mergeSettings(DEFAULT_AUDIO_SETTINGS, cfg.audio);
  const [open, setOpen] = useState<SoundStateKey | null>(only ?? null);
  return (
    <>
      {ORDER.map((k) => STATES.find((c) => c.k === k)!).filter((c) => !only || c.k === only).map((c) => {
        const set = audio.stateSounds[c.k];
        const live = c.hold !== null && holding === c.hold;
        const isOpen = open === c.k;
        return (
          <div key={c.k} className="mix-state" data-info={c.info}>
            <div className={`mix-ch ${c.cls}${live ? ' holding' : ''}`}>
              <i className={`mix-led${c.hold === null ? ' none' : ''}`} aria-hidden="true" />
              <span className="mix-name">{c.label}{live ? <span className="sr-only"> (holding now)</span> : null}</span>
              <Level label={`${c.label} level`} value={set.level} max={1} disabled={set.sound === 'none'} onChange={(v) => settings.updateAudio({ stateSounds: { [c.k]: { level: v } } })} />
              <button type="button" className="mix-sound" aria-expanded={isOpen} aria-label={`${c.label} sound: ${STATE_SOUND_NAMES[set.sound] ?? 'Silence'}`} onClick={() => setOpen(isOpen ? null : c.k)}>
                {STATE_SOUND_NAMES[set.sound] ?? 'Silence'}
              </button>
            </div>
            {cfg.audio?.stateSounds?.[c.k]?.sound === undefined && set.sound === 'none' ? <span className="small dim mix-train-note">Training {c.label} plays {STATE_SOUND_NAMES[TRAINING_FALLBACK_SOUNDS[c.k]]}</span> : null}
            {isOpen ? <SoundPicker value={set.sound} onPick={(id) => settings.updateAudio({ stateSounds: { [c.k]: { sound: id } } })} onPreview={preview} /> : null}
          </div>
        );
      })}
    </>
  );
}
const ORDER: SoundStateKey[] = ['delta', 'theta', 'alpha', 'beta', 'gamma', 'octave', 'phi', 'both'];

type PickTab = LibraryCategory | 'more';
const TABS: { value: PickTab; label: string }[] = [...LIBRARY_CATEGORIES.map((c) => ({ value: c.id as PickTab, label: c.name })), { value: 'more', label: 'Synth' }];
const SYNTH_IDS: StateSoundId[] = ['default', 'drone', 'bowl', 'rain', 'ocean', 'stream', 'wind', 'forest', 'crickets', 'campfire', 'cavern'];

/**
 * The list a state's sound is chosen from. A tap chooses the sound and plays a few seconds of it
 * (the person's own tap, not a measurement); a second tap on the same one stops the sample.
 */
function SoundPicker({ value, onPick, onPreview }: { value: StateSoundId; onPick: (id: StateSoundId) => void; onPreview: (id: StateSoundId | null) => void }) {
  const current = librarySound(value);
  const [tab, setTab] = useState<PickTab>(current ? current.category : value === 'none' ? 'music' : 'more');
  const [heard, setHeard] = useState<string | null>(null);
  const options: { id: StateSoundId; name: string; desc: string }[] =
    tab === 'more' ? SYNTH_IDS.map((id) => ({ id, name: STATE_SOUND_NAMES[id], desc: '' })) : libraryByCategory(tab).map((x) => ({ id: x.id, name: x.name, desc: x.desc }));
  useEffect(() => () => onPreview(null), [onPreview]);
  return (
    <div className="mix-pick">
      <Chips label="Kind of sound" value={tab} options={TABS} onChange={setTab} />
      <div className="mix-opts" role="radiogroup" aria-label="Sound">
        <button type="button" role="radio" aria-checked={value === 'none'} className="mix-opt" onClick={() => { onPick('none'); onPreview(null); setHeard(null); }}>
          <span>Silence</span>
        </button>
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={value === o.id}
            className={`mix-opt${heard === o.id ? ' heard' : ''}`}
            onClick={() => {
              const again = value === o.id && heard === o.id;
              onPick(o.id);
              onPreview(again ? null : o.id);
              setHeard(again ? null : o.id);
            }}
          >
            <span>{o.name}</span>
            {o.desc ? <small>{o.desc}</small> : null}
          </button>
        ))}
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
}

export function SoundMixer(p: SoundMixerProps) {
  const { settings } = useServices();
  const cfg = useSettings();
  const audio = mergeSettings(DEFAULT_AUDIO_SETTINGS, cfg.audio);
  const hf = mergeHeadsetFeedback(cfg.headsetFeedback);
  const setFb = (patch: HeadsetFeedbackPatch) => settings.update({ headsetFeedback: mergeHeadsetFeedback(settings.get().headsetFeedback, patch) });

  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') p.onClose(); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [p]);

  const { controller } = useServices();
  // Samples play through the session's own sound, so they are heard at the level the session will use.
  const preview = useRef((id: StateSoundId | null) => {
    const au = controller.hasAudio() ? controller.getAudio() : null;
    if (!au) return;
    if (id && librarySound(id)) au.previewLibrarySound(id);
    else au.stopLibraryPreview();
  }).current;

  // Reinforce: what the cycle is doing now, read from the running sound (lit only while a beat really plays).
  const [beat, setBeat] = useState<{ phase: 'idle' | 'on' | 'rest'; state: string | null; rateHz: number | null } | null>(null);
  const reinforceOn = audio.reinforce.enabled;
  useEffect(() => {
    if (!reinforceOn) return;
    const read = () => {
      const r = controller.hasAudio() ? controller.getAudio().getReinforce?.() : null;
      setBeat(r ? { phase: r.phase, state: r.beat && r.beat.env > 0 ? r.beat.state : null, rateHz: r.beat && r.beat.env > 0 ? r.beat.rateHz : null } : null);
    };
    read();
    const id = setInterval(read, 500);
    return () => clearInterval(id);
  }, [reinforceOn, controller]);
  const beatText = !beat || !reinforceOn ? '' : beat.rateHz !== null ? `${BEAT_NAMES[beat.state ?? ''] ?? ''} · ${beat.rateHz.toFixed(1)} Hz` : beat.phase === 'rest' ? 'Resting' : '';
  // The scene's sample: half a minute from storm to open eye (the person's own tap, not a measurement).
  const [eyeSample, setEyeSample] = useState(false);
  const sampleEye = () => {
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
  // The mode this session actually plays: the session's own, else the person's choice.
  const mode = modeAudioPatch(type, null).feedback?.mode ?? hf.mode;
  const hasScape = mode !== 'rhythm';
  const canFlip = mode === 'mind' || mode === 'combined' || mode === 'program';
  // Focus plays the other way round by default (rising focus fills out), so its switch reads flipped.
  const blooms = type === 'focus' ? !hf.mindInvert : hf.mindInvert;
  const setBlooms = (b: boolean) => setFb({ mindInvert: type === 'focus' ? !b : b });
  const muted = p.soundOn === false;
  // Master volume as 0..1 on the slider, -40..+6 dB underneath (the Settings slider's own range, top part).
  const volPos = (audio.masterDb + 40) / 46;

  return (
    <>
      <div className="mix-scrim" onClick={p.onClose} aria-hidden="true" />
      <div className="mix-sheet" role="dialog" aria-label="Sound" data-testid="sound-mixer">
        <header className="mix-head">
          <strong>Sound</strong>
          {p.soundOn !== null ? <Switch label="Sound" on={!muted} onChange={() => p.onSound()} /> : null}
          <button type="button" className="btn small" onClick={p.onClose}>Done</button>
        </header>
        <div className="mix-body" aria-disabled={muted}>
          <div className="mix-master" data-info="How loud everything is. The ceiling in Settings still caps the loudest moment.">
            <span className="sr-only">Volume</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10H4z" /><path d="M16 9a4 4 0 0 1 0 6" /><path d="M18.5 6.5a7.5 7.5 0 0 1 0 11" /></svg>
            <Level label="Volume" value={volPos} max={1} onChange={(v) => settings.updateAudio({ masterDb: Math.round(v * 46 - 40) })} />
          </div>

          <Group title="State sounds" info="Each state plays the sound you choose for as long as you hold it, and fades when you leave. With no state held there is silence. A weather journey is the exception: rough weather while the state is away, clearing as you reach it.">
            <StateSoundList holding={p.holding} preview={preview} />
          </Group>

          <Group title="Eye of the storm" info="An optional scene in sound, made from real recordings. You sit in the eye of a storm. With no cascade measured the storm is close around you. As your golden ratio or octave cascade locks, the storm falls back, the rain circles wide and begins to sing on your alpha note, and the sounds you chose above take their places in the circle. The circle turns only while your alpha rhythm is measured, and swells with your breath when it is measured.">
            <div className="mix-ch eye">
              <i className="mix-led none" aria-hidden="true" />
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

          <Group title="Reinforce" info="Off unless you turn it on. Once you are holding a state in quiet (alpha, theta, beta or delta), a soft beat at your own measured rhythm joins that state's sound. The state you are training goes first. Fast rhythms are always played light, and nothing faster than 20 Hz is played, so gamma has no beat. Headphones is a binaural beat: each ear hears a slightly different pitch, so it only works on headphones. Speakers is a monaural beat, the same in both ears. Swell is a soft rise and fall of the whole sound. With Listening on set to Speakers, or the Eye of the storm scene on, the beat always plays the Speakers way. Nature sounds and weather always use the swell. The beat rests every minute, and your scores come only from the quiet stretches. Leave it off if you have epilepsy or a history of seizures.">
            <div className="mix-row toggle">
              <span data-testid="reinforce-now">Beat at your own rhythm{beatText ? <small className="mix-now"> {beatText}</small> : null}</span>
              <Switch label="Reinforce" on={audio.reinforce.enabled} onChange={(on) => settings.updateAudio({ reinforce: { enabled: on } })} />
            </div>
            {audio.reinforce.enabled ? (
              <>
                <div className="mix-row stack">
                  <span>Style</span>
                  <Chips label="Reinforce style" value={audio.reinforce.method} options={REINFORCE_STYLES} onChange={(v) => settings.updateAudio({ reinforce: { method: v } })} />
                </div>
                <div className="mix-row stack">
                  <span>Strength</span>
                  <Chips label="Reinforce strength" value={audio.reinforce.strength} options={REINFORCE_LEVELS} onChange={(v) => settings.updateAudio({ reinforce: { strength: v } })} />
                </div>
              </>
            ) : null}
          </Group>

          {hasScape ? (
            <Group title="Training backdrop" sub={p.sessionName} info="An optional backdrop your training plays, silent unless you choose one. It moves with your target; choose what it sounds like, and whether reaching the target quiets it or makes it bloom.">
              <Chips label="Soundscape" value={hf.soundscape} options={SOUNDSCAPE_IDS.map((id) => ({ value: id, label: SOUNDSCAPE_LABEL[id] }))} onChange={(v) => setFb({ soundscape: v })} />
              {canFlip ? (
                <div className="mix-row stack">
                  <span>At target</span>
                  <Chips label="At target" value={blooms ? 'bloom' : 'quiet'} options={[{ value: 'quiet', label: 'Goes quiet' }, { value: 'bloom', label: 'Blooms' }]} onChange={(v) => setBlooms(v === 'bloom')} />
                </div>
              ) : null}
              <div className="mix-row stack">
                <span>Reward</span>
                <Chips label="Reward" value={hf.rewardSound} options={REWARDS} onChange={(v) => setFb({ rewardSound: v })} />
              </div>
              <div className="mix-row">
                <span>Level</span>
                <Level label="Soundscape level" value={hf.volumes.soundscape} onChange={(v) => setFb({ volumes: { soundscape: v } })} />
              </div>
            </Group>
          ) : null}

          <Group title="Synth tones" info="Optional synth tones that follow each of your brain rhythms, off unless you turn them on. Voice sets their sound.">
            <div className="mix-ch tones">
              <i className="mix-led none" aria-hidden="true" />
              <span className="mix-name">Tones</span>
              <Level label="Rhythm tones level" value={hf.volumes.rhythm} disabled={hasScape && !hf.mixRhythm} onChange={(v) => setFb({ volumes: { rhythm: v } })} />
              {hasScape ? <Switch label="Rhythm tones" on={hf.mixRhythm} onChange={(on) => setFb({ mixRhythm: on })} /> : <span />}
            </div>
            <div className="mix-row stack">
              <span>Voice</span>
              <Chips label="Voice" value={audio.character} options={SOUND_CHARACTER_IDS.map((id) => ({ value: id, label: CHARACTERS[id].name }))} onChange={(v) => settings.updateAudio({ character: v })} />
            </div>
          </Group>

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
}
