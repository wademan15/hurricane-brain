/**
 * Lab: the instruments for looking closely at the signal, gathered in one place under You.
 * Each opens its own full screen; nothing here is needed to train.
 */
import { Icon, PageHeader } from '../components/kit';

const ITEMS: { to: string; icon: string; title: string; line: string }[] = [
  { to: 'signal', icon: 'signal', title: 'Signal', line: 'Raw brainwaves, spectrogram, band power, pulse and motion' },
  { to: 'depths', icon: 'depths', title: 'Depths', line: 'Richness, layering, the edge and nesting, against your own start' },
  { to: 'heart', icon: 'heart', title: 'Heart lab', line: 'Vagal tone, coherence and the heart-brain ratio map' },
  { to: 'coupling', icon: 'coupling', title: 'Heart and brain together', line: 'Every rhythm on one line, with golden and octave arcs' },
  { to: 'first-contact', icon: 'discover', title: 'Tune in', line: 'Step-by-step headset check with live traces' },
  { to: 'record', icon: 'signal', title: 'Record calibration session', line: 'Three guided 10-minute recordings of the raw headset data, saved and exported as .muse.jsonl' },
];

export function Lab({ navigate }: { navigate: (to: string) => void }) {
  return (
    <div>
      <PageHeader title="Lab" sub="Look closely at every signal the headset gives." />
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
