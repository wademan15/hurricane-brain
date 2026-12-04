import { execSync } from 'node:child_process'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// Shown in the app (Home, and More in a session) so anyone can tell which build a phone is running.
const sha = (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return 'local'; } })();
const stamp = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · ${sha}`;

export default defineConfig({
  plugins: [react()],
  define: { __BUILD_STAMP__: JSON.stringify(stamp) },
  // GitHub Pages serves the app under /<repo>/; the deploy workflow sets BASE_PATH. Locally it stays '/'.
  base: process.env.BASE_PATH ?? '/',
  // The engine worker (src/engine/worker.ts) is an ES module worker that imports the
  // WebAssembly bindings from src/wasm/pkg (built by `pnpm build:wasm`).
  worker: { format: 'es' },
  build: { target: 'es2022' },
})
