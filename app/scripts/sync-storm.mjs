#!/usr/bin/env node
// Copies the storm model from the design lab into the app.
//
//   pnpm sync-storm
//
// Sources: docs/design/vortex-lab/storm/{storm.js, storm2d.js, storm-gpu.js}  (edit them there)
// Output:  app/src/viz/storm/solver.js   (generated, committed; never edited by hand)
//
// The three lab files are CommonJS. Each is copied byte for byte into its own block with a local
// `module`, and the block's exports are gathered into one ES module export, `Storm`.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const lab = join(app, '..', 'docs', 'design', 'vortex-lab', 'storm');
const to = join(app, 'src', 'viz', 'storm', 'solver.js');
const files = ['storm.js', 'storm2d.js', 'storm-gpu.js'];
const src = files.map((f) => readFileSync(join(lab, f), 'utf8'));
const sha = createHash('sha256').update(src.join('\n')).digest('hex').slice(0, 16);
const out = [
  '// GENERATED FILE. DO NOT EDIT.',
  '// Copied from docs/design/vortex-lab/storm/ by `pnpm sync-storm` (app/scripts/sync-storm.mjs).',
  `// Source sha256 (first 16 hex digits): ${sha}`,
  '// Change the model in the lab files and run the script again.',
  '/* eslint-disable */',
  'const mods = {};',
  'const require = (p) => mods[p];',
  ...files.map((f, i) => `// ---- ${f} ----\n{ const module = { exports: {} }; const exports = module.exports;\n${src[i]}\nmods['./${f}'] = module.exports; }`),
  "const m2 = mods['./storm2d.js'];",
  "export const Storm = { DEFAULTS: m2.DEFAULTS, create: m2.create, stepCpu: m2.step, diagnose: m2.diagnose, gpu: mods['./storm-gpu.js'].create };",
  '',
].join('\n');
writeFileSync(to, out);
console.log(`sync-storm: wrote ${to} (${out.length} bytes, sha256 ${sha})`);
