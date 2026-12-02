/**
 * Feedback inputs in, worklet feedback control out, plus a trace of which input drives each
 * feedback layer (the feedback half of the binding table, README "Feedback binding table").
 *
 * Pure and deterministic. The only arithmetic is the declared mapping per mode and the
 * de-duplication of reward and recovery events. It computes no private measurement.
 */

import type { FeedbackControl, FeedbackEvent, FeedbackEventKind, FeedbackInputs } from './feedback-types.ts';
import { type AudioSettings, type AudioSettingsPatch, DEFAULT_AUDIO_SETTINGS, mergeSettings } from './settings.ts';

export interface FeedbackTrace {
  element: 'soundscape' | 'heart_layer' | 'drops' | 'harmony' | 'pacer' | 'rewards' | 'recovery' | 'sleep' | 'wake';
  on: boolean;
  /** Input fields and values behind it, e.g. { mindIndex: 0.71 }. */
  fields: Record<string, number | string | boolean | null>;
  mapping: string;
  smoothing: string;
  why: 'ok' | 'null_input' | 'not_in_mode' | 'output_mode' | 'disabled';
}

/** Mind zone to a calm/active position when only the zone is known. */
const ZONE_ACTIVITY = { calm: 0.15, neutral: 0.5, active: 0.85 } as const;

const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const c01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const r2 = (x: number | null) => (x === null ? 'null' : x.toFixed(2));

export class FeedbackBinder {
  private s: AudioSettings;
  private lastT: Record<'rewards' | 'recoveries', Partial<Record<FeedbackEventKind, number>>> = { rewards: {}, recoveries: {} };
  private traces: FeedbackTrace[] = [];
  /** Events seen but not played because they were stale or repeated. */
  skippedEvents = 0;

  constructor(settings: AudioSettingsPatch = {}) {
    this.s = mergeSettings(DEFAULT_AUDIO_SETTINGS, settings);
  }
  setSettings(patch: AudioSettingsPatch): void {
    this.s = mergeSettings(this.s, patch);
  }
  /** New session: forget which events were played. */
  reset(): void {
    this.lastT = { rewards: {}, recoveries: {} };
    this.traces = [];
    this.skippedEvents = 0;
  }
  traceAll(): FeedbackTrace[] {
    return this.traces;
  }

  private fresh(list: FeedbackEvent[] | null | undefined, which: 'rewards' | 'recoveries', now: number | null): FeedbackEventKind[] {
    const out: FeedbackEventKind[] = [];
    if (!Array.isArray(list)) return out;
    const seen = this.lastT[which];
    const sorted = list.filter((e) => e && fin(e.t) && typeof e.kind === 'string').slice().sort((a, b) => a.t - b.t);
    for (const e of sorted) {
      const last = seen[e.kind];
      if (last !== undefined && e.t <= last) continue;
      seen[e.kind] = e.t;
      if (now !== null && e.t < now - this.s.feedback.eventMaxAgeS) {
        this.skippedEvents++;
        continue;
      }
      out.push(e.kind);
    }
    return out;
  }

  handle(inputs: FeedbackInputs): FeedbackControl {
    const f = this.s.feedback;
    const i = inputs ?? {};
    const now = fin(i.t) ? i.t : null;
    const mode = f.mode;
    const traces: FeedbackTrace[] = [];
    const fadeNote = `presence fade ${f.layerFadeS} s`;
    const actNote = `calm/active one-pole tau ${f.activityTauS} s; ${fadeNote}`;
    const outputScape = f.outputMode === 'full';

    // Mind: 1 - index (active = fuller), or the zone when the index is missing.
    const mindIdx = fin(i.mindIndex) ? c01(i.mindIndex) : null;
    const zone = i.mindZone && i.mindZone in ZONE_ACTIVITY ? i.mindZone : null;
    const mindActive = mindIdx !== null ? 1 - mindIdx : zone !== null ? ZONE_ACTIVITY[zone] : null;
    const mindPos = mindActive === null ? null : f.mindInvert ? 1 - mindActive : mindActive;
    const movement = fin(i.movement) ? c01(i.movement) : fin(i.stillness) ? 1 - c01(i.stillness) : null;
    const heartRel = fin(i.heartRelative) ? i.heartRelative : null;
    const heartPos = heartRel === null ? null : c01(0.5 + heartRel / (2 * f.heartRangeBpm));
    const harmony = fin(i.breathHarmony) ? c01(i.breathHarmony) : null;
    const heartBpm = fin(i.heartBpm) ? i.heartBpm : null;

    let scape: number | null = null;
    let scapeSrc = '';
    if (mode === 'mind' || mode === 'combined') {
      scape = mindPos;
      scapeSrc = mindIdx !== null ? `mindIndex ${r2(mindIdx)}` : zone !== null ? `mindZone ${zone}` : 'mindIndex null';
    } else if (mode === 'heart') {
      scape = heartPos;
      scapeSrc = `heartRelative ${heartRel === null ? 'null' : heartRel.toFixed(1)} bpm`;
    } else if (mode === 'body') {
      scape = movement;
      scapeSrc = `movement ${r2(movement)}`;
    } else if (mode === 'breath') {
      scape = harmony === null ? null : 1 - harmony;
      scapeSrc = `breathHarmony ${r2(harmony)}`;
    } else if (mode === 'program') {
      const rew = fin(i.programReward) && i.programGated !== true ? c01(i.programReward) : null;
      // Default: reaching the target settles the soundscape. Inverted: reaching it fills it out.
      scape = rew === null ? null : f.mindInvert ? rew : 1 - rew;
      scapeSrc = i.programGated === true ? 'program gated' : `programReward ${r2(rew)}`;
    }
    const scapeMapping =
      mode === 'mind' || mode === 'combined'
        ? f.mindInvert
          ? 'position = mind index (calm = fuller, inverted)'
          : 'position = 1 - mind index (active = fuller and louder, calm = softer)'
        : mode === 'heart'
          ? `position = 0.5 + heartRelative / (2 x ${f.heartRangeBpm} bpm): slower and softer below calibration`
          : mode === 'body'
            ? 'position = movement (or 1 - stillness)'
            : mode === 'breath'
              ? 'position = 1 - breath harmony (calmer as breath follows the pacer)'
              : mode === 'program'
                ? f.mindInvert
                  ? 'position = program reward (the target reached = fuller, inverted; gated = fades out)'
                  : 'position = 1 - program reward (the target reached = settled and soft; gated = fades out)'
                : 'no soundscape in rhythm mode';
    traces.push({
      element: 'soundscape',
      on: scape !== null && outputScape && mode !== 'rhythm',
      fields: { soundscape: f.soundscape, mode, mindIndex: mindIdx, mindZone: zone, heartRelative: heartRel, movement, breathHarmony: harmony },
      mapping: `${f.soundscape}: ${scapeMapping}; level = ${f.calmLevel} + ${(1 - f.calmLevel).toFixed(2)} x position${scape !== null ? ` (now ${r2(scape)} from ${scapeSrc})` : ''}`,
      smoothing: actNote,
      why: mode === 'rhythm' ? 'not_in_mode' : !outputScape ? 'output_mode' : scape === null ? 'null_input' : 'ok',
    });

    const heartMode = mode === 'heart' || mode === 'combined';
    const heartLayer = heartMode && i.heartBeats === true;
    traces.push({
      element: 'heart_layer',
      on: heartLayer && outputScape,
      fields: { heartBeats: i.heartBeats ?? null, heartBpm, 'heart.beats[].t': 'via HeartFrames' },
      mapping: `${f.heartSound === 'crickets' ? 'one soft cricket chirp' : 'one warm low pulse'} on each measured beat (Beat.t + heartLatencyS)`,
      smoothing: fadeNote,
      why: !heartMode ? 'not_in_mode' : !outputScape ? 'output_mode' : !heartLayer ? 'null_input' : 'ok',
    });

    const bodyMode = mode === 'body' || mode === 'combined';
    const drops = bodyMode ? movement : null;
    traces.push({
      element: 'drops',
      on: drops !== null && outputScape,
      fields: { movement: fin(i.movement) ? i.movement : null, stillness: fin(i.stillness) ? i.stillness : null },
      mapping: 'water drops: 0.15 + 4.5 x movement^1.3 per second (thicken with movement, thin out with stillness)',
      smoothing: actNote,
      why: !bodyMode ? 'not_in_mode' : !outputScape ? 'output_mode' : drops === null ? 'null_input' : 'ok',
    });

    const breathMode = mode === 'breath' || (mode === 'combined' && f.combinedBreath);
    const harm = breathMode ? harmony : null;
    traces.push({
      element: 'harmony',
      on: harm !== null && outputScape,
      fields: { breathHarmony: harmony },
      mapping: 'warm chord (1, 3/2, 2, 3 over 131 Hz) that fills in and warms as harmony rises',
      smoothing: actNote,
      why: !breathMode ? 'not_in_mode' : !outputScape ? 'output_mode' : harm === null ? 'null_input' : 'ok',
    });
    traces.push({
      element: 'pacer',
      on: breathMode || this.s.breathGuide.enabled,
      fields: { 'settings.breathGuide.pattern': this.s.breathGuide.pattern, 'settings.breathGuide.enabled': this.s.breathGuide.enabled, mode },
      mapping: 'GUIDE, NOT A MEASUREMENT: swell follows the pacer lung curve', // immersion-ok: debug trace, never shown
      smoothing: `on/off fade ${this.s.breathFadeS} s`,
      why: breathMode || this.s.breathGuide.enabled ? 'ok' : 'disabled',
    });

    const rewards = this.fresh(i.rewards, 'rewards', now);
    const recoveries = this.fresh(i.recoveries, 'recoveries', now);
    const rewardsAllowed = f.outputMode === 'full' || f.outputMode === 'rewards_only';
    traces.push({
      element: 'rewards',
      on: rewards.length > 0 && rewardsAllowed && f.rewardSound !== 'none',
      fields: { 'rewards.new': rewards.join(',') || null, rewardSound: f.rewardSound },
      mapping: `${f.rewardSound} on each new reward event (at most one per ${f.rewardGapS} s)`,
      smoothing: 'its own slow onset (README "Rewards")',
      why: !rewardsAllowed ? 'output_mode' : f.rewardSound === 'none' ? 'disabled' : 'ok',
    });
    traces.push({
      element: 'recovery',
      on: recoveries.length > 0 && rewardsAllowed && f.recoverySound !== 'none',
      fields: { 'recoveries.new': recoveries.join(',') || null, recoverySound: f.recoverySound },
      mapping: 'a gentle settle on each new recovery event',
      smoothing: 'rise 1 s, release 3 s',
      why: !rewardsAllowed ? 'output_mode' : f.recoverySound === 'none' ? 'disabled' : 'ok',
    });

    const asleep = i.sleep && typeof i.sleep.asleep === 'boolean' ? i.sleep.asleep : null;
    const wakeRise = i.sleep && fin(i.sleep.wakeRise) ? c01(i.sleep.wakeRise) : null;
    traces.push({
      element: 'sleep',
      on: asleep === true && f.sleep.smartFade,
      fields: { 'sleep.asleep': asleep },
      mapping: f.sleep.smartFade ? `smart fade: out over ${f.sleep.fadeOutS} s when asleep, back to ${f.sleep.returnLevel} over ${f.sleep.returnS} s on waking; null leaves it as it is` : 'smart fade off',
      smoothing: 'raised-cosine fades as stated',
      why: f.sleep.smartFade ? (asleep === null ? 'null_input' : 'ok') : 'disabled',
    });
    traces.push({
      element: 'wake',
      on: wakeRise !== null && wakeRise > 0,
      fields: { 'sleep.wakeRise': wakeRise },
      mapping: `${f.sleep.wakeSoundscape} rising with the wake window (level = wakeRise^1.5 x ${f.sleep.wakeLevel})`,
      smoothing: `one-pole tau ${f.sleep.wakeTauS} s`,
      why: wakeRise === null ? 'null_input' : f.outputMode === 'tracking_only' ? 'output_mode' : 'ok',
    });

    this.traces = traces;
    return {
      scape: mode === 'rhythm' ? null : scape,
      heartLayer,
      heartBpm,
      drops,
      harmony: harm,
      pacer: breathMode,
      rewards,
      recoveries,
      asleep,
      wakeRise,
    };
  }
}
