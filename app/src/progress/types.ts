/**
 * Per-person progress data: morning readings, assessment results, day tags, check-ins and the
 * coherence level history. Kept on the device (storage key progress:<profileId>), exported with
 * everything else, never sent anywhere.
 */
import type { BrainAgeEntry } from '../brain-age';
import type { MorningReading, VagalBrakeResult, InteroceptionResult } from '../heart-training';

export const PROGRESS_FORMAT_VERSION = 1;

export interface BrakeEntry {
  day: string;
  at: string;
  sessionId: string;
  result: VagalBrakeResult;
}

export interface InteroEntry {
  day: string;
  at: string;
  sessionId: string;
  result: InteroceptionResult;
}

export interface CheckInEntry {
  day: string;
  at: string;
  /** Item id -> 0..4. */
  answers: Record<string, number>;
  kind: 'adult' | 'child';
}

export interface CoherenceEntry {
  day: string;
  sessionId: string;
  level: 1 | 2 | 3 | 4;
  /** Fraction of the training time at or above the level, 0..1. */
  fraction: number | null;
  meanScore: number | null;
}

export interface ProgressData {
  version: number;
  profileId: string;
  readings: MorningReading[];
  brake: BrakeEntry[];
  intero: InteroEntry[];
  /** YYYY-MM-DD -> tags the person set for that day. */
  tags: Record<string, string[]>;
  checkIns: CheckInEntry[];
  coherence: CoherenceEntry[];
  /** Brain age readings, oldest first. */
  brainAge: BrainAgeEntry[];
}

export function emptyProgress(profileId: string): ProgressData {
  return { version: PROGRESS_FORMAT_VERSION, profileId, readings: [], brake: [], intero: [], tags: {}, checkIns: [], coherence: [], brainAge: [] };
}

/** Fill any missing lists (data from an older version). */
export function normalizeProgress(d: Partial<ProgressData> | null, profileId: string): ProgressData {
  return { ...emptyProgress(profileId), ...(d ?? {}), profileId };
}

export const SUGGESTED_TAGS = ['good sleep', 'poor sleep', 'caffeine', 'alcohol', 'late meal', 'hard exercise', 'rest day', 'stressful day', 'unwell', 'travel', 'breathwork', 'meditation', 'time outdoors', 'late screens'];
