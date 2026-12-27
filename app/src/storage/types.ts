/**
 * Shapes stored on the device. Everything here stays in this browser's IndexedDB; nothing is
 * sent anywhere unless the user exports it (CLAUDE.md rule 8).
 */
import type { CueSettingsPatch, HandsFreeSettings, MediaFeedbackSettings, Reminder, VoiceGuideSettings } from '../cues';
import type { AudioSettings, AudioSettingsPatch } from '../audio';
import { DEFAULT_HEADSET_FEEDBACK, type HeadsetFeedbackSettings } from '../audio/settings.ts';
import type { Reason } from '../engine/frames';
import type { SessionRecord } from '../training';
import { DEFAULT_CALIBRATION_SETTINGS, DEFAULT_MIND_SETTINGS, normalizeCalibrationSettings, normalizeMindSettings, type CalibrationSettings, type MindSettings } from '../mind/settings';

import type { SenticSettings } from '../sentics/profile';

export type ResponseSpeed = 'quicker' | 'steady' | 'slower';
export type AgeGroup = 'child' | 'teen' | 'adult';

/** What the app knows about a person besides their training profile. */
export interface ProfileInfo {
  name: string;
  ageGroup: AgeGroup | null;
  /** This person's look. Only what they changed is stored; the rest comes from `resolveAppearance`. */
  appearance?: Partial<Appearance>;
}

export type ThemeId = 'still-water' | 'dawn-journal' | 'calm-instrument' | 'night-garden';
export const THEME_IDS: ThemeId[] = ['still-water', 'dawn-journal', 'calm-instrument', 'night-garden'];

/** The twelve looks (ui/looks.ts, ui/looks.css). */
export type LookId = 'still-water' | 'observatory' | 'aurora' | 'porcelain' | 'bloom' | 'monolith' | 'tide' | 'prism' | 'ember' | 'hurricane' | 'daybreak' | 'signal';
export const LOOK_IDS: LookId[] = ['still-water', 'observatory', 'aurora', 'porcelain', 'bloom', 'monolith', 'tide', 'prism', 'ember', 'hurricane', 'daybreak', 'signal'];

/** Everything under Settings, Appearance. None of it changes a measurement (docs/design/theming.md). */
export interface Appearance {
  /** The look: colour, type and shape for the whole app. */
  look: LookId;
  theme: ThemeId;
  /** Light or dark for the app. 'system' follows the device. */
  mode: 'system' | 'light' | 'dark';
  /** The live session screen: always dark, match the mode, or warm dark. */
  session: 'dark' | 'match' | 'candle';
  readouts: 'minimal' | 'standard' | 'full';
  /** Off shows plain words derived from the measured values instead of the values. */
  showNumbers: boolean;
  textSize: 'device' | 'larger' | 'largest';
  highContrast: boolean;
  /** Adds shape or text to anything told apart by colour. */
  reduceColour: boolean;
  /** The kid version of the session screen: automatic means on for a child's profile. */
  kidView: 'auto' | 'on' | 'off';
  /** Show the engine's field names in the picture's readout. */
  technicalNames: boolean;
  /** A grown-up gate (a sum) in front of Settings. */
  lock: boolean;
  /** The calm / revved-up / low state ladder on the session screen, and which names it uses. Kid view always uses kid names. */
  stateLadder: 'off' | 'plain' | 'polyvagal';
  /** Show live state indicator lights (e.g. Alpha, Theta, Golden ratio) on session & dashboard displays. */
  stateLights: boolean;
  /** Quiet prompts for a grown-up sitting with a child. Automatic means on in the kid view. */
  coregPrompts: 'auto' | 'on' | 'off';
}

export const DEFAULT_APPEARANCE: Appearance = {
  look: 'still-water',
  theme: 'still-water',
  mode: 'dark',
  session: 'dark',
  readouts: 'full',
  showNumbers: true,
  textSize: 'device',
  highContrast: false,
  reduceColour: false,
  kidView: 'auto',
  technicalNames: false,
  lock: false,
  stateLadder: 'plain',
  stateLights: true,
  coregPrompts: 'auto',
};

/** Defaults, then the base carried over from older settings, then what this person chose. One app for everyone: age changes the engine's settings, never the look. */
export function resolveAppearance(ageGroup: AgeGroup | null | undefined, base?: Partial<Appearance>, own?: Partial<Appearance>): Appearance {
  void ageGroup;
  const out = { ...DEFAULT_APPEARANCE, ...base, ...own, kidView: 'off' as const, lock: false };
  if (out.theme === 'night-garden') out.theme = DEFAULT_APPEARANCE.theme;
  if (!LOOK_IDS.includes(out.look)) out.look = DEFAULT_APPEARANCE.look;
  return out;
}

/** One member of a cascade as the engine reported it. */
export interface CascadeMember {
  id: number;
  band: string;
  /** Integrated frequency, Hz, or null with the reason it was not measured. */
  freqHz: KeyCell;
}

/** The state of one cascade (golden ratio or octave) at the end of an event. */
export interface CascadeSnapshot {
  target: 'phi' | 'octave';
  members: CascadeMember[];
  steps: number;
  maxSteps: number;
  /** Measured frequency ratio between neighbouring members (hi / lo), one per step. */
  ratios: KeyCell[];
  closeness: KeyCell;
  chanceA: KeyCell;
  chanceB: KeyCell;
  pA: KeyCell;
  excessA: KeyCell;
  excessB: KeyCell;
}

/** A stretch in which the golden ratio state, the octave state, or both at once, held. */
export interface CascadeEvent {
  kind: 'phi' | 'octave' | 'both';
  /** Session clock seconds. */
  tStart: number;
  tEnd: number;
  durationS: number;
  /** One snapshot for phi or octave, two for both. */
  parts: CascadeSnapshot[];
}

/** The short entry after a session. Everything optional; stored with the session. */
export interface Journal {
  note: string;
  /** 1 (low) to 5 (high), or null when not answered. */
  mood: number | null;
  ease: number | null;
  depth: number | null;
  tags: string[];
  writtenAt: string;
}

export interface RecordingSessionRef {
  sessionId: string;
  kind: 'program' | 'free';
  programId: string | null;
  programName: string;
  /** Session clock seconds. */
  tStart: number;
  tEnd: number | null;
}

/** Metadata about a raw recording (HBRAW bytes are stored separately under the same id). */
export interface RecordingMeta {
  id: string;
  createdAt: string;
  endedAt: string | null;
  /** Seconds of EEG (or host) time covered, when known. */
  durationS: number | null;
  bytes: number;
  headset: string | null;
  hasHeart: boolean;
  sessions: RecordingSessionRef[];
  label: string;
  /** True when the file was opened from disk for replay rather than recorded here. */
  imported: boolean;
}

/** One value of one key measure for one second. Null carries its reason (never zero). */
export interface KeyCell {
  v: number | null;
  why: Reason | 'no_runner' | 'not_in_session';
}

export interface KeyRow {
  /** Whole session seconds. */
  t: number;
  block: string | null;
  cells: Record<string, KeyCell>;
}

/** Column definitions shared by the sampler and the CSV export. */
export interface KeyColumn {
  id: string;
  label: string;
  unit: string;
}

export const KEY_COLUMNS: KeyColumn[] = [
  { id: 'alpha_db', label: 'alpha above background, temporal (band edges follow the individual alpha frequency when set)', unit: 'dB' },
  { id: 'theta_db', label: 'theta above background, temporal (band edges follow the individual alpha frequency when set)', unit: 'dB' },
  { id: 'beta_db', label: 'beta above background, temporal (band edges follow the individual alpha frequency when set)', unit: 'dB' },
  { id: 'delta_db', label: 'delta above background, temporal', unit: 'dB' },
  { id: 'gamma_db', label: 'gamma above background, temporal', unit: 'dB' },
  { id: 'alpha_fixed_db', label: 'alpha above background, temporal, fixed band edges 8-13 Hz', unit: 'dB' },
  { id: 'theta_fixed_db', label: 'theta above background, temporal, fixed band edges 4-8 Hz', unit: 'dB' },
  { id: 'beta_fixed_db', label: 'beta above background, temporal, fixed band edges 13-30 Hz', unit: 'dB' },
  { id: 'dominant_hz', label: 'dominant confirmed peak', unit: 'Hz' },
  { id: 'phi_closeness', label: 'golden ratio alignment (closeness)', unit: '0..1' },
  { id: 'phi_chance_a', label: 'golden ratio chance level A', unit: '0..1' },
  { id: 'phi_chance_line', label: 'golden ratio chance line A (closeness 5% of random peak sets reach)', unit: '0..1' },
  { id: 'phi_excess_a', label: 'golden ratio excess over chance A', unit: '0..1' },
  { id: 'phi_excess_b', label: 'golden ratio excess over chance B', unit: '0..1' },
  { id: 'phi_steps', label: 'golden ratio cascade steps', unit: 'steps' },
  { id: 'oct_closeness', label: 'octave alignment (closeness)', unit: '0..1' },
  { id: 'oct_chance_a', label: 'octave chance level A', unit: '0..1' },
  { id: 'oct_chance_line', label: 'octave chance line A (closeness 5% of random peak sets reach)', unit: '0..1' },
  { id: 'oct_excess_a', label: 'octave excess over chance A', unit: '0..1' },
  { id: 'oct_excess_b', label: 'octave excess over chance B', unit: '0..1' },
  { id: 'oct_steps', label: 'octave cascade steps', unit: 'steps' },
  { id: 'phi_active', label: 'golden ratio state active (1 = yes)', unit: '0/1' },
  { id: 'phi_for_s', label: 'seconds in the current golden ratio condition', unit: 's' },
  { id: 'oct_active', label: 'octave state active (1 = yes)', unit: '0/1' },
  { id: 'oct_for_s', label: 'seconds in the current octave condition', unit: 's' },
  { id: 'both_active', label: 'both states at once (1 = yes)', unit: '0/1' },
  { id: 'both_for_s', label: 'seconds in the current combined condition', unit: 's' },
  { id: 'at_ratio', label: 'alpha:theta frequency ratio (strongest alpha and theta peaks)', unit: 'ratio' },
  { id: 'at_miss_2', label: 'alpha:theta distance from 2:1 (ln ratio)', unit: 'ln' },
  { id: 'at_miss_3', label: 'alpha:theta distance from 3:1 (ln ratio)', unit: 'ln' },
  { id: 'at_miss_phi', label: 'alpha:theta distance from the golden ratio (ln ratio)', unit: 'ln' },
  { id: 'usable_channels', label: 'usable EEG channels', unit: 'count' },
  { id: 'clean_fraction', label: 'clean fraction (mean of channels)', unit: '0..1' },
  { id: 'emg_db', label: 'muscle level (mean of channels)', unit: 'dB' },
  { id: 'hr_bpm', label: 'heart rate', unit: 'bpm' },
  { id: 'rmssd_ms', label: 'RMSSD', unit: 'ms' },
  { id: 'sdnn_ms', label: 'SDNN', unit: 'ms' },
  { id: 'lf_power', label: 'heart rhythm power 0.04-0.15 Hz', unit: 'ms2' },
  { id: 'hf_power', label: 'heart rhythm power 0.15-0.4 Hz', unit: 'ms2' },
  { id: 'resonance_hz', label: 'heart rhythm peak frequency', unit: 'Hz' },
  { id: 'resonance_strength', label: 'heart rhythm resonance strength', unit: '0..1' },
  { id: 'breath_bpm', label: 'breathing rate estimate', unit: 'breaths/min' },
  { id: 'pacer_adherence', label: 'pacer adherence', unit: '0..1' },
  { id: 'target_strength', label: 'strength of the trained state (training sessions)', unit: '0..1' },
  { id: 'target_held', label: 'trained state held (1 = yes, training sessions)', unit: '0/1' },
  { id: 'reward', label: 'reward level (from the runner)', unit: '0..1' },
];

/** Every setting that affects a measurement or its smoothing, stored with each session. */
export interface SessionSettings {
  audio: AudioSettings;
  viz: { quality: string; rampS: number; slowStaleS: number; heartStaleS: number };
  mains: 'auto' | 50 | 60;
  chanceDriver: 'a' | 'b';
  /** Alignment response speed preset and the integration time it set (null = engine default). */
  responseSpeed: ResponseSpeed;
  /** Whether harmonics counted toward octave alignment. */
  harmonicsCount: boolean;
  reducedMotion: 'system' | 'on' | 'off';
  /** Legacy field kept optional for sessions stored before screen-dimming was removed. */
  soundOnly?: boolean;
  ageGroup: AgeGroup | null;
  engine: { version: string | null; params: Record<string, number | string | boolean> | null };
  engineOverrides: Record<string, number>;
  appVersion: string;
}

export interface StoredSession {
  id: string;
  kind: 'program' | 'free';
  startedAt: string;
  endedAt: string | null;
  programId: string | null;
  programName: string;
  state: string | null;
  recordingId: string | null;
  /** Session clock seconds at start and end, for locating the session in its recording. */
  tStart: number;
  tEnd: number | null;
  record: SessionRecord | null;
  keyRows: KeyRow[];
  settings: SessionSettings;
  completed: boolean;
  /** The profile this session belongs to (several people can share one device). */
  profileId: string;
  /** Golden ratio, octave and combined-state events derived from the slow frames. */
  cascadeEvents: CascadeEvent[];
  journal: Journal | null;
  /** How in the zone the session felt, 1 to 5, answered by the person after Flow and Drift. Absent or null: not answered. */
  zone?: number | null;
  /** Free-text or marked notes the user added during the session. */
  notes: { t: number; text: string }[];
  /**
   * True when the page closed while the session ran (reload, tab stopped) and the person chose to
   * keep it. Saved from the last checkpoint: `tEnd` is the last checkpointed time.
   */
  interrupted?: boolean;
  /** True when a Reinforce beat played in this session (spec 16): its scores come only from the beat-free stretches. */
  reinforced?: boolean;
  /** True when the session ran on the built-in simulator: it is not a measurement of the person. */
  simulated?: boolean;
}

/**
 * A running live session, written every few seconds while it runs (ui/session/checkpoint.ts).
 * It is removed when the session ends normally, so one found at start-up was interrupted.
 */
export interface RunningCheckpoint {
  version: 1;
  id: string;
  kind: 'program' | 'free';
  programId: string | null;
  programName: string;
  startedAt: string;
  /** Wall-clock time of this checkpoint. */
  savedAt: string;
  /** Session clock seconds at the start, and the seconds run when checkpointed. */
  tStart: number;
  elapsedS: number;
  profileId: string;
  settings: SessionSettings;
  keyRows: KeyRow[];
  cascadeEvents: CascadeEvent[];
}

export interface AppSettings {
  version: 1;
  /** 2 once the stored sound settings have been moved to the sound library's defaults (see migrateSettings). */
  soundSetup?: number;
  onboarded: boolean;
  /** Sound on or off for sessions. */
  soundOn: boolean;
  audio: AudioSettingsPatch;
  vizQuality: 'low' | 'medium' | 'high';
  mains: 'auto' | 50 | 60;
  chanceDriver: 'a' | 'b';
  /** Alignment response speed: steady (30 s, default), quicker or slower. */
  responseSpeed: ResponseSpeed;
  /** Whether harmonics count toward octave alignment (default no). */
  harmonicsCount: boolean;
  /** 'system' follows the device's reduced-motion preference. */
  reducedMotion: 'system' | 'on' | 'off';
  /** The photosensitivity notice was read. */
  photoNoticeSeen: boolean;
  /** Seconds of usable signal on every channel before "good to go". */
  fitHoldS: number;
  /** Show the fit and contact coaching before every session. */
  fitCoaching: boolean;
  /** Live stream out to a local address chosen by the user. Off by default. */
  stream: { enabled: boolean; url: string; rawEeg: boolean };
  /** The person using the app now. */
  activeProfileId: string | null;
  /** Names and age groups, by profile id. */
  profileInfo: Record<string, ProfileInfo>;
  /** Numeric engine parameter overrides (tolerances), applied at the next session start. */
  engineOverrides: Record<string, number>;
  replaySpeed: 1 | 4 | 'fast';
  keepScreenOn: boolean;
  /** Polar H10 chest strap support (beta). Off: strap buttons, badges and strap-only programs are hidden. */
  chestStrap: boolean;
  /** Appearance carried over from the round-3 global settings; each person's own choices sit on top. */
  appearanceBase: Partial<Appearance>;
  /** The calibration minute at the start of sessions (app/src/mind). */
  calibration: CalibrationSettings;
  /** The mind index: calm, neutral, active, rewards (app/src/mind). */
  mind: MindSettings;
  /** The sturdier fit check and in-session contact and battery notices. */
  fitCheck: FitCheckSettings;
  /** Sleep sessions (app/src/sleep). Older saved settings get `DEFAULT_SLEEP_SETTINGS`. */
  sleep: SleepSettings;
  /**
   * Headset feedback sound: soundscape, feedback mode, reward sound, output mode, volumes, breath
   * pattern, session fades, sleep sound. Read through `mergeHeadsetFeedback` (tolerates older
   * stored blocks) and hand to the audio engine with `headsetFeedbackToAudioPatch`.
   */
  headsetFeedback: HeadsetFeedbackSettings;
  /** Heart training choices (competitor-gap work). Optional: filled from defaults by heartTrainingSettings(). */
  heartTraining?: Partial<HeartTrainingSettings>;
  /** Progress and habit choices. Optional: filled from defaults by progressSettings(). */
  progress?: Partial<ProgressSettings>;
  /** Sentic touch settings (app/src/sentics/profile.ts); missing fields take their defaults. */
  sentic?: Partial<SenticSettings>;
  /** The guided first contact with a headset ("Tune in"): offered once on Home, and its last results. */
  firstContact?: FirstContactSettings;
  /** Cue sounds (app/src/cues): read through sanitizeCueSettings. */
  cues?: CueSettingsPatch;
  /** Practice reminders (app/src/cues/reminders.ts): read through sanitizeReminders. */
  reminders?: Reminder[];
  /** Spoken guidance voice (app/src/cues/voice.ts): read through sanitizeVoiceGuide. */
  voiceGuide?: Partial<VoiceGuideSettings>;
  /** Own music as feedback (app/src/cues/media.ts): read through sanitizeMediaFeedback. */
  mediaFeedback?: Partial<MediaFeedbackSettings>;
  /** Hands-free jaw-clench control (app/src/cues/clench.ts): read through sanitizeHandsFree. */
  handsFree?: Partial<HandsFreeSettings>;
}

/** One step of a first-contact run, as measured. */
export interface FirstContactStepRecord {
  id: string;
  outcome: 'pass' | 'note' | 'fail' | 'not_measured' | 'skipped';
  line: string;
  /** Wall time the step took, ms (null when skipped). */
  ms: number | null;
  numbers: Record<string, number | null>;
}

/** A first-contact run: when, with which headset, whether it was the simulator, and each step. */
export interface FirstContactRecord {
  at: string;
  simulator: boolean;
  device: string | null;
  firmware: string | null;
  hardware: string | null;
  steps: FirstContactStepRecord[];
}

export interface FirstContactSettings {
  /** The Home card offering the flow after a first real connection was shown and answered. */
  offered?: boolean;
  /** The latest runs, newest first (at most FIRST_CONTACT_KEEP). */
  runs?: FirstContactRecord[];
}

export const FIRST_CONTACT_KEEP = 5;

/** Fit check settings beyond `fitCoaching` and `fitHoldS`. */
export interface FitCheckSettings {
  /** The fit check cannot be skipped. Off by default; suggested for a child's profile. */
  required: boolean;
  /** Muscle level (engine `emg_db`, dB above the fitted background) at or under which a sensor counts as relaxed enough for "good" (3 to 20). */
  maxEmgDb: number;
  /** A sensor unusable for longer than this during a session gives a gentle notice, s (3 to 60). */
  contactLossS: number;
  /** Battery at or below this, percent, gives a notice before a session (5 to 50). */
  lowBatteryPct: number;
}

export const DEFAULT_FIT_CHECK_SETTINGS: FitCheckSettings = { required: false, maxEmgDb: 8, contactLossS: 10, lowBatteryPct: 20 };

export function normalizeFitCheckSettings(s: Partial<FitCheckSettings> | null | undefined): FitCheckSettings {
  const d = DEFAULT_FIT_CHECK_SETTINGS;
  const n = (v: unknown, def: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
  return {
    required: typeof s?.required === 'boolean' ? s.required : d.required,
    maxEmgDb: n(s?.maxEmgDb, d.maxEmgDb, 3, 20),
    contactLossS: n(s?.contactLossS, d.contactLossS, 3, 60),
    lowBatteryPct: n(s?.lowBatteryPct, d.lowBatteryPct, 5, 50),
  };
}

/** Settings of sleep sessions (app/src/sleep). Each is a preference with a default. */
export interface SleepSettings {
  /** Fade the soundscape out when sleep onset is detected, and back in softly on waking. */
  smartFade: boolean;
  /** Length of that fade, minutes. */
  fadeMin: number;
  /** Smart wake-up on or off. */
  smartWake: boolean;
  /** Latest wake time, local "HH:MM". */
  wakeAt: string;
  /** Smart wake-up window before `wakeAt`, minutes: the rise starts in light sleep inside it, or at its end. */
  wakeWindowMin: number;
  /** Length of the gentle wake rise, minutes. */
  riseMin: number;
  /** Keep the raw overnight stream (large). Off keeps only the 30 s epoch features. */
  keepRaw: boolean;
  /** Soundscape for the night, as the sound module's soundscape id ('silence' for none). */
  soundscape: string;
  /** Sleep length that earns all duration points in the sleep score, hours. */
  targetHours: number;
  /** The person's usual heart rate for "below usual", or null to use this night's pre-sleep wake. */
  usualHrBpm: number | null;
  /** Show the Frontier readings (lucid-dream windows, hypnagogic onset, cycles) in the results. */
  showFrontier: boolean;
  /** Frontier: raise a live lucid-dream window flag in REM (a detection only; no sound). */
  lucidCue: boolean;
}

export const DEFAULT_SLEEP_SETTINGS: SleepSettings = {
  smartFade: true,
  fadeMin: 15,
  smartWake: false,
  wakeAt: '07:00',
  wakeWindowMin: 30,
  riseMin: 10,
  keepRaw: false,
  soundscape: 'rain',
  targetHours: 8,
  usualHrBpm: null,
  showFrontier: true,
  lucidCue: false,
};


export interface HeartTrainingSettings {
  /** Show breath patterns with holds (box, 4-7-8). Off by default: the app's rule is no breath holding. */
  allowBreathHolds: boolean;
  /** Default breath pattern id for Breath Patterns. */
  breathPattern: string;
  /** Coherence challenge level 1-4. */
  coherenceLevel: 1 | 2 | 3 | 4;
  /** Suggest moving coherence levels up or down automatically. */
  autoCoherenceLevel: boolean;
  /** Show the Morning Readiness card on Home. */
  readinessCard: boolean;
  /** Show Frontier readouts (brain-heart state, heart-brain ratio map, heartbeat-evoked probe) in the Heart lab. */
  showFrontier: boolean;
}

export const DEFAULT_HEART_TRAINING: HeartTrainingSettings = {
  allowBreathHolds: true,
  breathPattern: 'coherent_6',
  coherenceLevel: 2,
  autoCoherenceLevel: true,
  readinessCard: true,
  showFrontier: true,
};

export interface ProgressSettings {
  /** Weekly practice goal, minutes. */
  weeklyMinutes: number;
  /** Weekly goal, sessions. */
  weeklySessions: number;
  /** Show streaks (some people find them pressuring). */
  showStreaks: boolean;
  /** Rest days a week that do not break a streak. */
  streakGraceDays: number;
  /** Show milestones. */
  showMilestones: boolean;
  /** Ask for the short weekly check-in. */
  weeklyCheckIn: boolean;
  /** The course the person is following, or null. */
  courseId: string | null;
  /** Day the course started, YYYY-MM-DD. */
  courseStart: string | null;
}

export const DEFAULT_PROGRESS: ProgressSettings = {
  weeklyMinutes: 60,
  weeklySessions: 5,
  showStreaks: true,
  streakGraceDays: 1,
  showMilestones: true,
  weeklyCheckIn: true,
  courseId: null,
  courseStart: null,
};

export const heartTrainingSettings = (s: Pick<AppSettings, 'heartTraining'>): HeartTrainingSettings => ({ ...DEFAULT_HEART_TRAINING, ...(s.heartTraining ?? {}) });
export const progressSettings = (s: Pick<AppSettings, 'progress'>): ProgressSettings => ({ ...DEFAULT_PROGRESS, ...(s.progress ?? {}) });

/** Settings of round 3 that moved into the per-person Appearance. */
export interface LegacyAppearanceSettings {
  theme?: 'dark' | 'light' | 'system';
  textSize?: 'normal' | 'large' | 'larger';
  childView?: 'auto' | 'on' | 'off';
  showFieldNames?: boolean;
}

/** Move the old global look settings into `appearanceBase`, and drop them. Pure; safe to run twice. */
export function migrateSettings<T extends Partial<AppSettings> & LegacyAppearanceSettings>(s: T): Omit<T, keyof LegacyAppearanceSettings> {
  const { theme, textSize, childView, showFieldNames, ...rest } = s;
  const base: Partial<Appearance> = { ...(rest.appearanceBase ?? {}) };
  if (theme && base.mode === undefined && theme !== 'dark') base.mode = theme;
  if (textSize && base.textSize === undefined && textSize !== 'normal') base.textSize = textSize === 'large' ? 'larger' : 'largest';
  if (childView && base.kidView === undefined && childView !== 'auto') base.kidView = childView;
  if (showFieldNames && base.technicalNames === undefined) base.technicalNames = true;
  // Nested feature blocks: fill defaults for settings saved before they existed (or partly).
  const blocks = {
    calibration: normalizeCalibrationSettings(rest.calibration),
    mind: normalizeMindSettings(rest.mind),
    fitCheck: normalizeFitCheckSettings(rest.fitCheck),
  };
  // The sound library (soundSetup 2): silence unless a state holds. A stored soundscape and the synth
  // tones from before it are switched off once; whatever the person chooses afterwards is kept.
  const sound: Partial<AppSettings> = {};
  if (rest.soundSetup !== 2) {
    sound.soundSetup = 2;
    if (rest.headsetFeedback) sound.headsetFeedback = { ...rest.headsetFeedback, soundscape: 'silence', mixRhythm: false };
    if (rest.audio) {
      const { stateSounds: _s, turbulence: _t, ...audio } = rest.audio;
      sound.audio = audio;
    }
  }
  return { ...rest, appearanceBase: base, ...blocks, ...sound } as Omit<T, keyof LegacyAppearanceSettings>;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  version: 1,
  soundSetup: 2,
  onboarded: false,
  soundOn: true,
  audio: {},
  vizQuality: 'medium',
  mains: 'auto',
  chanceDriver: 'a',
  responseSpeed: 'steady',
  harmonicsCount: false,
  reducedMotion: 'system',
  photoNoticeSeen: false,
  fitHoldS: 10,
  fitCoaching: true,
  stream: { enabled: false, url: 'ws://localhost:8765', rawEeg: false },
  activeProfileId: null,
  profileInfo: {},
  engineOverrides: {},
  replaySpeed: 1,
  keepScreenOn: true,
  chestStrap: false,
  appearanceBase: {},
  calibration: DEFAULT_CALIBRATION_SETTINGS,
  mind: DEFAULT_MIND_SETTINGS,
  fitCheck: DEFAULT_FIT_CHECK_SETTINGS,
  sleep: DEFAULT_SLEEP_SETTINGS,
  headsetFeedback: DEFAULT_HEADSET_FEEDBACK,
};
