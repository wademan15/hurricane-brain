/**
 * Compassion (loving-kindness) training program.
 *
 * Eyes closed, three guided rounds: someone easy to love, yourself, and widening to everyone.
 * The reward follows calm alpha and theta, plus heart coherence whenever it is measured, and
 * adds a small bonus for a confirmed gamma rhythm while the face and jaw stay soft.
 */

import type { Program } from '../program';
import { BAND_FIELDS } from './bands';
import { b, COMMON_SOUND, COMMON_VISUAL, F, program, SAFETY, sound, v, visual } from './common';
import { H } from './daily';

export const COMPASSION: Program = program({
  id: 'compassion',
  version: 1,
  name: 'Compassion',
  family: 'brain_heart',
  state: 'warmth',
  summary: 'Warm wishes for someone you love, for yourself, and then for everyone, with a sound that settles as you do.',
  description: 'Three quiet rounds with your eyes closed. Wish well to someone who is easy to love, then give yourself the same wishes, then let them widen to everyone. The sound follows your calm alpha and theta, and your heart rhythm whenever the headset can read it. A clear gamma rhythm adds a little more while your face and jaw stay soft.',
  evidence: {
    grade: 'C',
    summary: 'Kindness practice raises positive feeling over weeks. Alpha and theta rise in many kinds of meditation, and whether this mix trains compassion is untested. Long-term meditators show more gamma, but at these sensors muscle looks the same, so it is only a bonus while the face is quiet.',
    sources: ['Fredrickson et al. 2008', 'Lutz et al. 2004', 'Whitham et al. 2007'],
  },
  experimental: false,
  requires: { eeg: true, heart: 'optional', signature: false, anchor: false, recommendedHeadsets: ['muse_2', 'muse_s', 'muse_s_athena'] },
  targets: [
    { id: 'alpha', label: 'Alpha', source: 'field', field: F.alphaT, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.3 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } },
    { id: 'theta', label: 'Theta', source: 'field', field: F.thetaT, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.3 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } },
    { id: 'heart', label: 'Heart coherence', source: 'field', field: H.coherence, direction: 'up', weight: 1, whenMissing: 'skip', threshold: { initial: { rule: 'baseline_quantile', q: 0.4 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } },
    { id: 'gamma', label: 'Gamma', source: 'field', field: BAND_FIELDS.gamma, direction: 'up', weight: 0.25, bonus: true, threshold: { initial: { rule: 'absolute', value: 0 }, adapt: { enabled: false, band: [0.6, 0.8] }, spanAbs: 6 } },
  ],
  combine: 'mean',
  rewardTauS: { var: 'reward_tau_s' },
  gating: { channels: ['TP9', 'TP10'], channelRule: 'any', minCleanFraction: { var: 'min_clean' }, fastArtifact: true, maxEmgRiseDb: { var: 'muscle_gate_db' }, heart: false },
  blocks: [
    b.settle('closed', 'Get comfortable and close your eyes. Let your face go soft and your jaw hang loose. Nothing is being scored yet.'),
    b.baseline('closed', 'Rest with your eyes closed, face soft and jaw loose. Just be here; this sets your personal reference for today.'),
    b.train({
      id: 'someone',
      eyes: 'closed',
      strategy: 'loving_kindness',
      title: 'Someone you love',
      text: 'Eyes closed, face soft and jaw loose. Picture someone who is easy to love. Silently offer them simple wishes: may you be safe, may you be at ease, may you be well.',
      cues: [
        { atS: 45, text: 'Soft face, loose jaw. May you be at ease.', sparse: true },
        { atS: 115, text: 'Let the warmth rest quietly without effort.' },
      ],
    }),
    b.rest({ id: 'rest_a', eyes: 'closed', text: 'Rest for a moment. Keep your eyes closed and let your jaw stay loose.' }),
    b.train({
      id: 'yourself',
      eyes: 'closed',
      strategy: 'loving_kindness',
      title: 'Yourself',
      text: 'Keep your face soft and your jaw loose. Turn the same quiet wishes toward yourself: may I be safe, may I be at ease, may I be well.',
      cues: [
        { atS: 45, text: 'May I be at ease. Soft brow, loose jaw.', sparse: true },
        { atS: 115, text: 'Offer yourself the same gentle kindness.' },
      ],
    }),
    b.rest({ id: 'rest_b', eyes: 'closed', text: 'Rest for a moment. Breathe easily and keep the face soft.' }),
    b.train({
      id: 'everyone',
      eyes: 'closed',
      strategy: 'loving_kindness',
      title: 'Everyone',
      text: 'Face soft, jaw loose. Widen the circle to friends, neighbours, and everyone everywhere: may all beings be safe, may all beings be at ease, may all beings be well.',
      cues: [
        { atS: 45, text: 'Wide and warm. Soft face, loose jaw.', sparse: true },
        { atS: 115, text: 'Let the same wish reach out in every direction.' },
      ],
    }),
    b.transfer('closed', 'The sound stays neutral now. Carry on with the same quiet wishes, face soft and jaw loose, on your own.', 'loving_kindness'),
    b.closing(),
  ],
  bindings: {
    sound: [...COMMON_SOUND, sound('alpha_warmth', F.alphaT)],
    visual: [...COMMON_VISUAL, visual('eyewall_pulse', F.hr, 'Pulse through the eye wall on each detected beat.')],
    display: [F.alphaT, F.thetaT, H.coherence, BAND_FIELDS.gamma, F.emg],
  },
  observe: [F.alphaT, F.thetaT, H.coherence, BAND_FIELDS.gamma, F.hr, F.rmssd, F.emg],
  variables: [
    v.settle(60),
    v.baseline(90),
    v.trainBlock(180, 60, 420),
    v.rest(15),
    v.transfer(60),
    v.closing(30),
    v.tau(3, 1, 10),
    v.muscleGate(),
    v.minClean(),
    v.soundscape(),
    v.posture(),
  ],
  ladder: true,
  strategies: { recommended: ['loving_kindness', 'appreciation_heart', 'gratitude_recall'], usesProfile: true },
  watches: [],
  contraindications: [],
  safetyNotes: [
    'If someone or something painful comes to mind, return to a person who is easy to love, or open your eyes and feel your feet on the floor.',
    SAFETY.general,
  ],
});
