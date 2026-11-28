/**
 * The Heart Garden for children. Flowers open with the measured coherence level: nothing grows
 * on a timer, and a null measurement leaves the garden as it is with "listening" (rule 1).
 * Growth is the session's best level so far, so a child's garden never shrinks during a session.
 */
import { useRef } from 'react';

export function KidsGarden({ level, measured, sessionKey }: { level: 0 | 1 | 2 | 3 | 4; measured: boolean; sessionKey: string | null }) {
  const best = useRef<{ key: string | null; level: number }>({ key: null, level: 0 });
  if (best.current.key !== sessionKey) best.current = { key: sessionKey, level: 0 };
  if (measured) best.current.level = Math.max(best.current.level, level);
  const grown = best.current.level;
  const flowers = [0, 1, 2, 3];
  return (
    <figure style={{ margin: 0 }} data-testid="kids-garden">
      <svg viewBox="0 0 240 110" width="100%" role="img" aria-label={`Heart garden: ${grown} of 4 flowers open${measured ? '' : ', listening for your heartbeat'}`}>
        <rect x={0} y={90} width={240} height={20} fill="var(--ok)" opacity={0.35} />
        {flowers.map((i) => {
          const open = i < grown;
          const now = measured && i < level;
          const x = 36 + i * 56;
          return (
            <g key={i}>
              <line x1={x} y1={90} x2={x} y2={open ? 48 : 78} stroke="var(--ok)" strokeWidth={3} />
              {open ? (
                <g>
                  {[0, 1, 2, 3, 4].map((k) => (
                    <ellipse key={k} cx={x + 11 * Math.cos((k * 2 * Math.PI) / 5)} cy={44 + 11 * Math.sin((k * 2 * Math.PI) / 5)} rx={8} ry={6} fill="var(--gold)" opacity={now ? 0.95 : 0.6} transform={`rotate(${k * 72} ${x + 11 * Math.cos((k * 2 * Math.PI) / 5)} ${44 + 11 * Math.sin((k * 2 * Math.PI) / 5)})`} />
                  ))}
                  <circle cx={x} cy={44} r={6} fill="var(--accent)" />
                </g>
              ) : (
                <circle cx={x} cy={76} r={5} fill="var(--ok)" opacity={0.7} />
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="small" style={{ textAlign: 'center' }}>{measured ? (level > 0 ? 'Your garden is growing.' : 'Slow balloon breaths help it grow.') : 'Listening for your heartbeat.'}</figcaption>
    </figure>
  );
}
