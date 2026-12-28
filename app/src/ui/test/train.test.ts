import { describe, expect, it } from 'vitest';
import { bloodStrength, flowStrength, linkStrength, syncStrength } from '../../audio/bio-states';
import type { CascadeFrame, HeartFrame, LinkFrame } from '../../engine/frames';
import { buildSessionResults, withHistory } from '../../results';
import { slowFrame } from '../../training/test-fixtures';
import { DEFAULT_DASHBOARD_WIDGETS, moveDashboardWidget, sanitizeWidgetList, toggleDashboardWidget } from '../dashboard/prefs';
import { TargetTracker, targetStrength } from '../session/target';
import { freeSessionSpec, trainSessionSpec } from '../session/plan';
import { TRAIN_STATES, trainingAudioPatch } from '../train/states';
import { SOUND_STATE_KEYS } from '../../audio/settings';
import { OFFERED_BAND_PROGRAMS, DELTA_DEEP_REST, GAMMA_CLARITY } from '../../training/programs/bands';

const alphaOn = (t: number) => slowFrame(t, { bands: { alpha: 4, theta: 1, beta: 0 }, alphaTrack: { freq: 10, height: 8 } });
const alphaNoPeak = (t: number) => slowFrame(t, { bands: { alpha: 4, theta: 1, beta: 0 } });
// Within two of the fixture's standard errors (0.3 dB) of the background: not confirmed.
const alphaFlat = (t: number) => slowFrame(t, { bands: { alpha: 0.5, theta: 0, beta: 0 } });

describe('training: one entry per state', () => {
  it('has all twelve states, one per state sound', () => {
    expect(TRAIN_STATES.length).toBe(12);
    expect(TRAIN_STATES.map((s) => s.key).sort()).toEqual([...SOUND_STATE_KEYS].sort());
  });
  it('a training session plays only its target, with a sound until the person chooses one', () => {
    const p = trainingAudioPatch('delta', { delta: { sound: 'none' } });
    expect(p.stateSounds.delta?.sound).toBe('none');
    expect(trainingAudioPatch('delta', {}).stateSounds.delta?.sound).not.toBe('none');
    for (const k of SOUND_STATE_KEYS) if (k !== 'delta') expect(p.stateSounds[k]?.sound).toBe('none');
    expect(trainingAudioPatch('alpha', { alpha: { sound: 'music-flute' } }).stateSounds.alpha?.sound).toBe('music-flute');
  });
  it('the spec carries the target and a bounded length', () => {
    expect(trainSessionSpec({ target: 'theta', durationS: 600 }).train).toEqual({ target: 'theta', durationS: 600 });
    expect(trainSessionSpec({ target: 'theta', durationS: null }).train?.durationS).toBeNull();
  });
  it('delta and gamma trainers are offered', () => {
    expect(OFFERED_BAND_PROGRAMS).toContain(DELTA_DEEP_REST);
    expect(OFFERED_BAND_PROGRAMS).toContain(GAMMA_CLARITY);
  });
});

describe('target hold, measured or null', () => {
  it('no frame is null', () => {
    expect(targetStrength(null, 'alpha')).toBeNull();
  });
  it('a band counts only when confirmed against the background: by a peak, or by clearing it by two standard errors (rule 2)', () => {
    expect(targetStrength(alphaFlat(1), 'alpha')).toBe(0);
    expect(targetStrength(alphaOn(1), 'alpha')).toBeCloseTo(4 / 6, 9);
    // No peak, but 4 dB above background with a 0.3 dB standard error: counted at the conservative margin.
    expect(targetStrength(alphaNoPeak(1), 'alpha')).toBeCloseTo((4 - 2 * 0.3) / 6, 9);
    // Delta and gamma never open on band power alone (eyes and muscle on a Muse).
    const broad = slowFrame(1, { bands: { delta: 5, gamma: 5, beta: 5, theta: 5 } });
    expect(targetStrength(broad, 'delta')).toBe(0);
    expect(targetStrength(broad, 'gamma')).toBe(0);
    expect(targetStrength(broad, 'beta')).toBeGreaterThan(0.12);
    expect(targetStrength(broad, 'theta')).toBeGreaterThan(0.12);
  });
  it('sums held time from frame times, deterministically', () => {
    const run = () => {
      const tr = new TargetTracker('alpha', 0);
      for (let t = 0; t <= 10; t++) tr.push(t < 6 ? alphaOn(t) : alphaFlat(t));
      return tr.summary();
    };
    const a = run();
    expect(a.heldS).toBe(6);
    expect(a.longestS).toBe(6);
    expect(a.measuredS).toBe(10);
    expect(run()).toEqual(a);
  });
  it('a dropout gap is not counted as held', () => {
    const tr = new TargetTracker('alpha', 0);
    tr.push(alphaOn(0));
    tr.push(alphaOn(10));
    expect(tr.heldS).toBe(0);
  });

  it('biofeedback targets (flow, link, sync, blood) require confirmed above-chance/baseline readings', () => {
    expect(flowStrength(null)).toBeNull();
    expect(linkStrength(null)).toBeNull();
    expect(syncStrength(null)).toBeNull();
    expect(bloodStrength(null)).toBeNull();

    const flowFrame = (t: number, quiet: number | null) =>
      ({
        kind: 'cascade',
        t,
        why: 'ok',
        blink: false,
        in_the_flow: {
          size_ratio_db: { v: 6, why: 'ok' }, // the back reads stronger than the forehead on nearly everyone
          quiet_db: { v: quiet, why: quiet === null ? 'warming_up' : 'ok' },
          size_bar: { v: 0.7, why: 'ok' },
          alpha_hz: { v: 10, why: 'ok' },
          theta_hz: { v: 6, why: 'ok' },
          cascade: { v: 0.5, why: 'ok' },
          summary: { v: 0.9, why: 'ok' },
        },
        hemispheres: {
          alpha_left_hz: { v: 10.1, why: 'ok' },
          alpha_right_hz: { v: 10.1, why: 'ok' },
          alpha_sync: { v: 1, why: 'ok' },
          alpha_dominance: { v: 0, why: 'ok' },
          spectrum_symmetry_pct: { v: 82, why: 'ok' },
        },
      }) as unknown as CascadeFrame;

    expect(flowStrength(flowFrame(1, null))).toBeNull(); // the first minute is the reference: nothing to say yet
    expect(flowStrength(flowFrame(1, 0))).toBe(0); // no quieter than then
    expect(flowStrength(flowFrame(1, 3.5))).toBeGreaterThan(0.5);
    expect(syncStrength(flowFrame(1, 3.5))).toBeGreaterThan(0.5);

    const tr = new TargetTracker('flow', 0);
    for (let t = 0; t <= 5; t++) tr.pushCascade(flowFrame(t, 3));
    expect(tr.heldS).toBe(5);
    expect(tr.longestS).toBe(5);

    const linkGood = {
      kind: 'link',
      t: 2,
      heart_source: 'headset_ppg',
      index: { v: 0.32, why: 'ok' },
      plv: { v: 0.68, why: 'ok' },
      plv_chance: { v: 0.35, why: 'ok' },
      plv_p: { v: 0, why: 'ok' },
      coherence_p: { v: 0, why: 'ok' },
      coherence: { v: 0.61, why: 'ok' },
      coherence_chance: { v: 0.30, why: 'ok' },
    } as unknown as LinkFrame;
    const linkBelowChance = {
      ...linkGood,
      plv: { v: 0.4, why: 'ok' }, // over the average chance draw, but a third of the draws do as well
      plv_p: { v: 0.33, why: 'ok' },
    } as unknown as LinkFrame;
    expect(linkStrength(linkBelowChance)).toBe(0);
    expect(linkStrength(linkGood)).toBeGreaterThan(0.4);

    const heartBoost = {
      kind: 'heart',
      t: 3,
      optics: {
        motion: false,
        focus: { active: true, level: { v: 78, why: 'ok' } },
      },
    } as unknown as HeartFrame;
    expect(bloodStrength(heartBoost)).toBeGreaterThan(0.5);
    expect(bloodStrength({ ...heartBoost, optics: { ...heartBoost.optics!, focus: { active: false, level: { v: 78, why: 'ok' } } } } as unknown as HeartFrame)).toBe(0);
  });

  it('tracks personal-best longest unbroken holds in withHistory and supports timed Free play', () => {
    expect(freeSessionSpec({ durationS: 900 }).freeDurationS).toBe(900);
    expect(freeSessionSpec({}).freeDurationS).toBeUndefined();

    const baseMeta = {
      profileId: 'p1',
      startedAt: '2026-12-04T00:00:00Z',
      endedAt: '2026-12-04T00:10:00Z',
      kind: 'free' as const,
      programId: null,
      programName: 'In the flow',
      sessionType: 'free' as const,
      completed: true,
      tStart: 0,
      tEnd: 600,
    };
    const r1 = buildSessionResults({
      meta: { ...baseMeta, sessionId: 's1' },
      mind: null,
      collector: null,
      target: { state: 'flow', heldS: 40, longestS: 18, measuredS: 500 },
    });
    const r2 = buildSessionResults({
      meta: { ...baseMeta, sessionId: 's2' },
      mind: null,
      collector: null,
      target: { state: 'flow', heldS: 75, longestS: 32, measuredS: 500 },
    });
    const enriched = withHistory(r2, [r1]);
    expect(enriched.target?.previousBestLongestS).toBe(18);
    expect(enriched.target?.newLongestBest).toBe(true);
  });

  it('dashboard widget preferences toggle, reorder, and never allow zero widgets', () => {
    const list = sanitizeWidgetList(['storm', 'unknown', 'flow', 'storm']);
    expect(list).toEqual(['storm', 'flow']);
    expect(moveDashboardWidget(list, 'flow', -1)).toEqual(['flow', 'storm']);
    const single = toggleDashboardWidget(['storm'], 'storm');
    expect(single).toEqual(['storm']);
    expect(sanitizeWidgetList(null)).toEqual([...DEFAULT_DASHBOARD_WIDGETS]);
  });
});
