/**
 * The band trainers: delta, low beta, beta and gamma, beside the existing alpha and theta
 * programs, so every classic band has its own practice with sound and visual feedback.
 *
 * Each one rewards only what is measured, behind a gate that removes what most often imitates the
 * band at these sensors:
 *  delta      2 to 4 Hz at the ear sensors, lying down, head still, no blink or eye movement
 *  low beta   IAF+3 to IAF+6 Hz (13 to 16 Hz with no IAF), head still, muscle within 3 dB
 *  beta       15 to 20 Hz, head still, muscle within 2 dB, a silent visual task
 *  gamma      a confirmed 30 to 45 Hz peak, head still, muscle within 3 dB (held out: experimental)
 *  (delta is held out too until a recording with slow eye rolls shows it does not respond)
 * The evidence notes live in each program's `evidence` (shown only in Learn).
 */

import type { Program, VariableSpec } from '../program';
import { b, COMMON_SOUND, COMMON_VISUAL, F, program, SAFETY, sound, standardSession, standardVariables, v, visual } from './common';

/** Field paths for the band trainers. */
export const BAND_FIELDS = {
  /** IAF+3 to IAF+6 Hz, the person's own low beta; 13 to 16 Hz while no IAF is set. */
  lowBeta: 'spectra[temporal].iaf_range(3,6,13,16).above_bg_db',
  /** 15 to 20 Hz: upper enough to clear alpha's shoulder, low enough to stay under most muscle. */
  beta: 'spectra[temporal].range(15,20).above_bg_db',
  /** 2 to 4 Hz: true delta, clear of the slow drift and eye-movement range below 2 Hz. */
  delta: 'spectra[temporal].range(2,4).above_bg_db',
  /** The height of a confirmed gamma peak (30 to 45 Hz) while the muscle gate is quiet; null with no confirmed peak. Broadband 30 to 45 Hz power is absorbed by the background fit, so only a real peak can count. */
  gamma: 'track[gamma].height_db',
} as const;

const strictMuscle = (def: number, min = 2, max = 8): VariableSpec => ({ ...v.muscleGate(def), min, max, step: min < 1 ? 0.5 : 1 });
const bandSound = (field: string, what: string) => [...COMMON_SOUND, sound('alpha_texture', field, what)];
const bandVisual = (field: string) => [...COMMON_VISUAL, visual('slow_swell', field, 'The eye of the storm swells with the band.')];

export const DELTA_DEEP_REST: Program = program({
  id: 'delta_deep_rest',
  version: 1,
  name: 'Delta Deep Rest',
  family: 'sleep_onset',
  state: 'delta',
  summary: 'Lie still and sink toward sleep. The sound deepens with your slowest waves.',
  description: 'The sound deepens as your 2 to 4 Hz delta waves rise. Lie heavy and still, let the eyes rest, and sink beneath thought into the slowest rhythm your brain makes.',
  evidence: { grade: 'C', summary: 'Delta rises with deep relaxation and drowsiness, and dominates deep sleep. Waking delta at these sensors is easily imitated by eye and head movement, so this program gates on stillness and eye artifacts.', sources: ['Knyazev 2012', 'Research brief R2.2'] },
  experimental: true,
  requires: { eeg: true, heart: 'optional', signature: false, anchor: false, recommendedHeadsets: ['museS'] },
  targets: [{ id: 'delta', label: 'Delta', source: 'field', field: BAND_FIELDS.delta, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.35 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } }],
  combine: 'all',
  rewardTauS: { var: 'reward_tau_s' },
  gating: { channels: ['TP9', 'TP10'], channelRule: 'any', minCleanFraction: { var: 'min_clean' }, fastArtifact: true, maxEmgRiseDb: { var: 'muscle_gate_db' }, heart: false, stillness: true, eyeArtifact: true },
  blocks: standardSession({
    eyes: 'closed',
    baselineText: 'Lie down or recline, eyes closed, head resting. Be still and let today\'s reference settle.',
    train: b.train({ eyes: 'closed', strategy: 'profile_best', title: 'Sink', text: 'Eyes closed, head heavy on the pillow. Let the eyes rest still behind the lids. Sink a little further with each breath out, and let the sound grow deeper.', cues: [{ atS: 60, text: 'Heavy and still.', sparse: true }, { atS: 160, text: 'Let the eyes rest, like stones under water.' }] }),
  }),
  bindings: {
    sound: bandSound(BAND_FIELDS.delta, 'A deep, slow drone that grows with delta.'),
    visual: bandVisual(BAND_FIELDS.delta),
    display: [BAND_FIELDS.delta, F.thetaT, F.emg],
  },
  observe: [F.alphaT, F.thetaT, BAND_FIELDS.delta, F.emg],
  variables: standardVariables({ tau: 3, tauMax: 8, posture: 'lying', train: 300, trainMax: 600 }),
  ladder: true,
  strategies: { recommended: ['heavy_warm', 'body_scan', 'descent_count', 'breath_long_exhale', 'visual_drift'], usesProfile: true },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general],
});

export const LOW_BETA_FOCUS: Program = program({
  id: 'low_beta_focus',
  version: 1,
  name: 'Calm Focus',
  family: 'beta',
  state: 'low_beta',
  summary: 'Eyes open, body still, mind alert. Raise the rhythm of quiet readiness, just above your own alpha.',
  description: 'The sound brightens as your low beta rises, the band 3 to 6 Hz above your own alpha. This is the calm, poised alertness of a cat watching a mouse hole: body still, mind ready.',
  evidence: { grade: 'B-C', summary: 'Training 12 to 15 Hz (the SMR range) is among the best-studied neurofeedback protocols, usually recorded over the motor strip at the top of the head. This headset reads the same frequencies at the ears instead.', sources: ['Sterman 2000', 'Gruzelier 2014'] },
  experimental: false,
  requires: { eeg: true, heart: 'optional', signature: false, anchor: false },
  unlock: { afterProgram: 'stillness_soft_landing', level: 1 },
  targets: [{ id: 'low_beta', label: 'Low beta, alpha + 3 to + 6 Hz (13 to 16 Hz with no alpha set)', source: 'field', field: BAND_FIELDS.lowBeta, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.3 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } }],
  combine: 'all',
  rewardTauS: { var: 'reward_tau_s' },
  gating: { channels: ['TP9', 'TP10'], channelRule: 'any', minCleanFraction: { var: 'min_clean' }, fastArtifact: true, maxEmgRiseDb: { var: 'muscle_gate_db' }, heart: false, stillness: true },
  blocks: standardSession({
    eyes: 'open',
    train: b.train({ eyes: 'open', strategy: 'soft_gaze', title: 'Poised', text: 'Eyes open, resting on one point. Body completely still, mind quietly ready, as if waiting for a sound you know is coming.', cues: [{ atS: 40, text: 'Still and ready.', sparse: true }, { atS: 120, text: 'Soft face, alert mind.' }] }),
  }),
  bindings: {
    sound: bandSound(BAND_FIELDS.lowBeta, 'A clear upper tone that brightens with 12 to 15 Hz.'),
    visual: bandVisual(BAND_FIELDS.lowBeta),
    display: [BAND_FIELDS.lowBeta, F.emg],
  },
  observe: [F.alphaT, F.betaT, BAND_FIELDS.lowBeta, F.emg],
  variables: [...standardVariables({ tau: 1, posture: 'upright' }).filter((x) => x.id !== 'muscle_gate_db'), strictMuscle(3, 2, 8)],
  ladder: true,
  strategies: { recommended: ['soft_gaze', 'brow_point', 'listen_sound', 'posture_settle', 'none'], usesProfile: true },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general],
});

export const BETA_FOCUS: Program = program({
  id: 'beta_focus',
  version: 1,
  name: 'Bright Focus',
  family: 'beta',
  state: 'beta',
  summary: 'Eyes open, engaged and clear. Lift 15 to 20 Hz beta while the face and jaw stay soft.',
  description: 'The sound brightens as your beta rises. Hold one quiet visual task, counting the corners of a shape in silence, with a soft face and a bright, clear mind.',
  evidence: { grade: 'C', summary: 'Beta rises with alertness and mental effort. At these sensors it is easily contaminated by muscle tension, so a strict muscle gate applies.', sources: ['Research brief R2.2', 'Engel and Fries 2010'] },
  experimental: false,
  requires: { eeg: true, heart: 'optional', signature: false, anchor: false },
  unlock: { afterProgram: 'stillness_soft_landing', level: 1 },
  targets: [{ id: 'beta', label: 'Beta', source: 'field', field: BAND_FIELDS.beta, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.3 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } }],
  combine: 'all',
  rewardTauS: { var: 'reward_tau_s' },
  gating: { channels: ['TP9', 'TP10'], channelRule: 'any', minCleanFraction: { var: 'min_clean' }, fastArtifact: true, maxEmgRiseDb: { var: 'muscle_gate_db' }, heart: false, stillness: true },
  blocks: standardSession({
    eyes: 'open',
    train: b.train({ eyes: 'open', strategy: 'breath_count', title: 'Bright', text: 'Eyes open. Pick a shape in the room and count its corners in silence, again and again, with no lip movement at all. Keep the brow smooth and the jaw loose.', cues: [{ atS: 40, text: 'Clear and soft.', sparse: true }, { atS: 120, text: 'If you lose count, pick a new shape and begin again.' }] }),
  }),
  bindings: {
    sound: bandSound(BAND_FIELDS.beta, 'A bright shimmer that rises with beta.'),
    visual: bandVisual(BAND_FIELDS.beta),
    display: [BAND_FIELDS.beta, F.emg],
  },
  observe: [F.alphaT, F.betaT, BAND_FIELDS.lowBeta, F.emg],
  variables: [...standardVariables({ tau: 1, posture: 'upright' }).filter((x) => x.id !== 'muscle_gate_db'), strictMuscle(2, 1, 6)],
  ladder: true,
  strategies: { recommended: ['breath_count', 'brow_point', 'face_soften', 'posture_settle', 'none'], usesProfile: true },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general],
});

export const GAMMA_CLARITY: Program = program({
  id: 'gamma_clarity',
  version: 1,
  name: 'Gamma Clarity',
  family: 'gamma',
  state: 'gamma',
  summary: 'Eyes closed, open-hearted awareness. Let fast gamma rise while the whole face rests.',
  description: 'The sound shimmers while a clear 30 to 45 Hz gamma rhythm stands up out of the background. Gamma blooms in open, warm, boundless awareness, the signature of the deepest meditators. Let the face go completely soft and the awareness go wide.',
  evidence: { grade: 'C-D', summary: 'Long-term meditators show raised gamma during open, compassionate awareness. At ear and forehead sensors gamma is dominated by muscle, so only gamma with muscle held at baseline is rewarded.', sources: ['Lutz et al. 2004', 'Whitham et al. 2007'] },
  experimental: true,
  requires: { eeg: true, heart: 'optional', signature: false, anchor: false },
  unlock: { afterProgram: 'stillness_soft_landing', level: 2 },
  targets: [{ id: 'gamma', label: 'Gamma', source: 'field', field: BAND_FIELDS.gamma, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.3 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } }],
  combine: 'all',
  rewardTauS: { var: 'reward_tau_s' },
  gating: { channels: ['TP9', 'TP10'], channelRule: 'any', minCleanFraction: { var: 'min_clean' }, fastArtifact: true, maxEmgRiseDb: { var: 'muscle_gate_db' }, heart: false, stillness: true },
  blocks: standardSession({
    eyes: 'closed',
    train: b.train({ eyes: 'closed', strategy: 'loving_kindness', title: 'Radiate', text: 'Eyes closed, face completely soft, jaw hanging. Let a warm, wide awareness fill the room, without effort, as if the whole space were gently lit.', cues: [{ atS: 50, text: 'Wide and warm.', sparse: true }, { atS: 140, text: 'Let the jaw hang. Let the light spread.' }] }),
  }),
  bindings: {
    sound: bandSound(BAND_FIELDS.gamma, 'A fine, high shimmer that rises with gamma.'),
    visual: bandVisual(BAND_FIELDS.gamma),
    display: [BAND_FIELDS.gamma, F.emg],
  },
  observe: [F.alphaT, F.betaT, BAND_FIELDS.gamma, F.emg],
  variables: [...standardVariables({ tau: 2, posture: 'upright' }).filter((x) => x.id !== 'muscle_gate_db'), strictMuscle(3, 2, 6)],
  ladder: true,
  strategies: { recommended: ['loving_kindness', 'open_awareness', 'face_soften', 'appreciation_heart', 'awe_recall'], usesProfile: true },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general],
});

export const BAND_PROGRAMS: Program[] = [DELTA_DEEP_REST, LOW_BETA_FOCUS, BETA_FOCUS, GAMMA_CLARITY];
/**
 * The band trainers offered now. Delta and gamma are held out until real recordings prove them
 * (signal architect, 2 Dec 2026): 2 to 4 Hz responds to slow eye rolls and the bend of the
 * background fit, and gamma needs a confirmed peak, which ear sensors rarely show.
 */
export const OFFERED_BAND_PROGRAMS: Program[] = [LOW_BETA_FOCUS, BETA_FOCUS];
