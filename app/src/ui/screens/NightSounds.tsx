/**
 * Night sounds: the app's soundscapes and sleep stories for nights without the headband.
 * Pick a sound, an optional story and a timer; everything arrives slowly and fades out slowly.
 * The player lives outside the screen, so it keeps playing while the person moves around the app.
 * A chosen listening sound, not feedback, so rule 1 does not apply (see the note in cues/night.ts).
 */

import { useState, useSyncExternalStore } from 'react';
import { SOUNDSCAPE_IDS, type SoundscapeId } from '../../audio/settings';
import { NightPlayer } from '../../cues/night';
import { STORIES, storyById } from '../../cues/stories';
import { sanitizeVoiceGuide } from '../../cues/voice';
import { SOUNDSCAPE_LABEL } from '../components/HeadsetSoundSettings';
import { Button, Card, Field, PageHeader, Segmented } from '../components/kit';
import { useSettings } from '../state/app';

/** One player for the whole app. */
export const nightPlayer = new NightPlayer();

const TIMERS: { value: number; label: string }[] = [
  { value: 15, label: '15 min' },
  { value: 30, label: '30 min' },
  { value: 45, label: '45 min' },
  { value: 60, label: '1 hour' },
  { value: 90, label: '90 min' },
  { value: 0, label: 'Until I stop' },
];

const SCAPES = SOUNDSCAPE_IDS.filter((id) => id !== 'silence');

function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function NightSounds({ navigate }: { navigate: (to: string) => void }) {
  const cfg = useSettings();
  const st = useSyncExternalStore(nightPlayer.subscribe, nightPlayer.get, nightPlayer.get);
  const [scape, setScape] = useState<SoundscapeId>(st.scape ?? 'rain');
  const [storyId, setStoryId] = useState<string | null>(st.storyId);
  const [minutes, setMinutes] = useState<number>(45);
  const [volume, setVolume] = useState(0.6);
  const voice = sanitizeVoiceGuide(cfg.voiceGuide);
  const story = storyById(storyId);

  const play = (next: { scape?: SoundscapeId; storyId?: string | null; minutes?: number }) =>
    void nightPlayer.play({
      scape: next.scape ?? scape,
      storyId: next.storyId !== undefined ? next.storyId : storyId,
      minutes: (next.minutes ?? minutes) || null,
      volume,
      voice,
    });

  const pickScape = (id: SoundscapeId) => {
    setScape(id);
    if (st.playing) play({ scape: id });
  };
  const pickStory = (id: string | null) => {
    setStoryId(id);
    if (st.playing) play({ storyId: id });
  };
  const pickTimer = (m: number) => {
    setMinutes(m);
    if (st.playing) play({ minutes: m });
  };

  return (
    <div className="night">
      <PageHeader
        title="Night sounds"
        sub="Rain, ocean, fire and sleep stories for nights without the headband. Everything fades in slowly and drifts away on its own."
        actions={<Button size="small" variant="ghost" onClick={() => navigate('sleep')}>Sleep</Button>}
      />

      <Card className="night-now">
        <div className="night-now-line">
          {st.playing ? (
            <>
              <strong>{SOUNDSCAPE_LABEL[st.scape ?? scape]}</strong>
              {st.storyId ? <span> with {storyById(st.storyId)?.title}</span> : null}
              <div className="small dim">{st.endsAt ? `Fades away at ${clock(st.endsAt)}.` : 'Plays until you stop it.'}</div>
            </>
          ) : (
            <span className="dim">Choose a sound, then press play and put the phone down.</span>
          )}
        </div>
        <Field label={`Volume: ${Math.round(volume * 100)}%`}>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => {
              const v = Number(e.target.value);
              setVolume(v);
              nightPlayer.setVolume(v);
            }}
          />
        </Field>
      </Card>

      <Card>
        <h2>Sound</h2>
        <div className="night-grid" role="group" aria-label="Sound">
          {SCAPES.map((id) => (
            <button key={id} type="button" className="night-tile" aria-pressed={id === scape} onClick={() => pickScape(id)}>
              {SOUNDSCAPE_LABEL[id]}
            </button>
          ))}
        </div>
      </Card>

      <Card>
        <h2 data-info="Stories are read in your guidance voice, a little slower and lower. Change the voice in Settings, under Spoken guidance.">Story</h2>
        <div className="night-stories" role="group" aria-label="Story">
          <button type="button" className="night-story" aria-pressed={storyId === null} onClick={() => pickStory(null)}>
            <strong>No story</strong>
            <span className="small dim">Only the sound.</span>
          </button>
          {STORIES.map((s) => (
            <button key={s.id} type="button" className="night-story" aria-pressed={s.id === storyId} onClick={() => pickStory(s.id)}>
              <strong>{s.title}</strong>
              <span className="small dim">{s.summary}</span>
            </button>
          ))}
        </div>
        {story && st.playing && st.storyId === story.id && st.passage !== null ? (
          <p className="night-passage" aria-live="polite">{story.passages[st.passage]}</p>
        ) : null}
      </Card>

      <Card>
        <h2 data-info="When the timer ends, the sound fades out over a minute and a half.">Timer</h2>
        <div className="chip-grid three">
          <Segmented label="Timer" value={minutes} options={TIMERS} onChange={pickTimer} />
        </div>
      </Card>

      <div className="coupling-dock">
        {st.playing ? (
          <Button variant="primary" block onClick={() => void nightPlayer.stop()}>Stop</Button>
        ) : (
          <Button variant="primary" block onClick={() => play({})}>Play</Button>
        )}
      </div>
    </div>
  );
}
