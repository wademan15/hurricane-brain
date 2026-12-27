import { describe, expect, it } from 'vitest';
import { librarySound } from '../library/catalog.ts';
import { journeyDepth, type LibraryStates } from '../library/player.ts';
import { activePackage, journeyFollow, packageAudio, packageStateSounds, SOUND_PACKAGES } from '../packages.ts';
import { DEFAULT_AUDIO_SETTINGS, mergeSettings, SOUND_STATE_KEYS } from '../settings.ts';
import { SettingsStore } from '../../ui/state/stores.ts';
import { DEFAULT_APP_SETTINGS } from '../../storage/index.ts';
import { trainingAudioPatch } from '../../ui/train/states.ts';

const at = (o: Record<string, number>): LibraryStates => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { presence: 1, strength: v }]));

describe('sound packages', () => {
  it('lists few packages, storm first, every sound real', () => {
    expect(SOUND_PACKAGES[0].id).toBe('storm');
    expect(SOUND_PACKAGES.length).toBeLessThanOrEqual(7);
    for (const p of SOUND_PACKAGES) for (const id of [p.journey, p.sample]) if (id) expect(librarySound(id)).not.toBeNull();
  });
  it('gives a new user the storm and keeps the sounds someone already chose', () => {
    expect(activePackage({}).id).toBe('storm');
    expect(activePackage({ masterDb: -6 }).id).toBe('storm');
    expect(activePackage({ stateSounds: { alpha: { sound: 'music-flute' } } }).id).toBe('own');
    expect(activePackage({ stateSounds: { alpha: { sound: 'none' } } }).id).toBe('own');
    expect(activePackage({ sessionSound: { sound: 'nature-river' } }).id).toBe('own');
    expect(activePackage({ eye: { on: true } }).id).toBe('own');
    expect(activePackage({ reinforce: { enabled: true } }).id).toBe('own');
  });
  it('a journey silences the state sounds, the scene and the beat, and leaving it restores them', () => {
    const mine = { stateSounds: { alpha: { sound: 'music-flute' as const, level: 0.4 } }, eye: { on: true }, reinforce: { enabled: true } };
    let s = mergeSettings(DEFAULT_AUDIO_SETTINGS, packageAudio({ ...mine, soundPackage: 'sea' }, 'alpha'));
    expect(SOUND_STATE_KEYS.every((k) => s.stateSounds[k].sound === 'none')).toBe(true);
    expect([s.sessionSound.sound, s.eye.on, s.reinforce.enabled]).toEqual(['none', false, false]);
    expect(s.journey).toEqual({ sound: 'journey-rough-sea-to-shore', follow: 'alpha' });
    s = mergeSettings(s, trainingAudioPatch('delta', packageStateSounds({ soundPackage: 'sea' })));
    expect(s.stateSounds.delta.sound).toBe('none');
    s = mergeSettings(s, packageAudio({ ...mine, soundPackage: 'own' }, 'alpha'));
    expect(s.stateSounds.alpha).toMatchObject({ sound: 'music-flute', level: 0.4 });
    expect(s.stateSounds.theta.sound).toBe(DEFAULT_AUDIO_SETTINGS.stateSounds.theta.sound);
    expect([s.eye.on, s.reinforce.enabled, s.journey.sound]).toEqual([true, true, null]);
  });
  it('an instrument package voices every state, so no training tile is silent', () => {
    for (const soundPackage of ['orchestra', 'bells'] as const) {
      const s = mergeSettings(DEFAULT_AUDIO_SETTINGS, packageAudio({ soundPackage }, null));
      expect(SOUND_STATE_KEYS.every((k) => s.stateSounds[k].sound !== 'none')).toBe(true);
      expect(s.sessionSound.sound).not.toBe('none');
      expect(s.journey.sound).toBeNull();
    }
  });
  it('music added to a journey voices the held states over the weather', () => {
    const s = mergeSettings(DEFAULT_AUDIO_SETTINGS, packageAudio({ packageMusic: true }, 'alpha'));
    expect(s.journey.sound).toBe('journey-eye-of-the-storm');
    expect(s.stateSounds.alpha.sound).toBe('music-piano-upright');
    expect(packageStateSounds({ packageMusic: true })?.phi?.sound).toBe('music-vibraphone');
  });
  it('choosing a sound by hand moves to the own mix; volume does not', () => {
    const st = new SettingsStore({ ...DEFAULT_APP_SETTINGS, audio: {} }, async () => {});
    st.updateAudio({ masterDb: -3 });
    expect(activePackage(st.get().audio).id).toBe('storm');
    st.updateAudio({ soundPackage: 'orchestra' });
    st.updateAudio({ stateSounds: { theta: { sound: 'nature-river' } } });
    expect(activePackage(st.get().audio).id).toBe('own');
    st.updateAudio({ soundPackage: 'storm' });
    expect(activePackage(st.get().audio).id).toBe('storm');
    expect(st.get().audio.stateSounds?.theta?.sound).toBe('nature-river');
  });
  it('follows the state trained, the session goal, or the strongest settling state', () => {
    expect(journeyFollow('free', 'phi')).toBe('phi');
    expect(journeyFollow('free', null)).toBe('strongest');
    for (const t of ['heart', 'breath', 'body', 'mind', 'focus', 'program'] as const) expect(journeyFollow(t, null)).toBe('session');
    for (const t of ['sleep', 'timer'] as const) expect(journeyFollow(t, null)).toBeNull();
  });
  it('moves only with the followed measurement, and the open eye completes it', () => {
    expect(journeyDepth(null, 'alpha', 0)).toBe(0);
    expect(journeyDepth(at({ beta: 1, theta: 1 }), 'alpha', 0)).toBe(0);
    expect(journeyDepth(at({ session: 0.3 }), 'session', 0)).toBeCloseTo(0.5);
    expect(journeyDepth(at({ beta: 1, theta: 0.3 }), 'strongest', 0)).toBeCloseTo(0.5);
    // Alpha's sound is already full here, and the weather still has a way to go.
    const alpha = { alpha: { presence: 1, strength: 1, journey: 0.7 } };
    expect(journeyDepth(alpha, 'alpha', 0)).toBe(0.7);
    expect(journeyDepth(alpha, 'strongest', 0)).toBe(0.7);
    expect(journeyDepth(alpha, 'alpha', 1)).toBe(1);
  });
});
