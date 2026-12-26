export { AudioEngine, type AudioDebug, type AudioEngineOptions, type AudioSoundStatus, type SoundingVoice } from './audio-engine.ts';
export { FrameBinder, type AudioBaseline, type BindingTrace, type BinderOutput, type ScheduledBeat } from './bindings.ts';
export {
  type AnchorSynthParams,
  ANCHOR_RATIOS,
  anchorCandidates,
  anchorDistance,
  anchorDurationS,
  anchorFromSeed,
  neutralControlFor,
  sanitizeAnchor,
} from './anchors.ts';
export {
  type AudioSettings,
  type AudioSettingsPatch,
  type BreathGuideSettings,
  type BloomName,
  type BloomSetting,
  type BloomSettings,
  type LayerGains,
  type BreathPatternId,
  type BreathVoice,
  type BreathCustomTiming,
  type SoundscapeId,
  type FeedbackMode,
  type RewardSound,
  type RecoverySound,
  type OutputMode,
  type HeartFeedbackSound,
  type FeedbackVolumes,
  type SleepSoundSettings,
  type FeedbackSettings,
  type FeedbackSettingsPatch,
  type HeadsetFeedbackSettings,
  type HeadsetFeedbackPatch,
  AUDIO_SETTINGS_VERSION,
  BREATH_PATTERN_IDS,
  DEFAULT_AUDIO_SETTINGS,
  DEFAULT_FEEDBACK_SETTINGS,
  DEFAULT_HEADSET_FEEDBACK,
  FEEDBACK_MODES,
  SOUNDSCAPE_IDS,
  headsetFeedbackToAudioPatch,
  mergeFeedbackSettings,
  mergeHeadsetFeedback,
  mergeSettings,
} from './settings.ts';
export {
  type FeedbackInputs,
  type FeedbackEvent,
  type FeedbackEventKind,
  type FeedbackControl,
  type MindZone,
  type SleepFeedback,
  NULL_FEEDBACK,
  SILENT_FEEDBACK,
} from './feedback-types.ts';
export { FeedbackBinder, type FeedbackTrace } from './feedback-binder.ts';
export { FeedbackCore, type FeedbackStatus, FEEDBACK_LEVELS, FEEDBACK_PARAMS } from './feedback-core.ts';
export {
  type BreathTiming,
  type BreathStage,
  type PacerPhase,
  type PacerState,
  BREATH_PATTERNS,
  breathTiming,
  cycleSeconds,
  lungAtSeconds,
  pacerAt,
} from './breath-pacer.ts';
export { type Soundscape, createSoundscape, SCAPE_PARAMS } from './soundscapes.ts';
export { RewardBank, REWARD_PARAMS } from './rewards.ts';
export { SynthCore, type SynthControl, type SynthStatus, type VoiceControl, type VoiceStatus, type BedControl } from './synth-core.ts';
export {
  type SoundCharacter,
  type SoundCharacterId,
  CHARACTERS,
  DEFAULT_CHARACTER,
  PHI,
  RichNote,
  SOUND_CHARACTER_IDS,
  characterOf,
  periodicWaveTables,
} from './timbre.ts';
export { Space, SPACE_PARAMS, renderInSpace, spaceImpulse } from './space.ts';
export { PHONE_SPEAKER_HZ, levelSwing, loudnessLufs, phoneSpeaker } from './loudness.ts';
export { renderCharacterDemo } from './demo.ts';
export { playCharacterDemo, setWebCharacter, stopCharacterDemo, voiceOscillator, webCharacter } from './web-voice.ts';
