/**
 * Learn section only (immersion rule, 2026-11-28): what the Depths readings compute and where
 * the science stands. Never imported by a live surface. Full research with equations:
 * docs/research/frontier-measures.md.
 */
export const DEPTH_INFO = {
  title: 'Depths',
  intro:
    'Depths reads how your brain organises itself rather than how much of each rhythm it makes. Each reading is computed once a second from the same clean signal the rest of Cohereah uses, and is "not measured" whenever the signal is not clean enough. Each is compared with your own start of the session, never with other people.',
  richness:
    'Richness is Lempel-Ziv complexity: the signal is turned into ones and zeros about its middle and the number of new patterns is counted, scaled so that random noise scores about 1 and a pure tone near 0. Layering is multiscale entropy: sample entropy summed over five time scales. Texture is the Higuchi fractal dimension. Evidence: complexity falls reliably in deep sleep and anaesthesia (grade B); differences between waking states such as meditation and mind-wandering are smaller and less consistent (grade C).',
  tide:
    'Tide is the aperiodic exponent, the slope of the 1/f background under the rhythms, fitted by the engine every quarter second. It steepens with sleep and anaesthesia and flattens with age and arousal (grade B). Reading it as the balance of excitation and inhibition comes from modelling work and is less certain (grade C).',
  edge:
    'Edge is detrended fluctuation analysis of the alpha amplitude, one value per second over the last five minutes. An exponent near 0.5 means no memory; 0.6 to 0.9 means long-range temporal correlations, which in models appear when a network sits near a critical point between order and disorder. The measure is well replicated in resting EEG (grade B); that the brain operates at criticality is an active field with competing views (grade C). It needs two clean minutes before it reads.',
  nesting:
    'Nesting is phase-amplitude coupling: the Tort modulation index of beta and gamma amplitude across the phase of theta, from the temporal electrodes. Its chance level comes from the same calculation on time-shifted copies of the amplitude, and a pair is called nested only when it beats that by three standard deviations. On dry scalp electrodes sharp waveforms and muscle can mimic coupling, so theta to gamma in particular is fragile (grade C).',
  bridges:
    'Bridges is the weighted phase lag index in the alpha band. It ignores zero-lag coupling, which on a Muse is mostly the shared reference electrode, and counts only consistent leads and lags (measure grade B). Chorus is the Kuramoto order parameter of all four alpha phases; it includes the shared reference, so it reads high on every headset and is best compared with your own earlier sessions.',
  quantum:
    'Quantum-inspired ideas appear in the research notes, not in readings. No scalp signal can detect quantum effects in the brain. Orchestrated objective reduction cannot be tested with EEG; quantum probability models of decision order effects can be tested with questionnaires; the Wigner-Ville distribution is a time-frequency tool whose name comes from quantum physics.',
  limits:
    'Four dry electrodes cannot map the cortex, so travelling waves, avalanches and integrated-information measures are left out or reduced to pairs. None of the thresholds has yet been tuned on real Muse recordings. Cohereah is for wellbeing, not diagnosis.',
};

export const LEARN_DEPTHS = {
  id: 'depths',
  title: DEPTH_INFO.title,
  blurb: 'Richness, tide, edge, nesting and bridges: what each depth reading computes and how solid it is.',
  paragraphs: [DEPTH_INFO.intro, DEPTH_INFO.richness, DEPTH_INFO.tide, DEPTH_INFO.edge, DEPTH_INFO.nesting, DEPTH_INFO.bridges, DEPTH_INFO.quantum, DEPTH_INFO.limits],
  sources: [
    'Lempel and Ziv, IEEE Trans Inf Theory 22, 1976; Schartner et al., PLoS One 10(8), 2015',
    'Costa, Goldberger and Peng, Phys Rev Lett 89, 068102, 2002',
    'Higuchi, Physica D 31, 1988',
    'Donoghue et al., Nature Neuroscience 23, 2020; Gao, Peterson and Voytek, NeuroImage 158, 2017',
    'Linkenkaer-Hansen et al., J Neurosci 21(4), 2001',
    'Tort et al., J Neurophysiol 104, 2010; Aru et al., Curr Opin Neurobiol 31, 2015',
    'Vinck et al., NeuroImage 55, 2011',
  ],
};
