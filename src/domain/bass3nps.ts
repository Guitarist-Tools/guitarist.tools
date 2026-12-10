import { resolveBassDrillTuning, type BassDrillTarget } from './bassCatalog';
import { NOTES, getIntervalName, getScaleNotes } from './music';
import {
  DEFAULT_BASS_TUNING_CONFIG,
  getTuningPitchClasses,
  type GuitarTuningConfig,
} from './tuning';
import type { ScaleType } from './types';

/** Notes per cell in the 3-notes-per-string system. */
export const NPS_NOTES_PER_CELL = 3;

/** Bass necks commonly run to 24 frets (matching bass position tiling in FretboardExplorer). */
export const BASS_NECK_FRETS = 24;

/** One 3-note diagonal cell on a single string (3NPS system). */
export interface BassPatternCell {
  /** Tuning string index (0 = highest string, same order as `tuning.midiNotes`). */
  readonly stringIndex: number;
  /** Ascending frets of the three cell notes on this string. */
  readonly frets: readonly [number, number, number];
  /** MIDI notes of the three cell notes (ascending). */
  readonly midiNotes: readonly [number, number, number];
  /** Suggested left-hand fingers (1–4) for the three notes. */
  readonly fingering: readonly [number, number, number];
  /** Scale degree index (0 = root) of the cell's first note. */
  readonly startDegree: number;
}

export interface Bass3NpsPattern {
  readonly keyIndex: number;
  readonly scaleType: ScaleType;
  /** Cells in playing order: lowest string first, notes ascending within each cell. */
  readonly cells: readonly BassPatternCell[];
  /** All pattern notes in playing order (MIDI) — sequential practice & tests. */
  readonly sequence: readonly number[];
  /** MIDI notes of every cell, for set-based live matching. */
  readonly targetMidiNotes: ReadonlySet<number>;
  /** Root one octave above the current root on the lowest string — the octave-connection link note. */
  readonly octaveLinkMidi: number;
}

/**
 * Suggests left-hand fingers for a 3-note cell from its fret spans:
 * - Half-step first → finger 2 takes the adjacent note (`1-2-4` / `1-2-3`)
 * - Whole-step first with half-step second → `1-3-4`
 * - Whole-step + whole-step → `1-2-4`
 * - Wide minor-third first span (pentatonic) → `1-3-4`
 */
export function suggestCellFingering(
  frets: readonly [number, number, number],
): [number, number, number] {
  const span1 = frets[1] - frets[0];
  const span2 = frets[2] - frets[1];
  if (span1 === 1) return [1, 2, span2 >= 2 ? 4 : 3];
  if (span1 === 2) return span2 === 1 ? [1, 3, 4] : [1, 2, 4];
  return [1, 3, 4];
}

/**
 * Generates the diagonal 3-notes-per-string pattern for a key, scale, and bass tuning.
 *
 * Cell `s` (counting from the lowest string) starts at scale degree `3·s`, so
 * consecutive cells connect diagonally and wrap through the octaves. `octaveOffset`
 * shifts every note up by `12 · octaveOffset` frets for the octave-connection drill.
 */
export function generateBass3NpsPattern(
  keyIndex: number,
  scaleType: ScaleType,
  rawTuning: GuitarTuningConfig = DEFAULT_BASS_TUNING_CONFIG,
  octaveOffset = 0,
): Bass3NpsPattern {
  const tuning = resolveBassDrillTuning(rawTuning);
  const degrees = getScaleNotes(keyIndex, scaleType);
  const degreeCount = degrees.length;
  const openPcs = getTuningPitchClasses(tuning);
  const cells: BassPatternCell[] = [];
  const sequence: number[] = [];
  const safeOctave = Math.max(0, Math.floor(octaveOffset));
  const octaveShift = 12 * safeOctave;

  // Playing order: lowest string (highest index) → highest string (index 0).
  for (let s = tuning.stringCount - 1; s >= 0; s--) {
    const openPc = openPcs[s] ?? 0;
    const openMidi = tuning.midiNotes[s] ?? 28;
    const startDegree = (NPS_NOTES_PER_CELL * (tuning.stringCount - 1 - s)) % degreeCount;

    let fret = ((degrees[startDegree]! - openPc + 12) % 12) + octaveShift;
    const frets: number[] = [fret];
    const midiNotes: number[] = [openMidi + fret];

    for (let i = 1; i < NPS_NOTES_PER_CELL; i++) {
      const prevDegree = degrees[(startDegree + i - 1) % degreeCount]!;
      const degree = degrees[(startDegree + i) % degreeCount]!;
      const step = (degree - prevDegree + 12) % 12 || 12;
      fret += step;
      frets.push(fret);
      midiNotes.push(openMidi + fret);
    }

    const tupleFrets: [number, number, number] = [frets[0]!, frets[1]!, frets[2]!];
    const tupleMidi: [number, number, number] = [midiNotes[0]!, midiNotes[1]!, midiNotes[2]!];
    const cell: BassPatternCell = {
      stringIndex: s,
      frets: tupleFrets,
      midiNotes: tupleMidi,
      fingering: suggestCellFingering(tupleFrets),
      startDegree,
    };
    cells.push(cell);
    sequence.push(...cell.midiNotes);
  }

  const targetMidiNotes = new Set(sequence);
  const lowestString = tuning.stringCount - 1;
  const lowestOpenMidi = tuning.midiNotes[lowestString] ?? 28;
  const lowestRootFret = (degrees[0]! - (openPcs[lowestString] ?? 0) + 12) % 12;
  const octaveLinkMidi = lowestOpenMidi + lowestRootFret + 12 * (safeOctave + 1);

  return { keyIndex, scaleType, cells, sequence, targetMidiNotes, octaveLinkMidi };
}

/** Whether the 3NPS pattern can shift up one more octave and still fit on the neck. */
export function canShift3NpsUp(
  pattern: Bass3NpsPattern,
  neckFrets: number = BASS_NECK_FRETS,
): boolean {
  const maxFret = pattern.cells.reduce((max, cell) => Math.max(max, ...cell.frets), 0);
  return maxFret + 12 <= neckFrets;
}

/** Converts a generated 3NPS pattern into ordered `BassDrillTarget[]` with suggested fingering. */
export function build3NpsDrillTargets(
  pattern: Bass3NpsPattern,
  rootIndex: number,
): BassDrillTarget[] {
  const targets: BassDrillTarget[] = [];
  const rootPc = ((rootIndex % 12) + 12) % 12;
  let index = 0;
  for (const cell of pattern.cells) {
    for (let i = 0; i < cell.midiNotes.length; i++) {
      const midiNote = cell.midiNotes[i]!;
      const pc = ((midiNote % 12) + 12) % 12;
      const isRoot = pc === rootPc;
      const semitones = (pc - rootPc + 12) % 12;
      const isGuideTone =
        isRoot || semitones === 3 || semitones === 4 || semitones === 7 || semitones === 10 || semitones === 11;
      targets.push({
        index: index++,
        stringIndex: cell.stringIndex,
        fret: cell.frets[i]!,
        midiNote,
        noteName: NOTES[pc] ?? 'E',
        intervalLabel: getIntervalName(pc, rootPc),
        isRoot,
        isGuideTone,
        finger: cell.fingering[i] ?? 1,
      });
    }
  }
  return targets;
}

export interface Bass3NpsDrill {
  readonly pattern: Bass3NpsPattern;
  readonly targets: readonly BassDrillTarget[];
  /** MIDI note that shifts the pattern up one octave on completion. */
  readonly octaveLinkMidi: number;
  /** Whether shifting up one more octave still fits on the 24-fret bass neck. */
  readonly canShiftUp: boolean;
}

export function generate3NpsDrill(
  keyIndex: number,
  scaleType: ScaleType,
  tuning: GuitarTuningConfig = DEFAULT_BASS_TUNING_CONFIG,
  octaveOffset = 0,
): Bass3NpsDrill {
  const pattern = generateBass3NpsPattern(keyIndex, scaleType, tuning, octaveOffset);
  return {
    pattern,
    targets: build3NpsDrillTargets(pattern, keyIndex),
    octaveLinkMidi: pattern.octaveLinkMidi,
    canShiftUp: canShift3NpsUp(pattern),
  };
}
