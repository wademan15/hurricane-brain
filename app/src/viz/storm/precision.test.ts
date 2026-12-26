import { describe, expect, it } from 'vitest';
import solver from './solver.js?raw';

/**
 * In a WebGL2 fragment shader whole numbers are `mediump` unless told otherwise. Desktop chips use 32 bits
 * anyway; a phone chip may use 16, where the cloud grain's hash turns to zeros and the clouds show a lattice.
 */
describe('storm shaders on phone chips', () => {
  const heads = solver.split('#version 300 es').slice(1).map((s) => s.slice(0, 400));
  it('finds the shaders', () => expect(heads.length).toBeGreaterThanOrEqual(3));
  it.each(heads.filter((h) => !/gl_Position/.test(h)))('asks for 32-bit whole numbers', (h) => {
    expect(h).toContain('precision highp int;');
  });
});
