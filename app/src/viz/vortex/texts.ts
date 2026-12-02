/**
 * Every word the vortex view shows, from the timeline's newest frame: the message over a calm
 * picture, the text alternative, the alignment readout and the list of confirmed rhythms.
 * Pure, so it is unit-tested without a canvas.
 */
import type { BandName, SlowFrame } from '../../engine/frames.ts';
import { calmReason } from '../bindings.ts';
import { reasonText } from '../reasons.ts';
import type { DriveMember } from './drive.ts';
import type { VortexTimeline } from './timeline.ts';

export interface AlignRow {
  label: string;
  kind: 'phi' | 'oct';
  value: string;
  chance: string;
}

export interface PeakRow {
  id: number;
  f: number;
  h: number;
  band: BandName;
  phi: boolean;
  oct: boolean;
}

export interface Texts {
  message: string | null;
  description: string;
  align: AlignRow[];
  peaks: PeakRow[];
}

const num = (v: number | null, digits = 2) => (v === null ? 'not measured' : v.toFixed(digits));

/** Confirmed members of the latest frame, as the drive sees them, with their chain membership. */
export function peaksOf(slow: SlowFrame, members: DriveMember[], chains: { kind: 'phi' | 'oct'; idx: number[] }[]): PeakRow[] {
  return members.map((m, i) => ({
    id: m.id,
    f: m.f,
    h: m.h,
    band: slow.tracks.find((t) => t.id === m.id)?.band ?? 'alpha',
    phi: chains.some((c) => c.kind === 'phi' && c.idx.includes(i)),
    oct: chains.some((c) => c.kind === 'oct' && c.idx.includes(i)),
  }));
}

/** Every word the view shows, from the timeline's newest frame. */
export function textsFor(tl: VortexTimeline, stale: boolean): Texts {
  const slow = tl.latest();
  if (!slow) return { message: 'No data', description: 'Vortex: no data.', align: [], peaks: [] };
  const target = tl.target();
  const peaks = peaksOf(slow, target.members as DriveMember[], target.chains);
  const c = slow.cascades;
  const ch = tl.chance;
  // Rule 3: golden ratio alignment beside octave alignment, each with the chance level computed by the same procedure.
  const align: AlignRow[] = [
    { label: 'Golden ratio alignment', kind: 'phi', value: num(c.phi.closeness.v), chance: num(c.phi.chance[ch].closeness.v) },
    { label: 'Octave alignment', kind: 'oct', value: num(c.octave.closeness.v), chance: num(c.octave.chance[ch].closeness.v) },
  ];
  if (stale) {
    return { message: `No data: ${reasonText('stale').replace(/^no data: /, '')}`, description: 'Vortex: no data, frames stopped arriving.', align, peaks };
  }
  if (!peaks.length) {
    const why = reasonText(calmReason(slow));
    // No usable channel: the words of the app's own signal line ("Signal not usable"), with the reason.
    const noSignal = slow.quality.length > 0 && slow.quality.every((q) => !q.usable);
    const message = noSignal ? `Signal not usable (${why})` : `Calm water: ${why}`;
    return { message, description: `Vortex: calm water, ${why}.`, align, peaks };
  }
  const nPhi = peaks.filter((p) => p.phi).length;
  const nOct = peaks.filter((p) => p.oct).length;
  const n = peaks.length;
  const description =
    `Vortex: ${n} confirmed rhythm${n === 1 ? '' : 's'}; ` +
    `${nPhi >= 2 ? `golden ratio chain of ${nPhi}` : 'golden ratio: none'}; ` +
    `${nOct >= 2 ? `octave chain of ${nOct}` : 'octave: none'}` +
    `${slow.states.both.active ? '; both at once' : ''}.`;
  return { message: null, description, align, peaks };
}
