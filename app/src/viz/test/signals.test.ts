import { describe, expect, it } from 'vitest';
// @ts-expect-error the project has no Node types; this test runs under Node in vitest
import { readFileSync } from 'node:fs';
import { SIGNAL_FALLBACK, type SignalKey } from '../signals';
import { TRAIN_STATES } from '../../ui/train/states';

const read = (p: string): string => (readFileSync as (u: URL, e: string) => string)(new URL(p, import.meta.url), 'utf8');
const css = read('../../ui/signals.css');
const lum = (h: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };
const blocks = css.split('}').map((b) => Object.fromEntries([...b.matchAll(/--sig-(\w+): (#[0-9A-F]{6});/gi)].map((m) => [m[1], m[2]!])));
const [dark, light] = blocks.filter((b) => Object.keys(b).length > 0) as Record<string, string>[];

describe('one signal, one colour (docs/design/one-work-of-art.md)', () => {
  it('light and dark define the same signals, and the canvas fallbacks match the dark values', () => {
    expect(Object.keys(light!)).toEqual(Object.keys(dark!));
    for (const [k, v] of Object.entries(dark!)) expect(SIGNAL_FALLBACK[k as SignalKey], k).toBe(v);
  });
  it('every signal reads on its background (3:1 for a mark)', () => {
    for (const [k, v] of Object.entries(dark!)) for (const bg of ['#060A14', '#1C1814', '#23213A', '#283066']) expect(ratio(v, bg), `${k} on ${bg}`).toBeGreaterThanOrEqual(3);
    for (const [k, v] of Object.entries(light!)) for (const bg of ['#FFFFFF', '#E6DECE']) expect(ratio(v, bg), `${k} on ${bg}`).toBeGreaterThanOrEqual(3);
  });
  it('every trainable state is drawn in its own signal colour', () => {
    for (const s of TRAIN_STATES) expect(s.tint).toBe(`var(--sig-${s.key})`);
  });
  it('gold and violet are not used for a band, on bars, lights or mixer rows', () => {
    const brand = read('../../ui/brand.css');
    for (const b of ['delta', 'theta', 'alpha', 'beta', 'gamma']) {
      const rules = [...brand.matchAll(new RegExp(`\\.(?:band|state-light|mix-ch)[-.]${b} \\{([^}]*)\\}`, 'g'))].map((m) => m[1]!);
      expect(rules.length, b).toBeGreaterThanOrEqual(3);
      for (const r of rules) expect(r).toContain(`--sig-${b}`);
    }
  });
});
