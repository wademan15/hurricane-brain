/** The first-contact judges: every verdict comes from the frames fed in, nothing is assumed. */
import { describe, expect, it } from 'vitest';
import type { ChannelQuality, SlowFrame } from '../../engine/frames';
import { heartFrame, slowFrame } from '../../training/test-fixtures';
import {
  judgeBlink, judgeDrop, judgeEar, judgeEyes, judgeFit, judgeFound, judgeHeart, judgeJaw, judgeTable,
  namedSensor, NO_BLINK, NO_DROP, NO_EAR, NO_EYES, NO_FIT, NO_HEART, NO_JAW, NO_TABLE,
  stepBlink, stepDrop, stepEar, stepEyes, stepFit, stepHeart, stepJaw, stepTable, type EyesPhase, type HeartAcc,
} from './judges';
import { FC_PARAMS } from './params';
import { androidMajor, platformLines } from './platform';

/** A slow frame with per-sensor overrides. */
function frame(t: number, per: Partial<Record<string, Partial<ChannelQuality>>> = {}, spec: Parameters<typeof slowFrame>[1] = {}): SlowFrame {
  const f = slowFrame(t, spec);
  return { ...f, quality: f.quality.map((q) => ({ ...q, ...(per[q.name] ?? {}) })) };
}
const bad = { usable: false, why: 'bad_contact' as const };
const warming = { usable: false, why: 'warming_up' as const };
const all = (q: Partial<ChannelQuality>) => ({ TP9: q, AF7: q, AF8: q, TP10: q });

describe('found', () => {
  it('passes under 5 s, notes slow and very slow, says when nothing was timed', () => {
    expect(judgeFound({ chooseToFirstMs: 2400, tapToFirstMs: 9000 }).outcome).toBe('pass');
    expect(judgeFound({ chooseToFirstMs: 7000, tapToFirstMs: null }).line).toMatch(/slower than 5 s/);
    expect(judgeFound({ chooseToFirstMs: 12000, tapToFirstMs: null }).line).toMatch(/replies slow/);
    expect(judgeFound({ chooseToFirstMs: null, tapToFirstMs: 3000 }).outcome).toBe('pass');
    expect(judgeFound({ chooseToFirstMs: null, tapToFirstMs: null }).outcome).toBe('not_measured');
  });
});

describe('on the table', () => {
  it('passes when no sensor turns usable over enough judged frames', () => {
    let a = NO_TABLE;
    for (let i = 0; i < 4; i++) a = stepTable(a, frame(i / 4, all(warming)));
    expect(judgeTable(a).outcome).toBe('not_measured');
    for (let i = 0; i < FC_PARAMS.tableMinFrames; i++) a = stepTable(a, frame(1 + i / 4, all(bad)));
    expect(judgeTable(a).outcome).toBe('pass');
  });
  it('fails, naming the sensor, when one turns usable off the head', () => {
    let a = NO_TABLE;
    for (let i = 0; i < 20; i++) a = stepTable(a, frame(i / 4, { ...all(bad), AF8: i === 10 ? { usable: true, why: 'ok' } : bad }));
    const r = judgeTable(a);
    expect(r.outcome).toBe('fail');
    expect(r.line).toMatch(/Quality check failed: AF8/);
  });
});

describe('put it on', () => {
  it('times all four usable on the frame clock', () => {
    let a = NO_FIT;
    for (let t = 10; t < 17; t += 0.25) a = stepFit(a, frame(t, all(bad)));
    expect(judgeFit(a, false)).toBeNull();
    a = stepFit(a, frame(17.5, { TP9: bad }));
    a = stepFit(a, frame(17.75));
    const r = judgeFit(a, false)!;
    expect(r.outcome).toBe('pass');
    expect(r.numbers.toAllUsableS).toBeCloseTo(7.75);
  });
  it('fails after the timeout if never all usable', () => {
    let a = NO_FIT;
    a = stepFit(a, frame(0, { AF7: bad }));
    expect(judgeFit(a, true)!.outcome).toBe('fail');
    expect(judgeFit(NO_FIT, true)!.outcome).toBe('not_measured');
  });

  it('left ear: names TP9 after it was usable', () => {
    let a = NO_EAR;
    a = stepEar(a, frame(100));
    a = stepEar(a, frame(100.25));
    a = stepEar(a, frame(101.5, { TP9: bad }));
    const r = judgeEar(a, false)!;
    expect(r.outcome).toBe('pass');
    expect(r.numbers.namedAfterS).toBeCloseTo(1.5);
    expect(namedSensor(frame(0, { TP9: bad, TP10: bad }))).toBe('TP9');
  });
  it('left ear: a different sensor named first is a note; nothing named is a note after the timeout', () => {
    let a = stepEar(NO_EAR, frame(0));
    a = stepEar(a, frame(1, { AF7: bad }));
    expect(judgeEar(a, false)!.outcome).toBe('note');
    let b = stepEar(NO_EAR, frame(0));
    b = stepEar(b, frame(1));
    expect(judgeEar(b, false)).toBeNull();
    expect(judgeEar(b, true)!.line).toBe('Left ear not named');
    const c = stepEar(NO_EAR, frame(0, { TP9: bad }));
    expect(judgeEar(c, true)!.line).toMatch(/not usable to begin with/);
  });

  it('jaw: muscle rise over the reference, and the soften hint', () => {
    let a = NO_JAW;
    for (let t = 0; t < 5; t += 0.25) a = stepJaw(a, frame(t, {}, { emgDb: 1 }), false, 8);
    expect(a.before.length).toBe(12); // last 3 s only
    a = stepJaw(a, frame(5, {}, { emgDb: 3 }), true, 8);
    expect(judgeJaw(a, false)).toBeNull();
    a = stepJaw(a, frame(6, { AF7: { emg_db: 14 } }, { emgDb: 3 }), true, 8);
    const r = judgeJaw(a, false)!;
    expect(r.outcome).toBe('pass');
    expect(r.numbers.riseDb).toBeCloseTo(13);
    expect(r.numbers.softenAfterS).toBeCloseTo(1);
  });
  it('jaw: no muscle measured is said, a small rise fails', () => {
    let a = NO_JAW;
    a = stepJaw(a, frame(0, all({ emg_db: null })), true, 8);
    expect(judgeJaw(a, true)!.outcome).toBe('not_measured');
    let b = stepJaw(NO_JAW, frame(0, {}, { emgDb: 1 }), false, 8);
    b = stepJaw(b, frame(1, {}, { emgDb: 4 }), true, 8);
    expect(judgeJaw(b, true)!.outcome).toBe('fail');
  });
  it('jaw: a jaw already tense before the prompt does not pass on the soften hint alone', () => {
    let a = NO_JAW;
    for (let t = 0; t < 3; t += 0.25) a = stepJaw(a, frame(t, {}, { emgDb: 12 }), false, 8);
    a = stepJaw(a, frame(3, {}, { emgDb: 13 }), true, 8);
    expect(a.softenAt).not.toBeNull(); // the hint shows, as it already would have
    expect(judgeJaw(a, false)).toBeNull();
    const r = judgeJaw(a, true)!;
    expect(r.outcome).toBe('fail');
    expect(r.numbers.riseDb).toBeCloseTo(1);
    // with no relaxed reference there is nothing to compare against
    const b = stepJaw(NO_JAW, frame(0, {}, { emgDb: 20 }), true, 8);
    expect(judgeJaw(b, true)!.outcome).toBe('not_measured');
  });

  const blinkAt = (name: string) => ({ [name]: { usable: true, why: 'ok' as const, artifacts: ['blink' as const] } });
  it('blink: passes when blinks are seen at the forehead and the fit holds', () => {
    let a = NO_BLINK;
    for (let i = 0; i < 20; i++) a = stepBlink(a, frame(i / 4, i % 3 ? {} : blinkAt('AF8')), 8);
    const r = judgeBlink(a);
    expect(r.numbers.blinkFrames).toBe(7);
    expect(r.numbers.ringResets).toBe(0);
    expect(r.outcome).toBe('pass');
    expect(r.line).toBe('Blinks seen, fit held');
    expect(judgeBlink(NO_BLINK).outcome).toBe('not_measured');
  });
  it('blink: fails when the fit hold keeps starting again', () => {
    let a = NO_BLINK;
    let t = 0;
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < 6; i++, t += 0.25) a = stepBlink(a, frame(t, blinkAt('AF7')), 8);
      a = stepBlink(a, frame(t, { AF7: { usable: false, why: 'artifact', artifacts: ['blink'] } }), 8);
      t += 0.25;
    }
    const r = judgeBlink(a);
    expect(r.numbers.ringResets).toBe(3);
    expect(r.outcome).toBe('fail');
    expect(r.line).toBe('Blinks seen, fit reset 3×');
  });
  it('blink: fails when no blink is seen at the forehead (an ear flag does not count)', () => {
    let a = NO_BLINK;
    for (let i = 0; i < 20; i++) a = stepBlink(a, frame(i / 4, blinkAt('TP9')), 8);
    const r = judgeBlink(a);
    expect(r.numbers.blinkFrames).toBe(0);
    expect(r.outcome).toBe('fail');
  });
});

describe('eyes', () => {
  /** `jitter`: dB added and taken away on alternate frames (frame-to-frame noise). */
  const run = (open: number, closed: number, reopen: number, jitter = 0) => {
    let a = NO_EYES;
    let t = 0;
    let k = 0;
    const phase = (p: EyesPhase, s: number, db: number) => {
      const t0 = t;
      for (; t < t0 + s; t += 0.25) a = stepEyes(a, slowFrame(t, { bands: { alpha: db + (k++ % 2 ? jitter : -jitter) } }), p, t0);
    };
    phase('open', FC_PARAMS.eyesOpenS, open);
    phase('closed', FC_PARAMS.eyesClosedS, closed);
    phase('reopen', FC_PARAMS.eyesReopenS, reopen);
    return judgeEyes(a);
  };
  it('passes when alpha rises with eyes closed and falls on opening, reporting dB', () => {
    const r = run(1, 5, 1.5);
    expect(r.outcome).toBe('pass');
    expect(r.numbers.riseDb).toBeCloseTo(4);
    expect(r.numbers.fallDb).toBeCloseTo(3.5);
    expect(r.numbers.riseZ).toBeGreaterThan(FC_PARAMS.eyesMinZ);
    expect(r.line).toMatch(/^Closed \+4\.0 dB, \d+\.\d× noise · opened −3\.5 dB, \d+\.\d× noise$/);
  });
  it('counts overlapping windows once: independent samples are the phase span over the window', () => {
    const r = run(1, 5, 1.5);
    // closed: 30 s phase, frames settle after the 8 s window, so 22 s of frames span 30 s of signal
    expect(r.numbers.closedN).toBeCloseTo((FC_PARAMS.eyesClosedS - 8 - 0.25 + 8) / 8, 1);
    expect(r.numbers.openN).toBeCloseTo((FC_PARAMS.eyesOpenS - 8 - 0.25 + 8) / 8, 1);
  });
  it('does not pass a change that sits inside the noise', () => {
    // a 1.5 dB change with ±2 dB frame-to-frame noise passed the old 1 dB limit; it is noise
    const r = run(1, 2.5, 1, 2);
    expect(r.numbers.riseDb).toBeCloseTo(1.5, 0);
    expect(r.numbers.riseZ!).toBeLessThan(FC_PARAMS.eyesMinZ);
    expect(r.outcome).toBe('fail');
    // the same noise with a large change passes
    expect(run(1, 9, 1, 2).outcome).toBe('pass');
  });
  it('fails with no change, notes a one-sided change', () => {
    expect(run(2, 2.2, 2).outcome).toBe('fail');
    expect(run(1, 4, 3.8).outcome).toBe('note');
  });
  it('uses only frames whose window lies inside the phase', () => {
    let a = NO_EYES;
    // a high value before the window has settled must not count
    for (let t = 0; t < 7; t += 0.25) a = stepEyes(a, slowFrame(t, { bands: { alpha: 50 } }), 'open', 0);
    expect(judgeEyes(a).numbers.openDb).toBeNull();
  });
  it('says not measured without a spectrum', () => {
    let a = NO_EYES;
    for (let t = 0; t < 70; t += 0.25) a = stepEyes(a, slowFrame(t, { bands: { alpha: null } }), 'closed', 0);
    expect(judgeEyes(a).outcome).toBe('not_measured');
  });
});

describe('heart', () => {
  it('compares the count with the mean of the engine heart rate inside the window', () => {
    let a: HeartAcc = { ...NO_HEART, t0: 100, t1: 130 };
    a = stepHeart(a, heartFrame(99, { hr: 200 }));
    for (let t = 100; t <= 130; t++) a = stepHeart(a, heartFrame(t, { hr: t % 2 ? 64 : 68 }));
    a = stepHeart(a, heartFrame(131, { hr: 200 }));
    expect(judgeHeart(a, 70).outcome).toBe('pass');
    expect(judgeHeart(a, 74).outcome).toBe('fail');
    expect(judgeHeart(a, null).outcome).toBe('skipped');
    expect(judgeHeart(a, 70).numbers.engineBpm).toBeCloseTo(66.06, 1);
  });
  it('says pulse not measured when no heart rate arrived', () => {
    let a: HeartAcc = { ...NO_HEART, t0: 0, t1: 30 };
    a = stepHeart(a, heartFrame(5, { hr: null }));
    const r = judgeHeart(a, 66);
    expect(r.outcome).toBe('not_measured');
    expect(r.line).toBe('Pulse not measured');
  });
});

describe('drop', () => {
  it('passes on streaming, reconnecting, streaming with a gap counted', () => {
    let a = NO_DROP;
    a = stepDrop(a, { wallMs: 0, state: 'streaming', gaps: 2, gapSamples: 12 });
    a = stepDrop(a, { wallMs: 1000, state: 'reconnecting', gaps: 2, gapSamples: 12 });
    expect(judgeDrop(a, false)).toBeNull();
    a = stepDrop(a, { wallMs: 12500, state: 'streaming', gaps: 2, gapSamples: 12 });
    expect(judgeDrop(a, false)).toBeNull(); // back, gap not counted yet
    a = stepDrop(a, { wallMs: 12600, state: 'streaming', gaps: 3, gapSamples: 12 + 2944 });
    const r = judgeDrop(a, false)!;
    expect(r.outcome).toBe('pass');
    expect(r.numbers.offlineS).toBeCloseTo(11.5);
    expect(r.numbers.gapSamples).toBe(2944);
  });
  it('names what was missing after the timeout', () => {
    const s = stepDrop(NO_DROP, { wallMs: 0, state: 'streaming', gaps: 0, gapSamples: 0 });
    expect(judgeDrop(s, true)!.line).toBe('The link never dropped');
    const r = stepDrop(s, { wallMs: 10, state: 'reconnecting', gaps: 0, gapSamples: 0 });
    expect(judgeDrop(r, true)!.line).toBe('Did not come back');
    const b = stepDrop(r, { wallMs: 20, state: 'streaming', gaps: 0, gapSamples: 0 });
    expect(judgeDrop(b, true)!.line).toBe('Back, but no gap counted');
  });
});

describe('platform lines', () => {
  it('Windows line only on Windows', () => {
    expect(platformLines('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131').windows).toBe(true);
    expect(platformLines('Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/131').windows).toBe(false);
  });
  it('Location line on Android 11 or older, or when the version is frozen', () => {
    expect(platformLines('Mozilla/5.0 (Linux; Android 11; SM-A505F) Chrome/131').androidLocation).toBe(true);
    expect(platformLines('Mozilla/5.0 (Linux; Android 13; Pixel 7) Chrome/131').androidLocation).toBe(false);
    expect(platformLines('Mozilla/5.0 (Linux; Android 10; K) Chrome/131').androidLocation).toBe(true);
    expect(platformLines('Mozilla/5.0 (Linux; Android 10; K) Chrome/131', '14.0.0').androidLocation).toBe(false);
    expect(platformLines('Mozilla/5.0 (Windows NT 10.0) Chrome/131').androidLocation).toBe(false);
    expect(androidMajor('Mozilla/5.0 (X11; Linux x86_64)')).toBeNull();
  });
});

describe('result tiles', () => {
  it('show the measured number of each step, a dash when none', async () => {
    const { keyNumber } = await import('./judges');
    expect(keyNumber({ id: 'found', outcome: 'pass', numbers: { chooseToFirstMs: 4100, tapToFirstMs: 9000 } })).toBe('4.1 s');
    expect(keyNumber({ id: 'jaw', outcome: 'pass', numbers: { riseDb: 21.84 } })).toBe('+21.8 dB');
    expect(keyNumber({ id: 'heart', outcome: 'pass', numbers: { engineBpm: 66.2, countBpm: 66 } })).toBe('66\u2009/\u200966 bpm');
    expect(keyNumber({ id: 'heart', outcome: 'not_measured', numbers: { engineBpm: null, countBpm: 66 } })).toBe('—');
    expect(keyNumber({ id: 'drop', outcome: 'skipped', numbers: {} })).toBe('—');
  });
});
