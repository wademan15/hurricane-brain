/** The depth readings of one finished session (results page). Measured or "not measured". */
import { DEPTH_MEASURES, DIRECTION_WORD, directionOf, DEPTH_PARAMS, MEASURE_NAME, bridgeWords, pairWords, type DepthResults } from '../../depth';
import { fmtDuration } from '../measured';
import { FoldCard } from './kit';

const num = (v: number | null | undefined, dp = 2) => (v === null || v === undefined ? 'not measured' : v.toFixed(dp));

export function DepthResultsCard({ d }: { d: DepthResults }) {
  if (!d.seconds) return null;
  return (
    <FoldCard title="Depths" sub={`Slow rhythms, nesting and balance, read for ${fmtDuration(d.seconds)}`}>
      <dl className="kv">
        {DEPTH_MEASURES.map((m) => {
          const dir = directionOf(d.endZ[m], DEPTH_PARAMS.movedZ);
          return (
            <div key={m} style={{ display: 'contents' }}>
              <dt>{MEASURE_NAME[m]}</dt>
              <dd>{num(d.means[m])}{dir ? `, ending ${DIRECTION_WORD[m][dir]}` : ''}</dd>
            </div>
          );
        })}
        <dt>Edge</dt><dd>{d.edgeBest === null ? 'not measured (needs two still minutes)' : `best ${d.edgeBest.toFixed(2)}, poised for ${fmtDuration(d.edgePoisedS)}`}</dd>
        {d.coupling.map((c) => (
          <div key={c.pair} style={{ display: 'contents' }}>
            <dt>Nesting, {pairWords(c.pair)}</dt>
            <dd>{c.measuredS ? `nested for ${fmtDuration(c.coupledS)} of ${fmtDuration(c.measuredS)} measured, strongest ${num(c.bestZ, 1)} spreads above shifted copies` : 'not measured'}</dd>
          </div>
        ))}
        {d.bridges.map((b) => (
          <div key={b.pair} style={{ display: 'contents' }}>
            <dt>{bridgeWords(b.pair)}</dt><dd>{num(b.mean)}</dd>
          </div>
        ))}
      </dl>
      <p className="small dim">Read for {fmtDuration(d.seconds)}. Each reading is compared with your own first minute.</p>
    </FoldCard>
  );
}
