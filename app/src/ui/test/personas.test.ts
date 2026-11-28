// Regressions found by the breaker and newcomer personas (docs/review/persona-findings.md).
import { describe, expect, it } from 'vitest';
import { parseHash } from '../state/router';
import { resolveAppearance } from '../../storage';
import { summarizeSignal } from '../measured';
import { slowFrame } from '../../training/test-fixtures';

describe('persona regressions', () => {
  it('a malformed or hand-typed address never throws', () => {
    expect(() => parseHash('#/%E0%A4%A')).not.toThrow();
    expect(parseHash('#/%E0%A4%A')).toEqual(['%E0%A4%A']);
    expect(parseHash('#/history/s%201')).toEqual(['history', 's 1']);
  });

  it("a child's profile starts with the grown-up lock on Settings, and a grown-up can turn it off", () => {
    expect(resolveAppearance('child').lock).toBe(true);
    expect(resolveAppearance('child', { lock: false }).lock).toBe(true);
    expect(resolveAppearance('child', undefined, { lock: false }).lock).toBe(false);
    expect(resolveAppearance('adult').lock).toBe(false);
  });

  it('does not call the signal good when every sensor touches but most of the window is muscle or movement', () => {
    const f = slowFrame(5, {});
    expect(summarizeSignal(f).short).toMatch(/^Signal good/);
    const busy = { ...f, quality: f.quality.map((q) => ({ ...q, clean_fraction: 0.3 })) };
    expect(summarizeSignal(busy).short).toMatch(/^Signal noisy/);
  });
});
