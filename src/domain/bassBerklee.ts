import { BASS_NECK_FRETS, suggestCellFingering } from './bass3nps';
import { resolveBassDrillTuning, type BassDrillTarget } from './bassCatalog';
import { NOTES, getIntervalName, getScaleNotes } from './music';
import {
  DEFAULT_BASS_TUNING_CONFIG,
  getTuningPitchClasses,
  type GuitarTuningConfig,
} from './tuning';
import type { ScaleType } from './types';

export { BASS_NECK_FRETS, suggestCellFingering };

/** Width of one Berklee hand-position window, in frets. */
export const BERKLEE_POSITION_WIDTH = 4;

/** One note inside a Berklee position window. */
export interface BassPositionNote {
  readonly stringIndex: number;
  readonly fret: number;
  readonly midi: number;
  /** Scale degree index (0 = root) of this note. */
  readonly degree: number;
  /** Suggested left-hand finger (1–4). */
  readonly finger: number;
}

/** One Berklee hand position: a contiguous 4-fret window across all strings. */
export interface BassBerkleePosition {
  /** 1-based position number (lowest window on the neck first). */
  readonly index: number;
  /** Anchor fret (lowest fret) of the 4-fret window. */
  readonly anchorFret: number;
  /** End fret (inclusive) of the 4-fret window. */
  readonly endFret: number;
  /** Notes in playing order: lowest string first, ascending within each string. */
  readonly notes: readonly BassPositionNote[];
}

export interface BassBerkleePattern {
  readonly system: 'berklee';
  readonly keyIndex: number;
  readonly scaleType: ScaleType;
  readonly positions: readonly BassBerkleePosition[];
}

/** Suggested left-hand fingering for the notes of one string inside a position window. */
export function suggestPositionFingering(frets: readonly number[]): readonly number[] {
  if (frets.length === 1) return [1];
  if (frets.length === 2) {
    const span = frets[1]! - frets[0]!;
    if (span <= 1) return [1, 2];
    if (span === 2) return [1, 3];
    return [1, 4];
  }
  if (frets.length === 3) return suggestCellFingering(frets as [number, number, number]);
  return frets.map((_, i) => Math.min(4, i + 1));
}

/**
 * Generates the Berklee position system for a key, scale, and bass tuning.
 *
 * Positions are contiguous `BERKLEE_POSITION_WIDTH`-fret hand windows tiling
 * the neck upward from the anchor (the first scale note on the lowest string at
 * fret ≥ 2 — no open strings, per the Berklee closed-position rule) until a window
 * would run off `BASS_NECK_FRETS`.
 */
export function generateBassBerkleePositions(
  keyIndex: number,
  scaleType: ScaleType,
  rawTuning: GuitarTuningConfig = DEFAULT_BASS_TUNING_CONFIG,
): BassBerkleePattern {
  const tuning = resolveBassDrillTuning(rawTuning);
  const degrees = getScaleNotes(keyIndex, scaleType);
  const degreeOf = new Map(degrees.map((pc, i) => [pc, i]));
  const openPcs = getTuningPitchClasses(tuning);
  const lowest = tuning.stringCount - 1;

  let anchorFret = -1;
  for (let f = 2; f <= BASS_NECK_FRETS; f++) {
    if (degreeOf.has(((openPcs[lowest] ?? 0) + f) % 12)) {
      anchorFret = f;
      break;
    }
  }

  const positions: BassBerkleePosition[] = [];
  for (
    let start = anchorFret;
    start >= 0 && start + BERKLEE_POSITION_WIDTH - 1 <= BASS_NECK_FRETS;
    start += BERKLEE_POSITION_WIDTH
  ) {
    const notes: BassPositionNote[] = [];
    // Playing order: lowest string → highest string, ascending within each string.
    for (let s = lowest; s >= 0; s--) {
      const windowFrets: number[] = [];
      for (let f = start; f < start + BERKLEE_POSITION_WIDTH && f <= BASS_NECK_FRETS; f++) {
        if (degreeOf.has(((openPcs[s] ?? 0) + f) % 12)) windowFrets.push(f);
      }
      const fingers = suggestPositionFingering(windowFrets);
      windowFrets.forEach((fret, i) => {
        notes.push({
          stringIndex: s,
          fret,
          midi: (tuning.midiNotes[s] ?? 28) + fret,
          degree: degreeOf.get(((openPcs[s] ?? 0) + fret) % 12) ?? 0,
          finger: fingers[i] ?? 1,
        });
      });
    }
    positions.push({
      index: positions.length + 1,
      anchorFret: start,
      endFret: start + BERKLEE_POSITION_WIDTH - 1,
      notes,
    });
  }

  return { system: 'berklee', keyIndex, scaleType, positions };
}

/**
 * Converts a Berklee pattern (either all positions or one selected 1-based position)
 * into ordered `BassDrillTarget[]` with finger and position metadata.
 */
export function buildBerkleeDrillTargets(
  pattern: BassBerkleePattern,
  rootIndex: number,
  selectedPositionIndex: number | null = null,
): BassDrillTarget[] {
  const targets: BassDrillTarget[] = [];
  const rootPc = ((rootIndex % 12) + 12) % 12;
  const scopedPositions =
    selectedPositionIndex !== null
      ? pattern.positions.filter((pos) => pos.index === selectedPositionIndex)
      : pattern.positions;
  const activePositions = scopedPositions.length > 0 ? scopedPositions : pattern.positions;
  let index = 0;
  for (const position of activePositions) {
    for (const note of position.notes) {
      const pc = ((note.midi % 12) + 12) % 12;
      const isRoot = pc === rootPc;
      const semitones = (pc - rootPc + 12) % 12;
      const isGuideTone =
        isRoot || semitones === 3 || semitones === 4 || semitones === 7 || semitones === 10 || semitones === 11;
      targets.push({
        index: index++,
        stringIndex: note.stringIndex,
        fret: note.fret,
        midiNote: note.midi,
        noteName: NOTES[pc] ?? 'E',
        intervalLabel: getIntervalName(pc, rootPc),
        isRoot,
        isGuideTone,
        finger: note.finger,
        positionIndex: position.index,
      });
    }
  }
  return targets;
}

export interface BassBerkleeDrill {
  readonly pattern: BassBerkleePattern;
  readonly targets: readonly BassDrillTarget[];
}

/** Convenience wrapper: position generation + optional single-position filtering for the drill panel. */
export function generateBerkleeDrill(
  keyIndex: number,
  scaleType: ScaleType,
  tuning: GuitarTuningConfig = DEFAULT_BASS_TUNING_CONFIG,
  selectedPositionIndex: number | null = null,
): BassBerkleeDrill {
  const pattern = generateBassBerkleePositions(keyIndex, scaleType, tuning);
  return {
    pattern,
    targets: buildBerkleeDrillTargets(pattern, keyIndex, selectedPositionIndex),
  };
}
