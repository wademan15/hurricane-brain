/**
 * The sound of coupling. Each measured rhythm of the heart and the brain is folded by octaves
 * into a warm middle band (110 to 440 Hz) and becomes one soft voice. A voice is heard only
 * while it belongs to a pair that is on a golden ratio or octave step and the coupling holds, so
 * a golden ratio between heart and brain sounds as a golden ratio, and an octave as a unison.
 * The other relations (heart variability with alpha, cardiac-phase locking, the heartbeat-evoked
 * response, breath with heart) each add a warm just-intonation partial under the cascade.
 * Levels glide with a declared time constant; nothing moves unless a reading moved.
 */

import { resumeSideBus, sideBus } from '../audio/side-bus';
import { COUPLING_PARAMS as P } from './params';
import type { CouplingReading, RelationId } from './state';

/** Fold a rhythm frequency by octaves into [lo, hi). Octaves keep the ratio class. */
export function fold(hz: number, lo: number = P.foldLoHz, hi: number = P.foldHiHz): number {
  if (!(hz > 0)) return lo;
  let f = hz;
  while (f < lo) f *= 2;
  while (f >= hi) f /= 2;
  return f;
}

/** Target voices for a reading: frequency and level of each. Pure. */
export function couplingVoices(r: CouplingReading): { key: string; hz: number; level: number }[] {
  const out: { key: string; hz: number; level: number }[] = [];
  const rel = r.relations;
  const cascadeOn = rel.cascade_phi.active || rel.cascade_octave.active;
  const inPair = new Set<string>();
  if (cascadeOn && r.cascade.map) {
    for (const p of r.cascade.map.pairs) {
      if ((rel.cascade_phi.active && p.phi.hit) || (rel.cascade_octave.active && p.octave.hit)) {
        inPair.add(p.a);
        inPair.add(p.b);
      }
    }
  }
  for (const rh of r.cascade.rhythms) out.push({ key: `r:${rh.id}`, hz: fold(rh.hz), level: inPair.has(rh.id) ? 1 : 0 });
  const under: [RelationId, number][] = [['hrv_alpha', 1], ['cardiac', 3 / 2], ['hep', 2], ['breath_heart', 5 / 4], ['phase_lock', 3]];
  // Each relation is a just-intonation partial over a low E. The low E alone would vanish on a
  // phone speaker, so every partial is doubled an octave up, where small speakers carry it.
  for (const [id, ratio] of under) {
    const on = rel[id].active ? 1 : 0;
    out.push({ key: `u:${id}`, hz: P.underRootHz * ratio, level: 0.6 * on });
    out.push({ key: `u2:${id}`, hz: P.underRootHz * 2 * ratio, level: 0.45 * on });
  }
  return out;
}

interface Voice { osc: OscillatorNode; gain: GainNode }

export class CouplingSound {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private voices = new Map<string, Voice>();
  private wave: PeriodicWave | null = null;
  private lp: BiquadFilterNode | null = null;

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const bus = sideBus();
    if (!bus) return null;
    const ctx = bus.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = P.lowpassHz;
    lp.Q.value = 0.5;
    const out = ctx.createGain();
    out.gain.value = 1;
    const send = ctx.createGain();
    send.gain.value = P.spaceSend;
    // Through the shared bus: master volume and ceiling apply, and the chord sits in the shared room.
    out.connect(lp);
    lp.connect(bus.input);
    lp.connect(send).connect(bus.space);
    this.lp = lp;
    // A warm, voice-like tone: exact harmonics, falling softly, so nothing beats.
    this.wave = ctx.createPeriodicWave(new Float32Array([0, 0, 0, 0, 0, 0]), new Float32Array([0, 1, 0.42, 0.18, 0.08, 0.035]));
    this.ctx = ctx;
    this.out = out;
    return ctx;
  }

  async start(): Promise<void> {
    if (this.ensure()) await resumeSideBus();
  }

  update(r: CouplingReading): void {
    const ctx = this.ctx;
    if (!ctx || !this.out || !this.wave) return;
    const now = ctx.currentTime;
    const seen = new Set<string>();
    for (const v of couplingVoices(r)) {
      seen.add(v.key);
      let voice = this.voices.get(v.key);
      if (!voice) {
        const osc = ctx.createOscillator();
        osc.setPeriodicWave(this.wave);
        osc.frequency.value = v.hz;
        const gain = ctx.createGain();
        gain.gain.value = 0;
        osc.connect(gain).connect(this.out);
        osc.start();
        voice = { osc, gain };
        this.voices.set(v.key, voice);
      }
      voice.osc.frequency.setTargetAtTime(v.hz, now, P.voiceTauS);
      voice.gain.gain.setTargetAtTime(v.level * P.voiceLevel, now, P.voiceTauS);
    }
    for (const [k, voice] of this.voices) if (!seen.has(k)) voice.gain.gain.setTargetAtTime(0, now, P.voiceTauS);
  }

  async stop(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return;
    const voices = [...this.voices.values()];
    const out = this.out;
    const lp = this.lp;
    for (const v of voices) v.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.8);
    this.ctx = null;
    this.out = null;
    this.lp = null;
    this.voices.clear();
    // The shared context stays open for the other sounds; only this chord's nodes are released.
    setTimeout(() => {
      for (const v of voices) {
        try {
          v.osc.stop();
        } catch {
          /* already stopped */
        }
        v.osc.disconnect();
      }
      out?.disconnect();
      lp?.disconnect();
    }, 5000);
  }
}
