/**
 * Immersion rule (owner, 2026-11-28): no hedges, evidence labels or "frontier" wording on the
 * session, feedback, sound, kid, results, sleep or settings surfaces. Caveats live only in info
 * files (*info.ts, *.info.ts, ui/learn/) and the Learn screen; live files must not import them.
 *
 * Scans the string literals and JSX text of the user-visible files (comments are allowed to stay
 * honest), and the in-session guidance of every program.
 */
import { describe, expect, it } from 'vitest';
import { PROGRAMS } from '../../training';

/** Every source file under src, by path relative to src. */
const RAW = import.meta.glob(['../../**/*.ts', '../../**/*.tsx', '!../../wasm/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const SOURCES: Record<string, string> = Object.fromEntries(Object.entries(RAW).map(([k, v]) => [new URL(k, 'file:///src/ui/test/').pathname.slice('/src/'.length), v]));
const read = (rel: string): string => SOURCES[rel];

export const BANNED = /\b(frontier|theor(y|ies|etical)|contested|evidence|experimental|estimat\w*|uncalibrated|research suggests|not a measurement|not medical|medical|hypothes[ie]s|exploratory|unverified|provisional|unproven|speculative|guide, not)\b/i;

const isInfo = (p: string) => /(^|\/)[^/]*info\.ts$/.test(p) || p.includes('/learn/');
const isTest = (p: string) => /\.test\.|\/test\//.test(p);

/** The user-visible surfaces in scope (relative to src). Programs, Discover and Signatures pages belong to another thread. */
const SURFACES = (rel: string): boolean => {
  if (isInfo(rel) || isTest(rel)) return false;
  if (['ui/copy.ts', 'ui/words.ts', 'ui/stateStatus.ts', 'ui/measured.ts', 'ui/session/child.ts'].includes(rel)) return true;
  if (rel.startsWith('viz/')) return true;
  if (rel.startsWith('sleep/ui/')) return true;
  if (rel.startsWith('ui/components/')) return rel !== 'ui/components/IntervalBar.tsx'; // Discover and Signatures only
  if (rel.startsWith('ui/screens/')) return !/\/(Programs|Discover|Signatures|Learn|HeartInfo)\.tsx$/.test(rel);
  return false;
};

/** String literals and JSX text, without comments. */
export function visibleStrings(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
  const strs = code.match(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g) ?? [];
  const jsx = [...code.matchAll(/>([^<>{}]*[A-Za-z][^<>{}]*)</g)].map((m) => m[1]);
  return [...strs, ...jsx];
}

const files = Object.keys(SOURCES);

describe('immersion: no hedges on the immersive surfaces', () => {
  it('scans a meaningful set of files', () => {
    expect(files.filter(SURFACES).length).toBeGreaterThan(40);
  });
  it('no banned wording in user-visible strings', () => {
    const hits: string[] = [];
    for (const rel of files.filter(SURFACES)) {
      for (const s of visibleStrings(read(rel))) if (BANNED.test(s)) hits.push(`${rel}: ${s.slice(0, 120)}`);
    }
    expect(hits).toEqual([]);
  });
  it('no banned wording in any program guidance spoken during a session', () => {
    const hits: string[] = [];
    const visit = (x: unknown, path: string): void => {
      if (Array.isArray(x)) x.forEach((y, i) => visit(y, `${path}[${i}]`));
      else if (x && typeof x === 'object') {
        for (const [k, v] of Object.entries(x)) {
          if (k === 'guidance' && v && typeof v === 'object') {
            const g = v as { title?: string; start?: string; end?: string; cues?: { text: string }[] };
            for (const t of [g.title, g.start, g.end, ...(g.cues ?? []).map((c) => c.text)]) if (t && BANNED.test(t)) hits.push(`${path}: ${t}`);
          } else visit(v, `${path}.${k}`);
        }
      }
    };
    for (const p of PROGRAMS) visit(p.blocks, p.id);
    expect(hits).toEqual([]);
  });
  it('the info texts do carry the caveats (they moved, they did not vanish)', () => {
    const info = files.filter(isInfo).map((rel) => read(rel)).join('\n');
    expect(info).toMatch(/not a medical device/);
    expect(info).toMatch(/uncalibrated estimate/);
    expect(info).toMatch(/hypothesis/);
    expect(info).toMatch(/guide, not a measurement/);
  });
  it('live files do not import info or learn files', () => {
    const live = files.filter((rel) => !isTest(rel) && (/(^|\/)(Session|Live|Kid)[^/]*\.tsx?$/.test(rel) || rel.startsWith('viz/') || rel.startsWith('audio/') || rel.startsWith('ui/session/')));
    expect(live.length).toBeGreaterThan(10);
    const bad = live.filter((rel) => /from\s+['"][^'"]*(info|\/learn\/)[^'"]*['"]/.test(read(rel)));
    expect(bad).toEqual([]);
  });
});
