/**
 * Learn content. This is the one place in the app that talks about the science behind the
 * experience: evidence grades, what research has and has not tested, the frontier ideas,
 * and the safety and wellness notes. Everyday surfaces stay immersive (src/immersion/rules.ts);
 * anything that needs this kind of context links here instead.
 *
 * Other modules can contribute a topic: export a `*_INFO` or `LEARN_*` constant shaped like
 * `LearnTopic` and add it to `EXTRA_TOPICS` below.
 */
import type { EvidenceGrade } from '../training';
import { LEARN_SENTICS } from '../sentics/info';
import { LEARN_BRAIN_AGE } from '../brain-age/info';
import { LEARN_DEPTHS } from '../depth/info';
import { LADDER_INFO } from '../polyvagal/labels';
import { EVIDENCE_WORDS, HEART_INFO } from '../heart-training/info';
import { LEARN_HEADSET_INFO, LEARN_MIND_INFO, LEARN_SOUND_INFO } from '../ui/learn/info';
import { SLEEP_INFO, SLEEP_INFO_TITLE } from '../sleep/ui/sleep.info';

export interface LearnTopic {
  id: string;
  title: string;
  /** One line under the title in the Learn index. */
  blurb: string;
  paragraphs: string[];
  sources?: string[];
}

export const EVIDENCE_GRADE_TEXT: Record<EvidenceGrade, string> = {
  A: 'Grade A: well established',
  'A-B': 'Grade A to B: well supported',
  B: 'Grade B: supported, with limits',
  'B-C': 'Grade B to C: some support, some doubt',
  C: 'Grade C: weak or mixed evidence',
  'C-D': 'Grade C to D: very weak',
  D: 'Grade D: exploratory, no good evidence of a benefit yet',
  F: 'Frontier: our own or very new idea, explored openly with the chance level beside it',
};

export const EVIDENCE_GRADES_INTRO =
  'Every program and technique in the app carries a grade for how strong the published evidence behind it is, from A (well established) to D (exploratory). The grades live here so the practice itself can stay uncluttered. A low grade does not mean a practice cannot work for you; it means the research has not settled it, and your own history is the better guide.';

export const EXPERIMENTAL_NOTE =
  'This program is experimental. It is offered for exploration, and the app does not claim it helps.';

/** Shown at onboarding (consent) and in Learn. Written plainly; required, never hidden. */
export const WELLNESS =
  'Cohereah is a wellness instrument for exploring your own rhythms. It is not a medical device: it does not diagnose or treat anything, and it does not replace care from a professional. If something about your health worries you, talk with one.';

export const WELLBEING_TITLE = 'Before you begin';

export const WELLBEING_POINTS = [
  'Nothing the app shows is medical advice.',
  'Four dry sensors read rhythms, not thoughts or specific emotions. Anything the app calls your signature is learned from blocks you mark yourself, and it is tested before it is called reliable.',
  'When a value cannot be measured, the app says "not measured" and why. It never shows an invented or stale number in its place.',
];

export const STORE_DESCRIPTION =
  'A brainwave and heart biofeedback app for Muse headbands and the Polar H10 chest strap. See your own rhythms as a slowly moving picture and a gentle sound. Wellness and self-exploration, not a medical device. Everything stays on your device.';

export const NO_ENTRAINMENT =
  'The app reports what the brain and heart are doing and does not drive them, with one exception that is yours to switch on. Reinforce, in the sound mixer, is off unless you turn it on. It adds a soft binaural, monaural or swelling beat to a state\'s sound, only after you have reached that state in quiet and only at your own measured rhythm. The beat rests every minute, and scores come only from the quiet stretches. Research on such beats is mixed, so it is offered to explore, not as a proven effect. Leave it off if you have epilepsy or a history of seizures.';

export const GOLDEN_RATIO_SCIENCE = {
  research:
    'What the published research tested: ratios of 2 to 1 (octave) and 3 to 1 between rhythms such as theta and alpha. The golden ratio has not been tested in that research. Looking for golden ratio alignment is this app\'s own hypothesis, a frontier idea that you can explore with the chance level beside it.',
  found:
    'How rare it is: we ran 51 hours of public recordings through this same engine, experienced meditators included. A golden cascade showed for 13 seconds in all, and never on a Muse. Nobody in them was training for it. If yours stays empty, nothing is broken. If it fills, you have seen something few recordings hold.',
  winter:
    'One reading, associated with Dan Winter, takes a high golden ratio alignment to indicate coherent, well-organised rhythmic activity.',
  mainstream:
    'The mainstream reading is that golden-ratio spacing is the most "irrational" spacing, and rhythms with such spacing are the least likely to lock onto one another, which keeps them from synchronizing.',
  stance: 'The app measures the alignment and takes no side between these readings.',
  history:
    'Session history logs each stretch in which a golden ratio, octave or combined state held, from the engine\'s own frames, with the chance level alongside. The published research tested 2:1 and 3:1; golden ratio alignment is this app\'s own hypothesis.',
};

export const SIGNATURES_SCIENCE =
  'Four dry sensors cannot read emotions in general, and the evidence for doing so is weak. Everything on the Signatures screen is learned from blocks you mark yourself and checked on sessions it has not seen. Until then it says "still learning".';

export const LOCKING_NOTE =
  'Left-right locking: all four sensors share one reference electrode, which inflates measured locking between them, and locking at zero delay cannot be told apart from that shared reference. Read the match as a rough guide, not as proof of two sides working together.';

export const FRONTAL_BALANCE_NOTE =
  'Approach Balance: on a Muse the forehead sensors sit near, not at, the classic frontal sites, the measure is noisy, and eye movements dominate the forehead. That is why the program keeps the eyes closed and still and removes blinks.';

export const BREATH_GUIDE_NOTE =
  'The breath guide is a pacing sound, not a measurement. It sets a rhythm to breathe with; what the app measures is your actual breathing and heart rhythm.';

export const CHILD_CALIBRATION_NOTE =
  'Children\'s alpha rhythm sits lower than adults\' and shifts as they grow. Until a child\'s own alpha frequency has been measured in the Calibration program, the band names and the chance level use adult defaults, so they are approximate.';

/** What the app was fed to find its false claims (app/e2e/null-study.test.ts), and what each reading is not. */
export const LEARN_NOT_YOU: LearnTopic = {
  id: 'not-you',
  title: 'What isn\'t you',
  blurb: 'How we find out what is real: take away everything that is not.',
  paragraphs: [
    'A reading is only worth trusting if it stays dark when there is nothing to see. So we feed the app things that are not a brain at rest: pure noise, a heartbeat beside a brain it has never met, and the left side of one person joined to the right side of another. Whatever still lights up is false, and gets fixed.',
    'In noise, delta, gamma, beta, golden ratio and octave never lit, and theta and alpha lit less than 1 percent of the time. The brain-heart link once lit 43 percent of the time beside a heart it had nothing to do with, because it only had to beat the average of chance. Now it has to beat 95 in 100 chance draws, twice over, and lights 1 percent of the time.',
    'Alpha is not blinking, and not wishing: it rises when you close your eyes, in most people, on a real Muse.',
    'Gamma is not a tight jaw. Muscle makes a wide blur at the same speed, so only a clear, narrow rhythm counts.',
    'Left and right is a match, not two halves talking. All four sensors share one reference, so the app can see that both ears carry the same alpha, and cannot see whether one side answers the other.',
    'You can do this yourself. Lay the headset on a table and open the room scanner in Lab. That is the room. What is there when you put it on, and gone when you take it off, is you.',
  ],
};

/**
 * Topics contributed by other parts of the app (for example the calm ladder's science notes).
 * Add a `LearnTopic` here; the Learn screen lists every entry.
 */
export const EXTRA_TOPICS: LearnTopic[] = [
  LEARN_SENTICS,
  LEARN_DEPTHS,
  LEARN_BRAIN_AGE,
  LEARN_NOT_YOU,
  {
    id: 'calm-ladder',
    title: LADDER_INFO.title,
    blurb: 'How the calm ladder reads your heart, breath and brain, and where polyvagal science stands.',
    paragraphs: [LADDER_INFO.howItReads, LADDER_INFO.science],
    sources: ['Porges 2007', 'Grossman et al. 2026'],
  },
  {
    id: 'heart-readings',
    title: 'Heart readings',
    blurb: 'How each heart reading is measured and how strong the evidence behind it is.',
    paragraphs: HEART_INFO.map((e) => `${e.title}. ${e.what} ${e.how} ${EVIDENCE_WORDS[e.evidence]}: ${e.evidenceText}`),
    sources: [...new Set(HEART_INFO.flatMap((e) => e.sources))],
  },
  { id: 'mind-index', title: 'Calm, neutral and active', blurb: 'How the mind feedback reads calm from your brainwaves.', paragraphs: LEARN_MIND_INFO },
  { id: 'headset-body', title: 'Body, breath, pulse and light', blurb: 'Stillness, breathing, head position, pulse, focus and blood oxygen from the headset.', paragraphs: LEARN_HEADSET_INFO },
  { id: 'soundscapes', title: 'Soundscapes and feedback', blurb: 'What each sound follows, and what this app never does with sound.', paragraphs: LEARN_SOUND_INFO },
  { id: 'sleep', title: SLEEP_INFO_TITLE, blurb: 'How the night is read: stages, smart fade and smart wake-up.', paragraphs: SLEEP_INFO },
];
