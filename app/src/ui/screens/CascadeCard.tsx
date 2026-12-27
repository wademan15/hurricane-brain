/**
 * The five-stage fast branch, live (engine cascade frames, 16 a second; shown at 4 a second).
 * Golden and octave chains with their chance levels beside them, your own golden ladder, internal
 * coherence (the 2nd-order spectrum), front against back, left with right, the muscle gate, and
 * the five values that drive the storm and the sound. Measured or "not measured"; nothing moves
 * unless a frame moved it.
 */
import { useEffect, useState } from 'react';
import type { CascadeFrame, ChainScore, Hemispheres, InTheFlow, Measured } from '../../engine/frames';
import { flowStrength, QUIET_FULL_DB, syncStrength } from '../../audio/bio-states';
import { Badge, Card } from '../components/kit';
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
  ['eye_coherence', 'Eye', 'Golden series from your alpha peak, above chance'],
  ['octave_intensity', 'Octave drive', 'Octave series from your alpha peak, above chance'],
  ['wind_shear', 'Shear', 'Front spectrum bigger than the back'],
  ['surface_drag', 'Drag', 'Muscle tension in the signal'],
  ['thermal_floor', 'Warmth', 'Slow delta share'],
];

function BalanceBar({ v, leftLabel, rightLabel, label }: { v: number | null; leftLabel: string; rightLabel: string; label: string }) {
  if (v === null || !Number.isFinite(v)) return null;
  const clamped = Math.max(-1, Math.min(1, v));
  const pct = 50 + clamped * 50;
  return (
    <div style={{ marginTop: 6 }}>
      <div className="row split small dim" style={{ fontSize: '0.74rem', marginBottom: 3 }}>
        <span>{leftLabel}</span>
        <span>{rightLabel}</span>
      </div>
      <div role="img" aria-label={`${label}: ${clamped.toFixed(2)}`} style={{ position: 'relative', height: 8, borderRadius: 4, background: 'var(--surface-3)', overflow: 'hidden' }}>
        <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, background: 'var(--control-border)' }} />
        <div
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: clamped >= 0 ? '50%' : `${pct.toFixed(1)}%`,
            width: `${Math.abs(clamped * 50).toFixed(1)}%`,
            background: clamped >= 0 ? 'var(--ok)' : 'var(--warn)',
            borderRadius: 4,
          }}
        />
      </div>
    </div>
  );
}

function Hemi({ h, showHeading = true }: { h: Hemispheres; showHeading?: boolean }) {
  const hz = (m: Measured) => (m.v === null ? notm(m.why) : `${m.v.toFixed(2)} Hz`);
  const dom = h.alpha_dominance.v === null ? notm(h.alpha_dominance.why) : Math.abs(h.alpha_dominance.v) < 0.05 ? 'even' : `${h.alpha_dominance.v > 0 ? 'left' : 'right'} stronger by ${Math.round(Math.abs(h.alpha_dominance.v) * 100)}%`;
  return (
    <>
      {showHeading ? <h3 style={{ marginTop: 12 }}>Left and right</h3> : null}
      <dl className="kv" data-testid="cascade-hemispheres" style={showHeading ? undefined : { marginTop: 10 }}>
        <dt>Alpha peaks<div className="small dim">Left ear, right ear</div></dt>
        <dd>{hz(h.alpha_left_hz)}, {hz(h.alpha_right_hz)}</dd>
        <dt>Symmetry in alpha peaks<div className="small dim">Both on the same frequency</div></dt>
        <dd>{h.alpha_sync.v === null ? notm(h.alpha_sync.why) : h.alpha_sync.v >= 1 ? 'yes' : 'no'}</dd>
        <dt>Dominance</dt>
        <dd>
          {dom}
          <BalanceBar v={h.alpha_dominance.v !== null ? -h.alpha_dominance.v : null} leftLabel="Left ear" rightLabel="Right ear" label="Left and right balance" />
        </dd>
        <dt>Symmetry in spectrum<div className="small dim">From the 2nd-order spectra</div></dt>
        <dd>{h.spectrum_symmetry_pct.v === null ? notm(h.spectrum_symmetry_pct.why) : `${Math.round(h.spectrum_symmetry_pct.v)}%`}<Bar v={h.spectrum_symmetry_pct.v !== null ? h.spectrum_symmetry_pct.v / 100 : null} label="Spectrum symmetry" /></dd>
      </dl>
    </>
  );
}

function Flow({ f, showHeading = true }: { f: InTheFlow; showHeading?: boolean }) {
  const hz = (m: Measured) => (m.v === null ? 'none' : `${m.v.toFixed(2)} Hz`);
  const centered = f.size_bar.v !== null ? (f.size_bar.v - 0.5) * 2 : null;
  return (
    <>
      {showHeading ? <h3 style={{ marginTop: 12 }}>Quiet forehead</h3> : null}
      <dl className="kv" data-testid="cascade-in-the-flow" style={showHeading ? undefined : { marginTop: 10 }}>
        <dt>Quieter than your first minute<div className="small dim">Forehead, past its quietest moment then</div></dt>
        <dd>{f.quiet_db?.v == null ? notm(f.quiet_db?.why ?? 'no_data') : `${f.quiet_db.v.toFixed(1)} dB`}<Bar v={f.quiet_db?.v == null ? null : Math.min(1, f.quiet_db.v / QUIET_FULL_DB)} label="Quieter than your first minute" /></dd>
        <dt>Back over front<div className="small dim">Spectrum size, behind the ears over the forehead</div></dt>
        <dd>
          {f.size_ratio_db.v === null ? notm(f.size_ratio_db.why) : `${f.size_ratio_db.v >= 0 ? '+' : ''}${f.size_ratio_db.v.toFixed(1)} dB`}
          <BalanceBar v={centered} leftLabel="Forehead stronger" rightLabel="Back stronger" label="Back over front balance" />
        </dd>
        <dt>Alpha and theta peaks</dt>
        <dd>{f.alpha_hz.v === null && f.theta_hz.v === null && f.summary.v === null ? notm(f.summary.why) : `alpha ${hz(f.alpha_hz)}, theta ${hz(f.theta_hz)}`}</dd>
        <dt>Back-brain cascade</dt>
        <dd>{num(f.cascade)}<Bar v={f.cascade.v} label="Back-brain cascade" /></dd>
        <dt>Flow<div className="small dim">All four together</div></dt>
        <dd>{num(f.summary)}<Bar v={f.summary.v} label="Flow" /></dd>
      </dl>
    </>
  );
}

export function InTheFlowCard() {
  const c = useCascade();
  const f = c?.in_the_flow;
  const s = flowStrength(c);
  const holding = s !== null && s >= 0.12;
  return (
    <Card data-testid="flow-widget">
      <div className="row split">
        <h2 className="h-sm" style={{ margin: 0 }} data-info="How much quieter your forehead is than at any moment of your own first minute, while the back of your head keeps its strength. Under it, the back over front balance, alpha, theta and the back-brain cascade.">Quiet forehead</h2>
        <Badge tone={holding ? 'ok' : 'default'}>{s === null ? 'Waiting for signal' : holding ? 'Quiet' : 'Settling'}</Badge>
      </div>
      {!c ? (
        <p className="small dim" style={{ marginTop: 8 }}>Connect the headset or start the simulator to read front-against-back balance.</p>
      ) : c.why !== 'ok' ? (
        <p className="small dim" style={{ marginTop: 8 }}>{c.blink ? 'Paused for a blink.' : notm(c.why)}</p>
      ) : f ? (
        <Flow f={f} showHeading={false} />
      ) : (
        <p className="small dim" style={{ marginTop: 8 }}>{notm('no_data')}</p>
      )}
    </Card>
  );
}

export function HemispheresCard() {
  const c = useCascade();
  const h = c?.hemispheres;
  const s = syncStrength(c);
  const holding = s !== null && s >= 0.12;
  return (
    <Card data-testid="hemispheres-widget">
      <div className="row split">
        <h2 className="h-sm" style={{ margin: 0 }} data-info="Left ear (TP9) against right ear (TP10): dominant alpha frequencies, whether both sides sit on the same peak, and 2nd-order spectrum symmetry.">Left and right</h2>
        <Badge tone={holding ? 'ok' : 'default'}>{s === null ? 'Waiting for signal' : holding ? 'Same alpha' : 'Listening'}</Badge>
      </div>
      {!c ? (
        <p className="small dim" style={{ marginTop: 8 }}>Connect the headset or start the simulator to compare left and right.</p>
      ) : c.why !== 'ok' ? (
        <p className="small dim" style={{ marginTop: 8 }}>{c.blink ? 'Paused for a blink.' : notm(c.why)}</p>
      ) : h ? (
        <Hemi h={h} showHeading={false} />
      ) : (
        <p className="small dim" style={{ marginTop: 8 }}>{notm('no_data')}</p>
      )}
    </Card>
  );
}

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
        <dt>Your alpha peak</dt>
        <dd>{c.iaf.v === null ? notm(c.iaf.why) : `${c.iaf.v.toFixed(2)} Hz`}</dd>
        <dt>Golden ratio alignment<div className="small dim">Peaks in series from your alpha peak</div></dt>
        <dd data-testid="cascade-alpha-golden">{c.alpha_golden ? chainLine(c.alpha_golden) : notm('no_data')}</dd>
        <dt>Octave alignment<div className="small dim">Peaks in series from your alpha peak</div></dt>
        <dd data-testid="cascade-alpha-octave">{c.alpha_octave ? chainLine(c.alpha_octave) : notm('no_data')}</dd>
        <dt>Golden ratio alignment, any peaks</dt>
        <dd data-testid="cascade-golden">{chainLine(c.golden)}</dd>
        <dt>Octave alignment, any peaks</dt>
        <dd data-testid="cascade-octave">{chainLine(c.octave)}</dd>
        <dt>Your golden ladder<div className="small dim">Steps of the golden ratio from your alpha peak</div></dt>
        <dd>{iaf && iaf.score.v !== null && iaf.f0.v !== null ? `${iaf.f0.v.toFixed(2)} Hz: ${iaf.score.v.toFixed(2)}, chance ${num(iaf.chance)}` : notm(iaf?.score.why ?? c.why)}</dd>
        <dt>Strongest harmonic spacing<div className="small dim">Log-scale 2nd-order spectrum</div></dt>
        <dd>{c.cepstrum_primary.value.v === null ? notm(c.cepstrum_primary.value.why) : `${c.cepstrum_primary.value.v.toFixed(2)} at ${c.cepstrum_primary.q.toFixed(2)}, chance ${num(c.cepstrum_primary.chance)}`}</dd>
        <dt>Muscle gate</dt>
        <dd>{num(c.emg_gate)}</dd>
      </dl>
      {c.hemispheres ? <Hemi h={c.hemispheres} /> : null}
      {c.in_the_flow ? <Flow f={c.in_the_flow} /> : null}
      <h3 style={{ marginTop: 12 }}>What drives the storm and the sound</h3>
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
