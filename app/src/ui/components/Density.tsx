/**
 * One control for how much data every screen shows, from a calm picture that only moves with the
 * measurements to the full instrument (spectrum with its golden ratio and octave peaks, bands,
 * heart). It is the person's Readouts setting, reachable from the shell on every screen.
 */
import type { Appearance } from '../../storage';
import { useAppearance, useProfile, useServices } from '../state/app';

export const DENSITY: { value: Appearance['readouts']; label: string; bars: number }[] = [
  { value: 'minimal', label: 'Calm', bars: 1 },
  { value: 'standard', label: 'Balanced', bars: 2 },
  { value: 'full', label: 'Full data', bars: 3 },
];

export function DensityToggle() {
  const { profile: store } = useServices();
  const p = useProfile();
  const ap = useAppearance();
  const i = Math.max(0, DENSITY.findIndex((d) => d.value === ap.readouts));
  const cur = DENSITY[i]!;
  const next = DENSITY[(i + 1) % DENSITY.length]!;
  return (
    <button
      type="button"
      className="density-toggle"
      data-level={cur.value}
      aria-label={`Detail: ${cur.label}. Tap for ${next.label}`}
      data-info="How much data every screen shows: Calm is the picture alone, Balanced adds the key readings, Full data shows the spectrum, bands and everything measured."
      onClick={() => p && store.setAppearance(p.userId, { readouts: next.value })}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {[0, 1, 2].map((k) => (
          <rect key={k} x={4 + k * 6} y={16 - k * 5} width="3.2" height={4 + k * 5} rx="1.2" className={k < cur.bars ? 'on' : 'off'} />
        ))}
      </svg>
      <span>{cur.label}</span>
    </button>
  );
}
