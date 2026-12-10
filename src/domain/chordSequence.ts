import { CHORD_QUALITIES, type ChordShape, type ChordSpec } from './chordVoicings';
import { SCALE_FAMILIES, type HarmonicSelection } from './scaleCatalog';
import {
  MAX_OPEN_STRING_MIDI,
  MIN_OPEN_STRING_MIDI,
  normalizeGuitarTuning,
  type GuitarTuningConfig,
} from './tuning';

export type ChordScaleSelection = Extract<HarmonicSelection, { kind: 'family-mode' }>;

export interface SequenceChord {
  readonly id: string;
  readonly spec: ChordSpec;
  /** One fret per string, high to low. Null inside the array mutes that string. */
  readonly frets: ChordShape['frets'] | null;
  /** Exact four-note source of an added-extension shape, in the same tuning. */
  readonly sourceFrets?: ChordShape['frets'];
  readonly overlay: ChordScaleSelection | null;
}

export interface ChordSequence {
  readonly id: string;
  readonly name: string;
  readonly key: { readonly rootPc: number; readonly mode: 'major' | 'minor' } | null;
  readonly tuning: GuitarTuningConfig;
  readonly chords: readonly SequenceChord[];
}

/** Select a mode by its sounding root and derive its parent scale. */
export function scaleForMode(
  rootPc: number,
  family: ChordScaleSelection['family'],
  modeDegree: ChordScaleSelection['modeDegree'],
): ChordScaleSelection {
  const offset = SCALE_FAMILIES[family].intervals[modeDegree - 1]!;
  return { kind: 'family-mode', family, modeDegree, parentRootPc: (rootPc - offset + 12) % 12 };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isIntegerIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isChordLayer(value: unknown): value is Record<string, unknown> & Pick<ChordSpec, 'rootPc' | 'quality'> {
  return isObject(value) && isIntegerIn(value.rootPc, 0, 11)
    && CHORD_QUALITIES.some(({ id }) => id === value.quality);
}

function isChordSpec(value: unknown): value is ChordSpec {
  if (!isChordLayer(value)) return false;
  if (value.lower !== undefined && !isChordLayer(value.lower)) return false;
  const bassQuality = value.lower?.quality ?? value.quality;
  const members = CHORD_QUALITIES.find(({ id }) => id === bassQuality)!.intervals;
  return isIntegerIn(value.inversion, 0, members.length - 1)
    && (value.spacing === 'any' || value.spacing === 'close' || value.spacing === 'spread')
    && (value.bassPc === undefined || isIntegerIn(value.bassPc, 0, 11));
}

function isOverlay(value: unknown): value is ChordScaleSelection {
  return isObject(value) && value.kind === 'family-mode'
    && typeof value.family === 'string' && Object.hasOwn(SCALE_FAMILIES, value.family)
    && isIntegerIn(value.parentRootPc, 0, 11) && isIntegerIn(value.modeDegree, 1, 7);
}

function parseChord(value: unknown, stringCount: number): SequenceChord | null {
  if (!isObject(value) || typeof value.id !== 'string' || !value.id || !isChordSpec(value.spec)) {
    return null;
  }
  const frets = value.frets;
  const usable = Array.isArray(frets)
    && frets.length === stringCount
    && frets.some((fret) => fret !== null)
    && frets.every((fret) => fret === null || isIntegerIn(fret, 0, 24));
  const source = value.sourceFrets;
  const hasSource = usable && Array.isArray(source) && source.length === stringCount
    && source.filter((fret) => fret !== null).length === 4
    && source.every((fret, i) => fret === null || fret === frets[i])
    && frets.some((fret, i) => fret !== null && source[i] === null);
  return {
    id: value.id,
    spec: value.spec,
    frets: usable ? frets : null,
    ...(hasSource ? { sourceFrets: source } : {}),
    overlay: isOverlay(value.overlay) ? value.overlay : null,
  };
}

function parseKey(value: unknown): ChordSequence['key'] {
  if (!isObject(value) || !isIntegerIn(value.rootPc, 0, 11)
    || (value.mode !== 'major' && value.mode !== 'minor')) return null;
  return { rootPc: value.rootPc, mode: value.mode };
}

function parseSequence(value: unknown): ChordSequence | null {
  if (
    !isObject(value) || typeof value.id !== 'string' || !value.id
    || typeof value.name !== 'string' || !Array.isArray(value.chords)
  ) return null;
  // A saved string/fret assignment only has meaning in its original tuning.
  const tuning = value.tuning;
  if (
    !isObject(tuning) || !isIntegerIn(tuning.stringCount, 4, 8)
    || !Array.isArray(tuning.midiNotes) || tuning.midiNotes.length !== tuning.stringCount
    || !tuning.midiNotes.every((midi) => isIntegerIn(midi, MIN_OPEN_STRING_MIDI, MAX_OPEN_STRING_MIDI))
  ) return null;

  const chords = new Map<string, SequenceChord>();
  for (const candidate of value.chords) {
    const chord = parseChord(candidate, tuning.stringCount);
    if (chord && !chords.has(chord.id)) chords.set(chord.id, chord);
  }
  return {
    id: value.id,
    name: value.name,
    key: parseKey(value.key),
    tuning: normalizeGuitarTuning(tuning),
    chords: [...chords.values()],
  };
}

export function normalizeChordSequences(raw: unknown): ChordSequence[] {
  const sequences = new Map<string, ChordSequence>();
  if (Array.isArray(raw)) {
    for (const candidate of raw) {
      const sequence = parseSequence(candidate);
      if (sequence && !sequences.has(sequence.id)) sequences.set(sequence.id, sequence);
    }
  }
  return [...sequences.values()];
}
