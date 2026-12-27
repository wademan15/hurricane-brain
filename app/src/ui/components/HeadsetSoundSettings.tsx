import { SLEEP_SOUNDSCAPES } from '../../sleep/ui/labels';
import { useEffect, useRef, useState } from 'react';
import { AudioEngine } from '../../audio/audio-engine';
import {
  type BreathPatternId,
  type FeedbackMode,
  type FeedbackVolumes,
  type HeadsetFeedbackPatch,
  type HeadsetFeedbackSettings,
  type OutputMode,
  type RewardSound,
  SOUNDSCAPE_IDS,
  type SoundscapeId,
  headsetFeedbackToAudioPatch,
  mergeHeadsetFeedback,
} from '../../audio/settings';
import { useServices, useSettings } from '../state/app';
import { Button, Field, Segmented } from './kit';

export const SOUNDSCAPE_LABEL: Record<SoundscapeId, string> = {
  rain: 'Rain',
  wind: 'Wind',
  ocean: 'Ocean',
  stream: 'Stream',
  campfire: 'Campfire',
  crickets: 'Night',
  forest: 'Forest',
  cavern: 'Crystal cavern',
  drone: 'Warm drone',
  bowl: 'Singing bowl',
  silence: 'Silence',
};

const MODES: { value: FeedbackMode; label: string; help: string }[] = [
  { value: 'mind', label: 'Mind', help: 'The soundscape grows fuller as your mind gets busy and softens as it settles.' },
  { value: 'heart', label: 'Heart', help: 'A soft voice on every heartbeat. The soundscape slows and softens as your heart rate drops.' },
  { value: 'body', label: 'Body', help: 'Water drops gather when you move and thin out as you grow still.' },
  { value: 'breath', label: 'Breath', help: 'A breathing guide, with a warm chord that fills in as your breath follows it.' },
  { value: 'combined', label: 'Combined', help: 'Mind, heart and body together, each in its own layer.' },
  { value: 'rhythm', label: 'Rhythm tones', help: 'Only the tones that follow your brain rhythms and the alignment blooms.' },
];

const OUTPUTS: { value: OutputMode; label: string; help: string }[] = [
  { value: 'full', label: 'Full', help: 'Everything the mode plays.' },
  { value: 'rewards_only', label: 'Rewards only', help: 'Quiet, except for rewards.' },
  { value: 'tracking_only', label: 'Silent', help: 'No sound. The session is still recorded.' },
  { value: 'rhythm_only', label: 'Rhythm tones only', help: 'Only the rhythm tones and blooms.' },
];

const REWARDS: { value: RewardSound; label: string }[] = [
  { value: 'harp', label: 'Soft harp' },
  { value: 'swell', label: 'Warm swell' },
  { value: 'bowl', label: 'Bowl hum' },
  { value: 'none', label: 'None' },
];

const BREATH: { value: BreathPatternId; label: string; help: string }[] = [
  { value: 'rate', label: 'Even', help: 'Even in and out at the pace set by the session.' },
  { value: 'resonance', label: 'Resonance', help: 'Five seconds in, five out: six breaths a minute.' },
  { value: 'balanced', label: 'Balanced', help: 'Four in, four out.' },
  { value: 'box', label: 'Box', help: 'Four in, hold four, four out, hold four.' },
  { value: '478', label: '4-7-8', help: 'Four in, hold seven, eight out.' },
  { value: 'custom', label: 'Your own', help: 'Set each part yourself.' },
];

const VOLUMES: { k: keyof FeedbackVolumes; label: string }[] = [
  { k: 'soundscape', label: 'Soundscape' },
  { k: 'feedback', label: 'Feedback layers' },
  { k: 'rewards', label: 'Rewards' },
  { k: 'rhythm', label: 'Rhythm tones' },
  { k: 'heartbeat', label: 'Heartbeat' },
  { k: 'breathGuide', label: 'Breath guide' },
];

/** One engine for previews on this screen, started from the first tap. */
let previewEngine: AudioEngine | null = null;
let previewStop: ReturnType<typeof setTimeout> | null = null;

async function preview(id: SoundscapeId, patch: ReturnType<typeof headsetFeedbackToAudioPatch>): Promise<void> {
  if (!previewEngine) previewEngine = new AudioEngine();
  previewEngine.setSettings(patch);
  await previewEngine.start();
  previewEngine.previewSoundscape(id, 10);
  if (previewStop) clearTimeout(previewStop);
  previewStop = setTimeout(() => {
    const e = previewEngine;
    previewEngine = null;
    void e?.stop().catch(() => undefined);
  }, 13_000);
}

function stopPreview(): void {
  previewEngine?.stopPreview();
}

export function HeadsetSoundSettings() {
  const { settings } = useServices();
  const cfg = useSettings();
  return (
    <HeadsetSoundPanel
      value={cfg.headsetFeedback}
      onChange={(patch) => settings.update({ headsetFeedback: mergeHeadsetFeedback(cfg.headsetFeedback, patch) })}
      onReset={() => settings.update({ headsetFeedback: mergeHeadsetFeedback(undefined) })}
    />
  );
}

/** The panel itself: the stored block in, patches out. */
export function HeadsetSoundPanel({ value, onChange, onReset }: { value: Partial<HeadsetFeedbackSettings> | undefined; onChange: (p: HeadsetFeedbackPatch) => void; onReset: () => void }) {
  const h = mergeHeadsetFeedback(value);
  const set = onChange;
  const [playing, setPlaying] = useState<SoundscapeId | null>(null);
  const [previewNote, setPreviewNote] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    stopPreview();
  }, []);
  const mode = MODES.find((m) => m.value === h.mode);
  const out = OUTPUTS.find((o) => o.value === h.outputMode);
  const br = BREATH.find((b) => b.value === h.breath.pattern);

  const onPreview = async (id: SoundscapeId) => {
    if (playing === id) {
      stopPreview();
      setPlaying(null);
      return;
    }
    try {
      await preview(id, headsetFeedbackToAudioPatch(h));
      setPlaying(id);
      setPreviewNote(null);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setPlaying(null), 10_000);
    } catch {
      setPreviewNote('Sound could not start on this device.');
    }
  };

  return (
    <div className="stack" data-testid="headset-sound">
      <h3 data-info="Each soundscape moves between a calm and a lively version as you change. Preview plays ten seconds, calm to lively and back.">Soundscape</h3>
      <div role="radiogroup" aria-label="Soundscape" className="stack">
        {SOUNDSCAPE_IDS.map((id) => (
          <div key={id} className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <label className="check" style={{ marginBottom: 0 }}>
              <input type="radio" name="soundscape" checked={h.soundscape === id} onChange={() => set({ soundscape: id })} />
              <span>{SOUNDSCAPE_LABEL[id]}</span>
            </label>
            {id !== 'silence' ? (
              <Button size="small" variant="ghost" aria-label={`${playing === id ? 'Stop' : 'Preview'} ${SOUNDSCAPE_LABEL[id]}`} onClick={() => void onPreview(id)}>
                {playing === id ? 'Stop' : 'Preview'}
              </Button>
            ) : null}
          </div>
        ))}
      </div>
      {previewNote ? <p className="small dim" role="status">{previewNote}</p> : null}

      <Field label="Feedback" hint={mode?.help} group>
        <Segmented label="Feedback" value={h.mode} onChange={(v) => set({ mode: v })} options={MODES.map((m) => ({ value: m.value, label: m.label }))} />
      </Field>
      {h.mode !== 'rhythm' ? (
        <label className="check">
          <input type="checkbox" checked={h.mixRhythm} onChange={(e) => set({ mixRhythm: e.target.checked })} />
          <span><strong>Mix in the rhythm tones</strong><div className="small dim">The tones that follow your brain rhythms play alongside.</div></span>
        </label>
      ) : null}
      {h.mode === 'mind' || h.mode === 'combined' ? (
        <label className="check">
          <input type="checkbox" checked={h.mindInvert} onChange={(e) => set({ mindInvert: e.target.checked })} />
          <span><strong>Richer when calm</strong><div className="small dim">The soundscape blooms as you settle, instead of softening.</div></span>
        </label>
      ) : null}
      {h.mode === 'heart' || h.mode === 'combined' ? (
        <Field label="Heartbeat voice" group>
          <Segmented label="Heartbeat voice" value={h.heartSound} onChange={(v) => set({ heartSound: v })} options={[{ value: 'crickets', label: 'Soft note' }, { value: 'pulse', label: 'Soft pulse' }]} />
        </Field>
      ) : null}
      {h.mode === 'combined' ? (
        <label className="check">
          <input type="checkbox" checked={h.combinedBreath} onChange={(e) => set({ combinedBreath: e.target.checked })} />
          <span><strong>Add breath</strong><div className="small dim">The breathing guide and its chord join the mix.</div></span>
        </label>
      ) : null}

      <Field label="Sound" hint={out?.help} group>
        <Segmented label="Sound" value={h.outputMode} onChange={(v) => set({ outputMode: v })} options={OUTPUTS.map((o) => ({ value: o.value, label: o.label }))} />
      </Field>

      <Field label="Reward sound" group>
        <Segmented label="Reward sound" value={h.rewardSound} onChange={(v) => set({ rewardSound: v })} options={REWARDS} />
      </Field>
      <label className="check">
        <input type="checkbox" checked={h.recoverySound === 'settle'} onChange={(e) => set({ recoverySound: e.target.checked ? 'settle' : 'none' })} />
        <span><strong>Settle sound when you come back</strong><div className="small dim">A gentle sigh each time you return to calm or stillness.</div></span>
      </label>

      <Field label="Breathing pattern" hint={br?.help} group>
        <Segmented label="Breathing pattern" value={h.breath.pattern} onChange={(v) => set({ breath: { pattern: v } })} options={BREATH.map((b) => ({ value: b.value, label: b.label }))} />
      </Field>
      {h.breath.pattern === 'custom' ? (
        <div className="stack">
          {([['inS', 'In', 1], ['holdInS', 'Hold', 0], ['outS', 'Out', 1], ['holdOutS', 'Hold after', 0]] as const).map(([k, label, min]) => (
            <Field key={k} label={`${label}: ${h.breath.custom[k]} s`}>
              <input type="range" min={min} max={20} step={0.5} value={h.breath.custom[k]} onChange={(e) => set({ breath: { custom: { [k]: Number(e.target.value) } } })} />
            </Field>
          ))}
        </div>
      ) : null}
      <Field label="Breath guide voice" group>
        <Segmented label="Breath guide voice" value={h.breath.voice} onChange={(v) => set({ breath: { voice: v } })} options={[{ value: 'air', label: 'Air' }, { value: 'tone', label: 'Tone' }, { value: 'both', label: 'Both' }]} />
      </Field>

      <h3>Mix</h3>
      {VOLUMES.map((v) => (
        <Field key={v.k} label={`${v.label}: ${h.volumes[v.k].toFixed(2)}`}>
          <input type="range" min={0} max={2} step={0.05} value={h.volumes[v.k]} onChange={(e) => set({ volumes: { [v.k]: Number(e.target.value) } })} />
        </Field>
      ))}
      <Field label={`Fade in at the start: ${h.sessionFadeInS} s`}>
        <input type="range" min={1} max={120} step={1} value={h.sessionFadeInS} onChange={(e) => set({ sessionFadeInS: Number(e.target.value) })} />
      </Field>
      <Field label={`Fade out at the end: ${h.sessionFadeOutS} s`}>
        <input type="range" min={1} max={120} step={1} value={h.sessionFadeOutS} onChange={(e) => set({ sessionFadeOutS: Number(e.target.value) })} />
      </Field>
      <Field label={`How quickly the soundscape follows you: ${h.activityTauS} s`}>
        <input type="range" min={1} max={30} step={1} value={h.activityTauS} onChange={(e) => set({ activityTauS: Number(e.target.value) })} />
      </Field>
      <Field label={`Soundscape level when calm: ${Math.round(h.calmLevel * 100)}%`}>
        <input type="range" min={0} max={1} step={0.05} value={h.calmLevel} onChange={(e) => set({ calmLevel: Number(e.target.value) })} />
      </Field>

      <h3>Sleep</h3>
      <label className="check">
        <input type="checkbox" checked={h.sleep.smartFade} onChange={(e) => set({ sleep: { smartFade: e.target.checked } })} />
        <span><strong>Fade out as you fall asleep</strong><div className="small dim">Comes back softly if you wake.</div></span>
      </label>
      {h.sleep.smartFade ? (
        <Field label={`Fade out over: ${Math.round(h.sleep.fadeOutS / 60)} min`}>
          <input type="range" min={60} max={3600} step={60} value={h.sleep.fadeOutS} onChange={(e) => set({ sleep: { fadeOutS: Number(e.target.value) } })} />
        </Field>
      ) : null}
      <Field label="Wake-up soundscape" group>
        <select aria-label="Wake-up soundscape" value={h.sleep.wakeSoundscape === 'drone' ? 'ocean' : h.sleep.wakeSoundscape} onChange={(e) => set({ sleep: { wakeSoundscape: e.target.value as SoundscapeId } })}>
          {SLEEP_SOUNDSCAPES.filter((o) => o.id !== 'silence').map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      </Field>
      <Field label={`Wake-up loudness: ${Math.round(h.sleep.wakeLevel * 100)}%`}>
        <input type="range" min={0} max={1} step={0.05} value={h.sleep.wakeLevel} onChange={(e) => set({ sleep: { wakeLevel: Number(e.target.value) } })} />
      </Field>
      <Button variant="ghost" onClick={onReset}>Reset these sounds</Button>
    </div>
  );
}
