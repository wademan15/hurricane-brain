/**
 * Scores every clip of the listening set (e2e/out/sound-set/*.wav) against the sound rules and writes
 * scores.txt beside them. Run after render-sound-set:
 *
 *   npx vitest run e2e/render-sound-set.test.ts e2e/score-sound-set.test.ts
 *
 * The numbers say a clip is not rough, bright, sharp, buzzing or cut off. They do not say it is beautiful.
 */
import { expect, it } from 'vitest';
import { fastestDrop, flutter, moveFailures, warmFailures, warmScore, MOVE_LIMITS } from '../src/audio/test/warm-rules.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fs: any = await import('node:' + 'fs');
const dir = new URL('out/sound-set/', new URL('.', import.meta.url));
const available = fs.existsSync(dir);

function readMono(path: URL): Float32Array {
  const b: Uint8Array = fs.readFileSync(path);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = (b.byteLength - 44) / 4;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = (v.getInt16(44 + i * 4, true) + v.getInt16(46 + i * 4, true)) / 65536;
  return x;
}

/** Nature sounds are noise by nature and keep the nature limits; a heartbeat is a pulse by nature. */
const NATURE = /^(scape-(rain|wind|ocean|stream|campfire|crickets|forest|cavern)|breath-air)$/;
const STRUCK = /^(reward-|cue-|heartbeat|scape-cavern|scape-crickets|scape-campfire|scape-rain)/;

it.skipIf(!available)('every clip of the listening set keeps the sound rules', () => {
  const names: string[] = fs.readdirSync(dir).filter((f: string) => f.endsWith('.wav')).map((f: string) => f.slice(0, -4)).sort();
  const lines: string[] = [];
  const failed: string[] = [];
  for (const name of names) {
    const x = readMono(new URL(`${name}.wav`, dir));
    const s = warmScore(x);
    const fl = flutter(x, MOVE_LIMITS.flutterHz[0], MOVE_LIMITS.flutterHz[1]);
    const nature = NATURE.test(name);
    const fails = [...warmFailures(x, nature ? 'nature' : 'tonal'), ...(nature ? [] : moveFailures(x, STRUCK.test(name) ? 'struck' : 'held'))];
    lines.push(
      `${name.padEnd(22)} rough ${s.rough.toFixed(3)}  centroid ${s.centroidHz.toFixed(0).padStart(4)} Hz  >2k ${s.above2kDb.toFixed(1).padStart(6)} dB  >4k ${s.above4kDb.toFixed(1).padStart(6)} dB  <100 ${s.shareLowDb.toFixed(1).padStart(6)} dB  sharp ${s.sharpAcum.toFixed(2)}  flutter ${(100 * fl.depth).toFixed(1).padStart(4)}% at ${String(fl.hz).padStart(4)} Hz  drop ${fastestDrop(x).toFixed(1).padStart(4)} dB/100ms  ${fails.length ? 'FAIL ' + fails.join('; ') : 'pass'}`,
    );
    if (fails.length) failed.push(`${name}: ${fails.join('; ')}`);
  }
  fs.writeFileSync(new URL('scores.txt', dir), lines.join('\n') + '\n');
  expect(failed).toEqual([]);
}, 600_000);
