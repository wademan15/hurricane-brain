/**
 * The orb on Home: the Cohereah O with its gold point, alive with measured signal. Its ring is cut
 * into one arc per sensor, lit while that sensor has usable contact. The gold point glows with the
 * golden ratio cascade above chance, the violet halo with the octave cascade. With no data it rests,
 * still, as the logo. Nothing moves unless a measured value moved (CLAUDE.md rule 1).
 */
import type { OrbProps } from '../direction';

const R = 36;
const C = 2 * Math.PI * R;

export function LiveOrb({ sig, state, onClick, label, sublabel, disabled, testId }: OrbProps) {
  const n = sig?.sensors.length ?? 4;
  const gap = 4;
  const seg = C / n - gap;
  const phi = sig?.phi ?? 0;
  const oct = sig?.oct ?? 0;
  const ariaLabel = label ? (sublabel ? `${label} ${sublabel}` : label) : undefined;
  return (
    <button
      type="button"
      className={`orb orb-${state} ${sig?.phiActive ? 'phi-on' : ''} ${sig?.octActive ? 'oct-on' : ''}${label ? ' has-label' : ''}`}
      style={{ ['--o-phi' as string]: phi, ['--o-oct' as string]: oct }}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      data-testid={testId}
    >
      <div className="orb-halo" aria-hidden="true" />
      <div className="orb-core" aria-hidden="true" />
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <radialGradient id="orb-glass" cx="50%" cy="30%" r="70%">
            <stop offset="0" stopColor="var(--surface-3)" stopOpacity="0.9" />
            <stop offset="0.7" stopColor="var(--surface)" stopOpacity="0.85" />
            <stop offset="1" stopColor="var(--bg)" stopOpacity="0.95" />
          </radialGradient>
          <linearGradient id="orb-sheen" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--text)" stopOpacity="0.16" />
            <stop offset="0.5" stopColor="var(--text)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {/* bezel: 60 hairline ticks, every fifth longer, like an instrument dial */}
        <g className="orb-ticks">
          {Array.from({ length: 60 }, (_, i) => {
            const a = (i / 60) * Math.PI * 2;
            const r1 = i % 5 === 0 ? 45.2 : 46.3;
            return <line key={i} x1={50 + Math.sin(a) * r1} y1={50 - Math.cos(a) * r1} x2={50 + Math.sin(a) * 48} y2={50 - Math.cos(a) * 48} />;
          })}
        </g>
        <circle className="orb-body" cx="50" cy="50" r="42.5" fill="url(#orb-glass)" />
        <circle cx="50" cy="50" r="42.5" fill="url(#orb-sheen)" />
        <circle className="orb-hair" cx="50" cy="50" r="42.5" />
        <circle className="orb-hair inner" cx="50" cy="50" r="24" />
        {sig
          ? sig.sensors.map((s, i) => (
              <circle
                key={s.name}
                className={`orb-arc ${s.usable ? 'on' : 'off'}`}
                cx="50"
                cy="50"
                r={R}
                fill="none"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeDasharray={`${seg} ${C - seg}`}
                strokeDashoffset={-(i * (C / n)) + C / 4 - gap / 2}
              />
            ))
          : <circle className="orb-ring" cx="50" cy="50" r={R} fill="none" strokeWidth="1.6" />}
        <circle className="orb-point" cx="50" cy={label ? 36 : 50} r={4.2 + 1.6 * phi} />
      </svg>
      {label ? (
        <span className="orb-label">
          <span className="orb-cta">{label}</span>
          {sublabel ? <span className="orb-sub">{sublabel}</span> : null}
        </span>
      ) : null}
    </button>
  );
}
