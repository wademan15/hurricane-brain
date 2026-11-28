// Regressions found by the breaker and newcomer personas (docs/review/persona-findings.md).
import { describe, expect, it } from 'vitest';
import { resolveAppearance } from '../../storage';
import { summarizeSignal } from '../measured';
import { slowFrame } from '../../training/test-fixtures';

describe('persona regressions', () => {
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
