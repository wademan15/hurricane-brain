/**
 * The band trainers: delta, low beta (12 to 15 Hz), beta and gamma, beside the existing alpha and
 * theta programs, so every classic band has its own practice with sound and visual feedback.
 *
 * Each one rewards only what is measured, behind a gate that removes what most often imitates the
 * band at these sensors:
 *  delta      head still (movement sensors), no blink or eye movement, low muscle, ear sensors
 *  low beta   12 to 15 Hz above the fitted background at the ear sensors, low muscle, no artifact
 *  beta       the beta band at the ear sensors, low muscle, no artifact
 *  gamma      30 to 45 Hz at the ear sensors with the strictest muscle gate (3 dB): gamma only
 *             counts while broadband muscle stays near your own baseline
 * The evidence notes live in each program's `evidence` (shown only in Learn).
 */

import type { Program, VariableSpec } from '../program';
import { b, COMMON_SOUND, COMMON_VISUAL, F, program, SAFETY, sound, standardSession, standardVariables, v, visual } from './common';

/** Field paths for the band trainers. */
export const BAND_FIELDS = {
  delta: F.deltaT,
  lowBeta: 'spectra[temporal].range(12,15).above_bg_db',
  beta: F.betaT,
  gamma: 'spectra[temporal].bands.gamma.above_bg_db',
} as const;

const strictMuscle = (def: number): VariableSpec => ({ ...v.muscleGate(def), min: 2, max: 8 });
const bandSound = (field: string, what: string) => [...COMMON_SOUND, sound('alpha_texture', field, what)];
const bandVisual = (field: string) => [...COMMON_VISUAL, visual('slow_swell', field, 'The eye of the storm swells with the band.')];

export const DELTA_DEEP_REST: Program = program({
  id: 'delta_deep_rest',
  version: 1,
  name: 'Delta Deep Rest',
  family: 'delta',
  state: 'delta',
  summary: 'Lie still, eyes closed, and sink into the slowest waves, the doorway to deep rest.',
  description: 'The sound deepens as your slow delta waves rise. Lie heavy and still, let the eyes rest, and sink beneath thought into the slowest rhythm your brain makes.',
  evidence: { grade: 'C', summary: 'Delta rises with deep relaxation and drowsiness, and dominates deep sleep. Waking delta at these sensors is easily imitated by eye and head movement, so this program gates on stillness and eye artifacts.', sources: ['Knyazev 2012', 'Research brief R2.2'] },
  experimental: false,
  requires: { eeg: true, heart: 'optional', signature: false, anchor: false, recommendedHeadsets: ['museS'] },
  unlock: { afterProgram: 'theta_drift', level: 1, excludeIf: [] },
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
  summary: 'Eyes open, body still, mind alert. Raise the 12 to 15 Hz rhythm of quiet readiness.',
  description: 'The sound brightens as your 12 to 15 Hz rhythm rises. This is the calm, poised alertness of a cat watching a mouse hole: body still, mind ready.',
  evidence: { grade: 'B-C', summary: 'Training 12 to 15 Hz (the SMR range) is among the best-studied neurofeedback protocols, usually recorded over the motor strip at the top of the head. This headset reads the same frequencies at the ears instead.', sources: ['Sterman 2000', 'Gruzelier 2014'] },
  experimental: false,
  requires: { eeg: true, heart: 'optional', signature: false, anchor: false },
  unlock: { afterProgram: 'stillness', level: 2 },
  targets: [{ id: 'low_beta', label: 'Low beta, 12 to 15 Hz', source: 'field', field: BAND_FIELDS.lowBeta, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.3 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } }],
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
  variables: [...standardVariables({ tau: 1, posture: 'upright' }).filter((x) => x.id !== 'muscle_gate_db'), strictMuscle(4)],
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
  summary: 'Eyes open, engaged and clear. Lift beta while the face and jaw stay soft.',
  description: 'The sound brightens as your beta rises. Hold one gentle task in mind, like counting breaths backwards from one hundred, with a soft face and a bright, clear mind.',
  evidence: { grade: 'C', summary: 'Beta rises with alertness and mental effort. At these sensors it is easily contaminated by muscle tension, so a strict muscle gate applies.', sources: ['Research brief R2.2', 'Engel and Fries 2010'] },
  experimental: false,
  requires: { eeg: true, heart: 'optional', signature: false, anchor: false },
  unlock: { afterProgram: 'stillness', level: 2 },
  targets: [{ id: 'beta', label: 'Beta', source: 'field', field: BAND_FIELDS.beta, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.3 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } }],
  combine: 'all',
  rewardTauS: { var: 'reward_tau_s' },
  gating: { channels: ['TP9', 'TP10'], channelRule: 'any', minCleanFraction: { var: 'min_clean' }, fastArtifact: true, maxEmgRiseDb: { var: 'muscle_gate_db' }, heart: false },
  blocks: standardSession({
    eyes: 'open',
    train: b.train({ eyes: 'open', strategy: 'breath_count', title: 'Bright', text: 'Eyes open. Count your breaths backwards from one hundred, softly, without moving the lips. Keep the brow smooth and the jaw loose.', cues: [{ atS: 40, text: 'Clear and soft.', sparse: true }, { atS: 120, text: 'If you lose count, begin again, gently.' }] }),
  }),
  bindings: {
    sound: bandSound(BAND_FIELDS.beta, 'A bright shimmer that rises with beta.'),
    visual: bandVisual(BAND_FIELDS.beta),
    display: [BAND_FIELDS.beta, F.emg],
  },
  observe: [F.alphaT, F.betaT, BAND_FIELDS.lowBeta, F.emg],
  variables: [...standardVariables({ tau: 1, posture: 'upright' }).filter((x) => x.id !== 'muscle_gate_db'), strictMuscle(4)],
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
  description: 'The sound shimmers as your 30 to 45 Hz gamma rises. Gamma blooms in open, warm, boundless awareness, the signature of the deepest meditators. Let the face go completely soft and the awareness go wide.',
  evidence: { grade: 'C-D', summary: 'Long-term meditators show raised gamma during open, compassionate awareness. At ear and forehead sensors gamma is dominated by muscle, so only gamma with muscle held at baseline is rewarded.', sources: ['Lutz et al. 2004', 'Whitham et al. 2007'] },
  experimental: false,
  requires: { eeg: true, heart: 'optional', signature: false, anchor: false },
  unlock: { afterProgram: 'stillness', level: 3 },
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
  variables: [...standardVariables({ tau: 2, posture: 'upright' }).filter((x) => x.id !== 'muscle_gate_db'), strictMuscle(3)],
  ladder: true,
  strategies: { recommended: ['loving_kindness', 'open_awareness', 'face_soften', 'appreciation_heart', 'awe_recall'], usesProfile: true },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general],
});

export const BAND_PROGRAMS: Program[] = [DELTA_DEEP_REST, LOW_BETA_FOCUS, BETA_FOCUS, GAMMA_CLARITY];
