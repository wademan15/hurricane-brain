/**
 * A playable first taste of golden ratio alignment. Two rhythms are two rings and two soft
 * tones. Slide to change the outer one. When their ratio lands on the golden ratio the rings
 * bloom gold; on 2 to 1 (the octave) they bloom violet. Everything moves only with the finger:
 * nothing animates on its own (rule 1). The two tones are the app's own tone voice (its harmonics,
 * room and ceiling), the same in both ears with no beat or pulse (rules 5 and 6), and the two
 * landings bloom differently: the golden ratio shimmer, or the octave voicing. A toy for the idea,
 * not a measurement.
 */
import { useEffect, useRef, useState } from 'react';

export const PHI = (1 + Math.sqrt(5)) / 2;
const MIN = 1.2;
const MAX = 2.4;
/** How close (in log units) counts as landed. */
const LAND = 0.018;

export type TunerHit = 'phi' | 'octave' | null;

export function hitOf(ratio: number): TunerHit {
  if (Math.abs(Math.log(ratio / PHI)) < LAND) return 'phi';
  if (Math.abs(Math.log(ratio / 2)) < LAND) return 'octave';
  return null;
}

/** 0..1 nearness to a target, for the glow. */
function near(ratio: number, target: number): number {
  const d = Math.abs(Math.log(ratio / target));
  return Math.max(0, 1 - d / 0.12);
}

/** The sound the tuner plays through: the app's audio engine (start from the gesture, then tuner()). */
export interface TunerVoice {
  start(): Promise<void>;
  tuner(c: { ratio: number; phi: number; octave: number } | null): void;
}

export function GoldenTuner({ onHit, voice = null, info = false }: { onHit?: (h: TunerHit) => void; voice?: TunerVoice | null; info?: boolean }) {
  const [ratio, setRatio] = useState(1.36);
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const hit = hitOf(ratio);
  const gold = near(ratio, PHI);
  const violet = near(ratio, 2);

  useEffect(() => { onHit?.(hit); }, [hit]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sound: the session's own tone voice follows the finger, and only while it is down.
  // A landing blooms as the golden ratio shimmer or the octave voicing, so the two sound different.
  const started = useRef(false);
  const begin = () => {
    if (!voice || started.current) return;
    started.current = true;
    void voice.start().catch(() => { started.current = false; });
  };
  useEffect(() => {
    if (!voice || !started.current) return;
    voice.tuner(dragging.current ? { ratio, phi: hit === 'phi' ? 1 : 0, octave: hit === 'octave' ? 1 : 0 } : null);
  });
  useEffect(() => () => voice?.tuner(null), [voice]);

  const fromX = (clientX: number) => {
    const r = track.current?.getBoundingClientRect();
    if (!r) return;
    const f = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    setRatio(MIN + f * (MAX - MIN));
  };

  const inner = 54;
  const outer = inner * ratio;
  const scale = 118 / (inner * MAX);
  const ringA = inner * scale;
  const ringB = outer * scale;
  const pos = (ratio - MIN) / (MAX - MIN);
  const tick = (v: number) => `${((v - MIN) / (MAX - MIN)) * 100}%`;
  const glowColor = gold >= violet ? `rgba(217,178,99,${0.15 + gold * 0.7})` : `rgba(160,150,240,${0.15 + violet * 0.7})`;

  return (
    <div className={`gt ${hit ? `gt-hit gt-${hit}` : ''}`} data-testid="golden-tuner" data-hit={hit ?? ''}>
      <svg viewBox="-130 -130 260 260" className="gt-rings" aria-hidden="true" data-info={info ? 'rings' : undefined}>
        <defs>
          <radialGradient id="gt-bloom">
            <stop offset="0" stopColor={gold >= violet ? '#f3d58f' : '#c3b8ff'} stopOpacity={Math.max(gold, violet) * 0.55} />
            <stop offset="1" stopColor="#000" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle r={ringB + 12} fill="url(#gt-bloom)" />
        <circle r={ringA} fill="none" stroke="#f6f1e6" strokeOpacity="0.75" strokeWidth="2" />
        <circle r={ringB} fill="none" stroke={glowColor} strokeWidth={2 + Math.max(gold, violet) * 4} />
        <circle r="5" fill="#d9b263" />
      </svg>
      <div className="gt-read" aria-live="polite">
        <span className="gt-num">{ratio.toFixed(3)}</span>
        <span className="gt-name">{hit === 'phi' ? 'Golden ratio' : hit === 'octave' ? 'Octave' : ' '}</span>
      </div>
      <div
        className="gt-track"
        data-info={info ? 'slider' : undefined}
        ref={track}
        role="slider"
        tabIndex={0}
        aria-label="Ratio between the two rhythms"
        aria-valuemin={MIN}
        aria-valuemax={MAX}
        aria-valuenow={Number(ratio.toFixed(3))}
        aria-valuetext={`${ratio.toFixed(3)}${hit === 'phi' ? ', golden ratio' : hit === 'octave' ? ', octave' : ''}`}
        onPointerDown={(e) => {
          begin();
          dragging.current = true;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          fromX(e.clientX);
        }}
        onPointerMove={(e) => { if (dragging.current) fromX(e.clientX); }}
        onPointerUp={() => { dragging.current = false; setRatio((r) => r + 0); }}
        onPointerCancel={() => { dragging.current = false; setRatio((r) => r + 0); }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.05 : 0.005;
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') setRatio((r) => Math.min(MAX, r + step));
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') setRatio((r) => Math.max(MIN, r - step));
          else return;
          e.preventDefault();
        }}
      >
        <span className="gt-mark gt-mark-phi" style={{ left: tick(PHI) }} aria-hidden="true">φ</span>
        <span className="gt-mark gt-mark-oct" style={{ left: tick(2) }} aria-hidden="true">2</span>
        <span className="gt-thumb" style={{ left: `${pos * 100}%` }} aria-hidden="true" />
      </div>
    </div>
  );
}
