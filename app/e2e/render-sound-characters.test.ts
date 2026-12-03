/**
 * Renders the twelve sound characters from one recorded session, for listening.
 *
 *   pnpm build:wasm && python3 e2e/make_both.py && npx vitest run e2e/make-recordings.test.ts
 *   npx vitest run e2e/render-sound-characters.test.ts
 *
 * Output: e2e/out/sound-characters/<id>-session.wav (the recording `both_phi_octave_12db` through the
 * real engine, binder and synth core: tones, the alpha bed, and the golden ratio, octave and combined
 * blooms as the engine reports them) and <id>-body.wav (heartbeat, breath guide and a reward swell;
 * these are scripted, the recording has no heart data), plus report.json with the measured loudness,
 * phone-speaker loudness and level swing of every clip. Deterministic.
 */
import { expect, it } from 'vitest';
import { ReplaySource } from '../src/device/recording/replay';
import type { Frame } from '../src/engine/frames.ts';
import { FrameBinder } from '../src/audio/bindings.ts';
import { SILENT_FEEDBACK } from '../src/audio/feedback-types.ts';
import { levelSwing, loudnessLufs, phoneSpeaker } from '../src/audio/loudness.ts';
import { type AudioSettingsPatch, synthVoices } from '../src/audio/settings.ts';
import { SynthCore } from '../src/audio/synth-core.ts';
import { CHARACTERS, SOUND_CHARACTER_IDS } from '../src/audio/timbre.ts';

const SR = 48000;
const fs: any = await import('node:' + 'fs');
const here = new URL('.', import.meta.url);
const pkgDir = new URL('../src/wasm/pkg/', here);
const recording = new URL('out/recordings/both_phi_octave_12db.hbraw', here);
const outDir = new URL('out/sound-characters/', here);
const available = fs.existsSync(new URL('hb_wasm_bg.wasm', pkgDir)) && fs.existsSync(recording);

/** The part of the session that is rendered, seconds, and the fades at its ends. */
const WINDOW = { from: 30, to: 66, fadeS: 2.5 };

async function engineFrames(): Promise<Frame[]> {
  const wasm = await import(/* @vite-ignore */ new URL('hb_wasm.js', pkgDir).href);
  wasm.initSync({ module: fs.readFileSync(new URL('hb_wasm_bg.wasm', pkgDir)) });
  const src = new ReplaySource(new Uint8Array(fs.readFileSync(recording)), { speed: 'fast' });
  let session: any = null;
  const out: Frame[] = [];
  const drain = () => {
    if (session && session.pending() > 0) for (const f of JSON.parse(session.drain())) out.push(f);
  };
  src.on('streams', (s: unknown) => {
    if (!session) session = new wasm.HbSession(JSON.stringify({ streams: s, params: null, seed: 1, mains_hz: null }));
  });
  src.on('eeg', (e: any) => {
    session!.pushEeg(e.firstIndex, e.samples);
    drain();
  });
  await src.start();
  session?.free();
  return out;
}

function wav(left: Float32Array, right: Float32Array): Uint8Array {
  const n = left.length;
  const buf = new ArrayBuffer(44 + n * 4);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 4, true);
  // 16 bit with triangular dither from a fixed generator (deterministic).
  let s = 0x1234567;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < n; i++) {
    for (const [c, x] of [[0, left[i]], [1, right[i]]] as const) {
      const d = (rnd() - rnd()) / 32768;
      v.setInt16(44 + i * 4 + c * 2, Math.max(-32768, Math.min(32767, Math.round((x + d) * 32767))), true);
    }
  }
  return new Uint8Array(buf);
}

function fades(left: Float32Array, right: Float32Array, fadeS: number): void {
  const n = Math.round(fadeS * SR);
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
    left[i] *= w; right[i] *= w;
    left[left.length - 1 - i] *= w; right[right.length - 1 - i] *= w;
  }
}

function renderSession(frames: Frame[], settings: AudioSettingsPatch): { left: Float32Array; right: Float32Array } {
  const core = new SynthCore(SR, synthVoices(settings));
  const binder = new FrameBinder(synthVoices(settings));
  const total = Math.round(WINDOW.to * SR);
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  let k = 0;
  for (let pos = 0; pos < total; pos += 128) {
    const t = pos / SR;
    while (k < frames.length && frames[k].t <= t) {
      const o = binder.handleFrame(frames[k], core.timeS);
      if (o.reset) core.newSession();
      core.setControl(o.control);
      k++;
    }
    core.render(L, R, pos, Math.min(128, total - pos));
  }
  const a = Math.round(WINDOW.from * SR);
  const left = L.slice(a);
  const right = R.slice(a);
  fades(left, right, WINDOW.fadeS);
  return { left, right };
}

function renderBody(settings: AudioSettingsPatch): { left: Float32Array; right: Float32Array } {
  const s: AudioSettingsPatch = { ...settings, breathGuide: { enabled: true, bpm: 6, voice: 'both' }, feedback: { mode: 'rhythm', rewardSound: 'swell' } };
  const core = new SynthCore(SR, synthVoices(s));
  const total = Math.round(18 * SR);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  let beat = 0.5;
  for (let pos = 0; pos < total; pos += 128) {
    const t = pos / SR;
    core.setControl({ voices: [], bed: { on: false, warmth: 0, artifact: false } });
    while (beat <= t && beat < 11) {
      core.scheduleBeat(beat + 0.3);
      beat += 60 / 62;
    }
    const reward = t >= 11 && t < 11 + 128 / SR;
    core.setFeedback({ ...SILENT_FEEDBACK, rewards: reward ? ['calm'] : [] });
    if (t >= 10.5) core.setSettings({ breathGuide: { enabled: false } });
    core.render(left, right, pos, Math.min(128, total - pos));
  }
  fades(left, right, 0.5);
  return { left, right };
}

it.skipIf(!available)('renders the twelve sound characters from one recorded session', async () => {
  const frames = await engineFrames();
  fs.mkdirSync(outDir, { recursive: true });
  const report: Record<string, unknown>[] = [];
  for (const id of SOUND_CHARACTER_IDS) {
    const st: AudioSettingsPatch = { character: id, feedback: { mode: 'rhythm', outputMode: 'rhythm_only' } };
    const sess = renderSession(frames, st);
    const body = renderBody({ character: id });
    fs.writeFileSync(new URL(`${id}-session.wav`, outDir), wav(sess.left, sess.right));
    fs.writeFileSync(new URL(`${id}-body.wav`, outDir), wav(body.left, body.right));
    const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const row = {
      id,
      name: CHARACTERS[id].name,
      sessionLufs: +loudnessLufs(sess.left, SR, sess.right).toFixed(1),
      sessionPhoneLufs: +loudnessLufs(phoneSpeaker(sess.left, SR), SR, phoneSpeaker(sess.right, SR)).toFixed(1),
      sessionPeak: +peak(sess.left).toFixed(3),
      sessionSwing1s: +levelSwing(sess.left.subarray(Math.round(3 * SR), sess.left.length - Math.round(3 * SR)), SR, 1).worst.toFixed(3),
      bodyLufs: +loudnessLufs(body.left, SR, body.right).toFixed(1),
      bodyPhoneLufs: +loudnessLufs(phoneSpeaker(body.left, SR), SR, phoneSpeaker(body.right, SR)).toFixed(1),
      bodyPeak: +peak(body.left).toFixed(3),
    };
    report.push(row);
    fs.writeFileSync(new URL('report.json', outDir), JSON.stringify(report, null, 1));
    // Under the ceiling, never clipped, and present.
    expect(row.sessionPeak).toBeLessThanOrEqual(0.502);
    expect(row.sessionLufs).toBeGreaterThan(-32);
    expect(row.bodyLufs).toBeGreaterThan(-36);
  }
}, 900_000);
