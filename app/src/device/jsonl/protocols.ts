/**
 * The three calibration protocols (docs/spec/muse-jsonl.md, "Protocols"), and the cues inside
 * their blocks. Times are seconds from the start of the recording (the header, t_ms 0).
 */

export type CalibrationProtocol = 'eyes_closed' | 'breath_6bpm' | 'artifacts_math' | 'free';

export type BlockName =
  | 'baseline'
  | 'eyes_closed'
  | 'breath_paced'
  | 'blinks'
  | 'jaw_clench'
  | 'head_sway'
  | 'mental_math'
  | 'sensor_pop'
  | 'recovery';

export interface ProtocolBlock {
  block: BlockName;
  start_s: number;
  end_s: number;
  /** What the person does, shown large. */
  title: string;
  /** One line of detail. */
  line: string;
}

export interface ProtocolCue {
  t_s: number;
  block: BlockName;
  /** The marker note (ground truth for the artifact analysis). */
  note: string;
  /** Shown to the person. */
  text: string;
}

export interface ProtocolDef {
  id: CalibrationProtocol;
  title: string;
  line: string;
  duration_s: number;
  blocks: ProtocolBlock[];
  cues: ProtocolCue[];
  /** Breath pacer (seconds in, seconds out) during these blocks. */
  pacer?: { block: BlockName; in_s: number; out_s: number };
}

const B = (block: BlockName, start_s: number, end_s: number, title: string, line: string): ProtocolBlock => ({ block, start_s, end_s, title, line });

function every(block: BlockName, from: number, to: number, stepS: number, note: string, text: string): ProtocolCue[] {
  const out: ProtocolCue[] = [];
  for (let t = from; t < to - 1e-9; t += stepS) out.push({ t_s: t, block, note, text });
  return out;
}

const EYES_CLOSED: ProtocolDef = {
  id: 'eyes_closed',
  title: 'Eyes closed',
  line: '2 min eyes open, then 8 min eyes closed. Measures alpha, its peak frequency and the cascades.',
  duration_s: 600,
  blocks: [
    B('baseline', 0, 120, 'Eyes open', 'Rest your gaze on one point. Stay still and relaxed.'),
    B('eyes_closed', 120, 600, 'Close your eyes', 'Relax and stay still until the soft buzz at the end.'),
  ],
  cues: [],
};

const BREATH: ProtocolDef = {
  id: 'breath_6bpm',
  title: 'Slow breathing',
  line: '2 min natural breath, 6 min paced at 6 breaths a minute, 2 min recovery. Measures heart and brain-heart link.',
  duration_s: 600,
  blocks: [
    B('baseline', 0, 120, 'Eyes closed, breathe naturally', 'Do not change your breath.'),
    B('breath_paced', 120, 480, 'Follow the pacer', 'In for 5 seconds, out for 5 seconds. Eyes may stay half open on the circle.'),
    B('recovery', 480, 600, 'Eyes closed, breathe naturally', 'Let the breath find its own pace.'),
  ],
  cues: [
    ...every('breath_paced', 120, 480, 10, 'inhale', 'In'),
    ...every('breath_paced', 125, 480, 10, 'exhale', 'Out'),
  ].sort((a, b) => a.t_s - b.t_s),
  pacer: { block: 'breath_paced', in_s: 5, out_s: 5 },
};

const ARTIFACTS: ProtocolDef = {
  id: 'artifacts_math',
  title: 'Movements and mental math',
  line: 'Blinks, jaw, head movement, counting and a sensor lift, each in its own block. Tunes the artifact gates.',
  duration_s: 600,
  blocks: [
    B('baseline', 0, 60, 'Eyes open, still', 'Rest your gaze on one point.'),
    B('blinks', 60, 120, 'Blink on each cue', 'Then look left and right when asked. Keep your head still.'),
    B('recovery', 120, 150, 'Rest', 'Eyes open, still.'),
    B('jaw_clench', 150, 210, 'Clench lightly on each cue', '10 s gentle clench, 10 s relaxed, then frown when asked.'),
    B('recovery', 210, 240, 'Rest', 'Eyes open, still, jaw loose.'),
    B('head_sway', 240, 300, 'Move your head slowly', 'Nod, turn and sway gently when asked.'),
    B('recovery', 300, 330, 'Rest', 'Eyes open, still.'),
    B('mental_math', 330, 510, 'Count down by 7 from 1000', 'Silently, jaw relaxed, eyes on one point.'),
    B('sensor_pop', 510, 600, 'Lift one ear sensor when asked', 'Lift it gently off the skin, then seat it back when asked.'),
  ],
  cues: [
    ...every('blinks', 60, 90, 3, 'blink', 'Blink'),
    ...every('blinks', 90, 120, 6, 'look_left', 'Look left'),
    ...every('blinks', 93, 120, 6, 'look_right', 'Look right'),
    { t_s: 150, block: 'jaw_clench', note: 'clench', text: 'Clench' },
    { t_s: 160, block: 'jaw_clench', note: 'relax', text: 'Relax' },
    { t_s: 170, block: 'jaw_clench', note: 'clench', text: 'Clench' },
    { t_s: 180, block: 'jaw_clench', note: 'relax', text: 'Relax' },
    { t_s: 190, block: 'jaw_clench', note: 'furrow', text: 'Frown' },
    { t_s: 200, block: 'jaw_clench', note: 'relax', text: 'Relax' },
    { t_s: 240, block: 'head_sway', note: 'nod', text: 'Nod slowly' },
    { t_s: 260, block: 'head_sway', note: 'turn', text: 'Turn slowly left and right' },
    { t_s: 280, block: 'head_sway', note: 'sway', text: 'Sway gently side to side' },
    { t_s: 520, block: 'sensor_pop', note: 'lift', text: 'Lift the left ear sensor' },
    { t_s: 535, block: 'sensor_pop', note: 'reseat', text: 'Seat it back' },
    { t_s: 560, block: 'sensor_pop', note: 'lift', text: 'Lift the left ear sensor' },
    { t_s: 575, block: 'sensor_pop', note: 'reseat', text: 'Seat it back' },
  ].sort((a, b) => a.t_s - b.t_s) as ProtocolCue[],
};

const FREE: ProtocolDef = {
  id: 'free',
  title: 'Free recording',
  line: 'No schedule. Records until you stop; use Flag artifact to mark moments.',
  duration_s: Infinity,
  blocks: [],
  cues: [],
};

export const PROTOCOLS: readonly ProtocolDef[] = [EYES_CLOSED, BREATH, ARTIFACTS, FREE];

export function protocolById(id: CalibrationProtocol): ProtocolDef {
  return PROTOCOLS.find((p) => p.id === id)!;
}

/** A protocol with every time multiplied by `scale` (1 = real time; tests use small scales). */
export function scaleProtocol(p: ProtocolDef, scale: number): ProtocolDef {
  if (scale === 1) return p;
  return {
    ...p,
    duration_s: p.duration_s * scale,
    blocks: p.blocks.map((b) => ({ ...b, start_s: b.start_s * scale, end_s: b.end_s * scale })),
    cues: p.cues.map((c) => ({ ...c, t_s: c.t_s * scale })),
    pacer: p.pacer ? { ...p.pacer, in_s: p.pacer.in_s * scale, out_s: p.pacer.out_s * scale } : undefined,
  };
}

/** The block in force at `t_s`, or null. */
export function blockAt(p: ProtocolDef, t_s: number): ProtocolBlock | null {
  for (const b of p.blocks) if (t_s >= b.start_s && t_s < b.end_s) return b;
  return null;
}

/** `{YYYYMMDD_HHMM}_{protocol}` in local time. */
export function recordingBaseName(d: Date, protocol: CalibrationProtocol): string {
  const z = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}_${protocol}`;
}

/** The scheduled events of a protocol in time order: block starts and ends, and cues. */
export type ScheduledEvent =
  | { t_s: number; kind: 'start' | 'end'; block: BlockName }
  | { t_s: number; kind: 'cue'; block: BlockName; note: string; text: string };

export function scheduleOf(p: ProtocolDef): ScheduledEvent[] {
  const ev: (ScheduledEvent & { order: number })[] = [];
  for (const b of p.blocks) {
    ev.push({ t_s: b.start_s, kind: 'start', block: b.block, order: 1 });
    ev.push({ t_s: b.end_s, kind: 'end', block: b.block, order: 0 });
  }
  for (const c of p.cues) ev.push({ t_s: c.t_s, kind: 'cue', block: c.block, note: c.note, text: c.text, order: 2 });
  ev.sort((a, b) => a.t_s - b.t_s || a.order - b.order);
  return ev.map(({ order: _o, ...e }) => e as ScheduledEvent);
}
