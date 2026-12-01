/**
 * The sentic voice: a warm chord whose loudness follows the finger.
 *
 * - Live: while a press lasts, the level follows the measured press depth (smoothed 50 ms), so the
 *   sound has exactly the shape the person is expressing. On release it fades in the feeling's way.
 * - Cue: a soft swell in the shape of the feeling's form invites the next press (a guide, like the
 *   breath guide; it can be turned off).
 * Gentle by construction: just-intonation chords in the warm register (top voice under 700 Hz),
 * lowpassed, raised-cosine edges of at least 60 ms, no beeps. Both ears get the same signal; nothing
 * pulses at a brainwave rate (no entrainment).
 */
import { FEELINGS, sampleForm, type SenticFeelingId } from './forms';
import { SENTIC_PARAMS as P } from './params';
import { voiceOscillator } from '../audio/web-voice';

type Ctx = AudioContext;

export class SenticVoice {
  private ctx: Ctx | null = null;
  private master: GainNode | null = null;
  private live: { gain: GainNode; stop: () => void } | null = null;
  private level = 0.7;

  /** Call from a user gesture. */
  async start(level = 0.7): Promise<void> {
    this.level = level;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      return;
    }
    const Ctor = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(this.ctx.destination);
    this.master.gain.setTargetAtTime(this.level, this.ctx.currentTime, 0.4);
  }

  setLevel(level: number): void {
    this.level = level;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(level, this.ctx.currentTime, 0.2);
  }

  private chord(feeling: SenticFeelingId): { out: GainNode; stop: (at: number) => void } | null {
    const ctx = this.ctx;
    if (!ctx || !this.master) return null;
    const tone = FEELINGS[feeling].tone;
    const out = ctx.createGain();
    out.gain.value = 0;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    const [lo, hi] = P.lowpassHz;
    lp.frequency.value = lo + (hi - lo) * tone.brightness;
    lp.Q.value = 0.5;
    out.connect(lp);
    lp.connect(this.master);
    const oscs = tone.ratios.map((r, i) => {
      const o = ctx.createOscillator();
      const hz = Math.min(700, tone.baseHz * r);
      // The app's own voice (the chosen sound character): eight locked harmonics, never a bare tone.
      voiceOscillator(ctx, o, hz);
      o.frequency.value = hz;
      const g = ctx.createGain();
      g.gain.value = 1 / (tone.ratios.length * (1 + 0.35 * i));
      o.connect(g);
      g.connect(out);
      o.start();
      return o;
    });
    return {
      out,
      stop: (at: number) => {
        for (const o of oscs) o.stop(at);
        setTimeout(() => lp.disconnect(), Math.max(0, (at - ctx.currentTime) * 1000 + 100));
      },
    };
  }

  /** A press began: open a voice that will follow `follow(v)`. */
  pressStart(feeling: SenticFeelingId): void {
    this.pressEnd(feeling);
    const c = this.chord(feeling);
    if (!c) return;
    this.live = { gain: c.out, stop: () => c.stop(this.ctx!.currentTime + 8) };
  }

  /** Measured press depth 0..1. */
  follow(v: number): void {
    if (!this.ctx || !this.live) return;
    this.live.gain.gain.setTargetAtTime(P.swellPeakGain * Math.max(0, Math.min(1, v)), this.ctx.currentTime, P.liveTauS);
  }

  /** The press ended: fade the way this feeling fades (long for grief and reverence). */
  pressEnd(feeling: SenticFeelingId): void {
    if (!this.ctx || !this.live) return;
    const form = FEELINGS[feeling].form;
    const tau = form.fall === 'slow' ? 0.9 : form.fall === 'sustain' ? 0.35 : 0.2;
    const g = this.live.gain.gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    g.setTargetAtTime(0, this.ctx.currentTime, tau);
    this.live.stop();
    this.live = null;
  }

  /** A soft swell in the feeling's form: the invitation to press. */
  cue(feeling: SenticFeelingId): void {
    const ctx = this.ctx;
    const c = this.chord(feeling);
    if (!ctx || !c) return;
    const form = FEELINGS[feeling].form;
    const dur = Math.max(form.durationS, 0.6);
    const n = 64;
    const { v } = sampleForm(form, n);
    const curve = new Float32Array(n);
    const edge = Math.max(2, Math.ceil((P.swellMinEdgeS / dur) * n));
    for (let i = 0; i < n; i++) {
      let w = 1;
      if (i < edge) w = 0.5 * (1 - Math.cos((Math.PI * i) / edge));
      if (i > n - 1 - edge) w = Math.min(w, 0.5 * (1 - Math.cos((Math.PI * (n - 1 - i)) / edge)));
      curve[i] = P.swellPeakGain * P.cueLevel * (v[i] / Math.max(0.2, form.peak)) * w;
    }
    const t0 = ctx.currentTime + 0.02;
    c.out.gain.setValueCurveAtTime(curve, t0, dur);
    c.stop(t0 + dur + 0.2);
  }

  async stop(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
    await new Promise((r) => setTimeout(r, 1500));
    await ctx.close();
    this.ctx = null;
    this.master = null;
    this.live = null;
  }
}
