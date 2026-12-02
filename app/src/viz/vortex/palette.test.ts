import { describe, expect, it } from 'vitest';
import { paletteFromTokens, parseHex } from './palette.ts';

const tokens = (t: Record<string, string>) => (name: string) => t[name] ?? '';

describe('vortex palette from the look', () => {
  it('reads hex colours and nothing else', () => {
    expect(parseHex('#fff')).toEqual([1, 1, 1]);
    expect(parseHex(' #000000 ')).toEqual([0, 0, 0]);
    expect(parseHex('rgb(1, 2, 3)')).toBeNull();
    expect(parseHex('')).toBeNull();
  });
  it('a dark look gives the stage and the water, and leaves the clay alone', () => {
    const p = paletteFromTokens(tokens({ '--bg': '#000000', '--surface-3': '#1E1E1E', '--accent': '#FFFFFF', '--gold': '#D9B263' }));
    expect(p.space).toEqual([0, 0, 0]);
    expect(p.sea?.[0]).toBeCloseTo(0x1e / 255);
    expect(p.paper).toBeUndefined();
    expect(Math.max(...p.gold!)).toBe(1);
  });
  it('a light look gives the clay and its shade, and leaves the night stage alone', () => {
    const p = paletteFromTokens(tokens({ '--bg': '#E6E3DC', '--surface-3': '#D3CEC4', '--accent': '#2B5A86', '--gold': '#96722A' }));
    expect(p.paper?.[0]).toBeCloseTo(0xe6 / 255);
    expect(p.ink?.[2]).toBeCloseTo(0x86 / 255);
    expect(p.space).toBeUndefined();
    expect(p.sea).toBeUndefined();
  });
  it('unset tokens leave the default palette', () => {
    expect(paletteFromTokens(() => '')).toEqual({});
  });
});
