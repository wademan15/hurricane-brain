#!/usr/bin/env node
// Copies the vortex solver from the design lab into the app.
//
//   pnpm sync-vortex
//
// Source:  docs/design/vortex-lab/vortex.js   (the solver is developed there; edit it there)
// Output:  app/src/viz/vortex/solver.js       (generated, committed; never edited by hand)
//
// The copy is the lab file byte for byte between a header and a one-line footer. The footer
// re-exports the `Vortex` object the lab file attaches to the global, so the app can import it as
// an ES module. Types live beside it in solver.d.ts (hand-written, kept in step with the lab API).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(app, '..', 'docs', 'design', 'vortex-lab', 'vortex.js');
const to = join(app, 'src', 'viz', 'vortex', 'solver.js');

const src = readFileSync(from, 'utf8');
const sha = createHash('sha256').update(src).digest('hex').slice(0, 16);
const header = [
  '// GENERATED FILE. DO NOT EDIT.',
  '// Copied from docs/design/vortex-lab/vortex.js by `pnpm sync-vortex` (app/scripts/sync-vortex.mjs).',
  `// Source sha256 (first 16 hex digits): ${sha}`,
  '// Change the solver in the lab file and run the script again.',
  '',
].join('\n');
const footer = [
  '',
  '// Added by sync-vortex: the lab file attaches `Vortex` to the global; re-export it as a module.',
  "export const Vortex = (typeof window !== 'undefined' ? window : globalThis).Vortex;",
  '',
].join('\n');
writeFileSync(to, header + src + footer);
console.log(`sync-vortex: wrote ${to} (${src.length} bytes, sha256 ${sha})`);
