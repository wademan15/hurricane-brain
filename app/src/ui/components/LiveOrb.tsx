/**
 * The orb on Home: the Cohereah O with its gold point, alive with measured signal. Its ring is cut
 * into one arc per sensor, lit while that sensor has usable contact. The gold point glows with the
 * golden ratio cascade above chance, the violet halo with the octave cascade. With no data it rests,
 * still, as the logo. Nothing moves unless a measured value moved (CLAUDE.md rule 1).
 */
import type { LiveSignal } from '../state/liveSignal';

const R = 37.4;
const C = 2 * Math.PI * R;

export function LiveOrb({ sig, state, onClick }: { sig: LiveSignal | null; state: 'rest' | 'busy' | 'live'; onClick?: () => void }) {
  const n = sig?.sensors.length ?? 4;
  const gap = 3.2;
  const seg = C / n - gap;
  const phi = sig?.phi ?? 0;
  const oct = sig?.oct ?? 0;
  return (
    <div
      className={`orb orb-${state} ${sig?.phiActive ? 'phi-on' : ''} ${sig?.octActive ? 'oct-on' : ''}`}
      style={{ ['--o-phi' as string]: phi, ['--o-oct' as string]: oct }}
      onClick={onClick}
      aria-hidden="true"
    >
      <div className="orb-halo" />
      <div className="orb-core" />
      <svg viewBox="0 0 100 100">
        <defs>
          <radialGradient id="orb-fill" cx="50%" cy="42%" r="60%">
            <stop offset="0" stopColor="var(--surface-3)" />
            <stop offset="1" stopColor="var(--bg)" />
          </radialGradient>
        </defs>
        <circle cx="50" cy="50" r="45" fill="url(#orb-fill)" opacity="0.85" />
        {sig
          ? sig.sensors.map((s, i) => (
              <circle
                key={s.name}
                className={`orb-arc ${s.usable ? 'on' : 'off'}`}
                cx="50"
                cy="50"
                r={R}
                fill="none"
                strokeWidth="5.2"
                strokeLinecap="round"
                strokeDasharray={`${seg} ${C - seg}`}
                strokeDashoffset={-(i * (C / n)) + C / 4 - gap / 2}
              />
            ))
          : <circle className="orb-ring" cx="50" cy="50" r={R} fill="none" strokeWidth="5.2" />}
        <circle className="orb-point" cx="50" cy="50" r={9 + 3 * phi} />
      </svg>
    </div>
  );
}
