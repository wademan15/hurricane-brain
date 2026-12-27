/**
 * Flow training program.
 *
 * Eyes open, while doing an engaging activity. The first stretch sets a personal reference;
 * after that the sound settles as theta and alpha rise at the ear sensors and eases
 * back smoothly when facial muscle rises.
 */

import type { Program } from '../program';
import { b, COMMON_SOUND, COMMON_VISUAL, F, program, SAFETY, v } from './common';

export const FLOW: Program = program({
  id: 'flow',
  version: 1,
  name: 'Flow',
  family: 'flow',
  state: 'flow',
  asksZone: true,
  summary: 'Eyes open, while you play, draw or write. The sound settles in the background as you do.',
  description: 'Do something you enjoy and forget about the app. The first minute or so becomes your own starting point. After that the sound settles as theta and alpha rise behind your ears, most of all together, and eases back when your face tenses. Blinks and small movements are fine.',
  evidence: {
    grade: 'C',
    summary: 'In one small study theta rose and alpha was moderate during flow, but theta was just as high when people were overloaded, so theta alone earns at most half and your own rating afterwards says more. In another, people who raised theta in one session reported more flow; there was no separate control group. Whether this practice brings on flow is untested.',
    sources: ['Katahira et al. 2018', 'Eschmann et al. 2021'],
  },
  experimental: false,
  requires: { eeg: true, heart: 'optional', signature: false, anchor: false, recommendedHeadsets: ['muse_2', 'muse_s', 'muse_s_athena'] },
  // The ramp is full one SD above the threshold, so moderate alpha is enough and more earns nothing extra.
  targets: [
    { id: 'theta', label: 'Theta', source: 'field', field: F.thetaT, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.3 }, adapt: { enabled: false, band: [0.6, 0.8] }, spanSd: 1 } },
    { id: 'alpha', label: 'Alpha', source: 'field', field: F.alphaT, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.3 }, adapt: { enabled: false, band: [0.6, 0.8] }, spanSd: 1 } },
  ],
  // Either one alone earns at most half: theta is also high when a task is too much.
  combine: 'mean',
  rewardTauS: { var: 'reward_tau_s' },
  // Blinks are already cut out of the slow window, so the momentary artifact flag is not used.
  gating: { channels: ['TP9', 'TP10'], channelRule: 'any', minCleanFraction: { var: 'min_clean' }, fastArtifact: false, maxEmgRiseDb: { var: 'muscle_gate_db' }, heart: false, easeOut: true },
  blocks: [
    b.settle('open', 'Get your things ready and put the screen to one side. You will not need to look at it.'),
    b.baseline('open', 'Begin now, at an easy pace. This first stretch sets your own starting point.'),
    b.train({ id: 'flow', eyes: 'open', title: 'Flow', text: 'Carry on, and let the sound look after itself.' }),
  ],
  bindings: {
    sound: [...COMMON_SOUND],
    visual: [...COMMON_VISUAL],
    display: [F.thetaT, F.alphaT, F.emg],
  },
  observe: [F.alphaT, F.thetaT, F.betaT, F.emg, F.exponent, F.hr],
  variables: [
    v.settle(30),
    v.baseline(90),
    v.trainBlock(1200, 300, 3600),
    v.tau(10, 3, 30),
    v.muscleGate(4),
    v.minClean(),
    v.soundscape(),
  ],
  ladder: false,
  strategies: { recommended: [], usesProfile: false },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general, SAFETY.driving],
});
