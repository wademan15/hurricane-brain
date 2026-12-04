/**
 * The Reinforce beat, laid into one state's sound (spec section 16.1). Sits between a state's voice
 * and the master, and passes the sound through unchanged until a beat is asked for.
 *
 *  binaural   in the left ear the band under a cutoff is moved up by the rate (single sideband);
 *             the right ear is left as it is, so the two ears differ by exactly the rate. Moving
 *             one ear by the whole rate, not each ear by half, keeps every beat the stage can make
 *             at the rate itself: a note that sits on the cutoff is part moved and part plain, and
 *             with a half-rate move it would beat at half the rate inside each ear. Strength is how
 *             much of the low band is moved; the beat comes and goes by sweeping the cutoff up from
 *             below hearing and back.
 *  monaural   the same sound in both ears, its low band swelling at the rate.
 *  isochronic the whole sound swelling at the rate, by at most `amMaxDb`.
 *
 * Everything above the cutoff is untouched, so the sound keeps its own colour. No import from the
 * rest of the app: the listening test loads this file on its own.
 */

export type BeatMethod = 'binaural' | 'monaural' | 'isochronic';
export type BeatStrength = 'light' | 'medium' | 'full';

export const BEAT_PARAMS = {
  /** Strength as a number (also the depth written into the stimulus record). */
  strength: { light: 0.35, medium: 0.65, full: 1 } as Record<BeatStrength, number>,
  /**
   * Binaural: the band under this is moved, Hz, for a sound the stage has not yet listened to.
   * Once it has, strength means the same for every sound: the cutoff is put where `share` of the
   * sound's own energy lies under it (a low piano and a high harp both get a light beat).
   */
  bandHz: { light: 250, medium: 450, full: 700 } as Record<BeatStrength, number>,
  share: { light: 0.35, medium: 0.65, full: 1 } as Record<BeatStrength, number>,
  /** The cutoff never leaves this range, Hz. Nothing above the top is ever moved. */
  bandMinHz: 150,
  bandMaxHz: 700,
  /** How long the stage's picture of the sound's spectrum takes to settle, seconds. */
  listenTauS: 8,
  /** Monaural: the band under this swells, Hz. */
  monauralCutHz: 700,
  /** The cutoff rests here, under hearing, when no beat plays, Hz. */
  restHz: 20,
  /** Isochronic: the deepest swell at full strength, dB (spec 14 reinforce_am_max_db). */
  amMaxDb: 3,
  /** Smoothing of every move the stage makes, seconds. */
  tauS: 0.12,
} as const;

export interface BeatDrive {
  method: BeatMethod;
  rateHz: number;
  strength: BeatStrength;
  /** 0..1: how far the beat has faded in. */
  env: number;
  /** For a pure tone: its lowest pitch, so the moved band is sure to hold it. */
  toneHz?: number;
}

/** Two all-pass chains whose outputs stay a quarter turn apart across the hearing range (Olli Niemitalo's design). */
const HILBERT_A = [0.6923878, 0.9360654322959, 0.988229522686, 0.9987488452737];
const HILBERT_B = [0.4021921162426, 0.856171088242, 0.9722909545651, 0.9952884791278];

export class BeatStage {
  readonly input: GainNode;
  readonly output: GainNode;
  private ctx: BaseAudioContext;
  private lp: BiquadFilterNode[];
  private hp: BiquadFilterNode[];
  private dry: GainNode;
  private lowAm: GainNode;
  private swellAm: GainNode;
  private lowDepth: GainNode;
  private swellDepth: GainNode;
  private rDry: GainNode;
  private lc: GainNode;
  private ls: GainNode;
  private nodes: AudioNode[] = [];
  private drivers: AudioScheduledSourceNode[] = [];
  private oscs: OscillatorNode[] = [];
  private playing: { method: BeatMethod; rateHz: number } | null = null;
  private ear: AnalyserNode;
  private bins: Float32Array<ArrayBuffer>;
  /** Slow average of the sound's power in each bin; null until something has been heard. */
  private heard: Float64Array | null = null;
  private heardAt: number | null = null;
  private bandHz = 0;

  constructor(ctx: BaseAudioContext) {
    this.ctx = ctx;
    const g = (v = 1) => {
      const n = ctx.createGain();
      n.gain.value = v;
      this.nodes.push(n);
      return n;
    };
    // Four of these in a row (two fourth-order Butterworth filters) make a steep crossover whose two
    // halves add back to the whole sound. Steep matters: a note that sits on the cutoff is half moved
    // and half plain, and beats at half the rate inside each ear.
    const filt = (type: BiquadFilterType): BiquadFilterNode[] =>
      [-5.333, 2.323, -5.333, 2.323].map((qDb) => {
        const f = ctx.createBiquadFilter();
        f.type = type;
        f.frequency.value = BEAT_PARAMS.restHz;
        f.Q.value = qDb;
        this.nodes.push(f);
        return f;
      });
    const row = (from: AudioNode, fs: BiquadFilterNode[]): AudioNode => fs.reduce<AudioNode>((n, f) => n.connect(f), from);
    this.input = g();
    this.ear = ctx.createAnalyser();
    this.ear.fftSize = 4096;
    this.ear.smoothingTimeConstant = 0;
    this.bins = new Float32Array(this.ear.frequencyBinCount);
    this.nodes.push(this.ear);
    this.output = g();
    this.swellAm = g();
    this.swellAm.connect(this.output);
    this.hp = filt('highpass');
    this.lp = filt('lowpass');
    row(this.input, this.hp).connect(this.swellAm);
    const low = row(this.input, this.lp);
    this.input.connect(this.ear);

    // The plain low band (and the monaural swell on it).
    this.lowAm = g();
    this.dry = g();
    low.connect(this.lowAm).connect(this.dry).connect(this.swellAm);
    this.lowDepth = g(0);
    this.swellDepth = g(0);
    this.lowDepth.connect(this.lowAm.gain);
    this.swellDepth.connect(this.swellAm.gain);

    // Binaural. Left ear: its own low band, through a quarter-turn pair, then turned by
    // the beat's own clock. Right ear: its own low band, plain.
    const two = g();
    two.channelCount = 2;
    two.channelCountMode = 'explicit';
    low.connect(two);
    const split = ctx.createChannelSplitter(2);
    two.connect(split);
    const left = g();
    split.connect(left, 0);
    const chain = (as: number[], delay: boolean): AudioNode => {
      let n: AudioNode = left;
      for (const a of as) {
        const f = ctx.createIIRFilter([a * a, 0, -1], [1, 0, -a * a]);
        this.nodes.push(f);
        n = n.connect(f);
      }
      if (delay) {
        const d = ctx.createIIRFilter([0, 1], [1]);
        this.nodes.push(d);
        n = n.connect(d);
      }
      return n;
    };
    const i = chain(HILBERT_A, true);
    const q = chain(HILBERT_B, false);
    this.lc = g(0);
    this.ls = g(0);
    i.connect(this.lc);
    q.connect(this.ls);
    this.rDry = g(0);
    split.connect(this.rDry, 1);
    const merge = ctx.createChannelMerger(2);
    this.nodes.push(split, merge);
    this.lc.connect(merge, 0, 0);
    this.ls.connect(merge, 0, 0);
    this.rDry.connect(merge, 0, 1);
    merge.connect(this.swellAm);
  }

  /** Listen to the sound passing through (call about ten times a second while it plays). */
  listen(now: number): void {
    const dt = this.heardAt === null ? 0 : Math.min(1, Math.max(0, now - this.heardAt));
    this.heardAt = now;
    this.ear.getFloatFrequencyData(this.bins);
    let any = false;
    const k = 1 - Math.exp(-dt / BEAT_PARAMS.listenTauS);
    const h = (this.heard ??= new Float64Array(this.bins.length));
    for (let i = 0; i < h.length; i++) {
      const p = Number.isFinite(this.bins[i]) ? Math.pow(10, this.bins[i] / 10) : 0;
      if (p > 1e-9) any = true;
      h[i] += (p - h[i]) * (this.heardAny ? k : 1);
    }
    if (any) this.heardAny = true;
  }
  private heardAny = false;

  /** The cutoff under which `strength` of this sound's energy lies, Hz. */
  bandFor(strength: BeatStrength): number {
    const P = BEAT_PARAMS;
    if (strength === 'full') return P.bandMaxHz;
    const h = this.heard;
    if (!h || !this.heardAny) return P.bandHz[strength];
    const hz = this.ctx.sampleRate / this.ear.fftSize;
    const from = Math.ceil(40 / hz);
    const to = Math.min(h.length, Math.floor(4000 / hz));
    let total = 0;
    for (let i = from; i < to; i++) total += h[i];
    if (!(total > 0)) return P.bandHz[strength];
    let run = 0;
    for (let i = from; i < to; i++) {
      run += h[i];
      if (run >= total * P.share[strength]) return Math.min(P.bandMaxHz, Math.max(P.bandMinHz, (i + 1) * hz * 1.12));
    }
    return P.bandMaxHz;
  }

  /** Call about ten times a second. `null` (or env 0) is no beat: the sound passes through as it is. */
  drive(now: number, d: BeatDrive | null): void {
    const P = BEAT_PARAMS;
    const tau = P.tauS;
    if (d === null || d.env <= 0 || !(d.rateHz > 0)) {
      if (this.playing) this.release(now);
      return;
    }
    if (!this.playing || this.playing.method !== d.method) {
      this.release(now);
      this.begin(now, d);
    } else if (this.playing.rateHz !== d.rateHz) {
      // Smoothly glide the live beat frequency without stopping or clicking the oscillators.
      for (const osc of this.oscs) osc.frequency.setTargetAtTime(d.rateHz, now, tau);
      this.playing = { method: d.method, rateHz: d.rateHz };
    }
    const env = Math.min(1, d.env);
    const s = P.strength[d.strength];
    let cut: number = P.restHz;
    let low = 0;
    let swell = 0;
    if (d.method === 'binaural') {
      const band = d.toneHz ? Math.min(P.bandMaxHz, Math.max(this.bandHz, d.toneHz * 1.5)) : this.bandHz;
      cut = P.restHz * Math.pow(band / P.restHz, env);
    } else if (d.method === 'monaural') {
      cut = P.monauralCutHz;
      low = (s * env) / 2;
    } else {
      swell = (1 - Math.pow(10, (-P.amMaxDb * s * env) / 20)) / 2;
    }
    for (const f of [...this.lp, ...this.hp]) f.frequency.setTargetAtTime(cut, now, tau);
    this.lowDepth.gain.setTargetAtTime(low, now, tau);
    this.swellDepth.gain.setTargetAtTime(swell, now, tau);
  }

  /** The beat being played now, if any. */
  get beat(): { method: BeatMethod; rateHz: number } | null {
    return this.playing;
  }

  private begin(now: number, d: BeatDrive): void {
    const ctx = this.ctx;
    // The cutoff is chosen once, when the beat starts, from what the stage has heard of this sound.
    this.bandHz = this.bandFor(d.strength);
    if (d.method === 'binaural') {
      // A sine and a cosine at the rate, started together, keep the quarter turn between them.
      const sin = ctx.createOscillator();
      sin.frequency.value = d.rateHz;
      const cos = ctx.createOscillator();
      cos.setPeriodicWave(ctx.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0])));
      cos.frequency.value = d.rateHz;
      cos.connect(this.lc.gain);
      sin.connect(this.ls.gain);
      // The cutoff is under hearing at this moment, so the change of path carries no sound.
      this.dry.gain.setValueAtTime(0, now);
      this.rDry.gain.setValueAtTime(1, now);
      sin.start(now);
      cos.start(now);
      this.oscs = [sin, cos];
      this.drivers = [sin, cos];
    } else {
      // gain = 1 + depth * (sin - 1): never above the sound's own level.
      const osc = ctx.createOscillator();
      osc.frequency.value = d.rateHz;
      const one = ctx.createConstantSource();
      one.offset.value = -1;
      for (const n of [osc, one]) {
        n.connect(this.lowDepth);
        n.connect(this.swellDepth);
        n.start(now);
      }
      this.oscs = [osc];
      this.drivers = [osc, one];
    }
    this.playing = { method: d.method, rateHz: d.rateHz };
  }

  private release(now: number): void {
    for (const n of this.drivers) {
      try {
        n.stop(now);
        n.disconnect();
      } catch {
        // already stopped
      }
    }
    this.oscs = [];
    this.drivers = [];
    this.playing = null;
    this.dry.gain.setValueAtTime(1, now);
    this.rDry.gain.setValueAtTime(0, now);
    for (const f of [...this.lp, ...this.hp]) f.frequency.setTargetAtTime(BEAT_PARAMS.restHz, now, BEAT_PARAMS.tauS);
    this.lowDepth.gain.setTargetAtTime(0, now, BEAT_PARAMS.tauS);
    this.swellDepth.gain.setTargetAtTime(0, now, BEAT_PARAMS.tauS);
  }

  dispose(): void {
    this.release(this.ctx.currentTime);
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        // already gone
      }
    }
  }
}
