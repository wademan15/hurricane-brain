/**
 * How sleep tracking works: the method and its limits, in plain words. Info only (owner rule:
 * caveats live in info files and the Learn section, never on the immersive screens). Shown in the
 * Sleep screen's info section and in Learn.
 */
export const SLEEP_INFO_TITLE = 'How sleep tracking works';

export const SLEEP_INFO: string[] = [
  "Every 30 seconds the app reads the headband's forehead and ear sensors, the pulse sensor and the movement sensor, and scores the stretch as awake, light, deep or REM using rules modelled on the sleep-lab scoring manual: slow waves for deep sleep, spindles and K-complexes for light sleep, eye movements with the lowest muscle tone for REM, alpha rhythm, muscle and movement for waking. Each stretch carries a confidence.",
  'A sleep lab uses more sensors in other places on the head, so these stages are an estimate, not a medical sleep test, and nothing here is a diagnosis. The method has not yet been compared with a sleep lab or tuned on real nights.',
  'The night signals (lucid-dream windows, the drift into sleep, sleep cycles, slow-wave rhythm, spindles) are exploratory readings with no established accuracy. A lucid-dream window is a stretch of late-night REM with dense eye movements, where lucid dreams are most often reported; it is only marked, never acted on.',
  'The sleep score adds duration (40 points against your sleep goal), efficiency (20), deep sleep share (15, full at 20%), REM share (15, full at 22%) and few wake-ups (10). The weights are a design choice, and deep sleep naturally falls with age.',
  'Everything stays on this device. With the raw recording setting off, only the 30-second summaries are stored.',
];
