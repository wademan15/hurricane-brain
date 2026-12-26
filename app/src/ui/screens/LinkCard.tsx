/**
 * The brain-heart link, live (engine link frames, four a second; shown at four a second): the
 * heart's Mayer wave, how closely the brain's infra-slow waves follow it (with the chance level
 * beside every coupling value), the power factor, the phi^9 bridge and sea surface heat. Shown
 * only while link frames arrive (a heart sensor is on); "not measured" with its reason otherwise.
 */
import { useEffect, useState } from 'react';
import type { LinkDisplay, LinkFrame, Measured } from '../../engine/frames';
import { linkStrength } from '../../audio/bio-states';
import { Badge, Card } from '../components/kit';
import { useServices } from '../state/app';

const STALE_S = 2;
const notm = (w: string) => `not measured (${w.replace(/_/g, ' ')})`;
const num = (m: Measured, dp = 2) => (m.v === null ? notm(m.why) : m.v.toFixed(dp));
const vsChance = (v: Measured, c: Measured, p?: Measured) =>
  v.v === null ? notm(v.why) : `${v.v.toFixed(2)}, chance ${num(c)}${p && p.v !== null ? (p.v < 0.05 ? ', above chance' : ', within chance') : ''}`;

export function useLink(): LinkFrame | null {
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

const W = 300;
const H = 90;

/** A unit-RMS trace as an SVG path, scaled to +-3; nulls break the line. */
function tracePath(v: (number | null)[]): string {
  const n = v.length;
  let d = '';
  let pen = false;
  v.forEach((y, i) => {
    if (y === null) { pen = false; return; }
    const x = (i / Math.max(1, n - 1)) * W;
    const yy = H / 2 - (Math.max(-3, Math.min(3, y)) / 3) * (H / 2 - 4);
    d += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${yy.toFixed(1)} `;
    pen = true;
  });
  return d;
}

function specPath(v: number[]): string {
  const n = v.length;
  return v.map((y, i) => `${i ? 'L' : 'M'}${((i / Math.max(1, n - 1)) * W).toFixed(1)} ${(H - 4 - y * (H - 8)).toFixed(1)}`).join(' ');
}

/**
 * FlameInMind's display: red heart-rate infrasound, white brain infra-wave drawn 180 degrees
 * opposite (its troughs meet the heart's peaks when they move together), and the two
 * low-frequency spectra laid over each other.
 */
function LinkTraces({ d, fLf, fBrain }: { d: LinkDisplay; fLf: Measured; fBrain: Measured | undefined }) {
  const secs = Math.round(d.hrv_trace.length / d.trace_hz);
  const maxHz = (d.hrv_spectrum.length - 1) * d.spectrum_df_hz;
  const cpm = (m: Measured | undefined) => (m && m.v !== null ? `${(m.v * 60).toFixed(1)} a minute` : 'none');
  return (
    <div data-testid="link-traces" style={{ marginTop: 12 }}>
      <div className="row split small dim" style={{ marginBottom: 4 }}>
        <span>Last {secs} s slow waves</span>
        <span className="row" style={{ gap: 10 }}>
          <span style={{ color: 'var(--sig-heart)' }}>● Heart</span>
          <span style={{ color: 'var(--text)' }}>● Brain (inverted)</span>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Heart and brain slow waves over the last minute" style={{ background: 'var(--surface-3)', borderRadius: 8, border: '1px solid var(--glass-edge)' }}>
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="var(--line, #888)" strokeOpacity="0.3" />
        <path d={tracePath(d.hrv_trace)} fill="none" stroke="var(--sig-heart)" strokeWidth="1.8" />
        <path d={tracePath(d.brain_trace)} fill="none" stroke="var(--text)" strokeWidth="1.5" />
      </svg>
      <div className="small dim" style={{ marginTop: 8, marginBottom: 4 }}>Slow rhythms, 0 to {(maxHz * 60).toFixed(0)} a minute: heart peak {cpm(fLf)}, brain peak {cpm(fBrain)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Heart and brain slow-wave spectra" style={{ background: 'var(--surface-3)', borderRadius: 8, border: '1px solid var(--glass-edge)' }}>
        <path d={specPath(d.hrv_spectrum)} fill="none" stroke="var(--sig-heart)" strokeWidth="1.8" />
        <path d={specPath(d.brain_spectrum)} fill="none" stroke="var(--text)" strokeWidth="1.5" />
      </svg>
    </div>
  );
}

export function LinkCard({ alwaysShow = false }: { alwaysShow?: boolean } = {}) {
  const f = useLink();
  const { controller } = useServices();
  if (!f) {
    return alwaysShow ? (
      <Card>
        <div className="row split">
          <h2 className="h-sm" style={{ margin: 0 }}>Brain-heart link</h2>
          <Badge>Waiting for pulse & EEG</Badge>
        </div>
        <p className="small dim" style={{ marginTop: 8 }}>Connect a headset with pulse sensing (or add a chest strap) to measure 0.1 Hz slow-wave coupling between heart and brain.</p>
      </Card>
    ) : null;
  }
  // The display arrays come once a second; shown only while they belong to the current second.
  const ld = controller.hub.latestLinkDisplay?.() ?? null;
  const disp = ld && f.t - ld.t <= 1.5 ? ld.display : null;
  const src = f.heart_source === 'chest_strap' ? 'chest strap' : f.heart_source === 'headset_ppg' ? 'headset pulse' : 'no heart signal';
  const s = linkStrength(f);
  const locked = s !== null && s >= 0.12;
  return (
    <Card>
      <div className="row split" style={{ marginBottom: 8 }}>
        <h2 className="h-sm" style={{ margin: 0 }} data-info="The heart's slow 0.1 Hz wave against the brain's slowest waves, over the last minute, with the chance level from the same brain signal with its timing scrambled.">Brain-heart link</h2>
        <Badge tone={locked ? 'ok' : 'default'}>{s === null ? 'Warming up' : locked ? 'Locked above chance' : 'Listening'}</Badge>
      </div>
      <dl className="kv" data-testid="link-readout">
        <dt>Heart source</dt>
        <dd>{src}</dd>
        <dt>Mayer wave<div className="small dim">Heart rhythm near 0.1 Hz, and how much of it</div></dt>
        <dd>{f.f_lf.v === null ? notm(f.f_lf.why) : `${f.f_lf.v.toFixed(3)} Hz, ${num(f.mayer)}`}</dd>
        <dt>Golden ratio alignment, heart<div className="small dim">Breath peak over Mayer peak</div></dt>
        <dd>{vsChance(f.golden_lf_hf, f.golden_lf_hf_chance)}</dd>
        <dt>Phase locking<div className="small dim">Brain slow waves with the heart</div></dt>
        <dd data-testid="link-plv">{vsChance(f.plv, f.plv_chance, f.plv_p)}</dd>
        <dt>Coherence</dt>
        <dd>{vsChance(f.coherence, f.coherence_chance, f.coherence_p)}</dd>
        <dt>Power factor<div className="small dim">Heart and brain in step near 0.1 Hz</div></dt>
        <dd>{num(f.power_factor)}</dd>
        <dt>Bridge to alpha<div className="small dim">Alpha peak over Mayer peak, 9 golden steps</div></dt>
        <dd>{vsChance(f.bridge, f.bridge_chance)}</dd>
        <dt>Sea surface heat<div className="small dim">Combined link, smoothed over 15 s</div></dt>
        <dd>{num(f.sst)}</dd>
      </dl>
      {disp ? <LinkTraces d={disp} fLf={f.f_lf} fBrain={f.brain_f_lf} /> : null}
    </Card>
  );
}
