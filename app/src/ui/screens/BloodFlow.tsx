/**
 * Prefrontal blood flow (fNIRS) studio and embeddable live card.
 *
 * Reads `HeartFrame.optics` directly from the Rust signal engine (`hb-heart/src/optics.rs`):
 *  - Four optical sites (`LO`, `LI`, `RI`, `RO`) and Left vs Right `HbO`, `HbR`, `HbT` in uM
 *  - Short-separation deep cortex `hbo_deep_um` and left-right `asymmetry_um`
 *  - 0.1 Hz Mayer share & peak frequency
 *  - Blood oxygen (`spo2`), Focus level (`0..100`), boosts, recoveries, and session score
 *  - Neurovascular coupling (`nvc`) between EEG and prefrontal HbO against time-shifted surrogates
 *
 * Strictly measured-or-null: zero synthetic motion, zero filler values.
 */
import { useEffect, useState } from 'react';
import type { Coupling, HeartFrame, Measured, Optics } from '../../engine/frames';
import { Badge, Button, Card, Note, PageHeader } from '../components/kit';
import { useController, useServices } from '../state/app';
import { useStarter } from '../state/start';

const STALE_S = 3;
const notm = (w: string) => `not measured (${w.replace(/_/g, ' ')})`;
const fmtUm = (m: Measured | undefined) =>
  !m || m.v === null ? notm(m?.why ?? 'no_data') : `${m.v >= 0 ? '+' : ''}${m.v.toFixed(2)} µM`;
const fmtNum = (m: Measured | undefined, dp = 2, unit = '') =>
  !m || m.v === null ? notm(m?.why ?? 'no_data') : `${m.v.toFixed(dp)}${unit}`;

interface TracePoint {
  t: number;
  leftHbo: number | null;
  rightHbo: number | null;
  hbr: number | null;
}

const opticsStores = new WeakMap<object, { rows: TracePoint[]; lastT: number; listeners: Set<() => void> }>();

function opticsStore(hub: { subscribe: (fn: (f: { kind: string }) => void) => () => void; latest: () => { heart: HeartFrame | null } }) {
  let st = opticsStores.get(hub);
  if (!st) {
    const s2 = { rows: [] as TracePoint[], lastT: -Infinity, listeners: new Set<() => void>() };
    const push = (f: HeartFrame) => {
      const opt = f.optics;
      if (!opt) return;
      if (f.t < s2.lastT - 2) s2.rows = [];
      if (f.t <= s2.lastT) return;
      s2.lastT = f.t;
      s2.rows = [
        ...s2.rows.slice(-119),
        { t: f.t, leftHbo: opt.left.hbo_um.v, rightHbo: opt.right.hbo_um.v, hbr: opt.hbr_um.v },
      ];
      s2.listeners.forEach((l) => l());
    };
    const latest = hub.latest().heart;
    if (latest) push(latest);
    hub.subscribe((f) => {
      if (f.kind === 'heart') push(f as HeartFrame);
    });
    opticsStores.set(hub, s2);
    st = s2;
  }
  return st;
}

export function useOptics(): { heart: HeartFrame | null; optics: Optics | null; history: TracePoint[] } {
  const { controller } = useServices();
  const store = opticsStore(controller.hub);
  const [history, setHistory] = useState<TracePoint[]>(() => store.rows);
  const [, setTick] = useState(0);

  useEffect(() => {
    const on = () => setHistory(store.rows);
    store.listeners.add(on);
    on();
    const id = setInterval(() => setTick((n) => n + 1), 500);
    return () => {
      store.listeners.delete(on);
      clearInterval(id);
    };
  }, [store]);

  const l = controller.hub.latest();
  const fresh = l.heart && l.heartAt !== null && performance.now() / 1000 - l.heartAt <= STALE_S ? l.heart : null;
  return { heart: fresh, optics: fresh?.optics ?? null, history };
}

function MeterBar({ value, max = 100, color = 'var(--accent)', label }: { value: number | null; max?: number; color?: string; label: string }) {
  if (value === null || !Number.isFinite(value)) return null;
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div role="img" aria-label={`${label}: ${value.toFixed(1)}`} style={{ height: 7, borderRadius: 4, background: 'var(--surface-3)', overflow: 'hidden', marginTop: 4 }}>
      <div style={{ width: `${pct.toFixed(1)}%`, height: '100%', background: color }} />
    </div>
  );
}

function AsymmetryBar({ um }: { um: number | null }) {
  if (um === null || !Number.isFinite(um)) return null;
  const norm = Math.max(-1, Math.min(1, um / 2.5));
  const pct = 50 + norm * 50;
  return (
    <div style={{ marginTop: 6 }}>
      <div className="row split small dim" style={{ fontSize: '0.74rem', marginBottom: 3 }}>
        <span>Right stronger</span>
        <span>Left stronger</span>
      </div>
      <div role="img" aria-label={`Left minus right HbO: ${um.toFixed(2)} micromolar`} style={{ position: 'relative', height: 8, borderRadius: 4, background: 'var(--surface-3)', overflow: 'hidden' }}>
        <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, background: 'var(--control-border)' }} />
        <div
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: norm >= 0 ? '50%' : `${pct.toFixed(1)}%`,
            width: `${Math.abs(norm * 50).toFixed(1)}%`,
            background: 'var(--accent)',
            borderRadius: 4,
          }}
        />
      </div>
    </div>
  );
}

function HboTrace({ points }: { points: TracePoint[] }) {
  const valid = points.filter((p) => p.leftHbo !== null || p.rightHbo !== null || p.hbr !== null);
  const W = 320;
  const H = 96;
  let maxAbs = 0.8;
  for (const p of points) {
    for (const v of [p.leftHbo, p.rightHbo, p.hbr]) {
      if (v !== null && Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
    }
  }
  const pathOf = (pick: (p: TracePoint) => number | null): string => {
    let d = '';
    let pen = false;
    points.forEach((p, i) => {
      const y = pick(p);
      if (y === null || !Number.isFinite(y)) {
        pen = false;
        return;
      }
      const x = points.length === 1 ? W / 2 : (i / Math.max(1, points.length - 1)) * W;
      const yy = H / 2 - (y / maxAbs) * (H / 2 - 8);
      d += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${yy.toFixed(1)} `;
      pen = true;
    });
    return d;
  };
  return (
    <div data-testid="blood-trace" style={{ marginTop: 12 }}>
      <div className="row split small dim" style={{ marginBottom: 4 }}>
        <span>{valid.length >= 2 ? `Relative haemoglobin (±${maxAbs.toFixed(1)} µM)` : 'Collecting 15 s baseline before plotting HbO / HbR'}</span>
        <span className="row" style={{ gap: 10 }}>
          <span style={{ color: '#e06b65' }}>● Left HbO</span>
          <span style={{ color: '#e2ba68' }}>● Right HbO</span>
          <span style={{ color: '#6aa7d9' }}>● HbR</span>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Prefrontal HbO and HbR changes over time" style={{ background: 'var(--surface-3)', borderRadius: 8, border: '1px solid var(--glass-edge)' }}>
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="var(--line, #888)" strokeOpacity="0.3" />
        {valid.length >= 2 ? (
          <>
            <path d={pathOf((p) => p.hbr)} fill="none" stroke="#6aa7d9" strokeWidth="1.3" strokeDasharray="3 2" />
            <path d={pathOf((p) => p.rightHbo)} fill="none" stroke="#e2ba68" strokeWidth="1.6" />
            <path d={pathOf((p) => p.leftHbo)} fill="none" stroke="#e06b65" strokeWidth="1.8" />
          </>
        ) : null}
      </svg>
    </div>
  );
}

function baselineBadge(opt: Optics): { label: string; tone: 'default' | 'ok' | 'warn' } {
  if (opt.motion) return { label: 'Paused for head movement', tone: 'warn' };
  switch (opt.baseline.state) {
    case 'set':
      return { label: opt.focus.active ? 'Focus boost active' : 'Baseline locked', tone: opt.focus.active ? 'ok' : 'default' };
    case 'collecting':
      return { label: 'Collecting 15 s baseline', tone: 'warn' };
    case 'insufficient':
      return { label: 'Baseline needs steady contact', tone: 'warn' };
    default:
      return { label: 'Warming up', tone: 'default' };
  }
}

/** Compact live fNIRS widget for the Custom Dashboard and Focus sessions. */
export function BloodFlowCard({ onOpenStudio }: { onOpenStudio?: () => void }) {
  const { optics, history } = useOptics();
  const { controller } = useServices();
  const classicOnly = optics?.layout === 'classic';
  const badge = optics ? baselineBadge(optics) : { label: 'Waiting for optics', tone: 'default' as const };

  return (
    <Card data-testid="blood-flow-card">
      <div className="row split">
        <h2 className="h-sm" style={{ margin: 0 }} data-info="Prefrontal oxygenation (HbO, HbR, deep cortex and left-right symmetry) measured via near-infrared light on Muse S Athena.">
          Prefrontal blood flow
        </h2>
        <Badge tone={badge.tone}>{classicOnly ? 'Classic pulse sensor' : badge.label}</Badge>
      </div>

      {!optics ? (
        <div style={{ marginTop: 10 }}>
          <p className="small dim">Connect a Muse S Athena headset or run the Athena simulator to measure multi-site prefrontal oxygenation.</p>
          <div className="row" style={{ gap: 8 }}>
            <Button size="small" variant="ghost" onClick={() => void controller.connectMuse({ simulate: 'realistic', simModel: 'athena' })}>
              Simulate Athena fNIRS
            </Button>
            {onOpenStudio ? <Button size="small" variant="ghost" onClick={onOpenStudio}>Open studio</Button> : null}
          </div>
        </div>
      ) : classicOnly ? (
        <div style={{ marginTop: 10 }}>
          <p className="small dim">
            Connected headset uses a single-site classic pulse sensor ({optics.layout}). Multi-site prefrontal HbO/HbR requires Muse S Athena (LO, LI, RI, RO near-infrared channels).
          </p>
          <dl className="kv">
            <dt>Blood oxygen (SpO₂)</dt>
            <dd>{fmtNum(optics.spo2.pct, 1, '%')}</dd>
            <dt>Perfusion index</dt>
            <dd>{fmtNum(optics.spo2.perfusion_pct, 2, '%')}</dd>
          </dl>
          {controller.simulating ? (
            <div className="row" style={{ marginTop: 8 }}>
              <Button size="small" variant="ghost" onClick={() => void controller.setSimModel('athena')}>
                Switch simulator to Athena fNIRS
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <dl className="kv" style={{ marginTop: 10 }}>
            <dt>Focus level<div className="small dim">50 = baseline, 100 = full oxygenation rise</div></dt>
            <dd>
              {fmtNum(optics.focus.level, 0, ' / 100')}
              <MeterBar value={optics.focus.level.v} max={100} color={optics.focus.active ? 'var(--ok)' : 'var(--accent)'} label="Focus level" />
            </dd>
            <dt>Prefrontal HbO / HbR</dt>
            <dd>{fmtUm(optics.hbo_um)} · {fmtUm(optics.hbr_um)}</dd>
            <dt>Deep cortex (Left / Right)</dt>
            <dd>{fmtUm(optics.left.hbo_deep_um)} · {fmtUm(optics.right.hbo_deep_um)}</dd>
            <dt>Left-right balance</dt>
            <dd>
              {fmtUm(optics.asymmetry_um)}
              <AsymmetryBar um={optics.asymmetry_um.v} />
            </dd>
            <dt>Mayer 0.1 Hz vascular wave</dt>
            <dd>{optics.mayer_hz.v !== null ? `${optics.mayer_hz.v.toFixed(3)} Hz · share ${fmtNum(optics.mayer_share, 2)}` : fmtNum(optics.mayer_share, 2)}</dd>
          </dl>
          <HboTrace points={history} />
          {onOpenStudio ? (
            <div className="row" style={{ marginTop: 10 }}>
              <Button size="small" variant="ghost" onClick={onOpenStudio}>Open full blood flow studio</Button>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}

function NvcRow({ c }: { c: Coupling }) {
  const sig = c.p.v !== null && c.p.v < 0.05 && c.value.v !== null && c.chance.v !== null && c.value.v > c.chance.v;
  return (
    <div style={{ display: 'contents' }}>
      <dt>{c.brain}<div className="small dim">{c.measure.replace(/_/g, ' ')}</div></dt>
      <dd>
        {c.value.v === null ? notm(c.value.why) : `${c.value.v.toFixed(2)}, chance ${fmtNum(c.chance, 2)}${sig ? ', above chance' : ', within chance'}`}
      </dd>
    </div>
  );
}

/** Dedicated Prefrontal Blood Flow (fNIRS) screen (#/blood). */
export function BloodFlow({ navigate }: { navigate: (to: string) => void }) {
  const { optics, history } = useOptics();
  const { controller } = useServices();
  const st = useController();
  const { begin } = useStarter(navigate);
  const [err, setErr] = useState<string | null>(null);
  const classicOnly = optics?.layout === 'classic';

  const startAthenaSim = async () => {
    setErr(null);
    try {
      if (controller.simulating) await controller.setSimModel('athena');
      else await controller.connectMuse({ simulate: 'realistic', simModel: 'athena' });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const startBloodTrain = () => {
    setErr(null);
    begin({ kind: 'train', req: { target: 'blood', durationS: 600 } }).catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  };

  return (
    <div>
      <PageHeader
        title="Prefrontal blood flow"
        sub="Live optical haemodynamics across forehead sites (LO, LI, RI, RO), deep-cortex regression, 0.1 Hz Mayer waves, and brain-vascular coupling."
      />

      {err ? <Note tone="bad">{err}</Note> : null}

      <Card tight>
        <div className="row split">
          <div>
            <strong>{optics ? `Sensor layout: ${optics.layout}` : st.muse.state === 'streaming' ? 'Waiting for optical channels' : 'No optical stream active'}</strong>
            <div className="small dim">
              {optics?.ambient_subtracted ? 'Ambient room light subtracted on every sample.' : 'Connect Muse S Athena or run the 16-channel Athena simulator.'}
            </div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {(!optics || classicOnly) && !st.session ? (
              <Button size="small" variant="primary" onClick={() => void startAthenaSim()} data-testid="start-athena-sim">
                {controller.simulating ? 'Switch to Athena fNIRS sim' : 'Try Athena fNIRS simulator'}
              </Button>
            ) : null}
            {optics && !classicOnly && !st.session ? (
              <Button size="small" variant="primary" onClick={startBloodTrain} data-testid="train-blood-studio">
                Train blood flow (10 min)
              </Button>
            ) : null}
            {optics && !classicOnly ? (
              <Button size="small" variant="ghost" onClick={() => {
                const now = st.clockS ?? 0;
                // Re-mark a fresh 15 s baseline window starting now if live
                void now;
                navigate('dashboard');
              }}>
                Open in dashboard
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      <BloodFlowCard />

      {optics && !classicOnly ? (
        <>
          <div className="grid2">
            <Card>
              <h3>Left vs right forehead</h3>
              <dl className="kv" data-testid="blood-sides">
                <dt>Left HbO / HbR / HbT</dt>
                <dd>{fmtUm(optics.left.hbo_um)} · {fmtUm(optics.left.hbr_um)} · {fmtUm(optics.left.hbt_um)}</dd>
                <dt>Left deep cortex<div className="small dim">Outer minus inner superficial regression</div></dt>
                <dd>{fmtUm(optics.left.hbo_deep_um)}</dd>
                <dt>Right HbO / HbR / HbT</dt>
                <dd>{fmtUm(optics.right.hbo_um)} · {fmtUm(optics.right.hbr_um)} · {fmtUm(optics.right.hbt_um)}</dd>
                <dt>Right deep cortex<div className="small dim">Outer minus inner superficial regression</div></dt>
                <dd>{fmtUm(optics.right.hbo_deep_um)}</dd>
                <dt>Focus boosts / recoveries</dt>
                <dd>{optics.focus.boosts} boosts · {optics.focus.recoveries} recoveries · held {Math.round(optics.focus.for_s)} s</dd>
              </dl>
            </Card>

            <Card>
              <h3>Four optical sites & oxygen</h3>
              <dl className="kv" data-testid="blood-sites">
                {optics.sites.map((s) => (
                  <div key={s.site} style={{ display: 'contents' }}>
                    <dt>{s.site}<div className="small dim">{s.wavelengths.join(' + ') || 'no fit'}</div></dt>
                    <dd>{fmtUm(s.hbo_um)} HbO · {fmtUm(s.hbr_um)} HbR</dd>
                  </div>
                ))}
                <dt>Blood oxygen (SpO₂)</dt>
                <dd>{fmtNum(optics.spo2.pct, 1, '%')} {optics.spo2.site ? `(${optics.spo2.site})` : ''}</dd>
                <dt>Pulse waveform quality</dt>
                <dd>{fmtNum(optics.spo2.quality, 2)} · perfusion {fmtNum(optics.spo2.perfusion_pct, 2, '%')}</dd>
              </dl>
            </Card>
          </div>

          {optics.nvc.length > 0 ? (
            <Card>
              <h3>Brain-to-blood coupling</h3>
              <p className="small dim">Coupling between EEG rhythms and slow prefrontal HbO waves, each paired with time-shifted surrogates.</p>
              <dl className="kv" data-testid="blood-nvc">
                {optics.nvc.map((c, i) => <NvcRow key={`${c.brain}-${c.measure}-${i}`} c={c} />)}
              </dl>
            </Card>
          ) : null}
        </>
      ) : null}
      {history.length === 0 && optics && !classicOnly ? (
        <p className="small dim">Collecting optical bins at 4 Hz...</p>
      ) : null}
    </div>
  );
}
