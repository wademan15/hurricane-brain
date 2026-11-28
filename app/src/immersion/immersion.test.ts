/**
 * The immersion guard. Fails the build if a hedge, evidence label or caveat reaches an
 * immersive surface. Read rules.ts for the rule and for how to put context in Learn instead.
 */
// @ts-expect-error -- node types are not part of the app tsconfig (same as ui/test/contrast.test.ts)
import { readdirSync, readFileSync, statSync } from 'node:fs';
// @ts-expect-error -- node types are not part of the app tsconfig (same as ui/test/contrast.test.ts)
import { dirname, join, relative } from 'node:path';
// @ts-expect-error -- node types are not part of the app tsconfig (same as ui/test/contrast.test.ts)
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BANNED, LIVE_FORBIDDEN, isIgnoredFile, isLearnFile, isLiveFile } from './rules';
import { visibleText } from './scan';
import { NOT_OFFERED, PROGRAMS, STRATEGIES } from '../training';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const FILES = walk(SRC).map((p) => ({ abs: p, rel: relative(SRC, p).replace(/\\/g, '/') }));

function hits(text: string, rules = BANNED): string[] {
  return rules.filter((b) => b.re.test(text)).map((b) => `${b.re.source.slice(0, 40)} (${b.why})`);
}

describe('immersion guard: words on screen', () => {
  it('finds the source files', () => {
    expect(FILES.length).toBeGreaterThan(50);
  });

  it('no hedges, evidence labels or caveats in any immersive surface', () => {
    const problems: string[] = [];
    for (const f of FILES) {
      if (isIgnoredFile(f.rel) || isLearnFile(f.rel)) continue;
      for (const s of visibleText(readFileSync(f.abs, 'utf8'))) {
        const h = hits(s.text);
        if (h.length) problems.push(`${f.rel}:${s.line}  "${s.text.slice(0, 90)}"  -> ${h.join('; ')}`);
      }
    }
    expect(problems, `Move this context to the Learn section (see src/immersion/rules.ts):\n${problems.join('\n')}`).toEqual([]);
  });

  it('live surfaces never reach for Learn content', () => {
    const problems: string[] = [];
    for (const f of FILES) {
      if (isIgnoredFile(f.rel) || !isLiveFile(f.rel)) continue;
      const code: string[] = (readFileSync(f.abs, 'utf8') as string)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .map((l: string) => l.replace(/(^|[^:'"`])\/\/.*$/, '$1'));
      code.forEach((l: string, i: number) => {
        if (/immersion-ok/.test(l)) return;
        const h = hits(l, LIVE_FORBIDDEN);
        if (h.length) problems.push(`${f.rel}:${i + 1}  ${l.trim().slice(0, 90)}  -> ${h.join('; ')}`);
      });
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });
});

/** Every string inside a value, except the keys that hold Learn content. */
function strings(v: unknown, path: string, out: { path: string; text: string }[], skip: Set<string>): void {
  if (typeof v === 'string') out.push({ path, text: v });
  else if (Array.isArray(v)) v.forEach((x, i) => strings(x, `${path}[${i}]`, out, skip));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) if (!skip.has(k)) strings(x, path ? `${path}.${k}` : k, out, skip);
  }
}

describe('immersion guard: program and technique text', () => {
  // `evidence` is Learn content. `suits` and `id`-like keys never reach a person.
  const SKIP = new Set(['evidence', 'suits']);

  it('programs speak with confidence', () => {
    const out: { path: string; text: string }[] = [];
    for (const p of PROGRAMS) strings(p, p.id, out, SKIP);
    const problems = out.flatMap((s) => (hits(s.text).length ? [`${s.path}: "${s.text.slice(0, 100)}"`] : []));
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('techniques speak with confidence', () => {
    const out: { path: string; text: string }[] = [];
    for (const s of STRATEGIES) strings(s, s.id, out, SKIP);
    const problems = out.flatMap((s) => (hits(s.text).length ? [`${s.path}: "${s.text.slice(0, 100)}"`] : []));
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('the not-offered list stays factual', () => {
    const out: { path: string; text: string }[] = [];
    strings(NOT_OFFERED, 'NOT_OFFERED', out, SKIP);
    const problems = out.flatMap((s) => (hits(s.text).length ? [`${s.path}: "${s.text.slice(0, 100)}"`] : []));
    expect(problems, problems.join('\n')).toEqual([]);
  });
});

describe('immersion guard: the scanner itself', () => {
  it('catches words in strings, templates and JSX text, and skips comments and Learn values', () => {
    const src = [
      "// the frontier lives in comments, which is fine",
      "const a = 'A frontier idea';",
      'const b = `contested ${x} theory`;',
      'const el = <p className="x">Grade B evidence</p>;',
      "const LADDER_INFO = { note: 'This theory is contested.' };",
      "const p = { evidence: { summary: 'weak evidence' }, summary: 'calm alpha' };",
      "throw new Error('must state the evidence'); // immersion-ok: developer error",
    ].join('\n');
    const t = visibleText(src).map((s) => s.text);
    expect(t.some((x) => /frontier idea/.test(x))).toBe(true);
    expect(t.some((x) => /contested/.test(x))).toBe(true);
    expect(t.some((x) => /Grade B evidence/.test(x))).toBe(true);
    expect(t.some((x) => /This theory is contested/.test(x))).toBe(false);
    expect(t.some((x) => /weak evidence/.test(x))).toBe(false);
    expect(t.some((x) => /calm alpha/.test(x))).toBe(true);
    expect(t.some((x) => /must state/.test(x))).toBe(false);
    expect(t.some((x) => /comments/.test(x))).toBe(false);
  });

  it('handles typed Learn constants', () => {
    const src = "export const SAFETY_INFO: Record<Kind, string[]> = { a: ['not a medical device'] };\nconst z = 'ok';";
    const t = visibleText(src).map((s) => s.text);
    expect(t).toEqual(['ok']);
  });
});
