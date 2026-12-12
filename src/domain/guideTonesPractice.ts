import type { FretNoteGetter } from './caged';
import { formatChordNote, formatChordSymbol } from './chordCatalog';
import type { ChordSequence } from './chordSequence';
import { transposeChordSpec } from './chordTranspose';
import type { AccidentalStyle } from './exercisePrefs';
import { guideChord, guideInterval, type GuideChord, type GuideTonesSettings } from './guideTones';
import { buildTopMissedTargets, type PracticeActivityMetrics } from './practiceActivity';

export function guideSequence(sequence: ChordSequence): GuideTonesSettings {
  return {
    sequenceId: sequence.id,
    name: sequence.name,
    chords: sequence.chords.map(({ spec }, i) => guideChord(spec, i % 2 === 0 ? 3 : 7)),
    transpose: 0,
  };
}

export function guideLine(chords: readonly GuideChord[], first: 3 | 7): GuideChord[] {
  const second = first === 3 ? 7 : 3;
  return chords.map(({ spec }, i) => guideChord(spec, i % 2 === 0 ? first : second));
}

export function guideTarget(chord: GuideChord, transpose: number, style: AccidentalStyle = 'auto') {
  const spec = transposeChordSpec(chord.spec, transpose);
  const symbol = formatChordSymbol(spec, style);
  const interval = chord.degree && guideInterval(spec, chord.degree);
  if (!interval) return { symbol, pc: null, note: '—', degree: '—' };
  const pc = (spec.rootPc + interval) % 12;
  const degree = ({ 3: '♭3', 4: '3', 9: '♭♭7', 10: '♭7', 11: '7' } as Record<number, string>)[interval]!;
  return { symbol, pc, note: formatChordNote(pc, style, spec), degree };
}

export type GuideTarget = ReturnType<typeof guideTarget>;

export function guideNoteGetter(target: GuideTarget): FretNoteGetter {
  return (_stringIndex, _fret, midi) => midi % 12 === target.pc ? {
    label: target.note, title: `${target.symbol} · ${target.degree} · ${target.note}`,
    variant: 'root', isPentatonic: false, isChordTone: true,
  } : null;
}

// Check a settled pitch around the downbeat. Ignore the rest of the bar, including approach notes.
const MAX_FRAME_GAP_MS = 85;
const SETTLE_MS = 30;
const EARLY_MS = 55;
const LATE_MS = 180;
export const GUIDE_CLOSE_MS = LATE_MS + MAX_FRAME_GAP_MS;

export class GuideToneSession {
  private pending: { target: GuideTarget; at: number; hit: boolean } | null = null;
  private lastPc: number | null = null;
  private lastMs = -Infinity;
  private sinceMs = -Infinity;
  private hits = 0;
  private misses = 0;
  private streak = 0;
  private bestStreak = 0;
  private missed = new Map<string, number>();
  private cycles = 0;
  private bpm?: number;
  private peakBpm = 0;

  observe(midi: number, ms: number) {
    if (!Number.isInteger(midi) || midi < 0 || midi > 127 || !Number.isFinite(ms)) return;
    const pc = midi % 12;
    if (this.lastPc !== pc || ms - this.lastMs > MAX_FRAME_GAP_MS || ms < this.lastMs) {
      this.sinceMs = ms;
    }
    this.lastPc = pc;
    this.lastMs = ms;
    if (this.pending && this.matches(this.pending.target, this.pending.at)) this.pending.hit = true;
  }

  private matches(target: GuideTarget, at: number): boolean {
    return this.lastPc === target.pc && this.lastMs - this.sinceMs >= SETTLE_MS
      && this.lastMs >= at - EARLY_MS && this.lastMs <= at + LATE_MS;
  }

  begin(target: GuideTarget, at: number) {
    this.pending = target.pc === null ? null : { target, at, hit: this.matches(target, at) };
  }

  close(): boolean | null {
    const current = this.pending;
    this.pending = null;
    if (!current) return null;
    if (current.hit) {
      this.hits++;
      this.bestStreak = Math.max(this.bestStreak, ++this.streak);
    } else {
      this.misses++;
      this.streak = 0;
      const label = `${current.target.symbol} · ${current.target.note}`;
      this.missed.set(label, (this.missed.get(label) ?? 0) + 1);
    }
    return current.hit;
  }

  pause() {
    this.pending = null;
    this.lastPc = null;
  }

  finishCycle() { this.cycles++; }

  noteTempo(bpm: number) {
    if (!Number.isFinite(bpm)) return;
    this.bpm = bpm;
    this.peakBpm = Math.max(this.peakBpm, bpm);
  }

  metrics(): PracticeActivityMetrics {
    const attempts = this.hits + this.misses;
    return {
      completedCycles: this.cycles,
      bpm: this.bpm,
      peakBpm: this.peakBpm || undefined,
      ...(attempts ? {
        attempts, hits: this.hits, misses: this.misses, bestStreak: this.bestStreak,
        accuracyPct: Math.round(100 * this.hits / attempts),
        missedTargets: buildTopMissedTargets(this.missed), usedGuitarInput: true,
      } : {}),
    };
  }
}
