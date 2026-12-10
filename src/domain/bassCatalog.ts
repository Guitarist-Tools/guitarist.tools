import { NOTES } from './music';
import { createWidgetBlock } from './routineWidgets';
import {
  DEFAULT_BASS_TUNING_CONFIG,
  inferTuningInstrument,
  type GuitarTuningConfig,
} from './tuning';
import type { Workout } from './types';

export type BassPatternId =
  | 'root-fifth-octave'
  | 'minor-pentatonic-box'
  | 'major-scale-box'
  | 'dorian-groove'
  | 'mixolydian-groove'
  | 'blues-walk';

export type BassArpeggioId =
  | 'maj7-arpeggio'
  | 'min7-arpeggio'
  | 'dom7-arpeggio'
  | 'm7b5-arpeggio'
  | 'ii-v-i-guide-tones'
  | 'blues-walking-12bar';

export interface BassPatternSpec {
  readonly id: BassPatternId;
  readonly name: string;
  readonly summary: string;
  /** Semitone intervals relative to root (0..12+). */
  readonly intervals: readonly number[];
  readonly intervalLabels: readonly string[];
  /** Indices into `intervals` that represent harmonic guide tones (3rds/7ths/5ths). */
  readonly guideToneIndices: readonly number[];
  readonly defaultBpm: number;
}

export interface BassArpeggioSpec {
  readonly id: BassArpeggioId;
  readonly name: string;
  readonly summary: string;
  /** Ordered semitone steps from root representing the arpeggio or walking line. */
  readonly intervals: readonly number[];
  readonly intervalLabels: readonly string[];
  readonly guideToneIndices: readonly number[];
  readonly defaultBpm: number;
}

export interface BassDrillTarget {
  readonly index: number;
  readonly stringIndex: number;
  readonly fret: number;
  readonly midiNote: number;
  readonly noteName: string;
  readonly intervalLabel: string;
  readonly isRoot: boolean;
  readonly isGuideTone: boolean;
  /** Optional suggested left-hand finger (1–4) for 3NPS and Berklee drills. */
  readonly finger?: number;
  /** Optional 1-based position index (Berklee 4-fret hand positions). */
  readonly positionIndex?: number;
  /** Optional run direction marker for horizontal single-string drills. */
  readonly direction?: 'up' | 'down';
}

export const BASS_PATTERNS: readonly BassPatternSpec[] = [
  {
    id: 'root-fifth-octave',
    name: 'Root–Fifth–Octave Pocket',
    summary: 'Essential rock, funk, and country bass anchor box (1–5–8–5).',
    intervals: [0, 7, 12, 7],
    intervalLabels: ['R', '5', '8', '5'],
    guideToneIndices: [1, 2],
    defaultBpm: 96,
  },
  {
    id: 'minor-pentatonic-box',
    name: 'Minor Pentatonic Box',
    summary: 'Five-note minor groove box across adjacent strings (1–b3–4–5–b7–8).',
    intervals: [0, 3, 5, 7, 10, 12],
    intervalLabels: ['R', 'b3', '4', '5', 'b7', '8'],
    guideToneIndices: [1, 4],
    defaultBpm: 92,
  },
  {
    id: 'major-scale-box',
    name: 'Major Scale Position',
    summary: 'One-octave diatonic bass position with clean 1-finger-per-fret economy.',
    intervals: [0, 2, 4, 5, 7, 9, 11, 12],
    intervalLabels: ['R', '2', '3', '4', '5', '6', '7', '8'],
    guideToneIndices: [2, 6],
    defaultBpm: 88,
  },
  {
    id: 'dorian-groove',
    name: 'Dorian Funk Cell',
    summary: 'Minor-funk pocket emphasizing the natural 6th and b7th.',
    intervals: [0, 3, 5, 7, 9, 10, 12],
    intervalLabels: ['R', 'b3', '4', '5', '6', 'b7', '8'],
    guideToneIndices: [1, 4, 5],
    defaultBpm: 98,
  },
  {
    id: 'mixolydian-groove',
    name: 'Mixolydian Dominant Cell',
    summary: 'Blues-rock and soul dominant cell linking major 3rd to flat 7th.',
    intervals: [0, 2, 4, 5, 7, 9, 10, 12],
    intervalLabels: ['R', '2', '3', '4', '5', '6', 'b7', '8'],
    guideToneIndices: [2, 6],
    defaultBpm: 96,
  },
  {
    id: 'blues-walk',
    name: 'Blues Boogie Walk',
    summary: 'Classic 1–3–5–6–b7–6–5–3 walking bass turnaround.',
    intervals: [0, 4, 7, 9, 10, 9, 7, 4],
    intervalLabels: ['R', '3', '5', '6', 'b7', '6', '5', '3'],
    guideToneIndices: [1, 4],
    defaultBpm: 104,
  },
];

export const BASS_ARPEGGIOS: readonly BassArpeggioSpec[] = [
  {
    id: 'maj7-arpeggio',
    name: 'Major 7 Arpeggio',
    summary: 'Clean 1–3–5–7–8 chord-tone outline for jazz, pop, and R&B.',
    intervals: [0, 4, 7, 11, 12, 11, 7, 4],
    intervalLabels: ['R', '3', '5', '7', '8', '7', '5', '3'],
    guideToneIndices: [1, 3, 5, 7],
    defaultBpm: 84,
  },
  {
    id: 'min7-arpeggio',
    name: 'Minor 7 Arpeggio',
    summary: 'Warm 1–b3–5–b7–8 arpeggio essential for soul, funk, and jazz.',
    intervals: [0, 3, 7, 10, 12, 10, 7, 3],
    intervalLabels: ['R', 'b3', '5', 'b7', '8', 'b7', '5', 'b3'],
    guideToneIndices: [1, 3, 5, 7],
    defaultBpm: 86,
  },
  {
    id: 'dom7-arpeggio',
    name: 'Dominant 7 Arpeggio',
    summary: 'Driving 1–3–5–b7 tension-and-release bass arpeggio.',
    intervals: [0, 4, 7, 10, 12, 10, 7, 4],
    intervalLabels: ['R', '3', '5', 'b7', '8', 'b7', '5', '3'],
    guideToneIndices: [1, 3, 5, 7],
    defaultBpm: 88,
  },
  {
    id: 'm7b5-arpeggio',
    name: 'Half-Diminished (m7b5)',
    summary: 'Minor ii–V anchor (1–b3–b5–b7–8) for minor jazz progressions.',
    intervals: [0, 3, 6, 10, 12, 10, 6, 3],
    intervalLabels: ['R', 'b3', 'b5', 'b7', '8', 'b7', 'b5', 'b3'],
    guideToneIndices: [1, 2, 3, 5, 6, 7],
    defaultBpm: 80,
  },
  {
    id: 'ii-v-i-guide-tones',
    name: 'ii–V–I Walking Guide Tones',
    summary: '4-beat walking connection across ii7 → V7 → Imaj7.',
    intervals: [2, 5, 9, 8, 7, 11, 14, 13, 12, 16, 19, 12],
    intervalLabels: ['ii', 'b3', '5', 'chr', 'V', '3', '5', 'chr', 'I', '3', '5', 'I'],
    guideToneIndices: [1, 5, 9],
    defaultBpm: 92,
  },
  {
    id: 'blues-walking-12bar',
    name: 'I7–IV7–V7 Walking Line',
    summary: 'Compact walking bass line connecting I7, IV7, and V7 roots & 3rds.',
    intervals: [0, 4, 7, 6, 5, 9, 12, 8, 7, 11, 14, 10],
    intervalLabels: ['I', '3', '5', 'chr', 'IV', '3', '5', 'chr', 'V', '3', '5', 'b7'],
    guideToneIndices: [1, 5, 9, 11],
    defaultBpm: 96,
  },
];

/** Normalizes any tuning to a bass tuning (preserving user's 4/5/6-string bass tuning when active). */
export function resolveBassDrillTuning(tuning: GuitarTuningConfig): GuitarTuningConfig {
  return inferTuningInstrument(tuning) === 'bass' ? tuning : DEFAULT_BASS_TUNING_CONFIG;
}

/**
 * Finds the most ergonomic fretboard position for a target MIDI pitch near `anchorFret`
 * across any 4-, 5-, or 6-string bass tuning.
 */
function findErgonomicBassPosition(
  midiNote: number,
  tuning: GuitarTuningConfig,
  anchorFret: number,
  maxFret = 20,
): { stringIndex: number; fret: number; midiNote: number } {
  const candidates = [midiNote, midiNote - 12, midiNote + 12];
  for (const candidateMidi of candidates) {
    let bestString = -1;
    let bestFret = 0;
    let bestCost = Infinity;

    for (let s = 0; s < tuning.stringCount; s++) {
      const openMidi = tuning.midiNotes[s] ?? 28;
      const fret = candidateMidi - openMidi;
      if (fret < 0 || fret > maxFret) continue;
      const dist = fret === 0 && anchorFret <= 4 ? 0.5 : Math.abs(fret - anchorFret);
      const highPenalty = fret > 12 ? (fret - 12) * 0.4 : 0;
      const cost = dist + highPenalty;
      if (cost < bestCost) {
        bestCost = cost;
        bestString = s;
        bestFret = fret;
      }
    }

    if (bestString !== -1) {
      return { stringIndex: bestString, fret: bestFret, midiNote: candidateMidi };
    }
  }

  const fallbackString = tuning.stringCount - 1;
  const openMidi = tuning.midiNotes[fallbackString] ?? 28;
  const clampedFret = Math.max(0, Math.min(maxFret, midiNote - openMidi));
  return { stringIndex: fallbackString, fret: clampedFret, midiNote: openMidi + clampedFret };
}

/**
 * Computes the anchor root MIDI note on the lowest comfortable bass string so every pattern
 * and arpeggio stays squarely inside the bass register (frets 0..9 on the anchor string).
 */
function resolveAnchorRootMidi(rootPc: number, tuning: GuitarTuningConfig): number {
  const safePc = ((rootPc % 12) + 12) % 12;
  // Prefer E1 string (or lowest string on 4-string; E1 string index stringCount-2 on 5/6-string when low B would push high)
  const lowestMidi = tuning.midiNotes[tuning.stringCount - 1] ?? 28;
  const baseMidi = Math.max(23, lowestMidi);
  const offset = (safePc - (baseMidi % 12) + 12) % 12;
  return baseMidi + offset;
}

/** Builds ordered bass fretboard targets for a pattern or arpeggio spec on any 4/5/6-string bass. */
export function buildBassDrillTargets(
  spec: Pick<BassPatternSpec, 'intervals' | 'intervalLabels' | 'guideToneIndices'>,
  rootPc: number,
  rawTuning: GuitarTuningConfig,
): BassDrillTarget[] {
  const tuning = resolveBassDrillTuning(rawTuning);
  const rootMidi = resolveAnchorRootMidi(rootPc, tuning);
  const firstPos = findErgonomicBassPosition(rootMidi, tuning, 3);
  const anchorFret = Math.max(2, Math.min(9, firstPos.fret + 1));
  const guideSet = new Set(spec.guideToneIndices);

  return spec.intervals.map((semitones, index) => {
    const pos = findErgonomicBassPosition(rootMidi + semitones, tuning, anchorFret);
    const pc = ((pos.midiNote % 12) + 12) % 12;
    return {
      index,
      stringIndex: pos.stringIndex,
      fret: pos.fret,
      midiNote: pos.midiNote,
      noteName: NOTES[pc] ?? 'E',
      intervalLabel: spec.intervalLabels[index] ?? 'R',
      isRoot: semitones % 12 === 0,
      isGuideTone: guideSet.has(index),
    };
  });
}

/** Creates a ready-to-play starter Bass routine lazily when requested in Bass mode. */
export function createStarterBassRoutine(): Workout {
  const now = new Date().toISOString();
  const suffix = Date.now().toString(36);
  return {
    id: `bass-starter-${suffix}`,
    name: 'Bass Pocket & Fretboard Fundamentals',
    description: 'Tight pocket timing, 4/5-string neck patterns, and fingerstyle legato endurance.',
    source: 'custom',
    instrument: 'bass',
    isPinned: true,
    updatedAt: now,
    blocks: [
      createWidgetBlock(
        { type: 'gallop', patternId: 'sixteenths', bpm: 96 },
        { title: 'Pocket Timing & Groove Sync', durationMin: 8 },
      ),
      createWidgetBlock(
        { type: 'legato', drillId: 'hammer-climb', baseFret: 5, stringIndex: 1 },
        { title: 'Bass Left-Hand Legato Endurance', durationMin: 6 },
      ),
      createWidgetBlock(
        { type: 'scale-heatmap', keyIndex: 4, scaleType: 'minor-pentatonic' },
        { title: 'Full-Neck Bass Scale Heatmap', durationMin: 8 },
      ),
    ],
  };
}
