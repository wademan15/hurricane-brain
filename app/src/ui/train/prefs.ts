/** Per-viewer conveniences for the Train screen: the chosen length and the last state trained. */
import type { SoundStateKey } from '../../audio/settings';
import { TRAIN_DEFAULT_MIN, TRAIN_LENGTHS_MIN, TRAIN_STATE_BY_KEY } from './states';

const LEN = 'cohereah.train.minutes';
const LAST = 'cohereah.train.last';

export function trainMinutes(): number | null {
  try {
    const v = localStorage.getItem(LEN);
    if (v === 'open') return null;
    const n = Number(v);
    return TRAIN_LENGTHS_MIN.includes(n) ? n : TRAIN_DEFAULT_MIN;
  } catch {
    return TRAIN_DEFAULT_MIN;
  }
}
export function setTrainMinutes(m: number | null): void {
  try { localStorage.setItem(LEN, m === null ? 'open' : String(m)); } catch { /* storage off: the default is used */ }
}
export function lastTrained(): SoundStateKey | null {
  try {
    const v = localStorage.getItem(LAST) as SoundStateKey | null;
    return v && TRAIN_STATE_BY_KEY[v] ? v : null;
  } catch {
    return null;
  }
}
export function setLastTrained(k: SoundStateKey): void {
  try { localStorage.setItem(LAST, k); } catch { /* storage off */ }
}
