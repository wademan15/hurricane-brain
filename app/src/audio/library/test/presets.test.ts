import { describe, expect, it } from 'vitest';
import { librarySound } from '../catalog.ts';
import { activeListen, activeSoundPack, LISTEN_PRESETS, listenPatch, SOUND_PACK_PRESETS, soundPackPatch, soundReason } from '../../presets.ts';
import { DEFAULT_AUDIO_SETTINGS, mergeSettings, SOUND_STATE_KEYS } from '../../settings.ts';
import { DEFAULT_APPEARANCE, resolveAppearance } from '../../../storage/types.ts';

describe('sound pack presets, live tracking & state lights defaults', () => {
  it('every sound pack references valid library entries matching its family and round-trips through mergeSettings', () => {
    expect(SOUND_PACK_PRESETS.map((p) => p.id)).toEqual(['music', 'nature', 'tone', 'chime', 'silence']);
    for (const pack of SOUND_PACK_PRESETS) {
      for (const k of SOUND_STATE_KEYS) {
        const id = pack.sounds[k];
        if (id === 'none') continue;
        const found = librarySound(id);
        expect(found, `missing sound ${id} in preset ${pack.id}.${k}`).not.toBeNull();
        expect(found!.category).toBe(pack.id);
      }
      const merged = mergeSettings(DEFAULT_AUDIO_SETTINGS, soundPackPatch(pack.id));
      expect(activeSoundPack(merged.stateSounds)).toBe(pack.id);
    }
  });

  it('every world gives every state a voice and a reason, Harmony included', () => {
    for (const pack of SOUND_PACK_PRESETS) {
      if (pack.id === 'silence') continue;
      for (const k of SOUND_STATE_KEYS) {
        expect(pack.sounds[k], `${pack.id}.${k}`).not.toBe('none');
        expect(pack.why[k].length, `${pack.id}.${k} reason`).toBeGreaterThan(5);
        expect(soundReason(k, pack.sounds[k])).not.toBe('');
      }
    }
  });

  it('what to listen for and the sound world combine: each keeps the other', () => {
    const start = mergeSettings(DEFAULT_AUDIO_SETTINGS, soundPackPatch('music'));
    for (const l of LISTEN_PRESETS) {
      const a = mergeSettings(start, listenPatch(l.id, start.stateSounds));
      expect(activeListen(a.stateSounds)).toBe(l.id);
      expect(activeSoundPack(a.stateSounds)).toBe('music');
      for (const k of SOUND_STATE_KEYS) expect(a.stateSounds[k].sound !== 'none').toBe(l.states.includes(k));
      // Changing the world keeps the listening choice.
      const b = mergeSettings(a, soundPackPatch('nature', a.stateSounds));
      expect(activeListen(b.stateSounds)).toBe(l.id);
      expect(activeSoundPack(b.stateSounds)).toBe('nature');
    }
    // A sound the person chose by hand is kept when the listening choice changes.
    const mine = mergeSettings(start, { stateSounds: { alpha: { sound: 'music-flute' } } });
    expect(mergeSettings(mine, listenPatch('air', mine.stateSounds)).stateSounds.alpha.sound).toBe('music-flute');
    // The shipped defaults are the Settle set in the orchestra.
    expect(activeListen(DEFAULT_AUDIO_SETTINGS.stateSounds)).toBe('settle');
    expect(activeSoundPack(DEFAULT_AUDIO_SETTINGS.stateSounds)).toBe('music');
  });

  it('activeSoundPack returns null when a person customizes one slot away from a preset', () => {
    const merged = mergeSettings(DEFAULT_AUDIO_SETTINGS, soundPackPatch('nature'));
    const tweaked = mergeSettings(merged, { stateSounds: { alpha: { sound: 'music-piano-upright' } } });
    expect(activeSoundPack(tweaked.stateSounds)).toBeNull();
  });

  it('enables live peak beat tracking and live state lights by default while allowing users to disable them', () => {
    expect(DEFAULT_AUDIO_SETTINGS.reinforceTrackLive).toBe(true);
    expect(mergeSettings(DEFAULT_AUDIO_SETTINGS, { reinforceTrackLive: false }).reinforceTrackLive).toBe(false);
    expect(DEFAULT_APPEARANCE.stateLights).toBe(true);
    expect(resolveAppearance('adult', {}, { stateLights: false }).stateLights).toBe(false);
  });
});
