/**
 * The person's own cascades as nested rings. Every confirmed peak is a faint ring at its frequency
 * (one shared log scale, fixed edges, so the same frame always draws the same picture). The golden
 * ratio cascade's member peaks are gold rings, the octave cascade's violet, so each aligned step
 * is an even gap between neighbouring rings of one colour. A chain whose state is active is
 * locked: its rings thicken and glow. Beside it: both chains' steps and closeness, and the chance
 * closeness from the same procedure (rule 3). No frame, no rings (rule 1).
 */
import type { SlowFrame } from '../../engine/frames';
import { chanceLineOf } from '../state/liveSignal';

/** Fixed display edges of the log-frequency radius, Hz. */
const F_LO = 2;
const F_HI = 45;
const R_IN = 18;
const R_OUT = 122;

export interface RingSet {
  /** Every confirmed peak, Hz, lowest first. */
  peaks: number[];
  phi: { members: number[]; steps: number; locked: boolean; closeness: number | null; chance: number | null };
  octave: { members: number[]; steps: number; locked: boolean; closeness: number | null; chance: number | null };
}

const fin = (v: number | null | undefined): number | null => (v === null || v === undefined || !Number.isFinite(v) ? null : v);

export function ringsOf(f: SlowFrame): RingSet {
  const hz = (id: number) => fin(f.tracks.find((t) => t.id === id)?.freq.v);
  const chain = (k: 'phi' | 'octave') => {
    const c = f.cascades[k];
    return {
      members: c.tracks.map(hz).filter((v): v is number => v !== null),
      steps: c.steps,
      locked: !!f.states[k]?.active,
      closeness: fin(c.closeness.v),
      chance: chanceLineOf(c),
    };
  };
  const peaks = f.tracks
    .filter((t) => t.state === 'confirmed')
    .map((t) => fin(t.freq.v))
    .filter((v): v is number => v !== null && v > 0)
    .sort((a, b) => a - b);
  return { peaks, phi: chain('phi'), octave: chain('octave') };
}

export function radiusOf(hz: number): number {
  const x = (Math.log(hz) - Math.log(F_LO)) / (Math.log(F_HI) - Math.log(F_LO));
  return R_IN + Math.max(0, Math.min(1, x)) * (R_OUT - R_IN);
}

const two = (v: number | null) => (v === null ? '–' : v.toFixed(2));
const stepsText = (n: number) => (n === 1 ? '1 step' : `${n} steps`);

export function CascadeRings({ rings }: { rings: RingSet | null }) {
  const phiSet = new Set(rings?.phi.members ?? []);
  const octSet = new Set(rings?.octave.members ?? []);
  return (
    <div className="cr" data-testid="cascade-rings" data-phi-steps={rings?.phi.steps ?? ''} data-oct-steps={rings?.octave.steps ?? ''}>
      <svg viewBox="-130 -130 260 260" className="cr-svg" aria-hidden="true">
        <circle r="4" className="cr-core" />
        {(rings?.peaks ?? []).filter((p) => !phiSet.has(p) && !octSet.has(p)).map((p) => (
          <circle key={`p${p}`} r={radiusOf(p)} className="cr-peak" />
        ))}
        {(rings?.octave.members ?? []).map((p) => (
          <circle key={`o${p}`} r={radiusOf(p)} className={`cr-oct${rings?.octave.locked ? ' cr-lock' : ''}`} />
        ))}
        {(rings?.phi.members ?? []).map((p) => (
          <circle key={`g${p}`} r={radiusOf(p)} className={`cr-phi${rings?.phi.locked ? ' cr-lock' : ''}`} />
        ))}
      </svg>
      <dl className="cr-read">
        <div className={`cr-row cr-row-phi${rings?.phi.locked ? ' on' : ''}`}>
          <dt>Golden ratio</dt>
          <dd>{rings ? `${stepsText(rings.phi.steps)} · ${two(rings.phi.closeness)} vs chance ${two(rings.phi.chance)}` : '–'}</dd>
        </div>
        <div className={`cr-row cr-row-oct${rings?.octave.locked ? ' on' : ''}`}>
          <dt>Octave</dt>
          <dd>{rings ? `${stepsText(rings.octave.steps)} · ${two(rings.octave.closeness)} vs chance ${two(rings.octave.chance)}` : '–'}</dd>
        </div>
      </dl>
    </div>
  );
}
