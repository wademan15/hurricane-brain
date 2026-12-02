/**
 * Golden ratio alignment beside octave alignment and the chance level (CLAUDE.md rule 3), from the
 * latest slow frame: each closeness on a dial with a tick at the chance line, the closeness only 1 in 20
 * random peak sets reach by the same procedure (chance A `ref_closeness`, spec 8.5).
 */
import type { LiveSignal } from '../state/liveSignal';

function Dial({ v, chance, kind, label, steps }: { v: number | null; chance: number | null; kind: 'phi' | 'oct'; label: string; steps: number }) {
  const C = 2 * Math.PI * 26;
  const a = chance === null ? null : chance * 360 - 90;
  return (
    <div className={`align-dial ${kind}`}>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle className="track" cx="32" cy="32" r="26" />
        {v !== null ? <circle className="fill" cx="32" cy="32" r="26" strokeDasharray={`${v * C} ${C}`} /> : null}
        {a !== null ? <line className="chance" x1={32 + Math.cos((a * Math.PI) / 180) * 21} y1={32 + Math.sin((a * Math.PI) / 180) * 21} x2={32 + Math.cos((a * Math.PI) / 180) * 31} y2={32 + Math.sin((a * Math.PI) / 180) * 31} /> : null}
      </svg>
      <span className="align-v">{v === null ? <span aria-label="not measured">–</span> : v.toFixed(2)}</span>
      <span className="align-l">{label}</span>
      <span className="align-s">{v === null ? 'no aligned peaks' : `${steps} step${steps === 1 ? '' : 's'}`}</span>
    </div>
  );
}

export function AlignTrio({ align }: { align: LiveSignal['align'] }) {
  return (
    <div className="align-trio" role="group" aria-label="Golden ratio alignment, octave alignment and the chance level" data-info="How closely your brainwave peaks line up in golden ratio and in octave steps, from 0 to 1. The tick on each dial is what only 1 in 20 sets of random peaks reach, measured the same way: above the tick is above chance.">
      <Dial v={align.phi} chance={align.chancePhi} kind="phi" label="Golden ratio" steps={align.phiSteps} />
      <Dial v={align.oct} chance={align.chanceOct} kind="oct" label="Octave" steps={align.octSteps} />
      <div className="align-dial chance-cell">
        <span className="align-v">{align.chancePhi === null ? '–' : align.chancePhi.toFixed(2)}<small> / </small>{align.chanceOct === null ? '–' : align.chanceOct.toFixed(2)}</span>
        <span className="align-l">Chance</span>
        <span className="align-s">random peaks, golden / octave</span>
      </div>
    </div>
  );
}
