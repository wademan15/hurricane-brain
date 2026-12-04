import { describe, expect, it } from 'vitest';
import { librarySound } from '../catalog.ts';
import { activeSoundPack, SOUND_PACK_PRESETS, soundPackPatch } from '../../presets.ts';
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
