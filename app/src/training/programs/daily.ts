/**
 * Daily checks and heart practice added from the competitor-gap research
 * (docs/research/competitor-gap-research.md): morning readiness, the vagal brake test, the
 * heartbeat counting trainer, breath patterns, coherence training, kids play and the frontier
 * brain-heart state. All run headset-only: the Muse pulse sensor supplies the heart rhythm
 * (requires.eeg so the headset is connected; heart 'optional' because the strap is not needed).
 */

import type { GatingSpec, Program } from '../program';
import { b, COMMON_SOUND, F, program, SAFETY, sound, v, visual } from './common';

export const H = {
  lnRmssd: 'heart.vagal.ln_rmssd',
  lnRsa: 'heart.vagal.ln_rsa',
  rsaAmp: 'heart.vagal.rsa_amp_ms',
  vagalIndex: 'heart.vagal.vagal_index',
  coherence: 'heart.coherence.score',
  coherenceLevel: 'heart.coherence.level',
  coherencePeak: 'heart.coherence.peak_hz',
} as const;

const HEART_ONLY: GatingSpec = { channels: [], channelRule: 'any', minCleanFraction: 0.6, fastArtifact: false, maxEmgRiseDb: null, heart: true };
const REQ = { eeg: true, heart: 'optional' as const, signature: false, anchor: false, recommendedHeadsets: ['muse_2', 'muse_s', 'muse_s_athena'] };
const HEART_OBSERVE = [F.hr, F.rmssd, H.lnRmssd, H.lnRsa, H.rsaAmp, H.vagalIndex, H.coherence, F.breathBpm];
const HEART_SOUND = [sound('base_soundscape', 'reward'), sound('reward_layer', 'reward', 'Swells as the heart rhythm gathers into one slow, smooth wave.')];
const HEART_VISUAL = [visual('eyewall_pulse', F.hr, 'Pulse through the eye wall on each detected beat.'), visual('slow_swell', F.breathPhase, 'Follows the measured breathing rhythm.')];
const QUIET = { sound: [sound('base_soundscape', 'reward', 'A quiet bed of sound; nothing changes with the reading.')], visual: [visual('slow_swell', F.breathPhase)] };
const num = (id: string, label: string, description: string, def: number, min: number, max: number, step: number) => ({ id, label, description, kind: 'number' as const, default: def, min, max, step, unit: 's' });

// ------------------------------------------------------------------------------------------ readiness
export const READINESS_CHECK: Program = program({
  id: 'readiness_check',
  version: 1,
  name: 'Morning Readiness',
  family: 'assessment',
  state: 'rest',
  summary: 'Two quiet minutes each morning. Your heart rhythm is compared with your own normal and shown as a 1 to 10 score.',
  description: 'Sit or lie the same way each morning, soon after waking, before coffee. Breathe naturally; nothing is paced. The headset\'s pulse sensor measures your resting heart rhythm, and the app compares today\'s vagal tone (the natural log of RMSSD) with your rolling baseline from the last week. After four mornings you get a score from 1 to 10 with your normal range: green is at or above your usual, yellow a little below, red well below.',
  evidence: { grade: 'A', summary: 'Resting ln RMSSD against a personal baseline is a well-established day-to-day marker of vagal activity. What a low day means for you is personal; the score is a prompt to notice, nothing more.', sources: ['Plews et al. 2013', 'Shaffer and Ginsberg 2017'] },
  experimental: false,
  requires: REQ,
  targets: [],
  combine: 'all',
  rewardTauS: 3,
  gating: HEART_ONLY,
  blocks: [
    b.settle('any', 'Sit or lie the way you do every morning. Stay still and breathe naturally while the pulse sensor finds your heartbeat.'),
    { id: 'reading', kind: 'baseline', durationS: { var: 'reading_s' }, feedback: false, eyes: 'any', ratings: ['alertness', 'calm'],
      guidance: { title: 'Morning reading', start: 'Breathe naturally, as you normally would. Stay still. This is your heart rhythm for today.' } },
  ],
  bindings: { ...QUIET, display: [F.hr, H.lnRmssd, H.vagalIndex] },
  observe: HEART_OBSERVE,
  variables: [v.settle(30), num('reading_s', 'Reading length', 'Two minutes gives a steady reading; the score uses the last full minute.', 120, 60, 300, 30)],
  ladder: false,
  strategies: { recommended: ['breath_natural'], usesProfile: false },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general],
});

// ------------------------------------------------------------------------------------------ vagal brake
export const VAGAL_BRAKE_TEST: Program = program({
  id: 'vagal_brake_test',
  version: 1,
  name: 'Vagal Brake Test',
  family: 'assessment',
  state: 'rest',
  summary: 'Rest, a short mental challenge, then rest again. Shows how your heart\'s brake lets go and comes back.',
  description: 'Your vagus nerve works like a brake on the heart. At rest it holds the heart a little slower and lets it swing with each breath. Under a challenge it eases off, and afterwards it comes back. This test measures that in three parts: two minutes of rest, ninety seconds of counting backwards in your head, and two and a half minutes of rest again. It reports how much the breathing wave in your heart rhythm dropped under the challenge (withdrawal) and how far it returned (recovery), with your breathing rate beside each part, because breathing also changes the reading. Breathe naturally throughout.',
  evidence: { grade: 'B', summary: 'RSA withdrawal and recovery are standard laboratory measures with good reliability (alpha .79 across tasks in Muhtadie et al. 2014). Consumer apps do not offer them. What a given pattern means for one person is a reading, not a fact.', sources: ['Muhtadie et al. 2014', 'Allen, Chambers and Towers 2007', 'Porges 2007'] },
  experimental: false,
  requires: REQ,
  targets: [],
  combine: 'all',
  rewardTauS: 3,
  gating: HEART_ONLY,
  blocks: [
    b.settle('any', 'Sit upright and still. Breathe naturally. Nothing is measured yet.'),
    { id: 'rest', kind: 'baseline', durationS: { var: 'rest_s' }, feedback: false, eyes: 'any',
      guidance: { title: 'Rest', start: 'Rest quietly with natural breathing. This is your heart\'s brake at rest.' } },
    { id: 'challenge', kind: 'strategy', durationS: { var: 'challenge_s' }, feedback: false, eyes: 'any',
      guidance: { title: 'Challenge', start: 'Count backwards silently from 1000 in steps of 7, as quickly and accurately as you can. If you lose your place, start again from any number. Keep breathing naturally.', cues: [{ atS: 45, text: 'Keep counting. Breathe naturally.' }] } },
    { id: 'recovery', kind: 'rest', durationS: { var: 'recovery_s' }, feedback: false, eyes: 'any', ratings: ['calm'],
      guidance: { title: 'Recovery', start: 'Stop counting. Rest and let your body come back to calm. Breathe naturally.' } },
  ],
  bindings: { ...QUIET, display: [F.hr, H.lnRsa, H.rsaAmp, F.breathBpm] },
  observe: HEART_OBSERVE,
  variables: [v.settle(60), num('rest_s', 'Rest length', 'The reading uses the last minute of rest.', 120, 90, 300, 30), num('challenge_s', 'Challenge length', 'The reading uses the first minute of the challenge.', 90, 60, 180, 30), num('recovery_s', 'Recovery length', 'The reading uses the window ending two minutes into recovery.', 150, 120, 300, 30)],
  ladder: false,
  strategies: { recommended: [], usesProfile: false },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general],
});

// ------------------------------------------------------------------------------------------ interoception
const countBlock = (id: string, secs: number) => ({
  id, kind: 'strategy' as const, durationS: secs, feedback: false, eyes: 'closed' as const, ratings: ['heartbeat_count' as const],
  guidance: { title: `Count your heartbeats (${secs} s)`, start: 'Eyes closed. Without touching your pulse, silently count each heartbeat you feel, wherever you feel it. Count only beats you actually sense; do not guess from time. Stop when the sound softens.' },
});

export const INTEROCEPTION_CHECK: Program = program({
  id: 'interoception_check',
  version: 1,
  name: 'Heartbeat Sense',
  family: 'assessment',
  state: 'interoception',
  summary: 'Count your heartbeats without touching your pulse. The pulse sensor counts the real ones and shows how close you were.',
  description: 'Three short counting rounds of 25, 45 and 35 seconds. In each, close your eyes and count the heartbeats you feel, without touching your pulse. Afterwards you type your count, and the app compares it with the beats the headset\'s pulse sensor detected. Feeling your own heartbeat is a skill called interoception; it tends to sharpen with practice and with calm, slow breathing.',
  evidence: { grade: 'B', summary: 'Heartbeat counting is the classic interoception task. Its reliability is modest and knowing your heart rate can help the count, so the score is practice feedback, not a fixed trait.', sources: ['Schandry 1981', 'Garfinkel et al. 2015'] },
  experimental: false,
  requires: REQ,
  targets: [],
  combine: 'all',
  rewardTauS: 3,
  gating: HEART_ONLY,
  blocks: [
    b.settle('closed', 'Sit still with your eyes closed and breathe naturally while the pulse sensor finds your heartbeat.'),
    countBlock('count_a', 25),
    b.rest({ id: 'rest_a', dur: 10, text: 'Rest a moment.' }),
    countBlock('count_b', 45),
    b.rest({ id: 'rest_b', dur: 10, text: 'Rest a moment.' }),
    countBlock('count_c', 35),
  ],
  bindings: { ...QUIET, display: [F.hr] },
  observe: [F.hr, F.rmssd],
  variables: [v.settle(45)],
  ladder: false,
  strategies: { recommended: [], usesProfile: false },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general],
});

// ------------------------------------------------------------------------------------------ breath patterns
export const BREATH_PATTERN_PRACTICE: Program = program({
  id: 'breath_pattern_practice',
  version: 1,
  name: 'Breath Patterns',
  family: 'heart',
  state: 'calm_heart',
  summary: 'Pick a breathing pattern and watch your heart rhythm gather into a smooth wave.',
  description: 'Choose a pattern: your resonance rate, six a minute, long exhale, extended exhale or a gentle double sigh. The pacer guides; the feedback follows your measured heart rhythm coherence, never the pacer. Patterns with breath holds (box, 4-7-8) appear only if you allow holds in Settings.',
  evidence: { grade: 'A-B', summary: 'Slow breathing near six a minute reliably raises heart-rate variability (Grade A). Specific named patterns have weaker evidence (Grade B to C).', sources: ['Lehrer and Gevirtz 2014', 'Zaccaro et al. 2018'] },
  experimental: false,
  requires: REQ,
  targets: [{ id: 'coherence', label: 'Heart rhythm coherence', source: 'field', field: H.coherence, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.5 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } }],
  combine: 'all',
  rewardTauS: { var: 'reward_tau_s' },
  gating: HEART_ONLY,
  blocks: [
    b.settle('any', 'Sit upright and comfortable. Breathe naturally.'),
    b.baseline('any', 'Breathe naturally. This is your resting heart rhythm for today.'),
    { repeat: { var: 'blocks' }, blocks: [
      b.train({ eyes: 'any', strategy: 'breath_resonance', pacer: { var: 'pacer_bpm' }, title: 'Breathe with the pattern', text: 'Follow the pacer, gently. Easy, low breaths. The sound warms as your heart rhythm gathers.' }),
      b.rest({ text: 'Breathe naturally for a moment.' }),
    ] },
    b.closing('Breathe naturally. Notice how you feel.'),
  ],
  bindings: { sound: [...HEART_SOUND, sound('breath_pacer', 'pacer', 'A guide, not a measurement.')], visual: [...HEART_VISUAL, visual('pacer_visual', 'pacer')], display: [H.coherence, H.rsaAmp, F.hr, F.adherence] },
  observe: [...HEART_OBSERVE, F.adherence],
  variables: [
    { id: 'breath_pattern', label: 'Pattern', description: 'The breathing pattern the pacer shows. Patterns with holds need Settings, Heart, Allow breath holds.', kind: 'choice', default: 'coherent_6', options: [
      { value: 'resonance', label: 'Your resonance rate' }, { value: 'coherent_6', label: 'Six a minute' }, { value: 'long_exhale', label: 'Long exhale (4 in, 6 out)' },
      { value: 'extended_exhale', label: 'Extended exhale (4 in, 8 out)' }, { value: 'sigh', label: 'Gentle double sigh' }, { value: 'box', label: 'Box (holds)' }, { value: 'four_seven_eight', label: '4-7-8 (holds)' }] },
    { id: 'pacer_bpm', label: 'Pacer rate', description: 'Breaths a minute. Set automatically from the pattern; change it to fine-tune.', kind: 'number', default: 6, min: 3, max: 12, step: 0.1, unit: '/min' },
    v.settle(60), v.baseline(90), v.trainBlock(240, 120, 600), v.blocks(3, 6), v.rest(30), v.closing(), v.tau(3, 1, 15), v.soundscape(), v.posture(),
  ],
  ladder: true,
  strategies: { recommended: ['breath_resonance', 'breath_long_exhale'], usesProfile: true },
  watches: [],
  contraindications: ['If you have a heart or breathing condition, check with your doctor before paced breathing practice.'],
  safetyNotes: [SAFETY.breath, SAFETY.general],
});

// ------------------------------------------------------------------------------------------ coherence
export const COHERENCE_TRAINING: Program = program({
  id: 'coherence_training',
  version: 1,
  name: 'Heart Coherence',
  family: 'heart',
  state: 'calm_heart',
  summary: 'Grow one smooth, slow wave in your heart rhythm, with four challenge levels.',
  description: 'Feedback follows heart rhythm coherence: how much of your heart rhythm sits in one smooth slow wave, measured every second over the last minute. No pacer unless you want one. Breathe slowly and bring to mind something you appreciate. Four challenge levels set how strong the wave must be for the sound to warm; the app suggests moving up when you hold a level easily.',
  evidence: { grade: 'B', summary: 'The coherence ratio is a published measure of a single dominant slow heart-rhythm wave and rises with slow breathing and positive feeling (Grade B as a measure). Broader outcome claims for coherence training are weaker (Grade C).', sources: ['McCraty et al. 2009', 'Lehrer and Gevirtz 2014'] },
  experimental: false,
  requires: REQ,
  targets: [{ id: 'coherence', label: 'Coherence', source: 'field', field: H.coherence, direction: 'up', weight: 1, threshold: { initial: { rule: 'absolute', value: 0.69 }, adapt: { enabled: true, band: 'level' }, spanAbs: 0.7, floor: 0.4, ceiling: 2.2 } }],
  combine: 'all',
  rewardTauS: { var: 'reward_tau_s' },
  gating: HEART_ONLY,
  blocks: [
    b.settle('any', 'Sit comfortably. Breathe naturally.'),
    b.baseline('any', 'Breathe naturally. This is your resting heart rhythm for today.'),
    { repeat: { var: 'blocks' }, blocks: [
      b.train({ eyes: 'any', strategy: 'appreciation_heart', title: 'Heart coherence', text: 'Breathe slowly and easily, as if through the area of your heart. Bring to mind someone or something you appreciate. The sound warms as your heart rhythm smooths into one wave.', cues: [{ atS: 90, text: 'Slow and warm.', sparse: true }] }),
      b.rest({ text: 'Rest naturally.' }),
    ] },
    b.transfer('any', 'The feedback is off. Keep the same easy breath and warm feeling on your own.', 'appreciation_heart'),
    b.closing(),
  ],
  bindings: { sound: HEART_SOUND, visual: HEART_VISUAL, display: [H.coherence, H.coherenceLevel, H.coherencePeak, F.hr, H.rsaAmp] },
  observe: HEART_OBSERVE,
  variables: [v.settle(60), v.baseline(90), v.trainBlock(300, 120, 600), v.blocks(3, 6), v.rest(30), v.transfer(120), v.closing(), v.tau(3, 1, 15), v.soundscape(), v.posture()],
  ladder: true,
  strategies: { recommended: ['appreciation_heart', 'breath_resonance', 'gratitude_recall'], usesProfile: true },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general],
});

// ------------------------------------------------------------------------------------------ kids
const KID_SAFETY = 'For children: a grown-up stays nearby. Stop any time. Breathing stays easy; never hold the breath.';

export const KIDS_GARDEN: Program = program({
  id: 'kids_garden',
  version: 1,
  name: 'Heart Garden',
  family: 'kids',
  state: 'calm_heart',
  summary: 'Balloon breaths make the heart garden grow. Short and gentle, made for children.',
  description: 'A short practice for children aged about 5 to 12. The child breathes in like filling a balloon and out slowly, and the garden on screen grows as their heart rhythm becomes smooth. The garden only moves when the measurement moves. No score is shown to the child; a grown-up summary is kept for the parent. Uses the child preset (faster breathing band).',
  evidence: { grade: 'B', summary: 'HRV biofeedback and slow breathing have been studied in children and teenagers with encouraging results, mostly in small studies. The garden game itself is our design.', sources: ['Lehrer et al. 2020', 'Shaffer and Ginsberg 2017'] },
  experimental: false,
  requires: REQ,
  targets: [{ id: 'coherence', label: 'Smooth heart', source: 'field', field: H.coherence, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.4 }, adapt: { enabled: true, band: [0.6, 0.8] }, spanSd: 1 } }],
  combine: 'all',
  rewardTauS: { var: 'reward_tau_s' },
  gating: HEART_ONLY,
  blocks: [
    b.settle('any', 'Sit comfy and very still, like a statue, while the headband listens for your heartbeat.'),
    b.baseline('any', 'Breathe normally. The garden is waking up.'),
    { repeat: { var: 'blocks' }, blocks: [
      b.train({ eyes: 'any', strategy: 'breath_resonance', pacer: { var: 'pacer_bpm' }, title: 'Balloon breaths', text: 'Breathe in and fill your tummy like a balloon. Now let the air out slowly, slowly. Watch your garden grow.' }),
      b.rest({ text: 'Wiggle your fingers. Breathe normally.' }),
    ] },
    b.closing('Well done. Breathe normally and look at your garden.'),
  ],
  bindings: { sound: HEART_SOUND, visual: [...HEART_VISUAL, visual('pacer_visual', 'pacer')], display: [H.coherence] },
  observe: HEART_OBSERVE,
  variables: [
    { id: 'pacer_bpm', label: 'Breaths a minute', description: 'Children breathe faster than adults. 8 to 9 a minute suits most children.', kind: 'number', default: 8.5, min: 6, max: 12, step: 0.5, unit: '/min' },
    v.settle(30), v.baseline(60), v.trainBlock(90, 60, 180), v.blocks(3, 5), v.rest(15), v.closing(30), v.tau(2, 1, 6),
  ],
  ladder: false,
  strategies: { recommended: ['breath_resonance'], usesProfile: false },
  watches: [],
  contraindications: [],
  safetyNotes: [KID_SAFETY, SAFETY.general],
});

export const KIDS_DRAGON: Program = program({
  id: 'kids_dragon_breath',
  version: 1,
  name: 'Sleepy Dragon',
  family: 'kids',
  state: 'calm_heart',
  summary: 'Long, slow dragon breaths out. The dragon settles as the heart calms.',
  description: 'For children. Breathe in, then breathe out a long, warm dragon breath. The sound warms as the beat-to-beat swing of the heart grows (vagal tone). Short rounds with wiggle breaks.',
  evidence: { grade: 'B', summary: 'Longer exhales lean towards calm and raise beat-to-beat variability. The dragon story is our design.', sources: ['Zaccaro et al. 2018'] },
  experimental: false,
  requires: REQ,
  targets: [{ id: 'vagal', label: 'Calm heart', source: 'field', field: H.lnRmssd, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.4 }, adapt: { enabled: true, band: [0.6, 0.8] }, spanSd: 1 } }],
  combine: 'all',
  rewardTauS: { var: 'reward_tau_s' },
  gating: HEART_ONLY,
  blocks: [
    b.settle('any', 'Get cosy. Be still like a sleeping dragon.'),
    b.baseline('any', 'Breathe normally. The dragon is listening.'),
    { repeat: { var: 'blocks' }, blocks: [
      b.train({ eyes: 'any', strategy: 'breath_long_exhale', pacer: { var: 'pacer_bpm' }, title: 'Dragon breaths', text: 'Breathe in through your nose. Now breathe out a long, slow, warm dragon breath through your mouth.' }),
      b.rest({ text: 'Stretch your dragon wings. Breathe normally.' }),
    ] },
    b.closing('The dragon is sleepy and calm. Breathe normally.'),
  ],
  bindings: { sound: HEART_SOUND, visual: [...HEART_VISUAL, visual('pacer_visual', 'pacer')], display: [H.lnRmssd] },
  observe: HEART_OBSERVE,
  variables: [
    { id: 'pacer_bpm', label: 'Breaths a minute', description: '3 seconds in and 5 out is 7.5 a minute.', kind: 'number', default: 7.5, min: 6, max: 12, step: 0.5, unit: '/min' },
    v.settle(30), v.baseline(60), v.trainBlock(90, 60, 180), v.blocks(3, 5), v.rest(15), v.closing(30), v.tau(2, 1, 6),
  ],
  ladder: false,
  strategies: { recommended: ['breath_long_exhale'], usesProfile: false },
  watches: [],
  contraindications: [],
  safetyNotes: [KID_SAFETY, SAFETY.general],
});

// ------------------------------------------------------------------------------------------ frontier
export const BRAIN_HEART_COHERENCE: Program = program({
  id: 'brain_heart_coherence',
  version: 1,
  name: 'Brain-Heart Coherence',
  family: 'brain_heart',
  state: 'brain_heart_coherence',
  summary: 'A smooth heart wave, calm alpha and brain-heart coupling above chance, all at once.',
  description: 'The reward needs both a coherent heart rhythm and temporal alpha above its background. Beside it the app shows whether alpha rises and falls with the slow heart wave more than time-shifted chance would give. When all three hold together for ten seconds the Brain-Heart Coherence state comes on.',
  evidence: { grade: 'F', summary: 'Frontier. Heart coherence (B) and alpha (B) are established measures; a combined brain-heart coherence state, and its meaning, are our own hypothesis to explore.', sources: ['McCraty et al. 2009', 'Klimesch 2018', 'Zaccaro et al. 2018'] },
  experimental: false,
  requires: REQ,
  targets: [
    { id: 'coherence', label: 'Heart coherence', source: 'field', field: H.coherence, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.4 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } },
    { id: 'alpha', label: 'Alpha', source: 'field', field: F.alphaT, direction: 'up', weight: 1, threshold: { initial: { rule: 'baseline_quantile', q: 0.3 }, adapt: { enabled: true, band: 'level' }, spanSd: 1 } },
  ],
  combine: 'all',
  rewardTauS: { var: 'reward_tau_s' },
  gating: { channels: ['TP9', 'TP10'], channelRule: 'any', minCleanFraction: { var: 'min_clean' }, fastArtifact: true, maxEmgRiseDb: { var: 'muscle_gate_db' }, heart: true },
  blocks: [
    b.settle('closed'),
    b.baseline('closed'),
    { repeat: { var: 'blocks' }, blocks: [
      b.train({ eyes: 'closed', strategy: 'appreciation_heart', title: 'Brain and heart together', text: 'Eyes closed. Breathe slowly through the heart area and let the mind go soft and wide. The sound warms when heart and brain settle together.' }),
      b.rest({ eyes: 'closed' }),
    ] },
    b.transfer('closed'),
    b.closing(),
  ],
  bindings: {
    sound: [...COMMON_SOUND, sound('alpha_warmth', F.alphaT)],
    visual: [...HEART_VISUAL, visual('arm_brightness', F.alphaHeight), visual('scattered_cloud', F.artifact)],
    display: [H.coherence, F.alphaT, F.coupling, F.couplingChance, F.couplingP],
  },
  observe: [...HEART_OBSERVE, F.alphaT, F.coupling, F.couplingChance, F.couplingP, F.emg],
  variables: [v.settle(), v.baseline(), v.trainBlock(240), v.blocks(4), v.rest(), v.transfer(), v.closing(), v.tau(2, 0.5, 10), v.muscleGate(), v.minClean(), v.soundscape(), v.posture()],
  ladder: true,
  strategies: { recommended: ['appreciation_heart', 'breath_resonance', 'open_awareness'], usesProfile: true },
  watches: [],
  contraindications: [],
  safetyNotes: [SAFETY.general],
});

export const DAILY_PROGRAMS: Program[] = [READINESS_CHECK, VAGAL_BRAKE_TEST, INTEROCEPTION_CHECK, BREATH_PATTERN_PRACTICE, COHERENCE_TRAINING, KIDS_GARDEN, KIDS_DRAGON, BRAIN_HEART_COHERENCE];
