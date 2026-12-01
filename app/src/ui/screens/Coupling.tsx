/**
 * Coupling: heart and brain as one cascade. Every rhythm of the heart (heartbeat, breathing,
 * the slow heart wave) and of the brain (each confirmed peak) sits on one frequency line; arcs
 * join the pairs on a golden ratio or octave step. Beside it, every other coupling the headset
 * measures, each with its chance level. With sound on, the coupled rhythms are heard as a chord.
 */

import { useEffect, useRef, useState } from 'react';
import { CouplingSound, type CouplingReading, type RelationId } from '../../coupling';
import { Badge, Button, Card, PageHeader } from '../components/kit';
import { useCoupling } from '../state/app';

const REL: { id: RelationId; title: string; unit: string; dp: number; chanceDp?: number }[] = [
  { id: 'cascade_phi', title: 'Golden ratio cascade across heart and brain', unit: 'steps', dp: 0, chanceDp: 2 },
  { id: 'cascade_octave', title: 'Octave cascade across heart and brain', unit: 'steps', dp: 0, chanceDp: 2 },
  { id: 'cardiac', title: 'Alpha rides the heartbeat', unit: '', dp: 4 },
  { id: 'hep', title: 'The brain answers each heartbeat', unit: 'z', dp: 1 },
  { id: 'hrv_alpha', title: 'Heart rhythm and alpha move together', unit: '', dp: 2 },
  { id: 'phase_lock', title: 'Heart and brain in phase', unit: '', dp: 2 },
  { id: 'breath_heart', title: 'The heart rides the breath', unit: '', dp: 2 },
];

const LO = Math.log10(0.03);
const HI = Math.log10(45);
const xOf = (hz: number, w: number) => 24 + ((Math.log10(hz) - LO) / (HI - LO)) * (w - 48);

function CascadeLine({ r }: { r: CouplingReading }) {
  const W = 720;
  const H = 230;
  const base = 170;
  const rel = r.relations;
  const pos = new Map(r.cascade.rhythms.map((rh) => [rh.id, xOf(rh.hz, W)]));
  const pairs = r.cascade.map?.pairs.filter((p) => p.phi.hit || p.octave.hit) ?? [];
  return (
    <svg className="coupling-line" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Heart and brain rhythms on one frequency line, with arcs between rhythms on a golden ratio or octave step">
      <line x1={24} x2={W - 24} y1={base} y2={base} className="cl-axis" />
      {[0.1, 1, 10].map((f) => (
        <g key={f}>
          <line x1={xOf(f, W)} x2={xOf(f, W)} y1={base - 4} y2={base + 4} className="cl-axis" />
          <text x={xOf(f, W)} y={base + 22} className="cl-tick" textAnchor="middle">{f} Hz</text>
        </g>
      ))}
      <text x={xOf(0.3, W)} y={H - 6} className="cl-zone" textAnchor="middle">heart</text>
      <text x={xOf(10, W)} y={H - 6} className="cl-zone" textAnchor="middle">brain</text>
      {pairs.map((p) => {
        const a = pos.get(p.a);
        const b = pos.get(p.b);
        if (a === undefined || b === undefined) return null;
        const phi = p.phi.hit;
        const on = phi ? rel.cascade_phi.active : rel.cascade_octave.active;
        const h = Math.min(140, (b - a) * 0.55);
        return <path key={`${p.a}-${p.b}-${phi ? 'p' : 'o'}`} d={`M${a},${base} C${a},${base - h} ${b},${base - h} ${b},${base}`} className={`cl-arc ${phi ? 'phi' : 'octave'} ${on ? 'on' : ''}`} />;
      })}
      {r.cascade.rhythms.map((rh) => {
        const x = pos.get(rh.id) as number;
        const brain = rh.id.startsWith('eeg_');
        return (
          <g key={rh.id} className={`cl-node ${brain ? 'brain' : 'heart'}`}>
            <circle cx={x} cy={base} r={7} />
            <text x={x} y={base - 14} textAnchor="middle">{rh.hz < 1 ? rh.hz.toFixed(2) : rh.hz.toFixed(1)}</text>
          </g>
        );
      })}
    </svg>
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
  return (
    <div className="coupling">
      <PageHeader
        title="Coupling"
        sub={r.t === null ? 'Heart and brain as one cascade.' : r.activeCount ? `${r.activeCount} coupling${r.activeCount > 1 ? 's' : ''} holding now.` : 'Listening for heart and brain to lock.'}
        actions={<Button variant={hear ? 'primary' : 'default'} aria-pressed={hear} onClick={() => void toggle()}>{hear ? 'Sound on' : 'Hear the coupling'}</Button>}
      />
      <Card className={`coupling-hero ${r.activeCount ? 'on' : ''}`}>
        <CascadeLine r={r} />
        <div className="row small dim coupling-legend">
          <span><span className="key phi" /> Golden ratio step</span>
          <span><span className="key octave" /> Octave step</span>
          <span>Golden {r.relations.cascade_phi.value ?? '—'} vs {fmt(r.relations.cascade_phi.chance, 2)} by chance · Octave {r.relations.cascade_octave.value ?? '—'} vs {fmt(r.relations.cascade_octave.chance, 2)} by chance</span>
        </div>
        {r.t === null ? <p className="dim">Connect the headset and settle in. The cascade appears as your heart and brain rhythms are measured.</p> : null}
      </Card>
      <div className="coupling-grid">
        {REL.map((x) => {
          const m = r.relations[x.id];
          return (
            <Card key={x.id} tight className={`coupling-rel ${m.active ? 'on' : ''}`}>
              <div className="row split">
                <h3>{x.title}</h3>
                {m.active ? <Badge tone="accent">Coupled {Math.round(m.activeForS)} s</Badge> : null}
              </div>
              <div className="coupling-num">
                <strong>{fmt(m.value, x.dp)}</strong>{x.unit ? <span className="dim"> {x.unit === 'steps' && m.value === 1 ? 'step' : x.unit}</span> : null}
                {m.chance !== null ? <span className="dim small"> · chance {fmt(m.chance, x.chanceDp ?? x.dp)}</span> : null}
                {m.p !== null ? <span className="dim small"> · p {m.p.toFixed(3)}</span> : null}
              </div>
              {x.id === 'cardiac' ? <Profile values={r.cardiacProfile} label="Alpha strength across the heartbeat cycle" /> : null}
              {x.id === 'hep' ? <Wave values={r.hepWave} label="Average brain response around each heartbeat" /> : null}
            </Card>
          );
        })}
      </div>
      <Card>
        <div className="row">
          <Button variant="primary" onClick={() => navigate('programs/brain_heart_coherence')}>Train Brain-Heart Coherence</Button>
          <Button onClick={() => navigate('programs/brain_heart_calm')}>Brain and Heart</Button>
        </div>
      </Card>
    </div>
  );
}
