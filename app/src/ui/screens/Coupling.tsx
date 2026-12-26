/**
 * Coupling: heart and brain as one cascade. Every rhythm of the heart (heartbeat, breathing,
 * the slow heart wave) and of the brain (each confirmed peak) sits on one frequency line; arcs
 * join the pairs on a golden ratio or octave step. Beside it, every other coupling the headset
 * measures, each with its chance level. With sound on, the coupled rhythms are heard as a chord.
 */

import { useEffect, useRef, useState, type RefObject } from 'react';
import { CouplingSound, type CouplingReading, type RelationId } from '../../coupling';
import { Badge, Button, PageHeader } from '../components/kit';
import { useCoupling } from '../state/app';

const REL: { id: RelationId; title: string; short: string; unit: string; dp: number; chanceDp?: number }[] = [
  { id: 'cascade_phi', title: 'Golden ratio cascade across heart and brain', short: 'golden ratio cascade', unit: 'steps', dp: 0, chanceDp: 2 },
  { id: 'cascade_octave', title: 'Octave cascade across heart and brain', short: 'octave cascade', unit: 'steps', dp: 0, chanceDp: 2 },
  { id: 'cardiac', title: 'Alpha rides the heartbeat', short: 'alpha on the heartbeat', unit: '', dp: 4 },
  { id: 'hep', title: 'The brain answers each heartbeat', short: 'heartbeat response', unit: 'σ', dp: 1 },
  { id: 'hrv_alpha', title: 'Heart rhythm and alpha move together', short: 'heart rhythm with alpha', unit: '', dp: 2 },
  { id: 'phase_lock', title: 'Heart and brain in phase', short: 'phase lock', unit: '', dp: 2 },
  { id: 'breath_heart', title: 'The heart rides the breath', short: 'heart with breath', unit: '', dp: 2 },
];

const PHI = (1 + Math.sqrt(5)) / 2;
/** Heart rhythms live below this, brain rhythms above, Hz. Each zone has its own log scale so neither crowds. */
const SPLIT_HZ = 2;
const HEART_LO = 0.03;
const BRAIN_HI = 45;
/** Share of the width given to the heart zone. */
const HEART_SHARE = 0.36;

/** Width of the drawing in CSS px, followed live, so every label is drawn at its true size. */
function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(360);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Rhythm names without the zone word the drawing already shows. */
const shortName = (label: string) => label.replace(/^(Brain|Heart)\s+/i, '').replace(/(\D)(\d+)$/, '$1 $2');

const stepLabel = (phi: boolean, n: number) => `× ${(phi ? PHI ** n : 2 ** n).toFixed(phi ? 2 : 0)}`;

function CascadeLine({ r }: { r: CouplingReading }) {
  const [ref, W] = useWidth();
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
  const H = Math.round(Math.max(340, Math.min(W * 1.05, 560, vh * 0.55)));
  const pad = 28;
  const inner = W - 2 * pad;
  // The brain takes the whole width until a heart rhythm is measured; then the heart gets its share.
  const hasHeart = r.cascade.rhythms.some((rh) => !rh.id.startsWith('eeg_'));
  const share = hasHeart ? HEART_SHARE : 0;
  const xOf = (hz: number) => {
    const f = Math.min(BRAIN_HI, Math.max(HEART_LO, hz));
    if (f < SPLIT_HZ) return pad + (Math.log10(f / HEART_LO) / Math.log10(SPLIT_HZ / HEART_LO)) * inner * share;
    return pad + inner * share + (Math.log10(f / SPLIT_HZ) / Math.log10(BRAIN_HI / SPLIT_HZ)) * inner * (1 - share);
  };
  const base = H - 120;
  const rel = r.relations;
  const pos = new Map(r.cascade.rhythms.map((rh) => [rh.id, xOf(rh.hz)]));
  const pairs = r.cascade.map?.pairs.filter((p) => p.phi.hit || p.octave.hit) ?? [];
  const split = xOf(SPLIT_HZ);
  return (
    <div ref={ref} className="coupling-line-wrap">
      <svg className="coupling-line" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Heart and brain rhythms on one frequency line, with arcs between rhythms on a golden ratio or octave step">
        {hasHeart ? (
          <>
            <line x1={split} x2={split} y1={16} y2={H - 16} className="cl-divide" />
            <text x={split / 2} y={30} className="cl-zone" textAnchor="middle">Heart</text>
          </>
        ) : null}
        <text x={split + (W - split) / 2} y={30} className="cl-zone" textAnchor="middle">Brain</text>
        <line x1={pad} x2={W - pad} y1={base} y2={base} className="cl-axis" />
        {(hasHeart ? [0.1, 1, 5, 10, 20, 40] : [3, 5, 10, 20, 40]).map((f) => (
          <g key={f}>
            <line x1={xOf(f)} x2={xOf(f)} y1={base - 5} y2={base + 5} className="cl-axis" />
            <text x={xOf(f)} y={base + 22} className="cl-tick" textAnchor="middle">{f === (hasHeart ? 0.1 : 3) ? `${f} Hz` : f}</text>
          </g>
        ))}
        {pairs.map((p) => {
          const a = pos.get(p.a);
          const b = pos.get(p.b);
          if (a === undefined || b === undefined) return null;
          const phi = p.phi.hit;
          const on = phi ? rel.cascade_phi.active : rel.cascade_octave.active;
          const h = Math.min(base - 80, Math.max(70, (b - a) * 0.8));
          const mid = (a + b) / 2;
          return (
            <g key={`${p.a}-${p.b}-${phi ? 'p' : 'o'}`} className={`cl-arc-g ${phi ? 'phi' : 'octave'} ${on ? 'on' : ''}`}>
              <path d={`M${a},${base} C${a},${base - h * 1.33} ${b},${base - h * 1.33} ${b},${base}`} className="cl-arc" />
              <text x={mid} y={base - h - 8} className="cl-arc-label" textAnchor="middle">{stepLabel(phi, phi ? p.phi.n : p.octave.n)}</text>
            </g>
          );
        })}
        {[...r.cascade.rhythms].sort((p, q) => p.hz - q.hz).map((rh, i) => {
          const x = pos.get(rh.id) as number;
          const brain = rh.id.startsWith('eeg_');
          // Labels hang below the line in two staggered rows, clear of the arcs above.
          const y = base + (i % 2 ? 86 : 50);
          return (
            <g key={rh.id} className={`cl-node ${brain ? 'brain' : 'heart'}`}>
              <line x1={x} x2={x} y1={base + 12} y2={y - 14} className="cl-lead" />
              <circle cx={x} cy={base} r={11} />
              <text x={x} y={y} textAnchor="middle" className="cl-node-hz">{rh.hz < 1 ? rh.hz.toFixed(2) : rh.hz.toFixed(1)} Hz</text>
              <text x={x} y={y + 16} textAnchor="middle" className="cl-node-name">{shortName(rh.label)}</text>
            </g>
          );
        })}
        {r.cascade.rhythms.length === 0 ? (
          <text x={W / 2} y={base - 60} className="cl-empty" textAnchor="middle">Rhythms appear here as they are measured</text>
        ) : null}
      </svg>
    </div>
  );
}

function Profile({ values, label }: { values: number[]; label: string }) {
  if (!values.length) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  return (
    <div className="coupling-profile" role="img" aria-label={label}>
      {values.map((v, i) => <span key={i} style={{ height: `${20 + (max > min ? ((v - min) / (max - min)) * 80 : 50)}%` }} />)}
    </div>
  );
}

function Wave({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values.map(Math.abs)) || 1;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${(i / (values.length - 1)) * 200},${30 - (v / max) * 26}`).join(' ');
  return <svg className="coupling-wave" viewBox="0 0 200 60" role="img" aria-label={label}><path d={d} /></svg>;
}

const fmt = (v: number | null, dp: number) => (v === null ? '—' : v.toFixed(dp));

export function Coupling({ navigate }: { navigate: (to: string) => void }) {
  const r = useCoupling();
  const sound = useRef<CouplingSound | null>(null);
  const [hear, setHear] = useState(false);
  useEffect(() => {
    if (hear) sound.current?.update(r);
  }, [r, hear]);
  useEffect(() => () => void sound.current?.stop(), []);
  const toggle = async () => {
    if (hear) {
      await sound.current?.stop();
      sound.current = null;
      setHear(false);
      return;
    }
    sound.current = new CouplingSound();
    await sound.current.start();
    sound.current.update(r);
    setHear(true);
  };
  const phi = r.relations.cascade_phi;
  const oct = r.relations.cascade_octave;
  const members = (kind: 'phi' | 'octave'): string => {
    const hz = new Map(r.cascade.rhythms.map((rh) => [rh.id, rh.hz]));
    const ids = new Set<string>();
    for (const p of r.cascade.map?.pairs ?? []) if (p[kind].hit) ids.add(p.a).add(p.b);
    const fs = [...ids].map((id) => hz.get(id)).filter((f): f is number => f !== undefined).sort((a, b) => a - b);
    return fs.length ? `${fs.map((f) => (f < 1 ? f.toFixed(2) : f.toFixed(1))).join(' · ')} Hz` : '';
  };
  const shown = REL.filter((x) => !x.id.startsWith('cascade_') && r.relations[x.id].value !== null);
  const waiting = REL.filter((x) => !x.id.startsWith('cascade_') && r.relations[x.id].value === null);
  return (
    <div className="coupling">
      <PageHeader
        title="Heart and brain together"
        sub={r.t === null ? 'Heart and brain as one cascade.' : r.activeCount ? `${r.activeCount} coupling${r.activeCount > 1 ? 's' : ''} holding now.` : 'Listening for heart and brain to lock.'}
      />
      <section className={`coupling-hero ${r.activeCount ? 'on' : ''}`}>
        <CascadeLine r={r} />
        <div className="coupling-scores">
          <div className={`coupling-score phi ${phi.active ? 'on' : ''}`} data-info={phi.p !== null ? `Golden ratio steps beyond chance, p ${phi.p.toFixed(3)}` : undefined}>
            <span className="k">Golden ratio</span>
            <strong>{phi.value ?? '—'}</strong>
            <span className="small">{phi.value === 1 ? 'step' : 'steps'} · chance {fmt(phi.chance, 2)}</span>
            {members('phi') ? <span className="small members">{members('phi')}</span> : null}
          </div>
          <div className={`coupling-score octave ${oct.active ? 'on' : ''}`} data-info={oct.p !== null ? `Octave steps beyond chance, p ${oct.p.toFixed(3)}` : undefined}>
            <span className="k">Octave</span>
            <strong>{oct.value ?? '—'}</strong>
            <span className="small">{oct.value === 1 ? 'step' : 'steps'} · chance {fmt(oct.chance, 2)}</span>
            {members('octave') ? <span className="small members">{members('octave')}</span> : null}
          </div>
        </div>
        {r.t === null ? <p className="coupling-hint">Put the headset on and settle in. Your heart and brain rhythms land on the line as they are measured.</p> : null}
      </section>
      <div className="coupling-dock inline">
        <Button variant="primary" block aria-pressed={hear} onClick={() => void toggle()}>{hear ? 'Silence the coupling' : 'Hear the coupling'}</Button>
        <Button variant="ghost" onClick={() => navigate('programs/brain_heart_coherence')}>Train it</Button>
      </div>
      {shown.length ? (
        <div className="coupling-grid">
          {shown.map((x) => {
            const m = r.relations[x.id];
            return (
              <div key={x.id} className={`coupling-rel ${m.active ? 'on' : ''}`} data-info={m.p !== null ? `${x.title}: p ${m.p.toFixed(3)} against shuffled timing` : undefined}>
                <div className="row split">
                  <h3>{x.title}</h3>
                  {m.active ? <Badge tone="accent">Coupled {Math.round(m.activeForS)} s</Badge> : null}
                </div>
                <div className="coupling-num">
                  <strong>{fmt(m.value, x.dp)}</strong>{x.unit ? <span className="dim"> {x.unit}</span> : null}
                  {m.chance !== null ? <span className="dim small"> · chance {fmt(m.chance, x.chanceDp ?? x.dp)}</span> : null}
                </div>
                {x.id === 'cardiac' ? <Profile values={r.cardiacProfile} label="Alpha strength across the heartbeat cycle" /> : null}
                {x.id === 'hep' ? <Wave values={r.hepWave} label="Average brain response around each heartbeat" /> : null}
              </div>
            );
          })}
        </div>
      ) : null}
      {waiting.length ? (
        <p className="coupling-waiting">Still gathering: {waiting.map((x) => x.short).join(', ')}.</p>
      ) : null}
    </div>
  );
}
