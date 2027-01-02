import { CHORD_QUALITIES, type ChordShape, type ChordSpec } from './chordVoicings';
import { isChordShapeValid, validRootPolicy, type ChordLayer } from './chordCatalog';
import { HAND_SPAN_LOW_MAX, HAND_SPAN_MID_MAX, type HandSpanCalibration } from './handSpan';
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
  /** Cumulative net semitone transposition applied to this sequence (omitted when 0). */
  readonly transposition?: number;
  readonly updatedAt?: string;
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

function parseChordLayer(value: unknown): ChordLayer | null {
  if (!isObject(value) || !isIntegerIn(value.rootPc, 0, 11)) return null;
  const quality = CHORD_QUALITIES.find(({ id }) => id === value.quality);
  return quality ? { rootPc: value.rootPc, quality: quality.id } : null;
}

export function parseChordSpec(value: unknown): ChordSpec | null {
  const main = parseChordLayer(value);
  if (!main || !isObject(value)) return null;
  const lower = value.lower === undefined ? undefined : parseChordLayer(value.lower);
  if (value.lower !== undefined && !lower) return null;
  // Polychord lower layers and independent slash basses are mutually exclusive constructions.
  if (lower && value.bassPc !== undefined) return null;
  const bassQuality = lower?.quality ?? main.quality;
  const members = CHORD_QUALITIES.find(({ id }) => id === bassQuality)!.intervals;
  if (!isIntegerIn(value.inversion, 0, members.length - 1)) return null;
  if (value.spacing !== 'any' && value.spacing !== 'close' && value.spacing !== 'spread') return null;
  if (value.bassPc !== undefined && !isIntegerIn(value.bassPc, 0, 11)) return null;
  if (value.rootless !== undefined && typeof value.rootless !== 'boolean') return null;
  const spec: ChordSpec = {
    rootPc: main.rootPc,
    quality: main.quality,
    inversion: value.inversion,
    spacing: value.spacing,
    ...(value.rootless && { rootless: true }),
    ...(value.bassPc !== undefined ? { bassPc: value.bassPc } : {}),
    ...(lower ? { lower } : {}),
  };
  return validRootPolicy(spec) ? spec : null;
}

function parseOverlay(value: unknown): ChordScaleSelection | null {
  if (!isObject(value) || value.kind !== 'family-mode') return null;
  if (typeof value.family !== 'string' || !Object.hasOwn(SCALE_FAMILIES, value.family)) return null;
  if (!isIntegerIn(value.parentRootPc, 0, 11) || !isIntegerIn(value.modeDegree, 1, 7)) return null;
  return {
    kind: 'family-mode',
    family: value.family as ChordScaleSelection['family'],
    parentRootPc: value.parentRootPc,
    modeDegree: value.modeDegree as ChordScaleSelection['modeDegree'],
  };
}

const MAX_PERSISTED_HAND_SPAN: HandSpanCalibration = {
  lowMaxFret: HAND_SPAN_LOW_MAX,
  midMaxFret: HAND_SPAN_MID_MAX,
};

function parseChord(value: unknown, tuning: GuitarTuningConfig): SequenceChord | null {
  const { stringCount } = tuning;
  if (!isObject(value) || typeof value.id !== 'string' || !value.id) return null;
  const spec = parseChordSpec(value.spec);
  if (!spec) return null;
  const rawFrets = value.frets;
  const usable = Array.isArray(rawFrets)
    && rawFrets.length === stringCount
    && rawFrets.some((fret) => fret !== null)
    && rawFrets.every((fret) => fret === null || isIntegerIn(fret, 0, 24));
  const frets = usable && (!spec.rootless || isChordShapeValid(spec, tuning, { frets: rawFrets }, 24, MAX_PERSISTED_HAND_SPAN))
    ? (rawFrets.slice() as ChordShape['frets']) : null;
  const rawSource = value.sourceFrets;
  const hasSource = frets !== null
    && Array.isArray(rawSource)
    && rawSource.length === stringCount
    && rawSource.filter((fret) => fret !== null).length === 4
    && rawSource.every((fret, i) => fret === null || fret === frets[i])
    && frets.some((fret, i) => fret !== null && rawSource[i] === null);
  return {
    id: value.id,
    spec,
    frets,
    ...(hasSource ? { sourceFrets: rawSource.slice() as ChordShape['frets'] } : {}),
    overlay: parseOverlay(value.overlay),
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

  const normalizedTuning = normalizeGuitarTuning(tuning);
  const chords = new Map<string, SequenceChord>();
  for (const candidate of value.chords) {
    const chord = parseChord(candidate, normalizedTuning);
    if (chord && !chords.has(chord.id)) chords.set(chord.id, chord);
  }
  const transposition = isIntegerIn(value.transposition, -48, 48) && value.transposition !== 0
    ? value.transposition
    : undefined;
  const updatedAt =
    typeof value.updatedAt === 'string' && !Number.isNaN(Date.parse(value.updatedAt))
      ? value.updatedAt
      : undefined;
  return {
    id: value.id,
    name: value.name,
    key: parseKey(value.key),
    tuning: normalizedTuning,
    chords: [...chords.values()],
    ...(transposition !== undefined ? { transposition } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

/** Validates and normalizes persisted chord sequences from local storage or backups. */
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
