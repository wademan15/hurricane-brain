/** Learn content for the brain age reading. Numbers: docs/research/brain-age.md. */
import type { LearnTopic } from '../learn/content';

export const LEARN_BRAIN_AGE: LearnTopic = {
  id: 'brain-age',
  title: 'Brain age',
  blurb: 'Where the number comes from, how close it gets, and what it is good for.',
  paragraphs: [
    'Resting brainwaves change slowly through adult life. The app learned how from public recordings of 608 healthy people aged 20 to 70, sitting with their eyes closed, using only the four places a Muse touches. It then reads your three minutes the same way, on your device.',
    'How close it gets: for people it had never seen, it was off by 9 to 10 years on average, both in the lab it learned from and in a second lab with other equipment. Guessing the average age for everyone would be off by about 12 to 13. So it does pick up age, but loosely. The range beside the number held the true age of about 8 in 10 people.',
    'It leans toward the middle. People in their twenties read about 36 on average, and people in their sixties about 52. A reading above or below your real age is therefore expected, and says nothing by itself about the health of your brain.',
    'One reading moves around. On real Muse 2 headsets, one-minute readings of the same person typically landed 6 or 7 years either side of their own average. Sleep, tension and how the band sits all play a part. That is why the app averages your last five readings. Look for a shift that lasts over many readings, not at one day.',
    'What is still open: the public Muse recordings do not come with ages, so the 9 to 10 years was measured on laboratory equipment. On a headband at home it could be further off.',
    'It learned from adults of 20 to 70, so it does not read the age of a child or a teenager. It is not a medical test and cannot find or rule out any condition.',
  ],
  sources: [
    'Dortmund Vital Study, OpenNeuro ds005385 (Wascher and others, CC0)',
    'Meditation vs thinking task, OpenNeuro ds003969 (CC0)',
    'HEROIC Muse 2 recordings, Zenodo 11493897 (CC BY 4.0)',
    'Age prediction from sleep and meditation with mobile EEG (PMC12272215)',
  ],
};
