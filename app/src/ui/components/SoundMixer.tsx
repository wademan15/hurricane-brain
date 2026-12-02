/**
 * The sound mixer, opened from inside a live session. A shortcut, not a second engine: every
 * control here writes the same stored setting the Settings screen writes (`settings.audio` and
 * `settings.headsetFeedback`), and the running session hears it at once through
 * controller.applyAudioSettings. Nothing in the sheet moves on its own: a channel's light is lit
 * only while that state is measured as holding (rule 1).
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { DEFAULT_AUDIO_SETTINGS, mergeHeadsetFeedback, mergeSettings, SOUNDSCAPE_IDS, type BloomName, type HeadsetFeedbackPatch, type RewardSound } from '../../audio/settings';
import { CHARACTERS, SOUND_CHARACTER_IDS } from '../../audio/timbre';
import type { SessionType } from '../../mind';
import { modeAudioPatch } from '../session/feedback';
import { useServices, useSettings } from '../state/app';
import { SOUNDSCAPE_LABEL } from './HeadsetSoundSettings';

/** Which state is holding now, from the live readout ('' when none). */
export type HoldingState = '' | 'phi' | 'oct' | 'both';

const REWARDS: { value: RewardSound; label: string }[] = [
  { value: 'birds', label: 'Birds' },
  { value: 'swell', label: 'Swell' },
  { value: 'bowl', label: 'Bowl' },
  { value: 'none', label: 'None' },
];

const CHANNELS: { k: BloomName; label: string; cls: string; info: string }[] = [
  { k: 'phi', label: 'Golden ratio', cls: 'phi', info: 'The chord that warms in while your golden ratio cascade holds above chance.' },
  { k: 'octave', label: 'Octave', cls: 'oct', info: 'The hollow upper octaves that open while your octave cascade holds above chance.' },
  { k: 'both', label: 'Both together', cls: 'both', info: 'The slow gathering sound while golden ratio and octave hold at the same time.' },
];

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

          {hasScape ? (
            <Group title="Training" sub={p.sessionName} info="The soundscape your training plays. It moves with your target; choose what it sounds like, and whether reaching the target quiets it or makes it bloom.">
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

          <Group title="Cascades" info="Each alignment has its own sound, heard only while that cascade is measured holding above chance. The light shows which one holds now.">
            {CHANNELS.map((c) => {
              const b = audio.blooms[c.k];
              const live = p.holding === c.cls;
              return (
                <div key={c.k} className={`mix-ch ${c.cls}${live ? ' holding' : ''}`} data-info={c.info}>
                  <i className="mix-led" aria-hidden="true" />
                  <span className="mix-name">{c.label}{live ? <span className="sr-only"> (holding now)</span> : null}</span>
                  <Level label={`${c.label} level`} value={b.level} disabled={!b.on} onChange={(v) => settings.updateAudio({ blooms: { [c.k]: { level: v } } })} />
                  <Switch label={c.label} on={b.on} onChange={(on) => settings.updateAudio({ blooms: { [c.k]: { on } } })} />
                </div>
              );
            })}
          </Group>

          <Group title="Rhythm tones" info="The tones that follow each of your brain rhythms. Voice sets the sound of every tone and chord.">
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
                <Chips label="Heartbeat voice" value={hf.heartSound} options={[{ value: 'crickets', label: 'Cricket' }, { value: 'pulse', label: 'Soft pulse' }]} onChange={(v) => setFb({ heartSound: v })} />
              </div>
            </Group>
          ) : null}
        </div>
      </div>
    </>
  );
}
