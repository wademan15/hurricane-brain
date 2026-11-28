import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['stress/**/*.test.{ts,mjs}'], testTimeout: 600_000, hookTimeout: 600_000 } });
