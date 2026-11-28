/**
 * Turns a finished session into progress entries: a morning reading, a vagal brake result, a
 * heartbeat sense score or a coherence level entry, depending on the program. Pure: data in,
 * data out, so it is tested without storage or a headset.
 */
import type { SessionRecord } from '../training';
import { analyzeVagalBrake, readingFromSamples, scoreInteroception, timeAtLevel, type HeartSample } from '../heart-training';
import type { CoherenceEntry, ProgressData } from './types';

export type SessionOutcome =
  | { kind: 'readiness'; day: string }
  | { kind: 'brake'; day: string }
  | { kind: 'intero'; day: string }
  | { kind: 'coherence'; day: string }
  | { kind: 'none'; reason: string };

const COHERENCE_PROGRAMS = new Set(['coherence_training', 'breath_pattern_practice', 'kids_garden', 'brain_heart_coherence']);

export function applySession(data: ProgressData, record: SessionRecord, samples: readonly HeartSample[], opts: { coherenceLevel: 1 | 2 | 3 | 4 }): { data: ProgressData; outcome: SessionOutcome } {
  const id = record.program.id;
  const day = record.day;
  const at = record.startedAt;
  const inBlock = (b: { tStart: number; tEnd: number }) => samples.filter((s) => s.t >= b.tStart && s.t <= b.tEnd);
  if (id === 'readiness_check') {
    const blk = record.blocks.find((b) => b.id === 'reading');
    if (!blk || blk.excluded) return { data, outcome: { kind: 'none', reason: 'the reading did not finish' } };
    const r = readingFromSamples(inBlock(blk), { day, at, sessionId: record.id, tags: data.tags[day] ?? [] });
    if (!r) return { data, outcome: { kind: 'none', reason: 'not enough clean heart rhythm in the reading' } };
    return { data: { ...data, readings: [...data.readings.filter((x) => x.day !== day), r] }, outcome: { kind: 'readiness', day } };
  }
  if (id === 'vagal_brake_test') {
    const result = analyzeVagalBrake(record.blocks.map((b) => ({ id: b.id, tStart: b.tStart, tEnd: b.tEnd })), samples);
    return { data: { ...data, brake: [...data.brake, { day, at, sessionId: record.id, result }] }, outcome: { kind: 'brake', day } };
  }
  if (id === 'interoception_check') {
    const trials = record.blocks.filter((b) => b.id.startsWith('count_')).map((b) => ({ id: b.id, tStart: b.tStart, tEnd: b.tEnd, counted: b.rating?.heartbeat_count ?? null }));
    if (!trials.length) return { data, outcome: { kind: 'none', reason: 'no counting round finished' } };
    const result = scoreInteroception(trials, samples);
    return { data: { ...data, intero: [...data.intero, { day, at, sessionId: record.id, result }] }, outcome: { kind: 'intero', day } };
  }
  if (COHERENCE_PROGRAMS.has(id)) {
    const train = record.blocks.filter((b) => b.kind === 'train' && !b.excluded);
    const scores = train.flatMap((b) => inBlock(b).map((s) => s.coherence));
    const valid = scores.filter((x): x is number => x !== null);
    const entry: CoherenceEntry = { day, sessionId: record.id, level: opts.coherenceLevel, fraction: timeAtLevel(scores, opts.coherenceLevel), meanScore: valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null };
    return { data: { ...data, coherence: [...data.coherence, entry] }, outcome: { kind: 'coherence', day } };
  }
  return { data, outcome: { kind: 'none', reason: 'this program adds nothing to progress' } };
}
