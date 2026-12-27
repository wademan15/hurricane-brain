/** The still picture on each sound package card. Drawn here, never animated: it shows a place, not a measurement. */
import { useId } from 'react';
import type { SoundPackageId } from '../../audio/packages';

const SKY: Record<SoundPackageId, [string, string, string]> = {
  storm: ['#0d1626', '#2b4660', '#d9a86a'],
  sea: ['#12283c', '#2f6c80', '#e8c79a'],
  falls: ['#0f2a2a', '#2b6a5c', '#a9d8c0'],
  fire: ['#140d14', '#3b1c1c', '#c9642c'],
  orchestra: ['#1b1428', '#4a3355', '#d8b27a'],
  bells: ['#17202e', '#46536a', '#cdb887'],
  own: ['#141a2c', '#26304c', '#3f4f77'],
};

function Scene({ id, g }: { id: SoundPackageId; g: string }) {
  switch (id) {
    case 'storm': // the hurricane from above, its eye open to a clear morning
      return (
        <g transform="translate(108 48) scale(1 .62)" fill="none" strokeLinecap="round">
          {[62, 52, 42, 32, 23].map((r, i) => (
            <path key={r} d={`M ${-r} 0 A ${r} ${r} 0 0 1 ${r * 0.7} ${-r * 0.7} M ${r} ${r * 0.1} A ${r} ${r} 0 0 1 ${-r * 0.6} ${r * 0.8}`} stroke="#dfe9f2" strokeOpacity={0.16 + i * 0.12} strokeWidth={9 - i} transform={`rotate(${i * 34})`} />
          ))}
          <circle r="12" fill="#f4cf95" /><circle r="12" stroke="#fff" strokeOpacity=".6" strokeWidth="1.5" />
        </g>
      );
    case 'sea':
      return (
        <>
          <circle cx="116" cy="42" r="11" fill="#ffe6bd" />
          <path d="M0 52 Q20 40 40 51 T80 50 T120 50 T160 50 V100 H0Z" fill="#1f5a70" />
          <path d="M0 64 Q26 52 52 64 T104 64 T160 62 V100 H0Z" fill="#2f7f8f" />
          <path d="M0 80 Q40 70 80 79 T160 74 V100 H0Z" fill="#e2c69a" />
          <path d="M0 80 Q40 70 80 79 T160 74" fill="none" stroke="#fff" strokeOpacity=".75" strokeWidth="2.5" />
        </>
      );
    case 'falls':
      return (
        <>
          <path d="M0 0 H82 L88 66 L70 100 H0Z M160 0 H126 L122 64 L138 100 H160Z" fill="#0c2422" />
          <path d="M84 0 H124 L120 68 H90Z" fill={`url(#${g}f)`} />
          <path d="M90 66 Q105 60 120 66 Q142 82 160 86 V100 H58 Q72 82 90 66Z" fill="#7cc3b4" fillOpacity=".7" />
          <path d="M66 94 Q96 84 150 94 M84 82 Q104 76 128 84" fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="1.5" />
          <path d="M92 2 L95 64 M101 0 L103 66 M112 2 L111 64" stroke="#fff" strokeOpacity=".5" />
        </>
      );
    case 'fire':
      return (
        <>
          <ellipse cx="112" cy="78" rx="62" ry="40" fill="#f08a3c" fillOpacity=".28" />
          <path d="M112 20 Q134 46 130 64 Q128 84 110 84 Q90 84 90 64 Q90 50 100 42 Q102 52 107 52 Q104 36 112 20Z" fill="#ef7f31" />
          <path d="M112 46 Q123 60 121 70 Q119 82 110 82 Q100 82 100 70 Q101 62 106 58 Q109 62 112 46Z" fill="#ffd37a" />
          <path d="M82 88 L138 80 M84 80 L140 90" stroke="#4a2a1c" strokeWidth="7" strokeLinecap="round" />
        </>
      );
    case 'orchestra': // a harp's strings
      return (
        <g fill="none" stroke="#f0d3a0" strokeLinecap="round">
          <path d="M86 90 Q74 30 96 14 Q118 30 142 16 Q146 60 100 92 Z" strokeWidth="4" />
          {[0, 1, 2, 3, 4, 5].map((i) => <path key={i} d={`M ${95 + i * 7} ${20 + (i > 2 ? 3 - (i - 3) : i)} V ${84 - i * 7}`} strokeOpacity=".65" strokeWidth="1.2" />)}
        </g>
      );
    case 'bells': // a singing bowl
      return (
        <>
          <path d="M70 48 H146 Q142 84 108 84 Q74 84 70 48Z" fill="#c79d55" />
          <ellipse cx="108" cy="48" rx="38" ry="8" fill="#6d5430" stroke="#f1d79c" strokeWidth="2" />
          {[52, 64].map((r) => <ellipse key={r} cx="108" cy="46" rx={r} ry={r * 0.32} fill="none" stroke="#f1e2bd" strokeOpacity=".22" strokeWidth="1.5" />)}
        </>
      );
    case 'own':
      return (
        <g strokeLinecap="round">
          {[[78, 58], [98, 34], [118, 66], [138, 44]].map(([x, y]) => (
            <g key={x}><path d={`M${x} 20 V82`} stroke="#8fa3cc" strokeOpacity=".5" strokeWidth="3" /><circle cx={x} cy={y} r="7" fill="#e9eefb" /></g>
          ))}
        </g>
      );
  }
}

export function PackageArt({ id }: { id: SoundPackageId }) {
  const g = useId().replace(/\W/g, '');
  const [a, b, c] = SKY[id];
  return (
    <svg className="pkg-art" viewBox="0 0 160 100" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={a} /><stop offset=".6" stopColor={b} /><stop offset="1" stopColor={c} stopOpacity=".8" /></linearGradient>
        <linearGradient id={`${g}f`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#dff5ee" /><stop offset="1" stopColor="#8fd0c0" /></linearGradient>
      </defs>
      <rect width="160" height="100" fill={`url(#${g})`} />
      <Scene id={id} g={g} />
    </svg>
  );
}
