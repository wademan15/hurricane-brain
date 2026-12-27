import type { PositionLabel, SleepStage } from '../types';

export const STAGE_LABEL: Record<SleepStage, string> = { wake: 'Awake', rem: 'REM', light: 'Light', deep: 'Deep' };
export const POSITION_LABEL: Record<PositionLabel, string> = { upright: 'Upright', back: 'On back', left: 'Left side', right: 'Right side', front: 'Front' };

/** Soundscape ids offered for the night. Each plays a real recording (audio/library/beds.ts). */
export const SLEEP_SOUNDSCAPES: { id: string; label: string }[] = [
  { id: 'silence', label: 'Silence' }, { id: 'rain', label: 'Rain' }, { id: 'ocean', label: 'Ocean waves' }, { id: 'wind', label: 'Wind' },
  { id: 'stream', label: 'Stream' }, { id: 'campfire', label: 'Campfire' }, { id: 'crickets', label: 'Night' }, { id: 'forest', label: 'Forest' },
  { id: 'cavern', label: 'Water droplets' }, { id: 'bowl', label: 'Lake' },
];
