/**
 * Plain-language text shown in the app. No medical claims (CLAUDE.md rule 7): the app measures
 * and reports; interpretations are offered as readings, not facts.
 */
import { STRATEGIES, type SafetyFlag } from '../training';

export const WHAT_IT_MEASURES = [
  'Brain rhythms from the four sensors of a Muse headband: how strong each rhythm is above the normal background, and which rhythms are present as confirmed peaks, with their frequency and its uncertainty.',
  'How the frequencies of those peaks relate to one another: golden ratio alignment and octave alignment, always shown beside the chance level, which is what you would expect from peaks placed at random using the same procedure.',
  'With a chest strap: heart rate, beat-to-beat variability (RMSSD), the rhythm of your heart and an estimate of your breathing.',
];

export const WHAT_IT_DOES_NOT_CLAIM = [
  'Hurricane Brain is for wellness and self-exploration. It is not a medical device, and nothing it shows is medical advice.',
  'Four dry sensors cannot read specific emotions or thoughts. Anything the app calls your signature is built from your own marked blocks and tested before it is called reliable.',
  'When a value cannot be measured the app says "not measured" and why. It never shows a made-up or old number in its place.',
];

export const GOLDEN_RATIO_TEXT = {
  measurement:
    'Golden ratio alignment is a measurement. It asks how closely the frequency ratios between your confirmed rhythm peaks sit near 1.618. The app always shows it beside octave alignment (ratios near 2) and the chance level, so you can see whether a reading is more than the app would find in random peaks.',
  winter:
    'One reading, associated with Dan Winter, takes a high golden ratio alignment to indicate coherent, well-organised rhythmic activity.',
  mainstream:
    'The mainstream reading is that golden-ratio spacing is the most "irrational" spacing, and rhythms with such spacing are the least likely to lock onto one another, which keeps them from synchronizing.',
  research:
    'What the published research tested: ratios of 2 to 1 (octave) and 3 to 1 between rhythms such as theta and alpha. The golden ratio has not been tested in that research. Looking for golden ratio alignment is this app\'s own hypothesis, a frontier idea that you can explore with the chance level beside it.',
  stance: 'The app measures the alignment and takes no side between these readings.',
};

export const HEADPHONES = [
  'Wired headphones are recommended. Bluetooth headphones add 100 to 300 milliseconds of delay, which is noticeable when the tone follows your brain rhythm.',
  'Small speakers (phone and laptop speakers) cannot play the low tones. Slow rhythms become tones around 32 to 128 Hz, and the heartbeat sound is about 58 Hz. You will hear less, but nothing is wrong.',
  'Keep the volume comfortable. The app limits how loud it can get, and you can lower it further in Settings.',
];

/** The one privacy sentence, used in onboarding, Settings and About. */
export const PRIVACY_SENTENCE =
  'Your data stays on this device unless you export it or turn on live stream out, which sends it only to the address you enter.';

export const PRIVACY = [
  PRIVACY_SENTENCE,
  'Recordings, sessions, your people, signatures and anchors are stored in this browser. You can export or delete everything in Settings.',
  'The app works offline after its first load.',
];

export const SAFETY_QUESTIONS: { flag: SafetyFlag; text: string }[] = [
  { flag: 'epilepsy', text: 'I have epilepsy or a history of seizures.' },
  { flag: 'psychosis_bipolar', text: 'I have a history of psychosis or a bipolar condition.' },
  { flag: 'trauma_dissociation', text: 'Deep relaxation or imagery has sometimes brought up distressing memories or a sense of detachment.' },
  { flag: 'breathing_condition', text: 'I have a breathing condition.' },
  { flag: 'heart_condition', text: 'I have a heart condition.' },
  { flag: 'pregnancy', text: 'I am pregnant.' },
];

/** Distinct cautions from the technique library, shown in onboarding. */
export function techniqueCautions(): string[] {
  const seen = new Set<string>();
  for (const s of STRATEGIES) for (const c of s.cautions) seen.add(c);
  return [...seen];
}

export const GENERAL_SAFETY = [
  'Stop at any time: open your eyes, feel your feet on the floor and take a long, slow breath out. The sound fades out gently.',
  'Never use the app while driving or operating machinery.',
  'If you have epilepsy or a seizure history, or a history of psychosis or bipolar condition, talk with your doctor first. The picture does not flash, but this advice stands.',
  'Breathe gently. If you feel light-headed, go back to natural breathing. The app never asks you to hold your breath or breathe fast.',
];

export const FIT_STEPS = [
  { title: 'Clean skin, hair out of the way', text: 'Wipe your forehead and the skin behind your ears. Move hair out from under the sensors.' },
  { title: 'Forehead sensors sit high', text: 'The two front sensors rest on the forehead about a finger-width above the eyebrows, centred on each eye.' },
  { title: 'Ear sensors sit behind the ears', text: 'The two rear sensors rest on the bone just behind and above each ear. Tuck hair behind the ear first.' },
  { title: 'Snug, not tight', text: 'The band should feel secure when you nod your head, without pressing hard. Glasses arms can lift the ear sensors; slide them under the band.' },
  { title: 'Wait for the dots', text: 'Each sensor should show good contact. Hold still and relax your jaw for a few seconds while the signal settles.' },
];

export const BLUETOOTH_UNAVAILABLE =
  'This browser cannot connect to Bluetooth devices. Connecting works in Chrome or Edge on Windows, Mac, Linux and Android. It does not work in Safari or Firefox, or in any browser on an iPhone or iPad. You can still replay recorded sessions and look at your history here.';

export const WIRED_NOTE = 'A Muse must not be paired in your system settings or connected to another app. Close the Muse phone app, then choose the headset in the list.';

export const WELLNESS =
  'Hurricane Brain is for wellness and self-exploration. It is not a medical device, and it does not replace care from a professional. If something worries you about your health, talk with a professional.';

export const STORE_DESCRIPTION =
  'A brainwave and heart biofeedback app for Muse headbands and the Polar H10 chest strap. See your own rhythms as a slowly moving picture and a gentle sound. Wellness and self-exploration, not a medical device. Everything stays on your device.';

export const PHOTOSENSITIVITY = [
  'The picture on screen does not flash. It moves slowly, and nothing on it changes faster than a few times a second.',
  'If you are sensitive to light, motion or patterns, you can turn on reduced motion, or run sessions with the screen dark and sound only. Both are in Settings and can be changed at any time.',
  'If anything on the screen is uncomfortable, close your eyes or look away. Sessions work with eyes closed.',
];

export const AGE_GROUPS: { value: 'child' | 'teen' | 'adult'; label: string; text: string }[] = [
  { value: 'child', label: 'Child', text: 'Shorter, simpler sessions with a grown-up helping, a simple live view, and a rhythm check first that tunes the bands to the child.' },
  { value: 'teen', label: 'Teen', text: 'Younger person, using the app on their own or with help.' },
  { value: 'adult', label: 'Adult', text: 'Fully grown.' },
];

export const CHILD_HELPER_NOTE =
  'Children can use this with a grown-up helping. The grown-up fits the band, starts the session and stays nearby. Short sessions are fine. Stop whenever the child wants to.';

/** Plain fixes for each way a sensor can fail (keys are the engine's reasons) and each artifact kind. */
export const FIX_BY_REASON: Record<string, string> = {
  bad_contact: 'The sensor is not touching the skin. Move hair out from under it and press the band gently into place.',
  insufficient_clean: 'Not enough clean signal. Sit still, relax the jaw and forehead, and give it a few seconds.',
  artifact: 'Movement or muscle tension is getting in. Sit still, relax the jaw and forehead.',
  no_data: 'Nothing is arriving from this sensor yet. Wait a moment, or check the headset is on and awake.',
  warming_up: 'Still settling. Hold still for a few seconds.',
  gap: 'Some data was lost on the way. Move closer to the device and away from other Bluetooth things.',
};

export const FIX_BY_ARTIFACT: Record<string, string> = {
  blink: 'Blinks show up on the forehead sensors. Blink gently and keep your eyes relaxed or closed.',
  eye_movement: 'Eye movement shows up on the forehead sensors. Rest your gaze, or close your eyes.',
  muscle: 'Muscle tension. Unclench the jaw, soften the forehead, drop the shoulders.',
  motion: 'The head is moving. Sit still and let the head rest.',
  pop: 'A sensor shifted or lost contact for a moment. Press the band gently into place.',
  gap: 'Some data was lost. Move closer to the device.',
};

/** Where to look for each channel, in plain words. */
export const CHANNEL_HELP: Record<string, { where: string; tip: string }> = {
  TP9: { where: 'behind the left ear', tip: 'Tuck hair behind the ear and make sure the sensor rests on skin, just behind and above the ear. Glasses arms can lift it.' },
  TP10: { where: 'behind the right ear', tip: 'Tuck hair behind the ear and make sure the sensor rests on skin, just behind and above the ear. Glasses arms can lift it.' },
  AF7: { where: 'left of the forehead', tip: 'Move hair and fringe away. If the skin is dry, a slightly damp fingertip wiped across it helps. Raise the band a little if it sits on the eyebrow.' },
  AF8: { where: 'right of the forehead', tip: 'Move hair and fringe away. If the skin is dry, a slightly damp fingertip wiped across it helps. Raise the band a little if it sits on the eyebrow.' },
};

export const GENERAL_FIT_TIPS = [
  'Wipe the forehead and the skin behind the ears. Moisten dry skin very slightly with a damp fingertip.',
  'Move hair out from under every sensor, especially behind the ears.',
  'Snug, not tight. If the band slides when you nod, tighten the fit a little. If it leaves a mark, loosen it.',
  'Relax the jaw and forehead, and sit still while the signal settles.',
];

export const SMALL_HEAD_TIPS = [
  'A smaller head: wear the band a little lower at the back so the ear sensors sit on the bone behind the ears, and fold the band arms in so it feels snug without pressure.',
  'A thin headband or a hair tie around the back of the band can take up slack. Do not squeeze: it should feel like a comfortable hat.',
  'If the two ear sensors cannot all reach the skin, that is fine: the app tells you which sensors are good, and shows only what it can measure.',
  'Let the child get settled first. Quiet, sitting or lying down, a few slow breaths. Movement is the biggest source of noise.',
];

/** Plain words for the live screen, and the glossary that keeps the precise terms. */
export const LIVE_WORDS = {
  golden: 'Golden ratio',
  octave: 'Octave',
  both: 'Both at once',
  chance: 'Chance',
  chanceA: 'random peaks',
  chanceB: 'your own usual pattern',
  holding: 'Holding',
  fading: 'Fading',
  notHolding: 'Not holding',
} as const;

export const GLOSSARY: { term: string; text: string }[] = [
  { term: 'Alignment (closeness)', text: 'How near the spacing between your rhythm peaks is to the target ratio, from 0 to 1. Golden ratio is 1.618 and octave is 2.' },
  { term: 'Chance level', text: 'What the same measure gives for peaks placed by chance, scored by the same procedure. Two kinds are shown: random peaks (A) and your own rhythms shifted in time (B, available after about 2 to 3 minutes).' },
  { term: 'Beyond chance (excess)', text: 'Zero unless fewer than 5 in 100 chance draws do as well as your reading. Above that it grows from 0 towards 1. It is not a probability.' },
  { term: 'Random peaks did this well', text: 'The fraction of chance draws that scored at least as well as your reading, written as "3 in 100". Small means your reading beat most of the chance draws.' },
  { term: 'Cascade', text: 'A chain of rhythm peaks, each about 1.618 times (golden) or 2 times (octave) the one below it. A "chain of 3 peaks" has two steps.' },
  { term: 'Fading', text: 'The app keeps a state for a few seconds after the reading drops, so it does not flicker on and off. While the reading is already below the level that ends the state, the badge says Fading, and the picture and the sound have already eased.' },
  { term: 'Holding', text: 'The reading has cleared the evidence bar for long enough to count as a state. It leaves the state only when it falls clearly below that bar, so it does not flicker.' },
  { term: 'Not measured', text: 'The app could not measure it right now, and says why. It never shows zero or an old number in its place.' },
  { term: 'Possible harmonic, not counted', text: 'A peak whose frequency is a whole-number multiple of a lower peak. It may be an echo of that peak, so it is not counted toward octave alignment unless you change that in Settings.' },
];

/** What the live screen says in the simple view, from the engine states only. */
export const CHILD_LINES = {
  nodata: 'Nothing is being measured right now.',
  nosignal: 'The headband is not getting a clear signal yet. Press it gently to your skin.',
  both: 'Both of your rhythm patterns are lining up right now.',
  phi: 'Your rhythm peaks are lining up in a golden ratio pattern.',
  octave: 'Your rhythm peaks are lining up in an octave pattern.',
  fading: 'It was lining up a moment ago and is easing off now.',
  quiet: 'That is normal. Keep breathing slowly and keep going.',
} as const;

// ---- Mind index, calibration minute, sturdier fit check, results (headset features B and E) ----

/** Plain names of the calibration measures. */
export const CAL_MEASURE_WORDS: Record<string, string> = {
  mind: 'mind index level',
  alpha: 'alpha rhythm',
  theta: 'theta rhythm',
  beta: 'beta activity',
  emg: 'muscle tension',
  hr: 'heart rate',
  breath: 'breathing rate',
  movement: 'movement',
};

export const MIND_ZONE_WORDS: Record<'calm' | 'neutral' | 'active', string> = { calm: 'Calm', neutral: 'Neutral', active: 'Active' };

export const CALIBRATION_COPY = {
  title: 'Calibrating',
  running: (leftS: number) => `Let your mind wander for ${leftS} more seconds. This sets today's own reference.`,
  extended: 'The signal was unsettled, so the calibration is running a little longer.',
  doneToday: "Calibration done. Calm and active are measured against today's reference.",
  doneProfile: "Today's calibration did not get enough clean signal, so your stored Discovery reference is used instead.",
  doneNone: 'There was not enough clean signal to set a reference, and there is no stored one yet, so calm and active are not measured in this session.',
  off: 'No calibration for this kind of session. Calm and active use your stored Discovery reference when there is one.',
  same: 'Today looks like your usual level.',
  differs: (measure: string, direction: 'higher' | 'lower') =>
    `Your ${measure} is ${direction} than your usual level from Discovery today. That is fine: today's level is used as the reference, so the session adapts to how you are now.`,
  frontier:
    "Frontier: comparing each session's calibration with your Discovery baseline over many days may show how your resting state moves with sleep, time of day and practice. It is a reading, not a diagnosis.",
};

export const MIND_COPY = {
  heading: 'Mind',
  what: 'Calm, neutral and active are measured against your own calibration: alpha above background going up, and beta and muscle going down, reads as calmer. It is a reading of these measures, not of thoughts.',
  notMeasured: 'Not measured right now',
  recoveries: 'Recoveries (active back to calm)',
  rewards: 'Rewards for sustained calm',
};

export const FIT_COPY = {
  tense: (db: string, limit: number) => `Muscle tension is high (${db}, the limit is ${limit} dB). Unclench the jaw, soften the forehead.`,
  muscleNotMeasured: 'muscle not measured',
  pulseTitle: 'Pulse sensor',
  pulseNone: 'The pulse sensor quality is not reported yet.',
  pulseGood: 'The pulse is readable.',
  pulsePoor: 'The pulse is hard to read. Keep the head still, and make sure the forehead sensor sits flat on the skin.',
  required: 'The fit check is required before sessions (Settings). Start becomes available once the signal is good.',
  contactLost: (names: string[]) =>
    `${names.join(' and ')} ${names.length > 1 ? 'have' : 'has'} lost contact for a while. When you are ready, press the band gently into place. Calm and active pause until the signal returns.`,
  batteryLow: (pct: number) => `The headset battery is at ${pct}%. A long session may not finish; consider charging first.`,
  batteryCritical: (pct: number) => `The headset battery is at ${pct}%. It may switch off soon.`,
  childSuggests: 'Suggested for children: a good fit matters even more with smaller heads and more movement.',
};

export const RESULTS_COPY = {
  title: 'Results',
  refreshedQ: 'How refreshed do you feel?',
  refreshedLo: 'stressed',
  refreshedMid: 'neutral',
  refreshedHi: 'calm',
  notMeasured: 'not measured in this session',
  stillWhat: 'Still: from the headset movement sensor.',
  harmonyWhat: 'Breath harmony: how closely your measured breathing followed the guide. Low under 50%, medium 50 to 90%, high 90% and up.',
  heartWhat: 'Heart rate from the headset pulse sensor (or a chest strap), per second.',
  focus: 'Focus',
  focusWhat: 'Focus: oxygen rising behind the forehead, read by light. 50 is your calibration level, 100 is a strong lift.',
  oxygen: 'Blood oxygen',
};

// ---- Session modes and the live headset readouts ----

export const SESSION_MODE_COPY: Record<'mind' | 'heart' | 'body' | 'breath' | 'focus' | 'timer', { title: string; line: string }> = {
  mind: { title: 'Mind', line: 'The soundscape swells with an active mind and softens as you settle. Birds come when calm holds.' },
  heart: { title: 'Heart', line: 'Your pulse becomes night crickets. The soundscape slows and darkens as your heart eases below today’s level.' },
  body: { title: 'Body', line: 'Water drops gather with movement and thin to silence as you become still.' },
  breath: { title: 'Breath', line: 'Breathe with the guide. A warm chord blooms as your breath settles into its rhythm.' },
  focus: { title: 'Focus', line: 'Light reads the oxygen rising behind your forehead. The soundscape fills out as focus builds.' },
  timer: { title: 'Timer', line: 'Silence. Everything is tracked, nothing plays.' },
};

export const SESSIONS_COPY = {
  title: 'Sessions',
  sub: 'Choose a mode, choose a length, tap once. Then close your eyes.',
  length: 'Length',
  custom: 'Custom',
  customMinutes: 'Minutes',
  pattern: 'Breath pattern',
  start: (name: string) => `Begin ${name}`,
  connectFirst: 'Connect the headset on Home to begin.',
  focusNeedsAthena: 'Focus opens with a Muse S Athena.',
  heartNeedsPulse: 'Heart opens with a headset that has a pulse sensor.',
  more: 'More ways in',
  free: 'Free session',
  freeLine: 'Every rhythm, open ended.',
  programs: 'Programs',
  programsLine: 'Guided journeys, block by block.',
  sleep: 'Sleep',
  sleepLine: 'Overnight, with smart fade and a gentle wake-up.',
};

export const BREATH_PATTERN_LABEL: Record<'box' | 'balanced' | '478' | 'resonance' | 'custom' | 'rate', string> = {
  box: 'Box 4-4-4-4',
  balanced: 'Balanced 4-4',
  '478': '4-7-8',
  resonance: 'Resonance 5-5',
  custom: 'Your own',
  rate: 'Even',
};

export const HEADSET_LIVE = {
  mind: 'Mind',
  stillness: 'Stillness',
  heart: 'Heart',
  pulseWeak: 'pulse faint',
  breath: 'Breath',
  harmony: 'Harmony',
  position: 'Head',
  focus: 'Focus',
  oxygen: 'Oxygen',
  still: 'still',
  moving: 'moving',
};

export const HARMONY_WORDS: Record<'low' | 'medium' | 'high', string> = { low: 'low', medium: 'medium', high: 'high' };
export const POSITION_WORDS: Record<'upright' | 'back' | 'left' | 'right' | 'front', string> = { upright: 'upright', back: 'on back', left: 'left side', right: 'right side', front: 'front' };
