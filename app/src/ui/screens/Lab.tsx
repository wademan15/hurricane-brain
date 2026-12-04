/**
 * Lab: raw headset diagnostics, sensor checks, and calibration capture under You.
 * Live biofeedback explorers (Coupling, Heart lab, Depths) live under Train > Explore live.
 */
import { Icon, PageHeader } from '../components/kit';

const ITEMS: { to: string; icon: string; title: string; line: string }[] = [
  { to: 'signal', icon: 'signal', title: 'Signal', line: 'Raw brainwaves, spectrogram, band power, pulse and motion' },
  { to: 'fit', icon: 'focus', title: 'Fit and signal check', line: 'Live contact quality and muscle noise for every sensor' },
  { to: 'first-contact', icon: 'discover', title: 'Tune in', line: 'Step-by-step headset check with live traces' },
  { to: 'record', icon: 'timer', title: 'Record calibration session', line: 'Three guided 10-minute recordings of the raw headset data, saved and exported as .muse.jsonl' },
];

export function Lab({ navigate }: { navigate: (to: string) => void }) {
  return (
    <div>
      <PageHeader title="Lab" sub="Raw headset signal, sensor checks and calibration capture." />
      <div className="train-list">
        {ITEMS.map((x) => (
          <button key={x.to} type="button" className="train-row" onClick={() => navigate(x.to)}>
            <Icon name={x.icon} />
            <span><strong>{x.title}</strong><small>{x.line}</small></span>
            <span className="chev" aria-hidden="true">›</span>
          </button>
        ))}
      </div>
    </div>
  );
}
