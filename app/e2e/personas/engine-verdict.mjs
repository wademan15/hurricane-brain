// Skeptic's check on the test personas themselves, with the real engine and no browser:
//   the default persona (theta at 6.6 Hz) must NOT read as golden, the golden persona must,
//   and the simulator's tour must pass through every state the app can show.
// Usage: cd app && pnpm build:wasm && node e2e/personas/engine-verdict.mjs [seconds=300] [seeds=5]
// Exits 1 if a persona does not read as it should. Writes out/personas/engine-verdict.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, verdict, SIM } from './lab.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const seconds = +(process.argv[2] ?? 300);
const nSeeds = +(process.argv[3] ?? 5);
const SETTLE = 60; // the first minute is the engine's own settling and is left out of the fractions
const report = { seconds, settleS: SETTLE, personas: {}, tour: {}, checks: [] };
let failed = 0;
const check = (name, ok, detail) => {
  report.checks.push({ name, ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`);
};

for (const persona of ['resting', 'golden']) {
  for (const blinks of [false, true]) {
    const rows = [];
    for (let s = 0; s < nSeeds; s++) {
      const v = verdict(await run({ persona, blinks, seed: 1000 + 17 * s }, seconds), SETTLE);
      rows.push({ seed: 1000 + 17 * s, ...v });
    }
    const key = `${persona}${blinks ? '+blinks' : ''}`;
    report.personas[key] = rows;
    const col = (k) => rows.map((x) => x[k]);
    console.log(`\n${key}: over ${nSeeds} seeds, ${seconds} s each, after the first ${SETTLE} s`);
    for (const k of ['alpha', 'theta', 'beta', 'cleanMean', 'thetaAlphaRatio', 'thetaAlphaGoldenCloseness', 'thetaAlphaControl15Closeness', 'goldenCloseness', 'goldenChanceA', 'goldenP', 'goldenHolding', 'octaveHolding']) {
      console.log(`  ${k.padEnd(30)} ${col(k).join('  ')}`);
    }
    const hold = col('goldenHolding');
    if (persona === 'resting') {
      check(`${key}: golden ratio never holds`, hold.every((h) => h === 0), `holding fraction ${hold.join(', ')}`);
      check(`${key}: the theta-alpha pair is measured, so "not golden" is a reading and not a blank`, col('thetaAlphaPairFrames').every((n, i) => n >= 0.5 * rows[i].slowFrames), `pair scored in ${col('thetaAlphaPairFrames').join(', ')} of ${rows[0].slowFrames} frames`);
      check(`${key}: closeness to the golden ratio is at or below chance`, rows.every((x) => x.thetaAlphaGoldenCloseness <= x.goldenChanceA + 0.1), `closeness ${col('thetaAlphaGoldenCloseness').join(', ')} against chance ${col('goldenChanceA').join(', ')}`);
    } else {
      check(`${key}: golden ratio holds for most of the time`, hold.every((h) => h >= 0.5), `holding fraction ${hold.join(', ')}`);
      check(`${key}: closeness well above chance`, rows.every((x) => x.thetaAlphaGoldenCloseness >= x.goldenChanceA + 0.4), `closeness ${col('thetaAlphaGoldenCloseness').join(', ')} against chance ${col('goldenChanceA').join(', ')}`);
    }
    check(`${key}: octave never holds`, col('octaveHolding').every((h) => h === 0), `holding fraction ${col('octaveHolding').join(', ')}`);
  }
}

// The simulator's tour: two full cycles; every state must be seen in the second (steady) cycle.
{
  const C = SIM.tour.cycleS;
  const frames = (await run({ persona: 'tour', muscle: true }, 2 * C)).filter((f) => f.kind === 'slow');
  const label = (f) => {
    if (f.states.both.active) return 'both';
    if (f.states.phi.active) return 'golden';
    if (f.states.octave.active) return 'octave';
    const n = f.tracks.filter((t) => t.state === 'confirmed').length;
    return n === 0 ? 'no peak' : n === 1 ? 'one rhythm' : 'rhythms, nothing holding';
  };
  for (const cyc of [0, 1]) {
    const secs = {};
    for (const f of frames) if (f.t >= cyc * C && f.t < (cyc + 1) * C) secs[label(f)] = (secs[label(f)] ?? 0) + 0.25;
    report.tour[`cycle${cyc + 1}`] = secs;
    console.log(`\ntour cycle ${cyc + 1}, seconds in each state:`, JSON.stringify(secs));
    for (const want of ['no peak', 'one rhythm', 'octave', 'golden', 'both']) {
      check(`tour cycle ${cyc + 1}: shows "${want}" for at least 10 s`, (secs[want] ?? 0) >= 10, `${secs[want] ?? 0} s`);
    }
  }
}

mkdirSync(join(here, '..', 'out', 'personas'), { recursive: true });
writeFileSync(join(here, '..', 'out', 'personas', 'engine-verdict.json'), JSON.stringify(report, null, 1));
console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
