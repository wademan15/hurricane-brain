/**
 * The vortex's looks as a plain list of buttons, for a menu outside the picture. Choosing one
 * changes every mounted vortex view on this device, the same as the look chip on the picture.
 */
import { VIZ_VORTEX } from '../params.ts';
import { VORTEX_LOOKS } from './drive.ts';
import { setStoredTake, useStoredTake } from './take.ts';
import './vortex.css';

export interface VortexLookPickerProps {
  /** The look shown as chosen until the person picks one (match the view's defaultTake). */
  defaultTake?: number;
  onChoose?: (id: number) => void;
  className?: string;
}

export function VortexLookPicker({ defaultTake = VIZ_VORTEX.TAKE_DEFAULT, onChoose, className }: VortexLookPickerProps) {
  const chosen = useStoredTake() ?? defaultTake;
  return (
    <div className={`hb-vortex-lookpicker${className ? ` ${className}` : ''}`} role="group" aria-label="Vortex look">
      {VORTEX_LOOKS.map((t) => (
        <button
          key={t.id}
          type="button"
          aria-pressed={t.id === chosen}
          title={t.line}
          onClick={() => {
            setStoredTake(t.id);
            onChoose?.(t.id);
          }}
        >
          {t.name}
        </button>
      ))}
    </div>
  );
}
