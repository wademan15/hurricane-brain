/**
 * What a person's sentic practice leaves in their profile, and the settings that shape it.
 */
import type { UserProfile } from '../training';
import { learnSignature, deriveSeed } from '../training';
import type { PressSource } from './capture';
import type { CycleSetId, SenticFeelingId } from './forms';
import { senticState, type PhaseRecord, type SenticCycle } from './cycle';
import { SENTIC_PARAMS as P } from './params';
import type { PersonalForm } from './shape';

export interface SenticSettings {
  /** Which cycle: 'auto' picks the kid set for a child's profile and the full cycle otherwise. */
  set: CycleSetId | 'auto';
  /** Minutes per feeling (Clynes found 3 to 4 before a feeling tires). */
  phaseMin: number;
  /** Seconds for the opening stillness. */
  neutralS: number;
  /** Cue spacing, seconds (random within the range). */
  cueMinS: number;
  cueMaxS: number;
  /** Where the press depth comes from. */
  source: PressSource | 'auto';
  /** The sound answers the finger while it presses. */
  liveSound: boolean;
  /** A soft swell in the feeling's shape invites each press (off: a gentle glow only). */
  soundCue: boolean;
  /** Sound level 0..1. */
  level: number;
  /** Show the feeling's form as a faint ribbon to press along with. */
  showForm: boolean;
  /** Ask how you feel before and after a cycle. */
  checkIn: boolean;
}

export const DEFAULT_SENTIC_SETTINGS: SenticSettings = {
  set: 'auto',
  phaseMin: 3,
  neutralS: 60,
  cueMinS: 3,
  cueMaxS: 12,
  source: 'auto',
  liveSound: true,
  soundCue: true,
  level: 0.7,
  showForm: true,
  checkIn: true,
};

export const resolveSenticSettings = (s?: Partial<SenticSettings>): SenticSettings => ({ ...DEFAULT_SENTIC_SETTINGS, ...(s ?? {}) });

export function resolveCycleSet(s: SenticSettings, ageGroup: string | null | undefined): CycleSetId {
  if (s.set !== 'auto') return s.set;
  return ageGroup === 'child' ? 'kid' : 'classic';
}

export interface SenticSessionSummary {
  id: string;
  at: string;
  day: string;
  set: CycleSetId;
  withHeadset: boolean;
  source: PressSource;
  /** Check-in 1..5 before and after: calm and energy. */
  before: { calm: number; energy: number } | null;
  after: { calm: number; energy: number } | null;
  phases: Omit<PhaseRecord, 'windows'>[];
}

export interface SenticProfile {
  personal: Partial<Record<SenticFeelingId, PersonalForm>>;
  sessions: SenticSessionSummary[];
  /** Last decided press source on this device. */
  source: PressSource | null;
}

export const emptySenticProfile = (): SenticProfile => ({ personal: {}, sessions: [], source: null });

export const senticOf = (p: UserProfile | null): SenticProfile => (p as (UserProfile & { sentic?: SenticProfile }) | null)?.sentic ?? emptySenticProfile();

/** Fold a finished (or stopped) cycle into the profile: forms, summary, signature blocks, signatures. */
export function applyCycle(
  profile: UserProfile,
  cycle: SenticCycle,
  meta: { id: string; at: string; day: string; set: CycleSetId; withHeadset: boolean; source: PressSource; before: SenticSessionSummary['before']; after: SenticSessionSummary['after'] },
): UserProfile {
  const prev = senticOf(profile);
  const phases = cycle.phaseRecords().map(({ windows: _w, ...rest }) => rest);
  const summary: SenticSessionSummary = { ...meta, phases };
  const sentic: SenticProfile = {
    personal: cycle.personalForms(),
    sessions: [...prev.sessions, summary].slice(-P.sessionsKeep),
    source: meta.source,
  };
  let next: UserProfile & { sentic?: SenticProfile } = { ...profile, sentic };
  if (meta.withHeadset) {
    const blocks = cycle.signatureBlocks(meta.id, meta.day);
    const signatureBlocks = { ...next.signatureBlocks };
    let signatures = next.signatures;
    for (const [state, list] of Object.entries(blocks)) {
      signatureBlocks[state] = [...(signatureBlocks[state] ?? []), ...list];
      const previous = signatures.find((s) => s.state === state) ?? null;
      const all = signatureBlocks[state];
      const sig = learnSignature(all, { id: previous?.id ?? `sig_${state}`, state, at: meta.at, seed: deriveSeed(profile.seed, `signature:${state}:${all.length}`), previous });
      if (sig) signatures = [...signatures.filter((s) => s.state !== state), sig];
    }
    next = { ...next, signatureBlocks, signatures };
  }
  return next;
}

/** The person's signature for a sentic feeling, if one has been learned. */
export function senticSignature(profile: UserProfile | null, f: SenticFeelingId) {
  return profile?.signatures.find((s) => s.state === senticState(f)) ?? null;
}
