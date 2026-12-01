/** The Cohereah wordmark (final kit, 28 Nov 2026): COHEREAH in Raleway Light caps, HERE in gold, a gold
 * point in the O. Outlined paths, so it needs no font. Letters take --logo-ink, the gold takes --logo-gold. */
const VIEWBOX = '-20 -20 7881 750';
const PATHS: [string, boolean][] = [
  ['M44 350Q44 286 66.5 223.5Q89 161 132.0 109.5Q175 58 237.5 27.0Q300 -4 380 -4Q475 -4 542.0 39.5Q609 83 642 151L600 175Q575 126 538.5 97.0Q502 68 460.0 55.5Q418 43 376 43Q309 43 256.5 70.0Q204 97 168.0 142.0Q132 187 113.5 242.0Q95 297 95 353Q95 416 117.0 472.5Q139 529 177.5 573.0Q216 617 267.5 643.0Q319 669 379 669Q422 669 466.5 654.5Q511 640 550.0 609.5Q589 579 613 530L657 551Q634 604 588.0 641.0Q542 678 486.0 697.0Q430 716 375 716Q303 716 242.0 684.5Q181 653 136.5 600.5Q92 548 68.0 482.5Q44 417 44 350Z', false],
  ['M1040.8,355.0 a365.7,365.7 0 1,0 731.3,0 a365.7,365.7 0 1,0 -731.3,0ZM1091.8,355.0 a314.7,314.7 0 1,0 629.3,0 a314.7,314.7 0 1,0 -629.3,0Z', false],
  ['M1316.9,355.0 a89.6,89.6 0 1,0 179.2,0 a89.6,89.6 0 1,0 -179.2,0Z', true],
  ['M2766.0 0V710H2715.0V370H2267.0V710H2216.0V0H2267.0V324H2715.0V0Z', true],
  ['M3764.0 664V710H3291.0V0H3755.0V46H3342.0V325H3703.0V369H3342.0V664Z', true],
  ['M4243.0 710V0H4538.0Q4584.0 0 4621.5 19.0Q4659.0 38 4686.5 69.5Q4714.0 101 4729.5 140.0Q4745.0 179 4745.0 220Q4745.0 273 4724.0 319.0Q4703.0 365 4665.5 396.0Q4628.0 427 4578.0 434L4755.0 710H4696.0L4524.0 442H4294.0V710ZM4294.0 395H4543.0Q4589.0 395 4623.0 370.0Q4657.0 345 4675.5 305.0Q4694.0 265 4694.0 220Q4694.0 174 4672.5 134.5Q4651.0 95 4615.5 70.5Q4580.0 46 4536.0 46H4294.0Z', true],
  ['M5705.0 664V710H5232.0V0H5696.0V46H5283.0V325H5644.0V369H5283.0V664Z', true],
  ['M6407.0 0H6451.0L6751.0 710H6697.0L6598.0 476H6259.0L6160.0 710H6105.0ZM6584.0 434 6429.0 62 6271.0 434Z', false],
  ['M7749.0 0V710H7698.0V370H7250.0V710H7199.0V0H7250.0V324H7698.0V0Z', false],
];

export function Logo({ className = '', title = 'Cohereah' }: { className?: string; title?: string }) {
  return (
    <svg className={`logo ${className}`} viewBox={VIEWBOX} role="img" aria-label={title}>
      {PATHS.map(([d, gold], i) => (
        <path key={i} d={d} fillRule="evenodd" className={gold ? 'logo-gold' : 'logo-ink'} />
      ))}
    </svg>
  );
}

/** The app mark on its own: the O ring with its gold point (the "here"). */
export function LogoMark({ className = '', title }: { className?: string; title?: string }) {
  return (
    <svg className={`logo-mark ${className}`} viewBox="0 0 100 100" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <circle cx="50" cy="50" r="37.4" fill="none" className="logo-ring" strokeWidth="7.2" />
      <circle cx="50" cy="50" r="10" className="logo-gold" />
    </svg>
  );
}
