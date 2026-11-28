import { describe, expect, it } from 'vitest';
import { parseHash } from './router';

describe('parseHash', () => {
  it('decodes parts and survives malformed escapes', () => {
    expect(parseHash('#/programs/alpha%20x')).toEqual(['programs', 'alpha x']);
    expect(parseHash('#/%E0%A4%A')).toEqual(['%E0%A4%A']);
    expect(parseHash('#/history/%')).toEqual(['history', '%']);
    expect(parseHash('')).toEqual([]);
  });
});
