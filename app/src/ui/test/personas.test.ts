// Regressions found by the breaker and newcomer personas (docs/review/persona-findings.md).
import { describe, expect, it } from 'vitest';
import { resolveAppearance } from '../../storage';
import { summarizeSignal } from '../measured';
import { slowFrame } from '../../training/test-fixtures';

describe('persona regressions', () => {
  it('Settings are never locked, whatever the age or an old stored lock', () => {
    expect(resolveAppearance('child').lock).toBe(false);
    expect(resolveAppearance('adult', undefined, { lock: true }).lock).toBe(false);
  });

  it('does not call the signal good when every sensor touches but most of the window is muscle or movement', () => {
    const f = slowFrame(5, {});
    expect(summarizeSignal(f).short).toMatch(/^Signal good/);
    const busy = { ...f, quality: f.quality.map((q) => ({ ...q, clean_fraction: 0.3 })) };
    expect(summarizeSignal(busy).short).toMatch(/^Signal noisy/);
  });
});
