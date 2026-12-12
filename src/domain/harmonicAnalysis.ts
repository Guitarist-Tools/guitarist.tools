/** Counts the start of a tone once. A held tone can contribute time to several chords. */
export type HarmonicTone = readonly [pitchClass: number, attacks: number, durationMs: number];

export interface HarmonicPosition {
  readonly index: number;
  readonly symbol: string;
  readonly rootPc: number;
  readonly tones: readonly HarmonicTone[];
}

export interface HarmonicSummary {
  readonly positions: readonly HarmonicPosition[];
}

const MAX_POSITIONS = 2048;
const MAX_DURATION_MS = 86_400_000;
const MAX_ATTACKS = 1_000_000;
const validPc = (pc: unknown): pc is number => typeof pc === 'number' && Number.isInteger(pc) && pc >= 0 && pc < 12;
const validIndex = (index: unknown): index is number => typeof index === 'number' && Number.isSafeInteger(index) && index >= 0;

export function normalizeHarmonicSummary(raw: unknown): HarmonicSummary | undefined {
  if (!raw || typeof raw !== 'object' || !('positions' in raw) || !Array.isArray(raw.positions)) return;
  const positions: HarmonicPosition[] = [];
  for (const value of raw.positions.slice(0, MAX_POSITIONS)) {
    if (!value || typeof value !== 'object') continue;
    const { index, rootPc, symbol } = value;
    if (!validIndex(index) || !validPc(rootPc) || typeof symbol !== 'string' || !symbol.trim() || !Array.isArray(value.tones)) continue;
    const tones: HarmonicTone[] = [];
    for (const item of value.tones.slice(0, 12)) {
      if (!Array.isArray(item)) continue;
      const [pc, count, ms] = item;
      if (!validPc(pc) || !Number.isFinite(count) || !Number.isFinite(ms) || count < 0 || ms < 0) continue;
      if (tones.some(([existing]) => existing === pc) || !(Math.round(count) || Math.round(ms))) continue;
      tones.push([pc, Math.min(MAX_ATTACKS, Math.round(count)), Math.min(MAX_DURATION_MS, Math.round(ms))]);
    }
    positions.push({ index, rootPc, symbol: symbol.trim().slice(0, 80), tones });
  }
  return positions.some((position) => position.tones.length) ? { positions } : undefined;
}

type Bucket = Omit<HarmonicPosition, 'tones'> & { tones: Map<number, { attacks: number; ms: number }> };
interface Change { at: number; position: Omit<HarmonicPosition, 'tones'> }

// A pitch stream pauses during silence. Never extend a detected note to the
// next chord or the end of the take when the input has stopped.
const FRAME_GAP_MS = 100;
const RETRIGGER_MS = 70;

function symbolRoot(symbol: string): number | undefined {
  const pc = ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 } as Record<string, number>)[symbol[0] ?? ''];
  if (pc === undefined) return;
  const offset = /[♯#]/.test(symbol[1] ?? '') ? 1 : /[♭b]/.test(symbol[1] ?? '') ? -1 : 0;
  return (pc + offset + 12) % 12;
}

/**
 * The transport schedules chord boundaries ahead of time. Consume them in
 * the compensated input clock, splitting sounding duration at each boundary.
 * No audio, sample history or inferred fret locations are stored.
 */
export class HarmonicAnalysis {
  private positions = new Map<string, Bucket>();
  private pending: Change[] = [];
  private active?: Bucket;
  private midi?: number;
  private lastSample = -Infinity;
  private consumedUntil = -Infinity;
  private lastAttack = -Infinity;
  private onset = -Infinity;

  chord(index: number, symbol: string, at: number, rootPc = symbolRoot(symbol)) {
    if (!validIndex(index) || !symbol.trim() || !Number.isFinite(at) || !validPc(rootPc)) return;
    // A delayed transport notification must not lose the rest of the chord.
    at = Math.max(at, this.pending.at(-1)?.at ?? this.lastSample);
    // Bound the lookahead queue during long rests or a disconnected input.
    if (this.pending.length >= 128) this.advance(this.pending[0]!.at);
    this.pending.push({ at, position: { index, symbol: symbol.slice(0, 80), rootPc } });
  }

  pick(at: number) {
    if (Number.isFinite(at)) this.onset = at;
  }

  private add(midi: number, attacks: number, ms: number) {
    if (!this.active || (!attacks && ms <= 0)) return;
    const pc = midi % 12;
    const tone = this.active.tones.get(pc) ?? { attacks: 0, ms: 0 };
    tone.attacks += attacks;
    tone.ms += ms;
    this.active.tones.set(pc, tone);
  }

  private advance(until: number) {
    let from = this.consumedUntil;
    const sustain = (to: number) => {
      if (this.midi !== undefined) this.add(this.midi, 0, Math.min(to, this.lastSample + FRAME_GAP_MS) - from);
      from = to;
    };
    while (this.pending.length && this.pending[0]!.at <= until) {
      const { at, position } = this.pending.shift()!;
      sustain(at);
      const key = `${position.index}:${position.rootPc}:${position.symbol}`;
      let bucket = this.positions.get(key);
      if (!bucket && this.positions.size < MAX_POSITIONS) {
        bucket = { ...position, tones: new Map() };
        this.positions.set(key, bucket);
      }
      this.active = bucket;
    }
    sustain(until);
    this.consumedUntil = until;
  }

  sample(midi: number, at: number) {
    if (!Number.isInteger(midi) || midi < 0 || midi > 127 || !Number.isFinite(at) || at < this.consumedUntil) return;
    this.advance(at);
    if (!this.active) return; // count-in
    const repicked = this.onset > this.lastAttack && at >= this.onset
      && at - this.onset <= FRAME_GAP_MS && at - this.lastAttack >= RETRIGGER_MS;
    if (midi !== this.midi || at - this.lastSample > FRAME_GAP_MS || repicked) {
      this.add(midi, 1, 0);
      this.lastAttack = at;
      this.onset = -Infinity;
    }
    this.midi = midi;
    this.lastSample = at;
  }

  stop(at: number) {
    if (Number.isFinite(at) && at >= this.lastSample) this.advance(at);
    this.pending = [];
    this.active = undefined;
    this.midi = undefined;
    this.lastSample = this.lastAttack = this.onset = this.consumedUntil = -Infinity;
  }

  read(): HarmonicSummary | undefined {
    const positions = Array.from(this.positions.values(), ({ index, symbol, rootPc, tones }) => ({
      index, symbol, rootPc,
      tones: Array.from(tones, ([pc, tone]): HarmonicTone => [pc, tone.attacks, Math.round(tone.ms)]),
    }));
    return positions.some((position) => position.tones.length) ? { positions } : undefined;
  }
}
