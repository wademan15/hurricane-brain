/**
 * Vagal brake test: how much the breathing wave in your heart rhythm (RSA) drops when you meet a
 * mild challenge, and how well it returns afterwards.
 *
 * Method follows the lab convention (Muhtadie et al. 2014; Allen, Chambers and Towers 2007):
 * RSA = ln power of the beat intervals in 0.12-0.40 Hz over 60 s. Rest reading = the window ending
 * at the end of rest; challenge reading = the window ending 60 s into the challenge (its first
 * minute); recovery reading = the window ending at the end of recovery. Withdrawal = rest -
 * challenge (positive = the brake released); recovery = recovery - challenge.
 * Breathing changes RSA, so breath rate is reported beside each phase and a large change is flagged.
 * Evidence: Grade B (reliability alpha .79 across tasks in Muhtadie et al.). A reading, not a diagnosis.
 */
import { HEART_TRAINING_PARAMS as P } from './params';
import { nearest, type HeartSample } from './heartLog';

export interface PhaseSpan {
  id: string;
  tStart: number;
  tEnd: number;
}

export interface PhaseReading {
  lnRsa: number | null;
  rsaAmp: number | null;
  hr: number | null;
  breathBpm: number | null;
  t: number | null;
}

export interface VagalBrakeResult {
  valid: boolean;
  reasons: string[];
  rest: PhaseReading;
  challenge: PhaseReading;
  recovery: PhaseReading;
  /** ln units; positive = RSA fell under challenge. */
  withdrawal: number | null;
  /** ln units; positive = RSA came back after the challenge. */
  recovery_: number | null;
  /** recovery as a share of withdrawal (1 = fully back). Null when withdrawal is small. */
  recoveryShare: number | null;
  breathConfound: boolean;
  text: string;
}

function readAt(samples: readonly HeartSample[], t: number): PhaseReading {
  const tol = P.brakeFrameToleranceS;
  const ln = nearest(samples, t, tol, (s) => s.lnRsa);
  return {
    lnRsa: ln?.v ?? null,
    rsaAmp: nearest(samples, t, tol, (s) => s.rsaAmp)?.v ?? null,
    hr: nearest(samples, t, tol, (s) => s.hr)?.v ?? null,
    breathBpm: nearest(samples, t, tol, (s) => s.breathBpm)?.v ?? null,
    t: ln?.t ?? null,
  };
}

/** `phases` must contain ids 'rest', 'challenge' and 'recovery' (the vagal_brake_test program's blocks). */
export function analyzeVagalBrake(phases: readonly PhaseSpan[], samples: readonly HeartSample[]): VagalBrakeResult {
  const find = (id: string) => phases.find((p) => p.id === id);
  const restP = find('rest');
  const chP = find('challenge');
  const recP = find('recovery');
  const reasons: string[] = [];
  const none: PhaseReading = { lnRsa: null, rsaAmp: null, hr: null, breathBpm: null, t: null };
  if (!restP || !chP || !recP) {
    return { valid: false, reasons: ['the test did not run all three parts'], rest: none, challenge: none, recovery: none, withdrawal: null, recovery_: null, recoveryShare: null, breathConfound: false, text: 'The test did not finish, so there is no reading.' };
  }
  const rest = readAt(samples, restP.tEnd);
  const challenge = readAt(samples, Math.min(chP.tEnd, chP.tStart + P.brakeChallengeReadS));
  const recovery = readAt(samples, Math.min(recP.tEnd, recP.tStart + P.brakeRecoveryReadS));
  if (rest.lnRsa === null) reasons.push('no clean heart rhythm at the end of rest');
  if (challenge.lnRsa === null) reasons.push('no clean heart rhythm during the challenge');
  if (recovery.lnRsa === null) reasons.push('no clean heart rhythm during recovery');
  const withdrawal = rest.lnRsa !== null && challenge.lnRsa !== null ? rest.lnRsa - challenge.lnRsa : null;
  const rec = recovery.lnRsa !== null && challenge.lnRsa !== null ? recovery.lnRsa - challenge.lnRsa : null;
  const recoveryShare = withdrawal !== null && rec !== null && withdrawal >= P.brakeMinChangeLn ? rec / withdrawal : null;
  const br = [rest.breathBpm, challenge.breathBpm, recovery.breathBpm].filter((x): x is number => x !== null);
  const breathConfound = br.length >= 2 && Math.max(...br) - Math.min(...br) > P.brakeBreathConfoundBpm;
  const valid = withdrawal !== null;
  let text: string;
  if (!valid) text = 'Not enough clean heart rhythm for a reading. Sit still, check the headband fit, and try again.';
  else if (withdrawal! < P.brakeMinChangeLn && withdrawal! > -P.brakeMinChangeLn) text = 'Your breathing wave stayed about the same under the challenge: the brake barely moved.';
  else if (withdrawal! < 0) text = 'Your breathing wave grew during the challenge. Some people settle into a task; it can also mean the challenge felt easy.';
  else {
    text = `Your breathing wave eased off under the challenge (the brake released) by ${withdrawal!.toFixed(2)} on the log scale`;
    text += recoveryShare === null ? '.' : recoveryShare >= 0.8 ? ', and came fully back as you rested.' : recoveryShare >= 0.4 ? ', and came part of the way back as you rested.' : ', and had not come back yet by the end of the rest.';
  }
  if (breathConfound) text += ' Your breathing rate changed between parts; next time keep it steady for the clearest reading.';
  return { valid, reasons, rest, challenge, recovery, withdrawal, recovery_: rec, recoveryShare, breathConfound, text };
}
