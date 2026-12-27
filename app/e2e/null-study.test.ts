/**
 * Null study: every state the app can claim, run on inputs where that state is known to be absent.
 * A state that "holds" here is a false claim, so the held share is that state's false alarm rate.
 *  - noise: 1/f noise, no rhythm at any sensor, sensors sharing half of it (one common reference).
 *  - noise with a pulse: the same, beside a simulated heart that knows nothing about it.
 *  - strangers: the left sensors of one person beside the right sensors of another (needs
 *    recordings, NULL_REC=<folder of .muse.jsonl>).
 * Run: NULL_STUDY=1 npx vitest run e2e/null-study.test.ts   (needs target/release/hb-replay-frames)
 */
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { it } from 'vitest';
import { createSignal } from '../src/device/sim/signal';
import { TargetTracker } from '../src/ui/session/target';

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, '../../target/release/hb-replay-frames');
const OUT = process.env.NULL_OUT ?? join(here, 'out', 'null');
const TARGETS = ['delta', 'theta', 'alpha', 'beta', 'gamma', 'octave', 'phi', 'both', 'flow', 'sync', 'link'] as const;
const CH = ['TP9', 'AF7', 'AF8', 'TP10'];

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function pink(r: () => number) {
  const g = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const b = [0, 0, 0, 0, 0, 0];
  return () => {
    const w = g();
    b[0] = 0.99886 * b[0] + w * 0.0555179; b[1] = 0.99332 * b[1] + w * 0.0750759; b[2] = 0.969 * b[2] + w * 0.153852;
    b[3] = 0.8665 * b[3] + w * 0.3104856; b[4] = 0.55 * b[4] + w * 0.5329522; b[5] = -0.7616 * b[5] - w * 0.016898;
    return (b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + w * 0.5362) * 0.2644;
  };
}
const header = (ppg: boolean) => ({ type: 'header', schema_version: 1, t_ms: 0, session_id: 'null', protocol: 'free', started_utc: '2026-01-01T00:00:00Z', device_model: 'muse_2', device_name: 'null', firmware: '', hardware: '', protocol_family: 'classic', preset: 'p50', eeg_fs_hz: 256, ppg_fs_hz: 64, imu_fs_hz: 52, mains_hz: null, eeg_units: 'uV', raw_unfiltered: true, simulated: true, eeg_channels: CH, ppg_channels: ppg ? ['ambient', 'ir', 'red'] : [], hsi: { derived: true, method: 'none', good_max_sd_uv: 50, ok_max_sd_uv: 100, flat_sd_uv: 1, rail_uv: 980 }, schedule: [], app_version: 'null-study' });

function noise(seed: number, seconds: number, heart: boolean): string {
  const r = rng(seed), shared = pink(r), own = CH.map(() => pink(r)), sig = createSignal({ seed: seed + 900 });
  const lines: { t: number; s: string }[] = [];
  for (let k = 0; k * 12 < seconds * 256; k++) {
    const rows: number[][] = CH.map(() => []);
    for (let i = 0; i < 12; i++) { const s = shared(); own.forEach((o, c) => rows[c].push(Math.round((10 * (s * Math.SQRT1_2 + o() * Math.SQRT1_2)) / 0.48828125) * 0.48828125)); }
    const t = Math.round(((k + 1) * 12000) / 256);
    CH.forEach((ch, c) => lines.push({ t, s: JSON.stringify({ type: 'eeg', t_ms: t, seq: k & 0xffff, ch, samples: rows[c] }) }));
  }
  if (heart) for (let k = 0; k * 6 < seconds * 64; k++) {
    const rows: number[][] = [[], [], []]; const o = [0, 0, 0];
    for (let i = 0; i < 6; i++) { sig.ppg(o); o.forEach((v, c) => rows[c].push(Math.round(v))); }
    const t = Math.round(((k + 1) * 6000) / 64);
    ['ambient', 'ir', 'red'].forEach((ch, c) => lines.push({ t, s: JSON.stringify({ type: 'ppg', t_ms: t, seq: k & 0xffff, ch, samples: rows[c] }) }));
  }
  lines.sort((a, b) => a.t - b.t);
  return [JSON.stringify(header(heart)), ...lines.map((l) => l.s)].join('\n');
}

/** Left sensors of a, right sensors of b, packet by packet. */
function strangers(a: string, b: string): string {
  const pick = (text: string, left: boolean) => text.split('\n').slice(1).filter((l) => l.includes('"eeg"') && (left ? /"(TP9|AF7)"/ : /"(TP10|AF8)"/).test(l)).map((l) => JSON.parse(l) as { t_ms: number });
  const rows = [...pick(a, true), ...pick(b, false)].sort((x, y) => x.t_ms - y.t_ms);
  return [a.split('\n')[0], ...rows.map((x) => JSON.stringify(x))].join('\n');
}

async function shares(name: string, text: string | null, file: string) {
  if (text !== null) writeFileSync(file, text);
  const out = join(OUT, `${name}.frames.jsonl`);
  await run(BIN, [file, out, 'slow,cascade,link,heart'], { maxBuffer: 1 << 26 });
  const trackers = TARGETS.map((t) => new TargetTracker(t, 0));
  for (const l of readFileSync(out, 'utf8').split('\n')) {
    if (!l) continue;
    const f = JSON.parse(l);
    for (const t of trackers) { if (f.kind === 'slow') t.push(f); else if (f.kind === 'cascade') t.pushCascade(f); else if (f.kind === 'link') t.pushLink(f); }
  }
  return Object.fromEntries(trackers.map((t) => [t.target, t.measuredS < 5 ? null : t.heldS / t.measuredS]));
}

it.runIf(process.env.NULL_STUDY)('held share of every state where the state is absent', async () => {
  mkdirSync(OUT, { recursive: true });
  const secs = Number(process.env.NULL_S ?? 240);
  const jobs: (() => Promise<[string, Record<string, number | null>]>)[] = [];
  const n = Number(process.env.NULL_N ?? 8);
  for (let i = 0; i < n; i++) jobs.push(async () => ['noise + unrelated pulse', await shares(`noise${i}`, noise(100 + i, secs, true), join(OUT, `noise${i}.muse.jsonl`))]);
  const dir = process.env.NULL_REC;
  if (dir) {
    const files = readdirSync(dir).filter((f) => f.endsWith('.muse.jsonl')).sort();
    const who = (f: string) => f.slice(0, 6);
    for (const f of files) jobs.push(async () => ['real person at rest', await shares(basename(f, '.muse.jsonl'), null, join(dir, f))]);
    for (const a of files) for (const b of [files[(files.indexOf(a) + 1) % files.length]]) if (who(a) !== who(b)) jobs.push(async () => ['two strangers', await shares(`x-${a.slice(0, 22)}-${b.slice(0, 22)}`, strangers(readFileSync(join(dir, a), 'utf8'), readFileSync(join(dir, b), 'utf8')), join(OUT, `x-${a.slice(0, 22)}-${b.slice(0, 22)}.muse.jsonl`))]);
  }
  const rows: [string, Record<string, number | null>][] = [];
  let next = 0;
  await Promise.all([0, 1, 2].map(async () => { while (next < jobs.length) rows.push(await jobs[next++]()); }));
  const pct = (v: (number | null)[]) => { const m = v.filter((x): x is number => x !== null); return m.length ? `${((100 * m.reduce((s, x) => s + x, 0)) / m.length).toFixed(1)}`.padStart(7) : '      –'; };
  const table: string[] = [];
  table.push(`${'% held'.padEnd(26)}${TARGETS.map((t) => t.padStart(7)).join('')}`);
  for (const g of [...new Set(rows.map((r) => r[0]))]) {
    const rs = rows.filter((r) => r[0] === g);
    table.push(`${`${g} (${rs.length})`.padEnd(26)}${TARGETS.map((t) => pct(rs.map((r) => r[1][t]))).join('')}`);
  }
  writeFileSync(join(OUT, 'null-study.txt'), `${table.join('\n')}\n`);
  writeFileSync(join(OUT, 'null-study.json'), JSON.stringify(rows));
}, 600_000);
