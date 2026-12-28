/**
 * Learn: the science, the method and its limits, in plain words. Owner rule (2026-11-28): the
 * immersive surfaces (sessions, feedback, sound, kid view, results, sleep, settings) carry no
 * hedges or evidence labels; everything of that kind lives here and is shown only in the Learn
 * section (`ui/learn/Learn.tsx`) and in the Sleep screen's info section. Live files (Session*,
 * Live*, Kid*, viz/, audio/, ui/session/) must not import this file; a test checks that.
 *
 * Safety essentials (photosensitivity, driving) are repeated here so Learn is complete; the
 * screens that already show them keep them, phrased plainly, from copy.ts.
 */
import { GENERAL_SAFETY, PHOTOSENSITIVITY } from '../copy';

export const LEARN_INTRO = 'How Cohereah reads you, where its readings come from, and where they stop.';

export const LEARN_WELLNESS_INFO =
  'Cohereah is for wellness and self-exploration. It is not a medical device, and it does not replace care from a professional. If something worries you about your health, talk with a professional.';

export const LEARN_WHAT_IT_DOES_NOT_CLAIM_INFO: string[] = [
  'Cohereah is for wellness and self-exploration. It is not a medical device, and nothing it shows is medical advice.',
  'Four dry sensors cannot read specific emotions or thoughts. Anything the app calls your signature is built from your own marked blocks and tested before it is called reliable.',
  'When a value cannot be measured the app says so. It never shows a made-up or old number in its place.',
];

export const LEARN_STORE_DESCRIPTION_INFO =
  'A brainwave and heart biofeedback app for Muse headbands and the Polar H10 chest strap. See your own rhythms as a slowly moving picture and a gentle sound. Wellness and self-exploration, not a medical device. Everything stays on your device.';

export const LEARN_GOLDEN_RATIO_INFO = {
  research:
    "What the published research tested: ratios of 2 to 1 (octave) and 3 to 1 between rhythms such as theta and alpha. The golden ratio has not been tested in that research. Looking for golden ratio alignment is this app's own hypothesis, a frontier idea that you can explore with the chance level beside it.",
  winter: 'One reading, associated with Dan Winter, takes a high golden ratio alignment to indicate coherent, well-organised rhythmic activity.',
  mainstream:
    'The mainstream reading is that golden-ratio spacing is the most "irrational" spacing, and rhythms with such spacing are the least likely to lock onto one another, which keeps them from synchronizing.',
  stance: 'The app measures the alignment and takes no side between these readings.',
  sharedReference:
    'All sensors share one reference electrode, which inflates measured locking between them, and locking at zero delay cannot be told apart from that shared reference. Read a left-right match as a rough guide, not as proof of two sides working together.',
};

export const LEARN_MIND_INFO: string[] = [
  'Calm, neutral and active come from the band powers above the background on the ear sensors: alpha going up, with beta and muscle tension going down, reads as calmer. It is a reading of these measures, not of thoughts.',
  'The weights, thresholds and smoothing are first choices to be tuned on real sessions. Muse does not publish its own formula, and how well alpha minus beta tracks what people call calm on four electrodes is an open question.',
  "Frontier: comparing each session's calibration with your Discovery baseline over many days may show how your resting state moves with sleep, time of day and practice. It is a reading, not a diagnosis.",
];

export const LEARN_HEADSET_INFO: string[] = [
  'Stillness comes from the movement sensor: how much the head moves each second, compared with your calibration minute.',
  'Breathing is read two ways: from the slight rise and fall of the head while you are still, and from the rhythm of the heart. When both agree they are combined. Breath harmony is how closely that measured breathing follows the guide, using bands of under 50%, 50 to 90% and 90% and up.',
  'Head position is read from gravity while you are still. Which way the sensor faces on each Muse model has not yet been checked on real headsets.',
  "The headset's pulse sensor is easily disturbed by movement; while the head moves, heart readings pause rather than guess.",
  'Focus (Muse S Athena) uses near-infrared light to follow oxygenated blood behind the forehead, relative to your calibration minute. The values are relative and compare within one session only.',
  'Blood oxygen comes from the ratio of red and infrared light pulses. It uses a textbook formula that has not been calibrated against a reference oximeter for this sensor, so it is an uncalibrated estimate, not a medical reading.',
  'Respiratory sinus arrhythmia, tremor and the pulse-leak check are exploratory measures with no validation against physiology yet.',
  'The brainwave readings have been checked against public Muse recordings. The body, breath and light readings have not, so their thresholds are first choices.',
];

export const LEARN_SOUND_INFO: string[] = [
  'Every sound follows something measured. The one exception is the breath guide: it is a guide, not a measurement, and it is the only sound that does not come from your signals.',
  'The app reports what the brain and heart are doing and does not drive them. The one exception is Reinforce in the sound mixer, off unless you turn it on: a soft beat at your own measured rhythm that joins a state you already hold, and rests every minute so scores come only from quiet stretches. Leave it off if you have epilepsy or a history of seizures.',
  'Small speakers cannot play the low tones or the heartbeat. Wired headphones are best.',
];

export const LEARN_SAFETY_INFO: string[] = [...PHOTOSENSITIVITY, ...GENERAL_SAFETY];
