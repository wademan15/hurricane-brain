import { useEffect, useRef, useState } from 'react';
import { DEFAULT_AUDIO_SETTINGS, mergeSettings } from '../../audio/settings';
import { CHARACTERS, SOUND_CHARACTER_IDS, type SoundCharacterId } from '../../audio/timbre';
import { playCharacterDemo, stopCharacterDemo } from '../../audio/web-voice';
import { useServices, useSettings } from '../state/app';
import { Field } from './kit';

/** Pick the voice of the whole app. A tap chooses a character and plays it. */
export function SoundCharacterPicker() {
  const { settings } = useServices();
  const cfg = useSettings();
  const audio = mergeSettings(DEFAULT_AUDIO_SETTINGS, cfg.audio);
  const [playing, setPlaying] = useState<SoundCharacterId | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    stopCharacterDemo();
  }, []);

  const choose = async (id: SoundCharacterId) => {
    settings.updateAudio({ character: id });
    if (timer.current) clearTimeout(timer.current);
    if (playing === id) {
      stopCharacterDemo();
      setPlaying(null);
      return;
    }
    try {
      const seconds = await playCharacterDemo(id, { space: audio.space, turbulence: audio.turbulence, masterDb: audio.masterDb, ceilingDb: audio.ceilingDb });
      setPlaying(id);
      timer.current = setTimeout(() => setPlaying(null), seconds * 1000);
    } catch {
      setPlaying(null);
    }
  };

  return (
    <div className="stack" data-testid="sound-character" data-info="The voice of every tone, chord and cue. Tap one to choose it and hear it.">
      <div role="radiogroup" aria-label="Sound character" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(9.5rem, 1fr))', gap: '0.5rem' }}>
        {SOUND_CHARACTER_IDS.map((id) => {
          const c = CHARACTERS[id];
          const on = audio.character === id;
          return (
            <button key={id} type="button" role="radio" aria-checked={on} className={`btn ${on ? 'primary' : ''}`} style={{ textAlign: 'left', minHeight: '3.5rem' }} onClick={() => void choose(id)}>
              <strong>{playing === id ? '◼ ' : ''}{c.name}</strong>
              <div className="small" style={{ opacity: 0.8 }}>{c.line}</div>
            </button>
          );
        })}
      </div>
      <Field label={`Space: ${Math.round(audio.space.amount * 100)}%`}>
        <input type="range" min={0} max={2} step={0.05} value={audio.space.amount} onChange={(e) => settings.updateAudio({ space: { amount: Number(e.target.value) } })} />
      </Field>
      <Field label={`Air: ${Math.round(audio.turbulence.amount * 100)}%`} hint="Soft air around the notes, smoothed away as the golden ratio forms. At 0 the sound is pure notes.">
        <input type="range" min={0} max={2} step={0.05} value={audio.turbulence.amount} onChange={(e) => settings.updateAudio({ turbulence: { amount: Number(e.target.value) } })} />
      </Field>
    </div>
  );
}
