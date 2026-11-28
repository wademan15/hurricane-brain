import type { PositionLabel, SleepStage } from '../types';

export const STAGE_LABEL: Record<SleepStage, string> = { wake: 'Awake', rem: 'REM', light: 'Light', deep: 'Deep' };
export const POSITION_LABEL: Record<PositionLabel, string> = { upright: 'Upright', back: 'On back', left: 'Left side', right: 'Right side', front: 'Front' };

/** Soundscape ids offered for the night. The sound module (package C) owns what each id plays. */
export const SLEEP_SOUNDSCAPES: { id: string; label: string }[] = [
  { id: 'silence', label: 'Silence' }, { id: 'rain', label: 'Rain' }, { id: 'ocean', label: 'Ocean waves' }, { id: 'wind', label: 'Wind' },
  { id: 'stream', label: 'Stream' }, { id: 'campfire', label: 'Campfire' }, { id: 'crickets', label: 'Night crickets' }, { id: 'forest', label: 'Forest' },
  { id: 'cavern', label: 'Crystal cavern' }, { id: 'drone', label: 'Warm drone' }, { id: 'bowl', label: 'Singing bowl' },
];
