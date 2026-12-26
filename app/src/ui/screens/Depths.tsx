/**
 * Depths: live readings of how the brain organises itself (app/src/depth, engine depth frames).
 * Richness, layering, texture and tide against the person's own start; the edge; nesting with
 * its chance level beside it; bridges and chorus. Every value is measured or "not measured";
 * nothing animates on its own.
 */
import { ConnectHere } from '../components/ConnectHere';
import { useEffect, useState } from 'react';
import type { DepthFrame } from '../../engine/frames';
import {
  BRIDGE_LINE, BRIDGE_NAME, bridgeViews, bridgeWords, CHORUS_LINE, CHORUS_NAME, couplingViews, DEPTH_MEASURES, DEPTH_PARAMS, DIRECTION_WORD,
  EDGE_LINE, EDGE_NAME, EDGE_WORD, edgeZone, MEASURE_LINE, MEASURE_NAME, NESTING_LINE, NESTING_NAME, pairWords, type DepthView,
} from '../../depth';
import { Button, Card, Note, PageHeader } from '../components/kit';
import { useController, useServices } from '../state/app';
import { CascadeCard } from './CascadeCard';
import { LinkCard } from './LinkCard';

/** A depth frame older than this (wall seconds) is not shown. */
const STALE_S = 3;

const why = (w: string) => `not measured (${w.replace(/_/g, ' ')})`;
const fmt = (v: number | null, dp: number, w: string) => (v === null ? why(w) : v.toFixed(dp));

function Bar({ v, lo = 0, hi = 1, label }: { v: number | null; lo?: number; hi?: number; label: string }) {
  if (v === null) return null;
  const f = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
  return (
    <div role="img" aria-label={`${label}: ${v.toFixed(2)}`} style={{ height: 6, borderRadius: 3, background: 'var(--surface-3)', overflow: 'hidden', marginTop: 4 }}>
      <div style={{ width: `${(f * 100).toFixed(1)}%`, height: '100%', background: 'var(--accent)' }} />
    </div>
  );
}

/** Live view from the frame alone (no session: no start to compare with). */
function frameView(d: DepthFrame): DepthView {
  const measures = {} as DepthView['measures'];
  for (const m of DEPTH_MEASURES) measures[m] = { value: d[m].v, why: d[m].why, z: null, direction: null };
  return {
    t: d.t, measures,
    edge: { value: d.lrtc.v, zone: edgeZone(d.lrtc.v, DEPTH_PARAMS), spanS: d.lrtc_span_s, needS: DEPTH_PARAMS.edgeNeedS, why: d.lrtc.why },
    coupling: couplingViews(d), bridges: bridgeViews(d), chorus: d.kuramoto.v, start: { n: 0, set: false },
  };
}

function useDepth(): { view: DepthView | null; inSession: boolean } {
  const { controller } = useServices();
  const [, setN] = useState(0);
  useEffect(() => {
    const off = controller.hub.subscribeDepth(() => setN((n) => n + 1));
    const id = setInterval(() => setN((n) => n + 1), 1000);
    return () => {
      off();
      clearInterval(id);
    };
  }, [controller]);
  const l = controller.hub.latestDepth();
  if (!l || performance.now() / 1000 - l.at > STALE_S) return { view: null, inSession: false };
  const sv = controller.depthView();
  if (sv && sv.t === l.frame.t) return { view: sv, inSession: true };
  return { view: frameView(l.frame), inSession: false };
}

export function Depths({ navigate }: { navigate: (to: string) => void }) {
  const st = useController();
  const { view, inSession } = useDepth();
  const connected = st.muse.state === 'streaming';
  return (
    <div className="stack">
      <PageHeader title="Depths" sub="How your brain is organising itself, second by second." actions={<Button size="small" variant="ghost" onClick={() => navigate('learn/depths')}>About these readings</Button>} />
      <ConnectHere>These readings come straight from the headset. Connect it here to see your depths.</ConnectHere>
      {!view && connected ? <Note>The first reading arrives about eight seconds after the signal is clean.</Note> : null}
      {view && inSession && !view.start.set ? <Note>Setting your start: {view.start.n} of {DEPTH_PARAMS.baselineS} seconds. Sit as you are.</Note> : null}
      <CascadeCard />
      <LinkCard />
      {view ? (
        <>
          <Card>
            <dl className="kv" data-testid="depth-measures">
              {DEPTH_MEASURES.map((m) => {
                const mv = view.measures[m];
                return (
                  <div key={m} style={{ display: 'contents' }}>
                    <dt>{MEASURE_NAME[m]}<div className="small dim">{MEASURE_LINE[m]}</div></dt>
                    <dd>
                      {fmt(mv.value, 2, mv.why)}
                      {mv.direction ? <div className="small">{DIRECTION_WORD[m][mv.direction]}</div> : null}
                      {m === 'lzc' ? <Bar v={mv.value} label={MEASURE_NAME[m]} /> : m === 'hfd' ? <Bar v={mv.value} lo={1} hi={2} label={MEASURE_NAME[m]} /> : null}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </Card>
          <Card>
            <h2 className="h-sm" data-info={EDGE_LINE}>{EDGE_NAME}</h2>
            {view.edge.value !== null && view.edge.zone ? (
              <p data-testid="depth-edge"><strong>{EDGE_WORD[view.edge.zone]}</strong> ({view.edge.value.toFixed(2)})</p>
            ) : (
              <p data-testid="depth-edge">Gathering still alpha: {Math.min(Math.round(view.edge.spanS), view.edge.needS)} of {view.edge.needS} seconds.</p>
            )}
          </Card>
          <Card>
            <h2 className="h-sm" data-info={NESTING_LINE}>{NESTING_NAME}</h2>
            <dl className="kv" data-testid="depth-nesting">
              {view.coupling.map((c) => (
                <div key={c.pair} style={{ display: 'contents' }}>
                  <dt>{pairWords(c.pair)}</dt>
                  <dd>
                    {c.z === null || c.mi === null || c.chance === null ? why(c.why) : <>{c.coupled ? <strong>Nested</strong> : 'Not nested'}: index {c.mi.toFixed(4)}, shifted copies {c.chance.toFixed(4)} ({c.z.toFixed(1)} spreads above)</>}
                  </dd>
                </div>
              ))}
            </dl>
          </Card>
          <Card>
            <h2 className="h-sm" data-info={BRIDGE_LINE}>{BRIDGE_NAME}</h2>
            <dl className="kv">
              {view.bridges.map((b) => (
                <div key={b.pair} style={{ display: 'contents' }}>
                  <dt>{bridgeWords(b.pair)}</dt>
                  <dd>{fmt(b.wpli, 2, b.why)}<Bar v={b.wpli} label={bridgeWords(b.pair)} /></dd>
                </div>
              ))}
              <dt>{CHORUS_NAME}<div className="small dim">{CHORUS_LINE}</div></dt>
              <dd>{view.chorus === null ? 'not measured' : view.chorus.toFixed(2)}<Bar v={view.chorus} label={CHORUS_NAME} /></dd>
            </dl>
          </Card>
        </>
      ) : null}
    </div>
  );
}
