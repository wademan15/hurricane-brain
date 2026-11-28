import { describe, expect, it } from 'vitest';
import { createRng } from '../training';
import { createProfile } from '../training';
import { heartFrame, slowFrame } from '../training/test-fixtures';
import {
  AreaRange, CYCLE_SETS, FEELINGS, RECOGNISABLE, SenticCycle, SourceDetector, applyCycle, buildActon, formShape, formVertical, fidelity, recognise, actonShape, senticOf,
  type Acton, type PointerSample, type SenticFeelingId,
} from '.';

/** A synthetic press drawn from a form, with seeded noise and a time stretch. */
function pressFrom(id: SenticFeelingId, seed: number, stretch = 1, noise = 0.04): Acton {
  const rng = createRng(seed);
  const spec = FEELINGS[id].form;
  const dur = spec.durationS * stretch;
  const n = Math.max(8, Math.round(dur * 60));
  const t: number[] = [], v: number[] = [], h: number[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    t.push(u * dur);
    v.push(Math.max(0, formVertical(spec, u) + noise * rng.normal()));
    h.push((spec.horizontal * formVertical(spec, u)) / spec.peak + noise * rng.normal());
  }
  return { t, v, h, durationS: dur, source: 'force' };
}

describe('essentic forms', () => {
  it('start and end near zero and stay in range', () => {
    for (const f of Object.values(FEELINGS)) {
      expect(formVertical(f.form, 0)).toBeLessThan(0.02);
      expect(formVertical(f.form, 1)).toBeLessThan(0.02);
      for (let i = 0; i <= 50; i++) {
        const v = formVertical(f.form, i / 50);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
  it('keeps every sound in the warm register', () => {
    for (const f of Object.values(FEELINGS)) for (const r of f.tone.ratios) expect(f.tone.baseHz * r).toBeLessThanOrEqual(700);
  });
  it('kid and gentle cycles leave out anger, hate and desire', () => {
    for (const set of [CYCLE_SETS.kid, CYCLE_SETS.gentle]) for (const x of ['anger', 'hate', 'desire']) expect(set.feelings).not.toContain(x);
  });
});

describe('fidelity and recognition', () => {
  it('scores a faithful press high and a different feeling lower', () => {
    const anger = actonShape(pressFrom('anger', 1));
    expect(fidelity(anger, formShape('anger')).score).toBeGreaterThan(0.8);
    expect(fidelity(anger, formShape('reverence')).score).toBeLessThan(0.5);
    const grief = actonShape(pressFrom('grief', 2));
    expect(fidelity(grief, formShape('grief')).score).toBeGreaterThan(fidelity(grief, formShape('love')).score);
  });
  it('recognises noisy, stretched presses of every recognisable feeling well above chance', () => {
    let hits = 0, total = 0;
    for (const id of RECOGNISABLE) for (let k = 0; k < 10; k++) {
      const stretch = 0.8 + 0.04 * k;
      if (recognise(actonShape(pressFrom(id, 100 + k * 7 + id.length, stretch, 0.05))).best === id) hits++;
      total++;
    }
    // chance is 1 in 9
    expect(hits / total).toBeGreaterThan(0.7);
  });
});

describe('touchscreen sentograph', () => {
  const samples = (pressures: number[], areas: number[], type = 'touch'): PointerSample[] =>
    pressures.map((p, i) => ({ t: i * 0.02, x: 100, y: 200 - i, pressure: p, width: Math.sqrt(areas[i]), height: Math.sqrt(areas[i]), pointerType: type }));
  it('uses real force when pressure varies', () => {
    const d = new SourceDetector();
    for (let k = 0; k < 3; k++) d.observe(samples([0.2, 0.5, 0.8, 0.3, 0.1], [100, 120, 150, 120, 100]));
    expect(d.source()).toBe('force');
  });
  it('falls back to contact area when pressure is a fixed default', () => {
    const d = new SourceDetector();
    for (let k = 0; k < 3; k++) d.observe(samples([1, 1, 1, 1, 1], [100, 140, 190, 150, 100]));
    expect(d.source()).toBe('area');
  });
  it('uses drag for a mouse', () => {
    const d = new SourceDetector();
    for (let k = 0; k < 3; k++) d.observe(samples([0.5, 0.5, 0.5], [1, 1, 1], 'mouse'));
    expect(d.source()).toBe('drag');
  });
  it('builds an acton that ends at release and ignores taps', () => {
    const area = new AreaRange();
    const s = samples([0.2, 0.6, 0.9, 0.6, 0.3, 0.2, 0.1, 0.1], [1, 1, 1, 1, 1, 1, 1, 1]);
    const a = buildActon(s, 'force', area)!;
    expect(a.v[a.v.length - 1]).toBe(0);
    expect(a.h[2]).toBeGreaterThan(0); // finger drifted up the screen: away from the body
    expect(buildActon(s.slice(0, 3), 'force', area)).toBeNull();
  });
});

describe('sentic cycle', () => {
  const run = (seed: number) => {
    const c = new SenticCycle({ set: 'classic', phaseS: 60, neutralS: 40, cueMinS: 3, cueMaxS: 12, seed });
    const log: string[] = [];
    for (let t = 0; t <= c.totalS + 1; t += 0.5) {
      c.advance(t);
      for (const e of c.drainEvents()) log.push(e.type === 'cue' ? `cue@${e.t.toFixed(2)}` : e.type === 'phase' ? `phase:${e.feeling}` : 'end');
    }
    return { c, log };
  };
  it('walks the classic order and ends', () => {
    const { log, c } = run(7);
    expect(log.filter((x) => x.startsWith('phase')).map((x) => x.slice(6))).toEqual(CYCLE_SETS.classic.feelings);
    expect(log[log.length - 1]).toBe('end');
    expect(c.isFinished()).toBe(true);
  });
  it('is deterministic per seed and the cues are irregular', () => {
    expect(run(7).log).toEqual(run(7).log);
    expect(run(7).log).not.toEqual(run(8).log);
    const cues = run(7).log.filter((x) => x.startsWith('cue')).map((x) => Number(x.slice(4)));
    const gaps = cues.slice(1).map((x, i) => x - cues[i]).filter((g) => g < 20);
    expect(new Set(gaps.map((g) => g.toFixed(1))).size).toBeGreaterThan(3);
  });
  it('learns personal forms and turns headset phases into signature blocks', () => {
    const c = new SenticCycle({ set: 'gentle', phaseS: 60, neutralS: 60, cueMinS: 3, cueMaxS: 6, seed: 3 });
    let t = 0;
    let seed = 1;
    while (!c.isFinished()) {
      c.advance(t);
      for (const e of c.drainEvents()) if (e.type === 'cue') c.press(pressFrom(e.feeling, seed++));
      const cur = c.current();
      const alpha = cur?.feeling === 'love' ? 4 : 1;
      c.pushFrame(slowFrame(t, { bands: { alpha } }), t);
      c.pushFrame(heartFrame(t, { hr: cur?.feeling === 'neutral' ? 62 : 66, rmssd: 40 }), t);
      t += 1;
    }
    const recs = c.phaseRecords();
    const love = recs.find((r) => r.feeling === 'love')!;
    expect(love.presses).toBeGreaterThan(3);
    expect(love.meanFidelity!).toBeGreaterThan(0.7);
    expect(c.personalForms().love!.n).toBeGreaterThan(3);
    const blocks = c.signatureBlocks('s1', '2026-11-28');
    expect(Object.keys(blocks)).toContain('sentic_love');
    expect(blocks.sentic_love.map((b) => b.label)).toEqual(['contrast', 'state']);
    const p = applyCycle(createProfile('u1', '2026-11-28T00:00:00Z', 5), c, {
      id: 's1', at: '2026-11-28T00:30:00Z', day: '2026-11-28', set: 'gentle', withHeadset: true, source: 'area', before: { calm: 2, energy: 3 }, after: { calm: 4, energy: 3 },
    });
    expect(senticOf(p).sessions).toHaveLength(1);
    expect(p.signatureBlocks.sentic_love).toHaveLength(2);
  });
});
