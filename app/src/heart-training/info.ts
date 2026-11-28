/**
 * The Info and tutorial content for the heart readings. The immersive screens carry no evidence
 * labels or hedges (the person's rule, 2026-11-28); everything about method, evidence strength and
 * limits lives here, shown only when someone opens "About these readings".
 */
export interface InfoEntry {
  id: string;
  title: string;
  what: string;
  how: string;
  evidence: 'A' | 'B' | 'C' | 'F';
  evidenceText: string;
  sources: string[];
}

export const HEART_INFO: InfoEntry[] = [
  { id: 'vagal_tone', title: 'Vagal tone', what: 'How strongly the vagus nerve slows and steadies your heart at rest.', how: 'ln RMSSD over the last 60 s of clean beats; the vagal index puts it on 0-100 (ln RMSSD x 100 / 6.5).', evidence: 'A', evidenceText: 'An established measure of vagal activity. What a given number means differs between people, so the app compares you with yourself.', sources: ['Shaffer and Ginsberg 2017', 'Task Force 1996'] },
  { id: 'rsa', title: 'Breathing wave (RSA)', what: 'The rise and fall of heart rate with each breath.', how: 'ln power of beat intervals in 0.12-0.40 Hz (wider for children), and peak-to-trough size from the band-passed intervals.', evidence: 'A', evidenceText: 'Standard laboratory measure; breathing rate and depth also change it.', sources: ['Allen, Chambers and Towers 2007', 'Porges 2007'] },
  { id: 'readiness', title: 'Morning readiness', what: "This morning's vagal tone against your own rolling baseline, as 1 to 10.", how: 'Baseline: mean of your last 7 mornings; spread: SD of your last 60; score = 6.5 + 2.5 x z, limited to 1-10. Normal range: baseline +- 0.5 SD.', evidence: 'A', evidenceText: 'ln RMSSD against a personal baseline is well established for day-to-day monitoring. The 1-10 mapping is ours. It is not a medical assessment.', sources: ['Plews et al. 2013', 'Elite HRV relative balance score (method idea)'] },
  { id: 'coherence', title: 'Heart coherence', what: 'How much of your heart rhythm sits in one smooth slow wave.', how: 'Coherence ratio = power within 0.015 Hz of the tallest 0.04-0.26 Hz peak / remaining 0.0033-0.4 Hz power, over 64 s; score = ln(1 + ratio). Four challenge levels at 0.4, 0.69, 1.1 and 1.6.', evidence: 'B', evidenceText: 'A published measure; claims about wider benefits of coherence training are weaker.', sources: ['McCraty et al. 2009'] },
  { id: 'vagal_brake', title: 'Vagal brake test', what: 'How much the breathing wave eases under a short challenge, and how far it returns.', how: 'Rest reading: 60 s window at the end of rest. Challenge: window ending 60 s into counting. Recovery: window ending 120 s into recovery. Withdrawal = rest - challenge; recovery share = (recovery - challenge) / withdrawal. Breathing changes over 3 a minute are flagged.', evidence: 'B', evidenceText: 'Good reliability in laboratory studies; not a diagnosis of anything.', sources: ['Muhtadie et al. 2014'] },
  { id: 'interoception', title: 'Heartbeat sense', what: 'How closely you can feel your own heartbeat.', how: 'Three counting rounds (25, 45, 35 s). Accuracy = 1 - |actual - counted| / actual, averaged. Rounds with unclear beats are skipped.', evidence: 'B', evidenceText: 'The classic interoception task; reliability is modest and knowing your heart rate can help the count.', sources: ['Schandry 1981', 'Garfinkel et al. 2015'] },
  { id: 'experiments', title: 'Personal experiments', what: 'Whether a tag goes with a different morning reading for you.', how: 'Difference in mean ln RMSSD, 90% bootstrap interval and permutation p (2,000 resamples, fixed seed). Needs 5 mornings in each group; "about the same" unless the interval excludes zero.', evidence: 'B', evidenceText: 'Sound single-case statistics. A link in your data does not prove the tag caused it.', sources: [] },
  { id: 'brain_heart', title: 'Brain-heart coherence', what: 'Heart coherence, calm alpha and brain-heart coupling holding together.', how: 'On after coherence score >= 0.69, temporal alpha >= 3 dB above background and coupling p <= 0.05 against time-shifted surrogates all hold for 10 s; off after 5 s of any failing.', evidence: 'F', evidenceText: 'Frontier: each part is an established measure; the combined state is our own idea to explore.', sources: ['McCraty et al. 2009', 'Klimesch 2018'] },
  { id: 'ratio_map', title: 'Heart-brain ratio map', what: 'Whether heart, breath, the slow heart wave and brain rhythms sit in golden ratio or octave steps.', how: 'Each pair\'s ratio is tested against phi^n and 2^n at 3% tolerance. Chance per pair = 2 ln(1.03) / ln(step): about 12% for golden ratio, 8.5% for octave. Binomial tail for the count; pairs share rhythms so p is a guide.', evidence: 'F', evidenceText: 'Frontier: our own extension of the cascade engine, always computed with its chance level.', sources: [] },
  { id: 'exhale', title: 'Exhale and inhale', what: 'How strongly out-breaths slow the heart and in-breaths speed it.', how: 'Mean lengthening and shortening of successive clean beat intervals over the last minute.', evidence: 'C', evidenceText: 'A simple descriptive reading; not yet validated as its own measure.', sources: [] },
  { id: 'hep', title: 'Heartbeat-evoked response', what: "The brain's small response to each heartbeat.", how: 'EEG averaged 200-600 ms after each beat against randomly shifted beats (200 surrogates). Headset pulse timing is moved 200 ms earlier for pulse transit.', evidence: 'F', evidenceText: 'Frontier on this headset: the response is usually measured at the top-centre of the head, and 64 Hz pulse timing blurs it.', sources: ['Minenko et al. 2025', 'Zaccaro et al. 2024'] },
];

export const EVIDENCE_WORDS: Record<InfoEntry['evidence'], string> = {
  A: 'Well established',
  B: 'Supported, with limits',
  C: 'Early or mixed evidence',
  F: 'Frontier',
};
