/**
 * Headset feedback sound, inside the worklet: soundscapes, the beat-locked heart layer, body
 * drops, breath harmony, rewards and recoveries, the wake-up rise, previews, and the masks that
 * output modes, feedback modes, sleep smart fade and the session fade apply to every layer.
 *
 * Owned by SynthCore, which calls `tick()` once per sample before mixing its own layers (so the
 * masks are current), and `renderLayers()` after, then mixes `dry`/`send` and applies
 * `sessionGain`. Everything goes through SynthCore's master, leveller and soft clipper, so no
 * output sample can exceed the ceiling.
 *
 * Pure and deterministic (seeded noise only, no clock).
 */

import { DEFAULT_ROOT_HZ, Fade, Partials, Pings, type Tuning, follow, tauCoef } from './dsp.ts';
import type { FeedbackControl } from './feedback-types.ts';
import { SILENT_FEEDBACK } from './feedback-types.ts';
import { LoopReader, RECORDED_PARAMS, type Recorded, type Take, TakePlayer, nearestTake } from './recorded.ts';
import { RewardBank } from './rewards.ts';
import type { AudioSettings, FeedbackSettings, OutputMode, SoundscapeId } from './settings.ts';
import { DropVoice, type Soundscape, createSoundscape } from './soundscapes.ts';

/** Design levels (amplitude at gain 1) of the feedback layers. Measured loudness: README "Test results". */
export const FEEDBACK_LEVELS = {
  scape: 0.35,
  heartChirp: 0.9,
  heartPulse: 0.22,
  drops: 0.9,
  harmony: 0.05,
  wake: 0.35,
  preview: 0.35,
} as const;

/** Provisional constants of the feedback layers (README "Feedback layers"). */
export const FEEDBACK_PARAMS = {
  /** Body drops: rate = minPerS + rangePerS * movement^1.3. */
  /** Pitches here are multiples of the tuning root (the alpha rhythm x 16; dsp.ts Tuning). */
  drops: { root: 1, minPerS: 0.15, rangePerS: 4.5, decayS: [0.9, 0.35] as const },
  /** Harmony layer: just ratios over this root. */
  harmony: { ratios: [1, 1.5, 2, 3] },
  /** Heart chirp: pitch, longest length, and at most this fraction of the beat interval. */
  heartChirp: { root: 4, maxS: 0.18, ibiFraction: 0.35, attackS: 0.05 },
  /** Heart pulse: a warm low pulse, softer and rounder than the original heartbeat. */
  heartPulse: { root: 0.5, attackS: 0.06, decayS: 0.14 },
  /** Preview: raised-cosine fade in and out, seconds. */
  previewFadeS: 1.5,
} as const;

export interface FeedbackStatus {
  mode: FeedbackSettings['mode'];
  outputMode: OutputMode;
  soundscape: SoundscapeId;
  scape: { gate: number; activity: number; level: number; crossfading: boolean };
  heartLayer: { gate: number; beats: number };
  drops: { gate: number; density: number };
  harmony: { gate: number; warmth: number };
  rewards: { played: number; suppressed: number; recoveries: number; active: number };
  sleep: { gain: number; asleep: boolean | null };
  wake: { level: number };
  sessionGain: number;
  preview: { id: SoundscapeId; t: number; durationS: number } | null;
  masks: Record<'scape' | 'feedback' | 'rewards' | 'rhythm' | 'heartbeat' | 'breath' | 'anchor' | 'wake', number>;
  pacerWanted: boolean;
  /** The short sounds voiced by a real recording (recorded.ts). */
  recorded: string[];
  watchdog: boolean;
}

/** Which layers each output mode lets through (the feedback mode refines scape, rhythm, heartbeat). */
function maskTargets(f: FeedbackSettings): FeedbackStatus['masks'] {
  const o = f.outputMode;
  const heartMode = f.mode === 'heart' || f.mode === 'combined';
  const rhythmWanted = f.mode === 'rhythm' || f.mixRhythm;
  const full = o === 'full';
  return {
    scape: full && f.mode !== 'rhythm' ? 1 : 0,
    feedback: full && f.mode !== 'rhythm' ? 1 : 0,
    rewards: o === 'full' || o === 'rewards_only' ? 1 : 0,
    rhythm: (full && rhythmWanted) || o === 'rhythm_only' ? 1 : 0,
    // The beat-locked heart layer replaces the original heartbeat in heart and combined modes.
    heartbeat: full && rhythmWanted && !heartMode ? 1 : 0,
    breath: full || o === 'rhythm_only' ? 1 : 0,
    anchor: o === 'tracking_only' ? 0 : 1,
    wake: o === 'tracking_only' ? 0 : 1,
  };
}

const MASK_KEYS = ['scape', 'feedback', 'rewards', 'rhythm', 'heartbeat', 'breath', 'anchor', 'wake'] as const;

/** One-pole step that snaps onto the target once within 1e-7 (so a settled gain costs nothing). */
function approach(v: number, t: number, k: number): number {
  const d = t - v;
  return d < 1e-7 && d > -1e-7 ? t : v + d * k;
}

interface ScapeSlot {
  scape: Soundscape;
  x: Fade;
}

export class FeedbackCore {
  private sr: number;
  private f: FeedbackSettings;
  private n = 0;
  private seed: number;

  // control
  private c: FeedbackControl = SILENT_FEEDBACK;
  private lastControlN = -Infinity;
  private watchdog = true;

  // masks and envelopes
  private masks: Record<(typeof MASK_KEYS)[number], Fade>;
  private sleepFade = new Fade();
  private wasAsleep = false;
  private session = new Fade();
  private vol = { soundscape: 1, feedback: 1, rewards: 1, rhythm: 1, heartbeat: 1, breathGuide: 1 };
  private kGain = 0;
  private volSettled = false;

  // soundscape
  private cur: ScapeSlot;
  private old: ScapeSlot | null = null;
  private pendingId: SoundscapeId | null = null;
  private scapeGate = new Fade();
  private act = 0;
  private actTarget = 0;
  private kAct = 0;
  private floorAct = 0;

  // heart layer
  private heartGate = new Fade();
  private heartPings: Pings;
  private heartTakes: TakePlayer;
  private recorded: Recorded = {};
  private heartBeats = 0;

  // drops
  private dropsGate = new Fade();
  private drops: DropVoice;
  private density = 0;
  private densityTarget = 0;

  // harmony
  private harmonyGate = new Fade();
  private harmony: Partials;
  private harmonyTakes: Take[] = [];
  private harmonyLoops = FEEDBACK_PARAMS.harmony.ratios.map(() => new LoopReader());
  /** The root every pitched layer here stands on. The synth core keeps it on the measured alpha rhythm. */
  readonly tuning: Tuning = { rootHz: DEFAULT_ROOT_HZ };
  private warmth = 0;
  private warmthTarget = 0;

  // rewards
  private bank: RewardBank;
  private lastRewardN = -Infinity;
  private lastRecoveryN = -Infinity;
  private suppressed = 0;
  private recoveries = 0;

  // wake
  private wakeScape: Soundscape | null = null;
  private wakeVal = 0;
  private kWake = 0;
  private floorWake = 0;

  // preview
  private previewScape: Soundscape | null = null;
  private previewId: SoundscapeId = 'silence';
  private previewT = 0;
  private previewLen = 0;

  // outputs of one sample
  /** Session layers (scape, feedback layers, rewards, wake), dry and room send. */
  dry = 0;
  send = 0;
  /** Preview: not under the session fade, sleep or output masks. */
  previewDry = 0;
  previewSend = 0;
  /** Multipliers SynthCore applies to its own layers this sample (mask x volume x sleep). */
  mRhythm = 1;
  mHeartbeat = 1;
  mBreath = 1;
  mAnchor = 1;
  sessionGain = 1;

  constructor(sr: number, s: AudioSettings) {
    this.sr = sr;
    this.f = s.feedback;
    this.seed = s.seed;
    this.masks = Object.fromEntries(MASK_KEYS.map((k) => [k, new Fade()])) as FeedbackCore['masks'];
    const t = maskTargets(this.f);
    for (const k of MASK_KEYS) this.masks[k].reset(t[k]);
    this.sleepFade.reset(1);
    this.session.reset(1);
    this.cur = { scape: createSoundscape(this.f.soundscape, sr, this.seed, this.tuning), x: new Fade() };
    this.cur.x.reset(1);
    this.heartPings = new Pings(4, sr);
    this.heartTakes = new TakePlayer(sr, 4);
    const D = FEEDBACK_PARAMS.drops;
    this.drops = new DropVoice(sr, (this.seed * 7919 + 17) >>> 0, D.root, D.decayS, this.tuning);
    const H = FEEDBACK_PARAMS.harmony;
    this.harmony = new Partials(
      H.ratios.map((r) => this.tuning.rootHz * r),
      sr,
      0.05,
    );
    this.bank = new RewardBank(sr, (this.seed * 104729 + 3) >>> 0, this.tuning);
    this.vol = { ...this.f.volumes };
    this.setSettings(s);
  }

  /** Real recordings for the short sounds. Each one read replaces its computed voice from its next note on. */
  setRecorded(takes: Recorded): void {
    this.recorded = { ...this.recorded, ...takes };
    this.bank.recorded = this.recorded;
    this.drops.takes = this.recorded.drop ?? null;
  }

  setSettings(s: AudioSettings): void {
    const sr = this.sr;
    const prev = this.f;
    this.f = s.feedback;
    const f = this.f;
    this.bank.character = s.character;
    this.kGain = tauCoef(s.gainTauS, sr);
    this.volSettled = false;
    this.kAct = tauCoef(f.activityTauS, sr);
    this.floorAct = 1 / (4 * f.activityTauS * sr);
    this.kWake = tauCoef(f.sleep.wakeTauS, sr);
    this.floorWake = 1 / (4 * f.sleep.wakeTauS * sr);
    for (const g of [this.scapeGate, this.heartGate, this.dropsGate, this.harmonyGate]) g.setDuration(f.layerFadeS, sr);
    const t = maskTargets(f);
    for (const k of MASK_KEYS) {
      this.masks[k].setDuration(f.layerFadeS, sr);
      this.masks[k].setLevel(t[k]);
    }
    if (!f.sleep.smartFade) {
      this.sleepFade.setDuration(f.layerFadeS, sr);
      this.sleepFade.setLevel(1);
    }
    if (f.soundscape !== this.cur.scape.id && f.soundscape !== this.pendingId) this.switchScape(f.soundscape);
    if (prev.sleep.wakeSoundscape !== f.sleep.wakeSoundscape && this.wakeVal === 0) this.wakeScape = null;
  }

  private switchScape(id: SoundscapeId): void {
    if (this.scapeGate.idle) {
      this.cur = { scape: createSoundscape(id, this.sr, this.seed, this.tuning), x: new Fade() };
      this.cur.x.reset(1);
      this.old = null;
      this.pendingId = null;
      return;
    }
    if (this.old) {
      // A crossfade is running: take the newest choice once it finishes (never more than two at once).
      this.pendingId = id;
      return;
    }
    this.old = this.cur;
    this.old.x.setDuration(this.f.crossfadeS, this.sr);
    this.old.x.setLevel(0);
    const x = new Fade();
    x.reset(0);
    x.setDuration(this.f.crossfadeS, this.sr);
    x.setLevel(1);
    this.cur = { scape: createSoundscape(id, this.sr, this.seed, this.tuning), x };
    this.pendingId = null;
  }

  /** New control targets (already mapped by the binder). Events in it play now. */
  setControl(c: FeedbackControl): void {
    this.lastControlN = this.n;
    this.watchdog = false;
    this.apply(c);
    this.playEvents(c);
  }

  private apply(c: FeedbackControl): void {
    this.c = c;
    const ok = (x: number | null): x is number => x !== null && Number.isFinite(x);
    const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
    if (ok(c.scape)) {
      if (this.scapeGate.idle) this.act = clamp(c.scape);
      this.actTarget = clamp(c.scape);
      this.scapeGate.setLevel(1);
    } else this.scapeGate.setLevel(0);
    this.heartGate.setLevel(c.heartLayer ? 1 : 0);
    if (ok(c.drops)) {
      if (this.dropsGate.idle) this.density = clamp(c.drops);
      this.densityTarget = clamp(c.drops);
      this.dropsGate.setLevel(1);
    } else this.dropsGate.setLevel(0);
    if (ok(c.harmony)) {
      if (this.harmonyGate.idle) this.warmth = clamp(c.harmony);
      this.warmthTarget = clamp(c.harmony);
      this.harmonyGate.setLevel(1);
    } else this.harmonyGate.setLevel(0);
    // Sleep smart fade. null = no new information: leave it where it is.
    const sl = this.f.sleep;
    if (sl.smartFade && c.asleep === true) {
      this.wasAsleep = true;
      this.sleepFade.setDuration(sl.fadeOutS, this.sr);
      this.sleepFade.setLevel(0);
    } else if (sl.smartFade && c.asleep === false && this.wasAsleep) {
      this.sleepFade.setDuration(sl.returnS, this.sr);
      this.sleepFade.setLevel(sl.returnLevel);
    }
  }

  private playEvents(c: FeedbackControl): void {
    const gap = this.f.rewardGapS * this.sr;
    const asleep = this.wasAsleep && this.sleepFade.targetLevel < 1 && c.asleep !== false;
    for (const k of c.rewards) {
      if (this.masks.rewards.target === 0 || this.f.rewardSound === 'none' || asleep || this.n - this.lastRewardN < gap) {
        this.suppressed++;
        continue;
      }
      if (this.bank.reward(k, this.f.rewardSound)) this.lastRewardN = this.n;
      else this.suppressed++;
    }
    for (const k of c.recoveries) {
      if (this.masks.rewards.target === 0 || this.f.recoverySound === 'none' || asleep || this.n - this.lastRecoveryN < gap) {
        this.suppressed++;
        continue;
      }
      if (this.bank.recovery(k)) {
        this.lastRecoveryN = this.n;
        this.recoveries++;
      } else this.suppressed++;
    }
  }

  /** A measured beat is sounding now (scheduled by the binder from HeartFrames). */
  onBeat(level: number): void {
    if (this.heartGate.target === 0 || this.masks.feedback.target === 0) return;
    this.heartBeats++;
    const takes = this.f.heartSound === 'pulse' ? this.recorded.heartPulse : this.recorded.heartNote;
    if (takes) {
      const R = RECORDED_PARAMS.heart;
      const pulse = this.f.heartSound === 'pulse';
      const bpm = this.c.heartBpm;
      const len = bpm !== null && bpm > 20 ? Math.min(R.maxS, (R.ibiFraction * 60) / bpm) : R.maxS;
      const hz = this.tuning.rootHz * (pulse ? FEEDBACK_PARAMS.heartPulse.root : FEEDBACK_PARAMS.heartChirp.root);
      const amp = pulse ? FEEDBACK_LEVELS.heartPulse : R.noteLevel;
      this.heartTakes.trigger(nearestTake(takes, hz), hz, amp * level, R.attackS, 0, len - R.attackS);
    } else if (this.f.heartSound === 'crickets') {
      const P = FEEDBACK_PARAMS.heartChirp;
      const bpm = this.c.heartBpm;
      const len = bpm !== null && bpm > 20 ? Math.min(P.maxS, (P.ibiFraction * 60) / bpm) : P.maxS;
      this.heartPings.trigger(P.root * this.tuning.rootHz, FEEDBACK_LEVELS.heartChirp * 0.05 * level, Math.min(P.attackS, len * 0.4), len, 'hann', 0.97, 0.08);
    } else {
      const P = FEEDBACK_PARAMS.heartPulse;
      this.heartPings.trigger(P.root * this.tuning.rootHz, FEEDBACK_LEVELS.heartPulse * level, P.attackS, P.decayS, 'exp', 0.92, 0.25);
    }
  }

  /** The breath feedback mode wants the pacer running. */
  get pacerWanted(): boolean {
    return !this.watchdog && this.c.pacer;
  }

  /** New session: measured layers fade, the sleep state returns to awake over its return time. */
  newSession(): void {
    this.apply({ ...SILENT_FEEDBACK });
    this.lastControlN = this.n;
    this.watchdog = true;
    this.lastRewardN = -Infinity;
    this.lastRecoveryN = -Infinity;
    if (this.wasAsleep) {
      this.wasAsleep = false;
      this.sleepFade.setDuration(this.f.sleep.returnS, this.sr);
    }
    this.sleepFade.setLevel(1);
  }

  /** Session fade-in. Starts from silence only if the output is already silent (never a jump). */
  beginSession(outputSilent: boolean, fadeS?: number): void {
    if (outputSilent) this.session.reset(0);
    this.session.setDuration(fadeS !== undefined && fadeS > 0 ? fadeS : this.f.sessionFadeInS, this.sr);
    this.session.setLevel(1);
  }

  /** Session fade-out over `sessionFadeOutS`. */
  endSession(): void {
    this.session.setDuration(this.f.sessionFadeOutS, this.sr);
    this.session.setLevel(0);
  }

  preview(id: SoundscapeId, seconds: number): void {
    const len = Math.max(2 * FEEDBACK_PARAMS.previewFadeS + 1, Math.min(60, Number.isFinite(seconds) ? seconds : 10));
    if (this.previewScape && this.previewT < this.previewLen) {
      // Already previewing: shorten the running one to fade out from where it is, then start the new one.
      this.stopPreview();
      this.queuedPreview = { id, len };
      return;
    }
    this.startPreview(id, len);
  }
  private queuedPreview: { id: SoundscapeId; len: number } | null = null;
  /** Length the calm-to-active sweep was planned over: stopping early shortens the preview, never jumps the sweep. */
  private previewSweepN = 1;
  private startPreview(id: SoundscapeId, len: number): void {
    this.previewId = id;
    this.previewScape = createSoundscape(id, this.sr, (this.seed + 7777) >>> 0, this.tuning);
    this.previewT = 0;
    this.previewLen = Math.round(len * this.sr);
    this.previewSweepN = this.previewLen;
  }

  /** Fade the preview out over the preview fade. */
  stopPreview(): void {
    if (!this.previewScape) return;
    const fadeN = Math.round(FEEDBACK_PARAMS.previewFadeS * this.sr);
    const t = this.previewT;
    // Place the end so the fade-out ramp passes through the current level: no step.
    const env = this.previewEnv(t);
    const u = Math.acos(1 - 2 * env) / Math.PI;
    this.previewLen = Math.min(this.previewLen, t + Math.max(1, Math.round(fadeN * u)));
  }

  private previewEnv(t: number): number {
    const fadeN = FEEDBACK_PARAMS.previewFadeS * this.sr;
    const u = Math.min(1, t / fadeN, (this.previewLen - t) / fadeN);
    return u <= 0 ? 0 : 0.5 - 0.5 * Math.cos(Math.PI * u);
  }

  /** Per sample, before SynthCore mixes its own layers: envelopes, masks and volumes. */
  tick(): void {
    this.n++;
    if (!this.watchdog && this.n - this.lastControlN > this.f.watchdogS * this.sr) {
      this.watchdog = true;
      this.apply({ ...SILENT_FEEDBACK, asleep: null, wakeRise: null });
    }
    const v = this.vol;
    const tv = this.f.volumes;
    if (!this.volSettled) {
      const k = this.kGain;
      v.soundscape = approach(v.soundscape, tv.soundscape, k);
      v.feedback = approach(v.feedback, tv.feedback, k);
      v.rewards = approach(v.rewards, tv.rewards, k);
      v.rhythm = approach(v.rhythm, tv.rhythm, k);
      v.heartbeat = approach(v.heartbeat, tv.heartbeat, k);
      v.breathGuide = approach(v.breathGuide, tv.breathGuide, k);
      this.volSettled =
        v.soundscape === tv.soundscape && v.feedback === tv.feedback && v.rewards === tv.rewards && v.rhythm === tv.rhythm && v.heartbeat === tv.heartbeat && v.breathGuide === tv.breathGuide;
    }
    const m = this.masks;
    const sleepG = this.sleepFade.tick();
    this.mRhythm = m.rhythm.tick() * v.rhythm * sleepG;
    this.mHeartbeat = m.heartbeat.tick() * v.heartbeat * sleepG;
    this.mBreath = m.breath.tick() * v.breathGuide * sleepG;
    this.mAnchor = m.anchor.tick();
    this.sessionGain = this.session.tick();
  }

  /** Per sample, after tick(): render the feedback layers into dry/send and previewDry/previewSend. */
  renderLayers(): void {
    let dry = 0;
    let send = 0;
    const m = this.masks;
    const v = this.vol;
    const sleepG = this.sleepFade.value;
    const mScape = m.scape.tick();
    const mFb = m.feedback.tick();
    const mRw = m.rewards.tick();
    const mWake = m.wake.tick();

    // ---- soundscape ----
    const sg = this.scapeGate.tick();
    if (sg > 0 || !this.scapeGate.idle) {
      this.act = follow(this.act, this.actTarget, this.kAct, this.floorAct);
    }
    // A session whose soundscape is a recording (mix.bed) plays it from the library; only the gate and the level come from here.
    const made = this.f.mix.bed === 0;
    if (sg > 0 && mScape > 0 && made) {
      const a = this.act;
      const calm = this.f.calmLevel;
      const lvl = FEEDBACK_LEVELS.scape * v.soundscape * sg * mScape * sleepG * (calm + (1 - calm) * a);
      const cx = this.cur.x.tick();
      const y = this.cur.scape.run(a) * cx;
      dry += lvl * y;
      send += lvl * y * this.cur.scape.send;
      if (this.old) {
        const ox = this.old.x.tick();
        const yo = this.old.scape.run(a) * ox;
        dry += lvl * yo;
        send += lvl * yo * this.old.scape.send;
      }
    } else if (this.old) {
      this.old.x.tick();
      this.cur.x.tick();
    }
    if (this.old && this.old.x.idle) {
      this.old = null;
      if (this.pendingId !== null) {
        const id = this.pendingId;
        this.pendingId = null;
        if (id !== this.cur.scape.id) this.switchScape(id);
      }
    }
    if (this.scapeGate.idle && this.pendingId !== null) {
      const id = this.pendingId;
      this.pendingId = null;
      this.old = null;
      this.switchScape(id);
    }

    const fbLvl = v.feedback * this.f.mix.feedback * mFb * sleepG;
    // ---- heart layer (beat-locked) ----
    const hg = this.heartGate.tick();
    if (this.heartPings.active > 0 || this.heartTakes.active > 0) {
      const y = (this.heartPings.run() + this.heartTakes.run()) * hg * fbLvl;
      dry += y;
      send += y * 0.25;
    }
    // ---- body drops ----
    const dg = this.dropsGate.tick();
    if (dg > 0 || !this.dropsGate.idle) {
      this.density = follow(this.density, this.densityTarget, this.kAct, this.floorAct);
      const D = FEEDBACK_PARAMS.drops;
      const rate = D.minPerS + D.rangePerS * Math.pow(this.density, 1.3);
      const y = this.drops.run(rate, this.density) * FEEDBACK_LEVELS.drops * dg * fbLvl;
      dry += y;
      send += y * 0.5;
    }
    // ---- breath harmony ----
    const hm = this.harmonyGate.tick();
    if (hm > 0 || !this.harmonyGate.idle) {
      this.warmth = follow(this.warmth, this.warmthTarget, this.kAct, this.floorAct);
      if ((this.n & 31) === 0) {
        const w = this.warmth;
        const a = this.harmony.amps;
        const H = FEEDBACK_PARAMS.harmony;
        for (let j = 0; j < H.ratios.length; j++) this.harmony.setFreq(j, this.tuning.rootHz * H.ratios[j], this.sr);
        a[0] = 0.6 + 0.4 * w;
        a[1] = 0.55 * w;
        a[2] = 0.35 * w;
        a[3] = 0.12 * w * w;
      }
      let chord = 0;
      const held = this.recorded.stringsHeld;
      if (held) {
        // The same chord, held by real strings: its notes come in with the breath exactly as the computed ones do.
        const R = FEEDBACK_PARAMS.harmony.ratios;
        for (let j = 0; j < R.length; j++) {
          const hz = this.tuning.rootHz * R[j];
          const t = (this.harmonyTakes[j] ??= nearestTake(held, hz));
          chord += this.harmony.amps[j] * this.harmonyLoops[j].run(t, ((hz / t.hz) * t.sr) / this.sr);
        }
      } else chord = this.harmony.run();
      const y = chord * FEEDBACK_LEVELS.harmony * hm * fbLvl * (0.5 + 0.5 * this.warmth);
      dry += y;
      send += y * 0.2;
    }
    // ---- rewards and recoveries ----
    if (this.bank.active > 0) {
      const r = this.bank.run();
      const g = v.rewards * mRw * sleepG;
      dry += r.dry * g;
      send += r.send * g;
    }
    // ---- wake-up rise (not under the sleep fade: it is what ends it) ----
    const wr = this.c.wakeRise;
    const wakeTarget = wr !== null && Number.isFinite(wr) ? (wr < 0 ? 0 : wr > 1 ? 1 : wr) : 0;
    if (this.wakeVal !== wakeTarget) this.wakeVal = follow(this.wakeVal, wakeTarget, this.kWake, this.floorWake);
    if (this.wakeVal > 0 && mWake > 0 && made) {
      if (!this.wakeScape) this.wakeScape = createSoundscape(this.f.sleep.wakeSoundscape, this.sr, (this.seed + 4242) >>> 0, this.tuning);
      const wv = this.wakeVal;
      const y = this.wakeScape.run(0.15 + 0.6 * wv) * FEEDBACK_LEVELS.wake * v.soundscape * mWake * this.f.sleep.wakeLevel * wv * Math.sqrt(wv);
      dry += y;
      send += y * this.wakeScape.send;
    }
    this.dry = dry;
    this.send = send;

    // ---- preview (Settings screen; not a measurement, labelled) ----
    this.previewDry = 0;
    this.previewSend = 0;
    if (this.previewScape) {
      const t = this.previewT;
      if (t >= this.previewLen) {
        this.previewScape = null;
        if (this.queuedPreview) {
          const q = this.queuedPreview;
          this.queuedPreview = null;
          this.startPreview(q.id, q.len);
        }
      } else {
        const env = this.previewEnv(t);
        // Sweep calm -> active -> calm so both renderings are heard.
        const a = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / this.previewSweepN);
        const y = this.previewScape.run(a) * FEEDBACK_LEVELS.preview * v.soundscape * env * (0.6 + 0.4 * a);
        this.previewDry = y;
        this.previewSend = y * this.previewScape.send;
        this.previewT = t + 1;
      }
    }
  }

  status(): FeedbackStatus {
    const calm = this.f.calmLevel;
    const masks = Object.fromEntries(MASK_KEYS.map((k) => [k, this.masks[k].value])) as FeedbackStatus['masks'];
    return {
      mode: this.f.mode,
      outputMode: this.f.outputMode,
      soundscape: this.cur.scape.id,
      scape: { gate: this.scapeGate.value, activity: this.act, level: this.scapeGate.value * (calm + (1 - calm) * this.act), crossfading: this.old !== null },
      heartLayer: { gate: this.heartGate.value, beats: this.heartBeats },
      drops: { gate: this.dropsGate.value, density: this.density },
      harmony: { gate: this.harmonyGate.value, warmth: this.warmth },
      rewards: { played: this.bank.played - this.recoveries, suppressed: this.suppressed, recoveries: this.recoveries, active: this.bank.active },
      sleep: { gain: this.sleepFade.value, asleep: this.c.asleep },
      wake: { level: this.wakeVal },
      sessionGain: this.session.value,
      preview: this.previewScape ? { id: this.previewId, t: this.previewT / this.sr, durationS: this.previewLen / this.sr } : null,
      masks,
      pacerWanted: this.pacerWanted,
      recorded: Object.keys(this.recorded),
      watchdog: this.watchdog,
    };
  }
}
