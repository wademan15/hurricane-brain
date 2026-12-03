/**
 * The five-stage fast branch, live (engine cascade frames, 16 a second; shown at 4 a second).
 * Golden and octave chains with their chance levels beside them, your own golden ladder, internal
 * coherence (the 2nd-order spectrum), front against back, left with right, the muscle gate, and
 * the five values that drive the storm and the sound. Measured or "not measured"; nothing moves
 * unless a frame moved it.
 */
import { useEffect, useState } from 'react';
import type { CascadeFrame, ChainScore, Measured } from '../../engine/frames';
import { Card } from '../components/kit';
import { useServices } from '../state/app';

const STALE_S = 1.5;
const notm = (w: string) => `not measured (${w.replace(/_/g, ' ')})`;
const num = (m: Measured, dp = 2) => (m.v === null ? notm(m.why) : m.v.toFixed(dp));

function Bar({ v, label }: { v: number | null; label: string }) {
  if (v === null) return null;
  const f = Math.max(0, Math.min(1, v));
  return (
    <div role="img" aria-label={`${label}: ${v.toFixed(2)}`} style={{ height: 6, borderRadius: 3, background: 'var(--surface-3)', overflow: 'hidden', marginTop: 4 }}>
      <div style={{ width: `${(f * 100).toFixed(1)}%`, height: '100%', background: 'var(--accent)' }} />
    </div>
  );
}

function chainLine(c: ChainScore): string {
  if (c.index.v === null) return notm(c.index.why);
  const chain = c.length >= 2 ? `${c.length} peaks (${c.chain.map((f) => f.toFixed(2)).join(', ')} Hz)` : 'no linked peaks';
  const ch = c.chance.v === null ? '' : `, chance ${c.chance.v.toFixed(2)}`;
  const p = c.p.v === null ? '' : c.p.v < 0.05 ? ', above chance' : ', within chance';
  return `${chain}: ${c.index.v.toFixed(2)}${ch}${p}`;
}

export function useCascade(): CascadeFrame | null {
  const { controller } = useServices();
  const [, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [controller]);
  const l = controller.hub.latestCascade();
  if (!l || performance.now() / 1000 - l.at > STALE_S) return null;
  return l.frame;
}

const UNIFORMS: [keyof CascadeFrame['uniforms'], string, string][] = [
  ['eye_coherence', 'Eye', 'Golden ratio alignment above chance'],
  ['octave_intensity', 'Octave drive', 'Octave locking above chance'],
  ['wind_shear', 'Shear', 'Busy front over quiet back'],
  ['surface_drag', 'Drag', 'Muscle tension in the signal'],
  ['thermal_floor', 'Warmth', 'Slow delta share'],
];

export function CascadeCard() {
  const c = useCascade();
  if (!c) return null;
  const iaf = c.ladders.find((l) => l.name === 'iaf');
  const blinkOrWarm = c.why !== 'ok';
  return (
    <Card>
      <h2 className="h-sm" data-info="A fast, 2 second view: peaks over the 1/f background, golden and octave chains between them with their chance levels, and the five values that drive the storm and the sound.">Cascades, fast view</h2>
      {blinkOrWarm ? <p className="small dim" data-testid="cascade-why">{c.blink ? 'Paused for a blink.' : notm(c.why)}</p> : null}
      <dl className="kv" data-testid="cascade-readout">
        <dt>Peaks</dt>
        <dd>{c.peaks.length ? c.peaks.map((p) => p.f.toFixed(2)).join(', ') + ' Hz' : blinkOrWarm ? notm(c.why) : 'none confirmed'}</dd>
        <dt>Golden ratio alignment</dt>
        <dd data-testid="cascade-golden">{chainLine(c.golden)}</dd>
        <dt>Octave alignment</dt>
        <dd data-testid="cascade-octave">{chainLine(c.octave)}</dd>
        <dt>Your golden ladder<div className="small dim">From your own alpha peak</div></dt>
        <dd>{iaf && iaf.score.v !== null && iaf.f0.v !== null ? `${iaf.f0.v.toFixed(2)} Hz: ${iaf.score.v.toFixed(2)}, chance ${num(iaf.chance)}` : notm(iaf?.score.why ?? c.why)}</dd>
        <dt>Internal coherence<div className="small dim">Strongest spacing in the 2nd-order spectrum</div></dt>
        <dd>{c.cepstrum_primary.value.v === null ? notm(c.cepstrum_primary.value.why) : `${c.cepstrum_primary.value.v.toFixed(2)} at ${c.cepstrum_primary.q.toFixed(2)} Hz, chance ${num(c.cepstrum_primary.chance)}`}</dd>
        <dt>Left with right<div className="small dim">Lagged sync, and balance</div></dt>
        <dd>{num(c.flow.wpli_lr)} (chance {num(c.flow.wpli_chance)}), balance {num(c.flow.balance)}</dd>
        <dt>Back leads front</dt>
        <dd>{num(c.flow.flow)}</dd>
        <dt>Muscle gate</dt>
        <dd>{num(c.emg_gate)}</dd>
      </dl>
      <dl className="kv" data-testid="cascade-uniforms">
        {UNIFORMS.map(([k, name, line]) => (
          <div key={k} style={{ display: 'contents' }}>
            <dt>{name}<div className="small dim">{line}</div></dt>
            <dd>{num(c.uniforms[k])}<Bar v={c.uniforms[k].v} label={name} /></dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
