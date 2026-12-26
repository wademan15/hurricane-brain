/**
 * Every Train tile that the ordinary resting head cannot hold has a simulator scene that can, through
 * the real engine and the app's own target clock. And the other way round: the resting head holds none.
 *
 * The whole table, scene by tile, to look at (SCENES=harmony,octave SEEDS=7,99 SECS=240 to choose):
 *   TILES=1 npx vitest run e2e/tiles.test.ts
 * PLANT='{"delta":{"hz":1.4}}' changes what a scene plants, to find where the detection stops hearing it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSignal, SIM, type Persona } from '../src/device/sim/signal';
import { SCENE_FOR } from '../src/device/sim/simMuse';
import { TargetTracker } from '../src/ui/session/target';
import type { SoundStateKey } from '../src/audio/settings';

const pkg = resolve(__dirname, '..', 'src', 'wasm', 'pkg');
const TILES: SoundStateKey[] = ['delta', 'theta', 'alpha', 'beta', 'gamma', 'phi', 'octave', 'both', 'flow', 'sync'];

async function play(persona: Persona, seed: number, secs: number) {
  const wasm = await import(join(pkg, 'hb_wasm.js'));
  wasm.initSync({ module: readFileSync(join(pkg, 'hb_wasm_bg.wasm')) });
  const head = createSignal({ seed, persona, blinks: persona !== 'tour' && persona !== 'harmony', muscle: true });
  const s = new wasm.HbSession(JSON.stringify({ streams: { eeg: { rate_hz: 256, channels: ['TP9', 'AF7', 'AF8', 'TP10'], n_ch: 4 } }, params: null, seed: 1, mains_hz: null }));
  const tt = TILES.map((k) => new TargetTracker(k, 0));
  const x = new Float32Array(48), v = [0, 0, 0, 0];
  for (let i = 0; i < secs * 256; i += 12) {
    for (let k = 0; k < 12; k++) { head.eeg(v); x.set(v, k * 4); }
    s.pushEeg(i, x);
    if (s.pending() > 0) for (const f of JSON.parse(s.drain())) {
      if (f.kind === 'slow') tt.forEach((t) => t.push(f));
      if (f.kind === 'cascade') tt.forEach((t) => t.pushCascade(f));
    }
  }
  s.free();
  return Object.fromEntries(tt.map((t) => [t.target, t])) as Record<SoundStateKey, TargetTracker>;
}

describe.skipIf(!existsSync(pkg))('simulator scenes and Train tiles', () => {
  it.each(Object.entries(SCENE_FOR) as [SoundStateKey, Persona][])('%s holds in the %s scene', async (tile, scene) => {
    expect((await play(scene, 20261201, 75))[tile].heldS).toBeGreaterThan(10);
  }, 60000);

  it('none of them holds in the realistic scene', async () => {
    const r = await play('resting', 20261201, 75);
    for (const tile of Object.keys(SCENE_FOR) as SoundStateKey[]) expect(r[tile].heldS).toBe(0);
  }, 60000);

  it.runIf(!!process.env.TILES)('the whole table', async () => {
    for (const [k, v] of Object.entries(JSON.parse(process.env.PLANT ?? '{}'))) Object.assign((SIM as unknown as Record<string, object>)[k]!, v);
    for (const persona of (process.env.SCENES ?? 'resting,alpha,golden,harmony,octave,delta,gamma,tour').split(',') as Persona[]) {
      for (const seed of (process.env.SEEDS ?? '20261201').split(',').map(Number)) {
        const r = await play(persona, seed, +(process.env.SECS ?? 240));
        console.log(`${persona} ${seed}`.padEnd(18), TILES.map((k) => `${k} ${r[k].heldS.toFixed(0)}/${r[k].longestS.toFixed(0)}`).join('  '));
      }
    }
  }, 600000);
});
