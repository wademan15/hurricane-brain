/**
 * For the Info / Tutorial section only, never the live screen or settings (immersion rule,
 * 2026-11-28): how Sentic touch works and where the science stands.
 */
export const SENTIC_INFO = {
  title: 'Sentic touch',
  howItWorks:
    'Each feeling has its own shape in time: anger is a quick hard push, grief a small weight that sinks slowly, joy a light touch that springs away. Cohereah reads the shape of each press, how deep, how long, which way the finger drifts, and answers with sound that follows your finger. Over time it learns your own way of expressing each feeling.',
  thePress:
    'On phones that sense force, press depth is real force. On most Android phones it is the size of the fingertip on the glass, which grows as you press harder. With a mouse or touchpad, slide down to press deeper. Sliding up (or right with a mouse) is reaching out; sliding down or left is drawing in.',
  theCycle:
    'The full cycle follows Manfred Clynes: stillness, anger, hate, grief, love, desire, joy and reverence, about three minutes each. A soft swell invites each press at uneven moments so the press stays a fresh expression. The gentle cycle leaves out anger, hate and desire. Children get the weather of feelings.',
  withHeadset:
    'With the headset on, each feeling becomes a labelled block of your own brain and heart measurements, compared with the opening stillness. After sessions on several days Cohereah can tell which of your feelings show a reliable signature, tested on sessions it has not seen.',
  science:
    'Manfred Clynes (1925 to 2020) proposed sentics in the 1970s. That feelings carry distinct touch shapes is well supported: in a 2018 study people recognised feelings from touchscreen presses 84% of the time and a computer 91% (Heraz and Clynes, JMIR Mental Health). That the shapes are identical across all cultures, and that sentic cycles bring lasting calm, rests on Clynes’ own reports and has not been tested in controlled trials. Your before and after check-ins show what it does for you. Cohereah is for wellbeing, not medical treatment.',
  safety:
    'Choose a gentle pace. If a hard feeling grows too strong, lift your finger, feel your feet, and take a long breath out. You can skip any feeling.',
};

/**
 * The Learn topic for Sentic touch, shaped like `LearnTopic` (app/src/learn/content.ts, PR #7).
 * Register it in EXTRA_TOPICS there; the live Sentic screen only links to #/learn/sentics.
 */
export const LEARN_SENTICS = {
  id: 'sentics',
  title: SENTIC_INFO.title,
  blurb: 'How feelings become shapes in a press, and what the research on sentics shows.',
  paragraphs: [SENTIC_INFO.howItWorks, SENTIC_INFO.thePress, SENTIC_INFO.theCycle, SENTIC_INFO.withHeadset, SENTIC_INFO.science, SENTIC_INFO.safety],
  sources: [
    'Clynes, Sentics: The Touch of Emotions, 1977',
    'Clynes, US patent 3,691,652, 1972',
    'Heraz and Clynes, JMIR Mental Health 5(3):e10104, 2018',
    'Gao, Bianchi-Berthouze and Meng, ACM TOCHI 19(4), 2012',
    'Repp, Music Perception 6(3), 1989; Thompson, Music Perception 7(1), 1989',
  ],
};
