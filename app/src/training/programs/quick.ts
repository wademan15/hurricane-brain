/**
 * Quick Calm: the first program anyone runs, open from day one. Short (3, 5 or 10 minutes), eyes
 * closed, alpha at the ear sensors, heard within a third of a second (team review finding 15A).
 *
 *   settle 15 s, baseline 30 s (eyes closed), then 1, 2 or 4 blocks of [2 min train, 15 s rest],
 *   then 60 s of transfer with the sound held neutral, then a 15 s close.
 *   3 min ≈ 1 block, 5 min ≈ 2 blocks (default), 10 min ≈ 4 blocks.
 */

import type { Program, VariableSpec } from '../program';
import { b, COMMON_SOUND, COMMON_VISUAL, F, program, SAFETY, sound, v } from './common';

const LENGTH: VariableSpec = {
  id: 'blocks',
  label: 'Length',
  description: 'About 3, 5 or 10 minutes: one, two or four two-minute blocks.',
  kind: 'number',
  default: 2,
  min: 1,
  max: 4,
  step: 1,
};

const METRIC: VariableSpec = {
  id: 'alpha_metric',
  label: 'What the sound follows',
  description: 'Your confirmed alpha rhythm moment to moment, or the alpha band at the ear sensors when the peak is faint.',
  kind: 'choice',
  default: 'fast.track[alpha].height_db',
  options: [
    { value: 'fast.track[alpha].height_db', label: 'Your alpha rhythm, moment to moment' },
    { value: 'spectra[temporal].bands.alpha.above_bg_db', label: 'Alpha band at the ear sensors' },
  ],
};

export const QUICK_CALM: Program = program({
  id: 'quick_calm',
  version: 1,
  name: 'Quick Calm',
  family: 'alpha',
  state: 'alpha_ec',
  summary: 'Five minutes, eyes closed. Hear your calm arrive the moment it does.',
  description: 'Close your eyes and let the sound settle as your alpha rises. It answers within a third of a second, so you can feel exactly what brings calm in, and what sends it away.',
  evidence: { grade: 'B', summary: 'Eyes-closed alpha feedback with immediate reward is the best-replicated neurofeedback skill; short daily sessions build it.', sources: ['Hardt and Kamiya 1978', 'Gruzelier 2014', 'Team review finding 15A'] },
  experimental: false,
  requires: { eeg: true, heart: 'optional', signature: false, anchor: false },
  targets: [{ id: 'alpha', label: 'Alpha', source: 'field', field: '${alpha_metric}', direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.3 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } }],
  combine: 'all',
  rewardTauS: { var: 'reward_tau_s' },
  gating: { channels: ['TP9', 'TP10'], channelRule: 'any', minCleanFraction: { var: 'min_clean' }, fastArtifact: true, maxEmgRiseDb: { var: 'muscle_gate_db' }, heart: false },
  blocks: [
    b.settle('closed', 'Close your eyes. Let the band settle, and let your breath slow on its own.'),
    b.baseline('closed', 'Eyes closed. Just rest for half a minute while the app learns your calm.'),
    { repeat: { var: 'blocks' }, blocks: [
      b.train({ eyes: 'closed', strategy: 'profile_best', title: 'Quick Calm', text: 'Eyes closed. Soften the face, let the shoulders drop, and let the sound tell you when calm arrives.', cues: [{ atS: 30, text: 'Allow, rather than try.', sparse: true }, { atS: 80, text: 'Let the eyes rest still behind the lids.' }] }),
      b.rest({ eyes: 'closed', text: 'A short breath out. Stay with it.' }),
    ] },
    b.transfer('closed', 'The sound now holds still. Keep the same calm on your own for one minute.'),
    b.closing('Take a deeper breath, open your eyes, and notice how you feel.'),
  ],
  bindings: {
    sound: [...COMMON_SOUND, sound('tracking_tone', F.fastAlphaFreq, 'Pitch is your alpha frequency times 32; present only while the alpha peak is confirmed.'), sound('alpha_warmth', F.alphaT, 'Warms with alpha above your baseline.')],
    visual: [...COMMON_VISUAL],
    display: [F.alphaT, F.alphaFreq, F.emg],
  },
  observe: [F.alphaT, F.thetaT, F.emg, F.alphaFreq],
  variables: [
    METRIC,
    { ...v.settle(15), min: 10 },
    { ...v.baseline(30), min: 30 },
    v.trainBlock(120, 60, 180),
    LENGTH,
    { ...v.rest(15), min: 10 },
    { ...v.transfer(60), min: 30 },
    { ...v.closing(15), min: 10 },
    v.tau(0.3, 0.2, 2),
    v.muscleGate(4),
    v.minClean(),
    v.soundscape(),
    v.posture('upright'),
  ],
  ladder: true,
  strategies: { recommended: ['none', 'open_awareness', 'breath_long_exhale', 'heavy_warm', 'body_scan'], usesProfile: true },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general],
});
