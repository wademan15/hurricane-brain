// @ts-expect-error the project has no Node types; this test runs under Node in vitest
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
// @ts-expect-error the project has no Node types; this test runs under Node in vitest
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { voiceLines } from './voice-lines';
import { clipPath, GUIDE_VOICES, lineKey, VOICE_MOODS } from './voices';

declare const process: { cwd(): string; env: Record<string, string | undefined> };
interface Entry { isFile(): boolean; name: string; parentPath: string }

const LIST = resolve(process.cwd(), '../tools/voice/lines.json');
const SOUNDS = resolve(process.cwd(), 'public/sounds');
const lines = voiceLines();

describe('spoken lines', () => {
  // `pnpm voice:lines` writes the list the clips are made from; without it, this checks the list is current.
  if (process.env.VOICE_LINES === 'write') writeFileSync(LIST, `${JSON.stringify(lines, null, 1)}\n`);

  it('match tools/voice/lines.json (run pnpm voice:lines after changing any spoken words)', () => {
    expect(JSON.parse(readFileSync(LIST, 'utf8'))).toEqual(lines);
  });

  it('have no two texts under one key', () => {
    expect(new Set(lines.map((l) => l.key)).size).toBe(new Set(lines.map((l) => l.text)).size);
    expect(lines.every((l) => lineKey(l.text) === l.key)).toBe(true);
  });

  it('are read without digits', () => {
    expect(lines.filter((l) => /\d/.test(l.say ?? l.text)).map((l) => l.text)).toEqual([]);
  });

  it('cover every mood', () => {
    expect(new Set(lines.map((l) => l.mood))).toEqual(new Set(VOICE_MOODS));
  });

  it('each have a file in every voice (make missing ones with tools/voice/generate.py)', () => {
    const missing = GUIDE_VOICES.flatMap((v) => lines.map((l) => clipPath(v.id, l.mood, l.text))).filter((f) => !existsSync(`${SOUNDS}/${f}`) || statSync(`${SOUNDS}/${f}`).size < 2000);
    expect(missing).toEqual([]);
  });

  it('leave no files behind that nothing speaks', () => {
    const want = new Set(GUIDE_VOICES.flatMap((v) => lines.map((l) => clipPath(v.id, l.mood, l.text))));
    const have = (readdirSync(`${SOUNDS}/voice`, { recursive: true, withFileTypes: true }) as Entry[]).filter((f) => f.isFile() && f.name.endsWith('.mp3')).map((f) => `${f.parentPath}/${f.name}`.slice(SOUNDS.length + 1).replaceAll('\\', '/'));
    expect(have.filter((f) => !want.has(f))).toEqual([]);
  });
});
