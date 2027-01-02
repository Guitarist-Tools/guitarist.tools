import type { ChordSequence, SequenceChord } from './chordSequence';
import { groupChordShapes, locateChordShape } from './chordShapeGroups';
import {
  chordShapeDistance,
  findChordVoicings,
  handPosition,
  isChordShapeValid,
  type ChordShape,
  type ChordSpec,
} from './chordVoicings';
import type { HandSpanCalibration } from './handSpan';
import type { FretCountOption } from './modes/types';
import type { GuitarTuningConfig } from './tuning';

export type TransposeMode = 'position' | 'shape';
type Frets = ChordShape['frets'];

const POSITION_RADIUS = 2;
const NEARBY_CHOICES = 8;

export function sequenceHandPosition(sequence: ChordSequence): number | undefined {
  const frets = sequence.chords.find((chord) => chord.frets)?.frets;
  return frets ? handPosition(frets) : undefined;
}

function transposePc(pc: number, semitones: number): number {
  return ((pc + semitones) % 12 + 12) % 12;
}

export function transposeChordSpec(spec: ChordSpec, semitones: number): ChordSpec {
  return {
    ...spec,
    rootPc: transposePc(spec.rootPc, semitones),
    ...(spec.bassPc !== undefined && { bassPc: transposePc(spec.bassPc, semitones) }),
    ...(spec.lower && { lower: { ...spec.lower, rootPc: transposePc(spec.lower.rootPc, semitones) } }),
  };
}

function transposeHarmony(chord: SequenceChord, semitones: number): SequenceChord {
  const { spec, overlay } = chord;
  return {
    ...chord,
    spec: transposeChordSpec(spec, semitones),
    overlay: overlay && { ...overlay, parentRootPc: transposePc(overlay.parentRootPc, semitones) },
  };
}

function slideFrets(frets: Frets, offset: number): Frets {
  return frets.map((fret) => fret === null ? null : fret + offset);
}

/** Keep an extension's four-note source consistent with the selected diagram. */
export function withChordShape(chord: SequenceChord, shape: ChordShape, tuning: GuitarTuningConfig): SequenceChord {
  const source = chord.sourceFrets && { frets: chord.sourceFrets };
  const groups = groupChordShapes(chord.spec, tuning, [shape], { source });
  const selection = locateChordShape(groups, shape.frets);
  return { ...chord, frets: shape.frets, sourceFrets: selection?.extensions.length ? selection.parent?.frets : undefined };
}

function positionChoices(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  numFrets: FretCountOption,
  reference: Frets | null,
  anchor: number | undefined,
  limit: number,
  exclude?: Frets | null,
  handSpan?: HandSpanCalibration,
): ChordShape[] {
  const excluded = exclude?.join(',');
  function search(positions: readonly number[]) {
    const shapes = findChordVoicings(
      spec, tuning, limit + Number(!!exclude), numFrets, reference, positions, undefined, handSpan,
    );
    return excluded === undefined ? shapes : shapes.filter(({ frets }) => frets.join(',') !== excluded).slice(0, limit);
  }
  // Search the two-fret neighborhood first. Widen one fret at a time only if it is empty.
  const bands: number[][] = [];
  for (let position = 1; position <= numFrets; position++) {
    const distance = Math.max(0, Math.abs(position - (anchor ?? 1)) - POSITION_RADIUS);
    (bands[distance] ??= []).push(position);
  }
  for (const positions of bands) {
    if (!positions) continue;
    const shapes = search(positions);
    if (shapes.length) return shapes;
  }
  return [];
}

export function nearbyChordAlternatives(
  chord: SequenceChord,
  tuning: GuitarTuningConfig,
  numFrets: FretCountOption,
  anchorPosition = chord.frets ? handPosition(chord.frets) : undefined,
  handSpan?: HandSpanCalibration,
): ChordShape[] {
  return positionChoices(chord.spec, tuning, numFrets, chord.frets, anchorPosition, NEARBY_CHOICES, chord.frets, handSpan);
}

function revoiceInPosition(
  chord: SequenceChord,
  tuning: GuitarTuningConfig,
  numFrets: FretCountOption,
  anchor: number | undefined,
  previous: Frets | null,
  handSpan?: HandSpanCalibration,
): SequenceChord {
  const reference = chord.frets ?? previous;
  const shapes = positionChoices(chord.spec, tuning, numFrets, reference, anchor, previous ? NEARBY_CHOICES : 1, undefined, handSpan);
  let best = shapes[0];
  // Balance the original string assignment with the movement from the preceding block.
  if (best && previous && reference) {
    const motion = (shape: ChordShape) =>
      chordShapeDistance(reference, shape.frets) + chordShapeDistance(previous, shape.frets);
    best = shapes.reduce((closest, next) => motion(next) < motion(closest) ? next : closest, best);
  }
  return best
    ? withChordShape({ ...chord, sourceFrets: undefined }, best, tuning)
    : { ...chord, frets: null, sourceFrets: undefined };
}

interface Slide extends ChordShape {
  readonly offset: number;
}

interface TransposedStep {
  readonly chord: SequenceChord;
  readonly slides: readonly Slide[];
}

function applySlide(chord: SequenceChord, slide: Slide): SequenceChord {
  return {
    ...chord,
    frets: slide.frets,
    sourceFrets: chord.sourceFrets && slideFrets(chord.sourceFrets, slide.offset),
  };
}

function keepShapes(
  steps: readonly TransposedStep[],
  offsets: readonly number[],
  tuning: GuitarTuningConfig,
  numFrets: FretCountOption,
  handSpan?: HandSpanCalibration,
): SequenceChord[] | null {
  // A shared octave preserves register changes between blocks at the ends of the neck.
  const shared = offsets.find((offset) =>
    steps.every(({ chord, slides }) => !chord.frets || slides.some((slide) => slide.offset === offset)));
  const chords: SequenceChord[] = [];
  for (const { chord, slides } of steps) {
    const slide = shared === undefined ? slides[0] : slides.find(({ offset }) => offset === shared);
    if (!slide && chord.frets) return null;
    chords.push(slide ? applySlide(chord, slide) : chord);
  }

  // Older drafts can contain unvoiced steps. Fill them near the adjacent transposed grips.
  let reference = chords.find((chord) => chord.frets)?.frets ?? null;
  return chords.map((chord) => {
    const next = chord.frets ? chord : revoiceInPosition(
      chord, tuning, numFrets, reference ? handPosition(reference) : undefined, reference, handSpan,
    );
    reference = next.frets ?? reference;
    return next;
  });
}

function keepPosition(
  steps: readonly TransposedStep[],
  tuning: GuitarTuningConfig,
  numFrets: FretCountOption,
  anchor: number | undefined,
  handSpan?: HandSpanCalibration,
): SequenceChord[] {
  const firstVoiced = steps.find(({ chord }) => chord.frets)?.chord.frets ?? null;
  let previous: Frets | null = null;
  return steps.map(({ chord, slides }) => {
    const slide = slides.find(({ frets }) => anchor === undefined || Math.abs(handPosition(frets) - anchor) <= POSITION_RADIUS);
    const neighbor = previous ?? (chord.frets ? null : firstVoiced);
    const next = slide ? applySlide(chord, slide) : revoiceInPosition(chord, tuning, numFrets, anchor, neighbor, handSpan);
    if (next.frets) {
      anchor ??= handPosition(next.frets);
      previous = next.frets;
    }
    return next;
  });
}

/** Same-string shifts, nearest requested register first. */
export function shapeOffsets(semitones: number, numFrets: number) {
  return Array.from({ length: numFrets * 2 + 1 }, (_, i) => i - numFrets)
    .filter((offset) => (offset - semitones) % 12 === 0)
    .sort((a, b) => Math.abs(a - semitones) - Math.abs(b - semitones));
}

/** Transpose a whole draft. Shape mode fails atomically when a grip has no playable translation. */
export function transposeSequence(
  sequence: ChordSequence,
  semitones: number,
  mode: TransposeMode,
  numFrets: FretCountOption,
  anchorPosition = sequenceHandPosition(sequence),
  handSpan?: HandSpanCalibration,
): ChordSequence | null {
  if (!Number.isSafeInteger(semitones)) return null;
  if (!semitones) return sequence;
  const { tuning } = sequence;
  const offsets = shapeOffsets(semitones, numFrets);
  const steps = sequence.chords.map((original) => {
    const chord = transposeHarmony(original, semitones);
    const frets = original.frets;
    const slides = frets ? offsets.map((offset) => ({ offset, frets: slideFrets(frets, offset) }))
      .filter((shape) => isChordShapeValid(chord.spec, tuning, shape, numFrets, handSpan)) : [];
    return { chord, slides };
  });
  const chords = mode === 'shape'
    ? keepShapes(steps, offsets, tuning, numFrets, handSpan)
    : keepPosition(steps, tuning, numFrets, anchorPosition, handSpan);
  if (!chords) return null;
  const nextTransposition = (sequence.transposition ?? 0) + semitones;
  const { transposition: _prev, ...rest } = sequence;
  void _prev;
  return {
    ...rest,
    key: sequence.key && { ...sequence.key, rootPc: transposePc(sequence.key.rootPc, semitones) },
    chords,
    ...(nextTransposition !== 0 && Math.abs(nextTransposition) <= 48
      ? { transposition: nextTransposition }
      : {}),
  };
}
