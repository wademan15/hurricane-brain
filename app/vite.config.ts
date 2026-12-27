import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
// Shown in the app (Home, and More in a session) so anyone can tell which build a phone is running.
const sha = (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return 'local'; } })();
const stamp = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · ${sha}`;

/** Tells the service worker which files this build is made of, and a short hash of each sound. */
function offlineList(): Plugin {
  let out = 'dist'
  return {
    name: 'offline-list',
    apply: 'build',
    configResolved(c) { out = join(c.root, c.build.outDir) },
    closeBundle() {
      const files = (dir: string) => readdirSync(join(out, dir), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(out.length + 1).replaceAll('\\', '/')).sort()
      const sounds = Object.fromEntries(files('sounds').map((f) => [f, createHash('sha256').update(readFileSync(join(out, f))).digest('hex').slice(0, 10)]))
      const sw = join(out, 'sw.js')
      writeFileSync(sw, readFileSync(sw, 'utf8').replace('/*BUILD_FILES*/ null', () => JSON.stringify({ assets: files('assets'), sounds })))
    },
  }
}

export default defineConfig({
  plugins: [react(), offlineList()],
  define: { __BUILD_STAMP__: JSON.stringify(stamp) },
  // GitHub Pages serves the app under /<repo>/; the deploy workflow sets BASE_PATH. Locally it stays '/'.
  base: process.env.BASE_PATH ?? '/',
  // The engine worker (src/engine/worker.ts) is an ES module worker that imports the
  // WebAssembly bindings from src/wasm/pkg (built by `pnpm build:wasm`).
  worker: { format: 'es' },
  build: { target: 'es2022' },
  // Many tests render or analyse minutes of signal; the default 5 s fails them at random on a busy machine.
  test: { testTimeout: 60_000, hookTimeout: 60_000 },
})
