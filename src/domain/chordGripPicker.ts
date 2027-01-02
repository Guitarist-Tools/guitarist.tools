import {
  chordShapeError, formatFretTab, isChordShapeValid, type ChordShape, type ChordShapeError, type ChordSpec,
} from './chordCatalog';
import type { SequenceChord } from './chordSequence';
import { shapeOffsets } from './chordTranspose';
import { findChordVoicings } from './chordVoicings';
import type { HandSpanCalibration } from './handSpan';
import type { FretCountOption } from './modes/types';
import type { GuitarTuningConfig } from './tuning';

export interface GripFilters {
  range?: readonly [number, number];
  /** Allowed strings, numbered from 1 (high) to the lowest string. */
  strings?: readonly number[];
  voices?: number;
  query?: string;
}

/** Include authored grips (e.g. doubled tones) even when the generator doesn't suggest them. */
export function gripCatalog(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  fretCount: FretCountOption,
  extras: readonly ChordShape[] = [],
  handSpan?: HandSpanCalibration,
): ChordShape[] {
  const generated = findChordVoicings(spec, tuning, Infinity, fretCount, undefined, undefined, undefined, handSpan);
  if (!extras.length) return generated;
  const pinned = new Map<string, ChordShape>();
  for (const shape of extras) {
    if (isChordShapeValid(spec, tuning, shape, fretCount, handSpan)) pinned.set(shape.frets.join(','), shape);
  }
  return [...pinned.values(), ...generated.filter(shape => !pinned.has(shape.frets.join(',')))];
}

function normalizeGrip(text: string) {
  return text.trim().replace(/[X×]/g, 'x');
}

/** Search whole fret numbers, mute patterns, or a run of sounding frets in low-to-high order. */
export function filterGrips(shapes: readonly ChordShape[], filters: GripFilters): ChordShape[] {
  const { range, strings, voices } = filters;
  const query = normalizeGrip(filters.query ?? '').replace(/[\s,]+/g, ' ');
  const compact = !query.includes(' ') && (query.includes('x') || query.length > 2);
  return shapes.filter(({ frets }) => {
    let count = 0;
    for (let i = 0; i < frets.length; i++) {
      const f = frets[i]!;
      if (f === null) continue;
      if (range && (f < range[0] || f > range[1])) return false;
      if (strings && !strings.includes(i + 1)) return false;
      count++;
    }
    if (voices && count !== voices) return false;
    if (!query) return true;
    if (compact) return formatFretTab(frets).replaceAll(' ', '').includes(query);
    const tab = formatFretTab(query.includes('x') ? frets : frets.filter(f => f !== null));
    return (' ' + tab + ' ').includes(' ' + query + ' ');
  });
}

/** Slide every sounding string together. Keep a movable fingering off the nut. */
export function copyGrip(
  source: Pick<SequenceChord, 'spec' | 'frets'>,
  target: ChordSpec,
  tuning: GuitarTuningConfig,
  fretCount: FretCountOption,
  handSpan?: HandSpanCalibration,
): ChordShape | null {
  const { frets } = source;
  if (!frets || !isChordShapeValid(source.spec, tuning, { frets }, 24, handSpan)) return null;
  const offsets = shapeOffsets(target.rootPc - source.spec.rootPc, fretCount).sort((a, b) => Math.abs(a) - Math.abs(b));
  for (const offset of offsets) {
    const shape = { frets: frets.map(f => f === null ? null : f + offset) };
    if (!frets.includes(0) && shape.frets.includes(0)) continue;
    if (isChordShapeValid(target, tuning, shape, fretCount, handSpan)) return shape;
  }
  return null;
}

export type GripResult = { shape: ChordShape; error?: never } | { error: ChordShapeError; shape?: never };

/** Low to high like formatFretTab. Multi-digit frets need separators to avoid guessing string boundaries. */
export function parseGrip(
  text: string,
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  fretCount: FretCountOption,
  handSpan?: HandSpanCalibration,
): GripResult {
  const input = normalizeGrip(text).replace(/\s+/g, ' ');
  const tokens = /^[\dx]+$/.test(input) ? [...input] : input.replace(/ ?, ?/g, ',').split(/[, ]/);
  if (tokens.length !== tuning.stringCount || !tokens.every(t => /^(x|\d+)$/.test(t))) return { error: 'format' };
  const shape = { frets: tokens.reverse().map(t => t === 'x' ? null : Number(t)) };
  const error = chordShapeError(spec, tuning, shape, fretCount, handSpan);
  return error ? { error } : { shape };
}
