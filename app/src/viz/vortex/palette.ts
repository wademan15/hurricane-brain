/**
 * The vortex takes its colours from the app look, so the picture belongs to the screen round it.
 * Colour only: nothing here changes what is drawn or where.
 */
export type Rgb = [number, number, number];
export interface VortexPalette { space?: Rgb; sea?: Rgb; accent?: Rgb; gold?: Rgb; paper?: Rgb; ink?: Rgb }

/** '#rgb' or '#rrggbb' to sRGB 0..1, or null for anything else. */
export function parseHex(value: string): Rgb | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? m[1]!.replace(/./g, (c) => c + c) : m[1]!;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as Rgb;
}

const luma = (c: Rgb): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * Palette from the look's tokens. `read` returns a custom property's value ('' when unset).
 * Dark looks give the stage and the open water; light looks give the clay and its shade.
 * Gold keeps the look's hue at full strength, because the picture adds it as light.
 */
export function paletteFromTokens(read: (name: string) => string): VortexPalette {
  const pal: VortexPalette = {};
  const bg = parseHex(read('--bg'));
  const sea = parseHex(read('--surface-3'));
  const accent = parseHex(read('--accent'));
  const gold = parseHex(read('--gold'));
  if (accent) pal.accent = accent;
  if (gold) {
    const top = Math.max(gold[0], gold[1], gold[2], 1e-3);
    pal.gold = [gold[0] / top, gold[1] / top, gold[2] / top];
  }
  if (bg && luma(bg) > 0.5) {
    pal.paper = bg;
    if (accent) pal.ink = accent;
  } else {
    if (bg) pal.space = bg;
    if (sea) pal.sea = sea;
  }
  return pal;
}
