/**
 * The brain-heart link, live (engine link frames, four a second; shown at four a second): the
 * heart's Mayer wave, how closely the brain's infra-slow waves follow it (with the chance level
 * beside every coupling value), the power factor, the phi^9 bridge and sea surface heat. Shown
 * only while link frames arrive (a heart sensor is on); "not measured" with its reason otherwise.
 */
import { useEffect, useState } from 'react';
import type { LinkFrame, Measured } from '../../engine/frames';
import { Card } from '../components/kit';
import { useServices } from '../state/app';

const STALE_S = 2;
const notm = (w: string) => `not measured (${w.replace(/_/g, ' ')})`;
const num = (m: Measured, dp = 2) => (m.v === null ? notm(m.why) : m.v.toFixed(dp));
const vsChance = (v: Measured, c: Measured, p?: Measured) =>
  v.v === null ? notm(v.why) : `${v.v.toFixed(2)}, chance ${num(c)}${p && p.v !== null ? (p.v < 0.05 ? ', above chance' : ', within chance') : ''}`;

function useLink(): LinkFrame | null {
  const { controller } = useServices();
  const [, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [controller]);
  const l = controller.hub.latestLink();
  if (!l || performance.now() / 1000 - l.at > STALE_S) return null;
  return l.frame;
}

export function LinkCard() {
  const f = useLink();
  if (!f) return null;
  const src = f.heart_source === 'chest_strap' ? 'chest strap' : f.heart_source === 'headset_ppg' ? 'headset pulse' : 'no heart signal';
  return (
    <Card>
      <h2 className="h-sm" data-info="The heart's slow 0.1 Hz wave against the brain's slowest waves, over the last minute, with the chance level from the same brain signal with its timing scrambled.">Brain-heart link</h2>
      <dl className="kv" data-testid="link-readout">
        <dt>Heart from</dt>
        <dd>{src}</dd>
        <dt>Mayer wave<div className="small dim">Heart rhythm near 0.1 Hz, and how much of it</div></dt>
        <dd>{f.f_lf.v === null ? notm(f.f_lf.why) : `${f.f_lf.v.toFixed(3)} Hz, ${num(f.mayer)}`}</dd>
        <dt>Golden ratio alignment, heart<div className="small dim">Breath peak over Mayer peak</div></dt>
        <dd>{vsChance(f.golden_lf_hf, f.golden_lf_hf_chance)}</dd>
        <dt>Phase locking<div className="small dim">Brain slow waves with the heart</div></dt>
        <dd data-testid="link-plv">{vsChance(f.plv, f.plv_chance, f.plv_p)}</dd>
        <dt>Coherence</dt>
        <dd>{vsChance(f.coherence, f.coherence_chance, f.coherence_p)}</dd>
        <dt>Power factor</dt>
        <dd>{num(f.power_factor)}</dd>
        <dt>Bridge to alpha<div className="small dim">Alpha peak over Mayer peak, 9 golden steps</div></dt>
        <dd>{vsChance(f.bridge, f.bridge_chance)}</dd>
        <dt>Sea surface heat<div className="small dim">Combined link, smoothed over 15 s</div></dt>
        <dd>{num(f.sst)}</dd>
      </dl>
    </Card>
  );
}
