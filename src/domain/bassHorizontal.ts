import { resolveBassDrillTuning, type BassDrillTarget } from './bassCatalog';
import { NOTES, getIntervalName, getScaleNotes } from './music';
import {
  DEFAULT_BASS_TUNING_CONFIG,
  getTuningPitchClasses,
  type GuitarTuningConfig,
} from './tuning';
import type { ScaleType } from './types';

/** Fret cap for horizontal single-string scale runs. */
export const HORIZONTAL_RUN_MAX_FRET = 15;

/** One note of a horizontal single-string scale run. */
export interface BassHorizontalRunNote {
  readonly fret: number;
  readonly midi: number;
  /** Scale degree index (0 = root) of this note. */
  readonly degree: number;
}

export interface BassHorizontalRun {
  readonly keyIndex: number;
  readonly scaleType: ScaleType;
  /** Tuning string index the run lives on (0 = highest string, matching `tuning.midiNotes`). */
  readonly stringIndex: number;
  /** Ascending run from the root position up to `HORIZONTAL_RUN_MAX_FRET`. */
  readonly ascending: readonly BassHorizontalRunNote[];
  /** Descending run: the ascending run reversed, apex note not repeated. */
  readonly descending: readonly BassHorizontalRunNote[];
}

/**
 * Generates a horizontal single-string run for a key, scale, and bass tuning.
 *
 * Starts at the lowest root position on the chosen string (default: lowest string)
 * and climbs scale degrees up to `HORIZONTAL_RUN_MAX_FRET`, then descends back to
 * the root without repeating the apex note.
 */
export function generateBassHorizontalRun(
  keyIndex: number,
  scaleType: ScaleType,
  rawTuning: GuitarTuningConfig = DEFAULT_BASS_TUNING_CONFIG,
  stringIndex?: number,
): BassHorizontalRun {
  const tuning = resolveBassDrillTuning(rawTuning);
  const degrees = getScaleNotes(keyIndex, scaleType);
  const degreeCount = degrees.length;
  const maxIdx = Math.max(0, tuning.stringCount - 1);
  const s =
    typeof stringIndex === 'number' && Number.isInteger(stringIndex)
      ? Math.max(0, Math.min(maxIdx, stringIndex))
      : maxIdx;
  const openPc = getTuningPitchClasses(tuning)[s] ?? 0;
  const openMidi = tuning.midiNotes[s] ?? 28;

  let rootFret = (degrees[0]! - openPc + 12) % 12;
  if (rootFret > HORIZONTAL_RUN_MAX_FRET) rootFret -= 12;

  const ascending: BassHorizontalRunNote[] = [
    { fret: rootFret, midi: openMidi + rootFret, degree: 0 },
  ];
  let degree = 0;
  let fret = rootFret;
  for (;;) {
    const nextDegree = (degree + 1) % degreeCount;
    const step = (degrees[nextDegree]! - degrees[degree]! + 12) % 12 || 12;
    const nextFret = fret + step;
    if (nextFret > HORIZONTAL_RUN_MAX_FRET) break;
    ascending.push({ fret: nextFret, midi: openMidi + nextFret, degree: nextDegree });
    degree = nextDegree;
    fret = nextFret;
  }
  const descending = [...ascending].reverse().slice(1);

  return { keyIndex, scaleType, stringIndex: s, ascending, descending };
}

/** Converts a horizontal run into ordered drill targets (ascending, then descending). */
export function buildHorizontalDrillTargets(
  run: BassHorizontalRun,
  rootIndex: number,
): BassDrillTarget[] {
  const targets: BassDrillTarget[] = [];
  const rootPc = ((rootIndex % 12) + 12) % 12;
  let index = 0;
  const pushNote = (note: BassHorizontalRunNote, direction: 'up' | 'down'): void => {
    const pc = ((note.midi % 12) + 12) % 12;
    const isRoot = pc === rootPc;
    const semitones = (pc - rootPc + 12) % 12;
    const isGuideTone =
      isRoot || semitones === 3 || semitones === 4 || semitones === 7 || semitones === 10 || semitones === 11;
    targets.push({
      index: index++,
      stringIndex: run.stringIndex,
      fret: note.fret,
      midiNote: note.midi,
      noteName: NOTES[pc] ?? 'E',
      intervalLabel: getIntervalName(pc, rootPc),
      isRoot,
      isGuideTone,
      direction,
    });
  };
  for (const note of run.ascending) pushNote(note, 'up');
  for (const note of run.descending) pushNote(note, 'down');
  return targets;
}

export interface BassHorizontalDrill {
  readonly run: BassHorizontalRun;
  readonly targets: readonly BassDrillTarget[];
}

/** Convenience wrapper: run generation + target conversion for the drill panel. */
export function generateHorizontalDrill(
  keyIndex: number,
  scaleType: ScaleType,
  tuning: GuitarTuningConfig = DEFAULT_BASS_TUNING_CONFIG,
  stringIndex?: number,
): BassHorizontalDrill {
  const run = generateBassHorizontalRun(keyIndex, scaleType, tuning, stringIndex);
  return { run, targets: buildHorizontalDrillTargets(run, keyIndex) };
}
