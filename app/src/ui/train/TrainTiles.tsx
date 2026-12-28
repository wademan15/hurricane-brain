/**
 * The state tiles. One tap starts a session that trains that state, with the storm on screen
 * and the person's sound for that state. Each tile names its sound, unless one weather journey plays for them all.
 */
import type { SoundStateKey } from '../../audio/settings';
import { STATE_SOUND_NAMES } from '../../audio/settings';
import { activePackage, packageStateSounds } from '../../audio/packages';
import { useSettings } from '../state/app';
import { TRAIN_STATES, trainingSoundId, type TrainState } from './states';

const GLYPH: Record<SoundStateKey, string> = {
  delta: 'δ',
  theta: 'θ',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  octave: '2:1',
  phi: 'φ',
  both: 'φ·2',
  flow: '⇄',
  link: '∿',
  sync: '≡',
  blood: 'O₂',
};

export function TrainTiles({ onStart, disabled, busy, group, groups, compact }: {
  onStart: (k: SoundStateKey) => void;
  disabled?: boolean;
  busy?: SoundStateKey | null;
  group?: TrainState['group'];
  groups?: readonly TrainState['group'][];
  compact?: boolean;
}) {
  const cfg = useSettings();
  const pkg = activePackage(cfg.audio);
  const list = TRAIN_STATES.filter((s) => (groups ? groups.includes(s.group) : !group || s.group === group));
  return (
    <div className={`train-tiles${compact ? ' compact' : ''}`} data-group={group}>
      {list.map((s) => {
        const sound = pkg.journey ? pkg.label : (STATE_SOUND_NAMES[trainingSoundId(s.key, packageStateSounds(cfg.audio))] ?? 'Silence');
        return (
          <button
            key={s.key}
            type="button"
            className="train-tile"
            style={{ ['--tile' as string]: s.tint }}
            disabled={disabled}
            aria-busy={busy === s.key}
            onClick={() => onStart(s.key)}
            data-testid={`train-${s.key}`}
            data-info={`${s.name}: ${s.feel}. Tap to start. ${sound === 'Silence' ? 'You chose silence for it' : `The ${sound.toLowerCase()} plays while you hold ${s.name.toLowerCase()} and fades when you leave it`}.`}
          >
            <span className="train-glyph" aria-hidden="true">{GLYPH[s.key]}</span>
            <strong>{s.name}</strong>
            <span className="train-feel">{s.feel}</span>
            {compact || pkg.journey ? null : <span className="train-sound"><span aria-hidden="true">♪ </span>{sound}</span>}
          </button>
        );
      })}
    </div>
  );
}
