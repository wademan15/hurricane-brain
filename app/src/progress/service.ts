/**
 * ProgressService: loads and saves one person's progress, listens for finished sessions and
 * keeps a HeartLog of the live heart frames so assessments can be scored. Observable for React.
 */
import type { SessionRecord } from '../training';
import type { BrainAgeEntry } from '../brain-age';
import { HeartLog, type FrameSourceLike } from '../heart-training';
import { applySession, type SessionOutcome } from './apply';
import { normalizeProgress, type CheckInEntry, type ProgressData } from './types';

export interface ProgressStorage {
  loadProgress<T>(profileId: string): Promise<T | null>;
  saveProgress<T>(profileId: string, data: T): Promise<void>;
}

type Listener = () => void;

export class ProgressService {
  private data: ProgressData | null = null;
  private readonly listeners = new Set<Listener>();
  readonly log: HeartLog;
  lastOutcome: SessionOutcome | null = null;

  private readonly storage: ProgressStorage;
  private readonly profileId: () => string | null;
  private readonly coherenceLevel: () => 1 | 2 | 3 | 4;

  constructor(storage: ProgressStorage, profileId: () => string | null, frames?: FrameSourceLike, coherenceLevel: () => 1 | 2 | 3 | 4 = () => 2) {
    this.storage = storage;
    this.profileId = profileId;
    this.coherenceLevel = coherenceLevel;
    this.log = new HeartLog(frames);
  }

  get = (): ProgressData | null => this.data;
  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };
  private emit() {
    for (const l of [...this.listeners]) l();
  }

  /** Load (or reload, after a profile switch) the active person's data. */
  async load(): Promise<ProgressData | null> {
    const id = this.profileId();
    if (!id) {
      this.data = null;
      this.emit();
      return null;
    }
    this.data = normalizeProgress(await this.storage.loadProgress<Partial<ProgressData>>(id), id);
    this.emit();
    return this.data;
  }

  private async ensure(): Promise<ProgressData | null> {
    const id = this.profileId();
    if (!id) return null;
    if (!this.data || this.data.profileId !== id) await this.load();
    return this.data;
  }

  private async put(d: ProgressData) {
    this.data = d;
    this.emit();
    await this.storage.saveProgress(d.profileId, d);
  }

  async sessionFinished(record: SessionRecord): Promise<SessionOutcome> {
    const d = await this.ensure();
    if (!d) return { kind: 'none', reason: 'no active profile' };
    const samples = this.log.range(record.tStart ?? -Infinity, record.tEnd ?? Infinity);
    const { data, outcome } = applySession(d, record, samples, { coherenceLevel: this.coherenceLevel() });
    this.lastOutcome = outcome;
    if (data !== d) await this.put(data);
    else this.emit();
    return outcome;
  }

  async setTags(day: string, tags: string[]): Promise<void> {
    const d = await this.ensure();
    if (!d) return;
    const clean = Array.from(new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean)));
    const next = { ...d.tags };
    if (clean.length) next[day] = clean;
    else delete next[day];
    // Keep the morning reading's own tags in step.
    const readings = d.readings.map((r) => (r.day === day ? { ...r, tags: clean } : r));
    await this.put({ ...d, tags: next, readings });
  }

  async addBrainAge(e: BrainAgeEntry): Promise<void> {
    const d = await this.ensure();
    if (!d) return;
    await this.put({ ...d, brainAge: [...d.brainAge, e] });
  }

  async addCheckIn(e: CheckInEntry): Promise<void> {
    const d = await this.ensure();
    if (!d) return;
    await this.put({ ...d, checkIns: [...d.checkIns.filter((x) => x.day !== e.day || x.kind !== e.kind), e] });
  }
}
