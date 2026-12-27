/**
 * Settings for the cue sounds and practice reminders (app/src/cues).
 * Every cue can be reshaped and auditioned; nothing can be made sharp, loud or sudden.
 */

import { useEffect, useRef, useState } from 'react';
import {
  CUE_CONTOURS, CUE_EVENT_IDS, CUE_LIMITS, CUE_VOICES, DEFAULT_CUE_SETTINGS, DEFAULT_REMINDER_LABEL, ReminderService, newReminder, nextReminder, remindersToIcs,
  VoiceBridge, sanitizeHandsFree, type HandsFreeAction, type HandsFreeSettings, clearMediaFile, pickVoice, sanitizeMediaFeedback, sanitizeVoiceGuide, saveMediaFile, type VoiceGuideSettings, type MediaFeedbackSettings,
  sanitizeCueSettings, sanitizeReminders, type CueContour, type CueEventId, type CueEventSettings, type CueSettingsPatch, type CueVoice, type Reminder,
} from '../../cues';
import { useServices, useSettings } from '../state/app';
import { Button, download, Field, Segmented } from './kit';

const CUE_VOICE_LABEL: Record<CueVoice, string> = {
  hum: 'Soft clarinet',
  chord: 'Golden chord',
  bowl: 'Soft bowl',
  breath: 'Exhale',
  flute: 'Wooden recorder',
  strings: 'Low strings',
};
const CUE_CONTOUR_LABEL: Record<CueContour, string> = {
  settle: 'Settling',
  lilt: 'Lilting',
  call: 'Mm-hm',
  still: 'Steady',
};
const CUE_EVENT_LABEL: Record<CueEventId, { title: string; hint: string }> = {
  reminder: { title: 'Practice reminder', hint: 'Plays with your practice reminders.' },
  listening: { title: 'Listening', hint: 'Once at the start, when your signal is heard. Silence after it means the session is learning your starting point.' },
  ready: { title: 'Sound can start', hint: 'Once, when the session knows your starting point. From here its own sound answers you.' },
  block: { title: 'Next part of a session', hint: 'Lets you know the session has moved on, so your eyes can stay closed.' },
  fit: { title: 'Headband check', hint: 'When the signal has been unclear for a while, a soft call to settle the headband.' },
  battery: { title: 'Headset battery low', hint: 'Once per session, when the headset runs low.' },
  session_end: { title: 'Session complete', hint: 'A warm arrival as the session ends, so you can open your eyes in your own time.' },
  mark: { title: 'Moment marked', hint: 'A soft touch of sound when a jaw clench marks the moment.' },
};

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function CueEditor({ id, ev, onChange, onPreview }: { id: CueEventId; ev: CueEventSettings; onChange: (p: Partial<CueEventSettings>) => void; onPreview: () => void }) {
  const L = CUE_LIMITS;
  const meta = CUE_EVENT_LABEL[id];
  return (
    <details className="cue-editor">
      <summary>
        <strong>{meta.title}</strong> <span className="dim small">{ev.on ? `${CUE_VOICE_LABEL[ev.voice]}, ${CUE_CONTOUR_LABEL[ev.contour].toLowerCase()}` : 'Off'}</span>
      </summary>
      <label className="check">
        <input type="checkbox" checked={ev.on} onChange={(e) => onChange({ on: e.target.checked })} />
        <span><strong>Play this cue</strong><div className="small dim">{meta.hint}</div></span>
      </label>
      <Field label="Voice" group>
        <div className="chip-grid six">
        <Segmented label="Voice" value={ev.voice} onChange={(voice) => onChange({ voice })} options={CUE_VOICES.map((v) => ({ value: v, label: CUE_VOICE_LABEL[v] }))} />
        </div>
      </Field>
      <Field label="Melody" group hint="The shape of the cue, like the tune of a calm voice.">
        <div className="chip-grid four">
        <Segmented label="Melody" value={ev.contour} onChange={(contour) => onChange({ contour })} options={CUE_CONTOURS.map((c) => ({ value: c, label: CUE_CONTOUR_LABEL[c] }))} />
        </div>
      </Field>
      <Field label={`Pitch: ${ev.pitchSt > 0 ? '+' : ''}${ev.pitchSt} semitones`}>
        <input type="range" min={L.minPitchSt} max={L.maxPitchSt} step={1} value={ev.pitchSt} onChange={(e) => onChange({ pitchSt: Number(e.target.value) })} />
      </Field>
      <Field label={`Warmth: ${Math.round(ev.warmth * 100)}%`}>
        <input type="range" min={0} max={1} step={0.05} value={ev.warmth} onChange={(e) => onChange({ warmth: Number(e.target.value) })} />
      </Field>
      <Field label={`Fade in: ${ev.onsetS.toFixed(1)} s`}>
        <input type="range" min={L.minOnsetS} max={L.maxOnsetS} step={0.05} value={ev.onsetS} onChange={(e) => onChange({ onsetS: Number(e.target.value) })} />
      </Field>
      <Field label={`Length: ${ev.lengthS.toFixed(1)} s`}>
        <input type="range" min={L.minLengthS} max={L.maxLengthS} step={0.1} value={ev.lengthS} onChange={(e) => onChange({ lengthS: Number(e.target.value) })} />
      </Field>
      <Field label={`Volume: ${Math.round(ev.volume * 100)}%`}>
        <input type="range" min={0} max={1} step={0.05} value={ev.volume} onChange={(e) => onChange({ volume: Number(e.target.value) })} />
      </Field>
      <div className="row">
        <Button onClick={onPreview}>Listen</Button>
        <Button variant="ghost" onClick={() => onChange({ ...DEFAULT_CUE_SETTINGS.events[id] })}>Back to the original</Button>
      </div>
    </details>
  );
}

export function CueSoundSettings() {
  const { settings, cues } = useServices();
  const cfg = useSettings();
  const s = sanitizeCueSettings(cfg.cues);
  const patch = (p: CueSettingsPatch) => settings.update({ cues: sanitizeCueSettings(cfg.cues, p) });
  return (
    <div>
      <label className="check">
        <input type="checkbox" checked={s.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><strong>Gentle cues</strong><div className="small dim">Warm, low sounds that arrive slowly, like a calm voice. Never a beep.</div></span>
      </label>
      <Field label={`Cue volume: ${Math.round(s.volume * 100)}%`}>
        <input type="range" min={0} max={1} step={0.05} value={s.volume} disabled={!s.enabled} onChange={(e) => patch({ volume: Number(e.target.value) })} />
      </Field>
      {CUE_EVENT_IDS.map((id) => (
        <CueEditor key={id} id={id} ev={s.events[id]} onChange={(p) => patch({ events: { [id]: p } })} onPreview={() => void cues.preview(s.events[id])} />
      ))}
    </div>
  );
}

function fmtNext(list: Reminder[]): string | null {
  const n = nextReminder(list, new Date());
  if (!n) return null;
  return `Next: ${n.at.toLocaleDateString(undefined, { weekday: 'long' })} at ${n.at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}

export function ReminderSettings() {
  const { settings, reminders: service } = useServices();
  const cfg = useSettings();
  const list = sanitizeReminders(cfg.reminders);
  const [perm, setPerm] = useState(ReminderService.permission());
  const save = (next: Reminder[]) => settings.update({ reminders: next });
  const edit = (id: string, p: Partial<Reminder>) => save(list.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const add = async () => {
    save([...list, newReminder(`r${Date.now().toString(36)}`, list.length ? '20:30' : '08:00')]);
    setPerm(await ReminderService.ask());
  };
  const next = fmtNext(list);
  return (
    <div>
      {list.map((r) => (
        <div key={r.id} className="reminder">
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={r.on} onChange={(e) => edit(r.id, { on: e.target.checked })} />
              <span className="sr-only">Reminder on</span>
            </label>
            <Field label="Time">
              <input type="time" value={r.time} onChange={(e) => e.target.value && edit(r.id, { time: e.target.value })} />
            </Field>
            <Button variant="ghost" size="small" onClick={() => save(list.filter((x) => x.id !== r.id))}>Remove</Button>
          </div>
          <Field label="Days" group hint={r.days.length ? undefined : 'Every day'}>
            <div className="seg" role="group" aria-label="Days">
              {DAY_LETTERS.map((d, i) => (
                <button key={i} type="button" aria-label={DAY_NAMES[i]} aria-pressed={r.days.length === 0 || r.days.includes(i)} onClick={() => {
                  const all = r.days.length ? r.days : [0, 1, 2, 3, 4, 5, 6];
                  const nextDays = all.includes(i) ? all.filter((x) => x !== i) : [...all, i].sort();
                  edit(r.id, { days: nextDays.length === 7 || nextDays.length === 0 ? [] : nextDays });
                }}>{d}</button>
              ))}
            </div>
          </Field>
          <Field label="Words">
            <input type="text" value={r.label} maxLength={120} placeholder={DEFAULT_REMINDER_LABEL} onChange={(e) => edit(r.id, { label: e.target.value })} />
          </Field>
        </div>
      ))}
      {next ? <p className="small dim">{next}</p> : null}
      <div className="row">
        <Button onClick={() => void add()}>Add a reminder</Button>
        {list.length ? <Button variant="ghost" onClick={() => service.fire(list[0])}>Try it</Button> : null}
        {list.length ? <Button variant="ghost" onClick={() => download('cohereah-reminders.ics', remindersToIcs(list, 'Cohereah', new Date()), 'text/calendar')}>Add to my calendar</Button> : null}
      </div>
      {list.length && perm === 'default' ? <Button variant="ghost" size="small" onClick={async () => setPerm(await ReminderService.ask())}>Allow notifications</Button> : null}
      {list.length && perm === 'denied' ? <p className="small dim">Notifications are blocked for this site in your browser settings. Your cue still plays while the app is open, and the calendar keeps you reminded when it is closed.</p> : null}
    </div>
  );
}

export function VoiceGuideSettingsView() {
  const { settings } = useServices();
  const cfg = useSettings();
  const v = sanitizeVoiceGuide(cfg.voiceGuide);
  const set = (p: Partial<VoiceGuideSettings>) => settings.update({ voiceGuide: { ...v, ...p } });
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => (VoiceBridge.supported() ? speechSynthesis.getVoices() : []));
  useEffect(() => {
    if (!VoiceBridge.supported()) return;
    const on = () => setVoices(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', on);
    return () => speechSynthesis.removeEventListener('voiceschanged', on);
  }, []);
  if (!VoiceBridge.supported()) return <p className="dim small">This browser has no speech voices.</p>;
  const lang = navigator.language || 'en-US';
  const auto = pickVoice(voices, lang, null);
  const local = voices.filter((x) => x.lang.toLowerCase().startsWith(lang.split('-')[0].toLowerCase()));
  return (
    <div>
      <label className="check">
        <input type="checkbox" checked={v.on} onChange={(e) => set({ on: e.target.checked })} />
        <span><strong>Speak the guidance</strong><div className="small dim">A slow, warm voice reads each step, so your eyes can stay closed.</div></span>
      </label>
      <Field label="Voice">
        <select value={v.voiceURI ?? ''} onChange={(e) => set({ voiceURI: e.target.value || null })}>
          <option value="">{auto ? `Warmest available (${auto.name})` : 'Warmest available'}</option>
          {local.map((x) => <option key={x.voiceURI} value={x.voiceURI}>{x.name}</option>)}
        </select>
      </Field>
      <Field label={`Pace: ${Math.round(v.rate * 100)}%`}>
        <input type="range" min={0.6} max={1.1} step={0.02} value={v.rate} onChange={(e) => set({ rate: Number(e.target.value) })} />
      </Field>
      <Field label={`Pitch: ${Math.round(v.pitch * 100)}%`}>
        <input type="range" min={0.7} max={1.1} step={0.02} value={v.pitch} onChange={(e) => set({ pitch: Number(e.target.value) })} />
      </Field>
      <Field label={`Volume: ${Math.round(v.volume * 100)}%`}>
        <input type="range" min={0} max={1} step={0.05} value={v.volume} onChange={(e) => set({ volume: Number(e.target.value) })} />
      </Field>
      <Button onClick={() => VoiceBridge.say('Let your eyes close. Breathe out slowly, and let the sound find you.', { ...v, on: true })}>Listen</Button>
    </div>
  );
}

export function MediaFeedbackSettingsView() {
  const { settings } = useServices();
  const cfg = useSettings();
  const m = sanitizeMediaFeedback(cfg.mediaFeedback);
  const set = (p: Partial<MediaFeedbackSettings>) => settings.update({ mediaFeedback: { ...m, ...p } });
  const file = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div>
      <label className="check">
        <input type="checkbox" checked={m.on} disabled={!m.fileName} onChange={(e) => set({ on: e.target.checked })} />
        <span><strong>Play my own music in programs</strong><div className="small dim">Your track swells as you reach the target and settles back as you drift.</div></span>
      </label>
      <input ref={file} type="file" hidden accept="audio/*" aria-label="Choose a music file" onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        try {
          await saveMediaFile(f);
          setErr(null);
          set({ fileName: f.name, on: true });
        } catch (x) {
          setErr(x instanceof Error ? x.message : String(x));
        }
      }} />
      <div className="row">
        <Button onClick={() => file.current?.click()}>{m.fileName ? `Change track (${m.fileName})` : 'Choose a track'}</Button>
        {m.fileName ? <Button variant="ghost" onClick={async () => { await clearMediaFile(); set({ fileName: null, on: false }); }}>Remove</Button> : null}
      </div>
      {err ? <p className="small dim">{err}</p> : null}
      <Field label={`Softest level: ${Math.round(m.floor * 100)}%`} hint="How quiet the music gets while you are away from the target.">
        <input type="range" min={0} max={0.8} step={0.05} value={m.floor} onChange={(e) => set({ floor: Number(e.target.value) })} />
      </Field>
      <Field label={`Full level: ${Math.round(m.volume * 100)}%`}>
        <input type="range" min={0} max={1} step={0.05} value={m.volume} onChange={(e) => set({ volume: Number(e.target.value) })} />
      </Field>
    </div>
  );
}

const HF_ACTIONS: { value: HandsFreeAction; label: string }[] = [
  { value: 'mark', label: 'Mark the moment' },
  { value: 'repeat_guidance', label: 'Repeat the guidance' },
  { value: 'off', label: 'Nothing' },
];

export function HandsFreeSettingsView() {
  const { settings } = useServices();
  const cfg = useSettings();
  const h = sanitizeHandsFree(cfg.handsFree);
  const set = (p: Partial<HandsFreeSettings>) => settings.update({ handsFree: { ...h, ...p } });
  return (
    <div>
      <label className="check">
        <input type="checkbox" checked={h.on} onChange={(e) => set({ on: e.target.checked })} />
        <span><strong>Control with your jaw</strong><div className="small dim">Eyes closed, hands still: a clench is all it takes.</div></span>
      </label>
      <Field label="Two quick clenches" group>
        <Segmented label="Two quick clenches" value={h.double} onChange={(double) => set({ double })} options={HF_ACTIONS} />
      </Field>
      <Field label="One long clench" group>
        <Segmented label="One long clench" value={h.hold} onChange={(hold) => set({ hold })} options={HF_ACTIONS} />
      </Field>
      <Field label={`Sensitivity: ${Math.round(h.sensitivity * 100)}%`} hint="Higher catches a lighter clench.">
        <input type="range" min={0} max={1} step={0.05} value={h.sensitivity} onChange={(e) => set({ sensitivity: Number(e.target.value) })} />
      </Field>
    </div>
  );
}
