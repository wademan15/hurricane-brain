import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_HEADSET_FEEDBACK, mergeHeadsetFeedback, SOUNDSCAPE_IDS } from '../../audio/settings';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../../storage';
import { HeadsetSoundPanel, SOUNDSCAPE_LABEL } from '../components/HeadsetSoundSettings';

function render(settings: AppSettings): string {
  return renderToStaticMarkup(<HeadsetSoundPanel value={settings.headsetFeedback} onChange={() => undefined} onReset={() => undefined} />);
}

describe('headset sound settings', () => {
  it('defaults exist in the stored settings', () => {
    expect(DEFAULT_APP_SETTINGS.headsetFeedback).toEqual(DEFAULT_HEADSET_FEEDBACK);
  });

  it('lists every soundscape with a preview button (silence has none)', () => {
    const html = render(DEFAULT_APP_SETTINGS);
    for (const id of SOUNDSCAPE_IDS) {
      expect(html).toContain(SOUNDSCAPE_LABEL[id]);
      if (id !== 'silence') expect(html).toContain(`Preview ${SOUNDSCAPE_LABEL[id]}`);
    }
    expect(html).not.toContain('Preview Silence');
    for (const word of ['Mind', 'Heart', 'Body', 'Breath', 'Combined', 'Rhythm tones', 'Rewards only', 'Silent', 'Distant birds', 'Box', '4-7-8']) expect(html).toContain(word);
  });

  it('copy carries no hedge words', () => {
    const html = render({ ...DEFAULT_APP_SETTINGS, headsetFeedback: mergeHeadsetFeedback(undefined, { mode: 'combined', breath: { pattern: 'custom' } }) });
    expect(html).not.toMatch(/frontier|estimate|uncalibrated|contested|experimental|beta\b|approximate/i);
    expect(html).toContain('Your own');
  });

  it('an older stored settings object without the block still renders with defaults', () => {
    const { headsetFeedback: _omit, ...old } = DEFAULT_APP_SETTINGS;
    const html = render(old as AppSettings);
    expect(html).toContain('Crystal cavern');
  });
});
