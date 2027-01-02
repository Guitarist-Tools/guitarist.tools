import { fitsHandSpan, type HandSpanCalibration } from './handSpan';
import { NUM_FRETS } from './music';
import type { AccidentalStyle } from './exercisePrefs';
import type { FretCountOption } from './modes/types';
import { CHORD_TONE_CHIPS, formatDegreeNote, formatPitchClassName } from './scaleCatalog';
import type { GuitarTuningConfig } from './tuning';

export const CHORD_NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'] as const;

/** Names for compound tensions retain their harmonic role, e.g. ♯9 versus ♭3. */
const DEGREE_BY_INTERVAL = new Map<number, string>([
  ...CHORD_TONE_CHIPS.map(({ semitone, group, label }): [number, string] =>
    [group === 'extension' ? semitone + 12 : semitone, label]),
  [2, '2'], [5, '4'], [9, '6'],
]);

export type QualityGroup = 'Triads' | 'Sevenths' | 'Extensions' | 'Altered' | 'Shells';

function quality<Id extends string>(
  id: Id,
  label: string,
  symbol: string,
  group: QualityGroup,
  intervals: readonly number[],
  required = intervals,
  classic = false,
) {
  return { id, label, symbol, group, intervals, required, classic };
}

// Compound intervals preserve chord-member order in the inversion picker. A guitar can omit
// an unaltered fifth or intermediate extension while retaining the chord's identifying tones.
export const CHORD_QUALITIES = [
  quality('major', 'Major', '', 'Triads', [0, 4, 7], undefined, true),
  quality('minor', 'Minor', 'm', 'Triads', [0, 3, 7], undefined, true),
  quality('dim', 'Diminished', 'dim', 'Triads', [0, 3, 6], undefined, true),
  quality('aug', 'Augmented', '+', 'Triads', [0, 4, 8], undefined, true),
  quality('sus2', 'Suspended 2', 'sus2', 'Triads', [0, 2, 7], undefined, true),
  quality('sus4', 'Suspended 4', 'sus4', 'Triads', [0, 5, 7], undefined, true),
  quality('5', 'Power (5th)', '5', 'Triads', [0, 7], undefined, true),
  quality('7', 'Dominant 7', '7', 'Sevenths', [0, 4, 7, 10], [0, 4, 10], true),
  quality('maj7', 'Major 7', 'maj7', 'Sevenths', [0, 4, 7, 11], [0, 4, 11], true),
  quality('m7', 'Minor 7', 'm7', 'Sevenths', [0, 3, 7, 10], [0, 3, 10], true),
  quality('m7b5', 'Half-diminished', 'ø7', 'Sevenths', [0, 3, 6, 10]),
  quality('dim7', 'Diminished 7', 'dim7', 'Sevenths', [0, 3, 6, 9]),
  quality('mMaj7', 'Minor–major 7', 'm(maj7)', 'Sevenths', [0, 3, 7, 11], [0, 3, 11]),
  quality('maj7#5', 'Major 7 sharp 5', 'maj7(♯5)', 'Sevenths', [0, 4, 8, 11], [0, 4, 8, 11]),
  quality('maj7b5', 'Major 7 flat 5', 'maj7(♭5)', 'Sevenths', [0, 4, 6, 11], [0, 4, 6, 11]),
  quality('dimMaj7', 'Diminished major 7', 'dim(maj7)', 'Sevenths', [0, 3, 6, 11], [0, 3, 6, 11]),
  quality('7sus4', 'Dominant 7 sus4', '7sus4', 'Sevenths', [0, 5, 7, 10], [0, 5, 10]),
  quality('6', 'Major 6', '6', 'Extensions', [0, 4, 7, 9], [0, 4, 9]),
  quality('m6', 'Minor 6', 'm6', 'Extensions', [0, 3, 7, 9], [0, 3, 9]),
  quality('add9', 'Add 9', 'add9', 'Extensions', [0, 4, 7, 14], [0, 4, 14], true),
  quality('madd9', 'Minor add 9', 'm(add9)', 'Extensions', [0, 3, 7, 14], [0, 3, 14]),
  quality('69', 'Six-nine', '6/9', 'Extensions', [0, 4, 7, 9, 14], [0, 4, 9, 14]),
  quality('m69', 'Minor six-nine', 'm6/9', 'Extensions', [0, 3, 7, 9, 14], [0, 3, 9, 14]),
  quality('quartal', 'Quartal (4ths)', '4ths', 'Extensions', [0, 5, 10, 15], [0, 5, 10]),
  quality('9', 'Dominant 9', '9', 'Extensions', [0, 4, 7, 10, 14], [0, 4, 10, 14]),
  quality('maj9', 'Major 9', 'maj9', 'Extensions', [0, 4, 7, 11, 14], [0, 4, 11, 14]),
  quality('m9', 'Minor 9', 'm9', 'Extensions', [0, 3, 7, 10, 14], [0, 3, 10, 14]),
  quality('mMaj9', 'Minor–major 9', 'm(maj9)', 'Extensions', [0, 3, 7, 11, 14], [0, 3, 11, 14]),
  quality('9sus4', 'Dominant 9 sus4', '9sus4', 'Extensions', [0, 5, 7, 10, 14], [0, 5, 10, 14]),
  quality('11', 'Dominant 11', '11', 'Extensions', [0, 4, 7, 10, 14, 17], [0, 10, 17]),
  quality('m11', 'Minor 11', 'm11', 'Extensions', [0, 3, 7, 10, 14, 17], [0, 3, 10, 17]),
  quality('m11b5', 'Minor 11 flat 5', 'm11(♭5)', 'Extensions', [0, 3, 6, 10, 14, 17], [0, 3, 6, 10, 17]),
  quality('69#11', 'Six-nine sharp 11', '6/9(♯11)', 'Extensions', [0, 4, 7, 9, 14, 18], [0, 4, 9, 18]),
  quality('maj7#11', 'Major 7 sharp 11', 'maj7(♯11)', 'Extensions', [0, 4, 7, 11, 18], [0, 4, 11, 18]),
  quality('maj9#11', 'Major 9 sharp 11', 'maj9(♯11)', 'Extensions', [0, 4, 7, 11, 14, 18], [0, 4, 11, 14, 18]),
  quality('13', 'Dominant 13', '13', 'Extensions', [0, 4, 7, 10, 14, 17, 21], [0, 4, 10, 21]),
  quality('maj13', 'Major 13', 'maj13', 'Extensions', [0, 4, 7, 11, 14, 21], [0, 4, 11, 21]),
  quality('m13', 'Minor 13', 'm13', 'Extensions', [0, 3, 7, 10, 14, 17, 21], [0, 3, 10, 21]),
  quality('13sus4', 'Dominant 13 sus4', '13sus4', 'Extensions', [0, 5, 7, 10, 14, 21], [0, 5, 10, 21]),
  quality('7alt', 'Altered dominant', '7alt', 'Altered', [0, 4, 6, 10, 13, 15, 20], [0, 4, 10]),
  quality('7b5', 'Dominant 7 flat 5', '7(♭5)', 'Altered', [0, 4, 6, 10]),
  quality('7#5', 'Dominant 7 sharp 5', '7(♯5)', 'Altered', [0, 4, 8, 10]),
  quality('7b9', 'Dominant 7 flat 9', '7(♭9)', 'Altered', [0, 4, 7, 10, 13], [0, 4, 10, 13]),
  quality('7#9', 'Dominant 7 sharp 9', '7(♯9)', 'Altered', [0, 4, 7, 10, 15], [0, 4, 10, 15]),
  quality('7#9b13', 'Dominant 7 sharp 9 flat 13', '7(♯9♭13)', 'Altered', [0, 4, 7, 10, 15, 20], [0, 4, 10, 15, 20]),
  quality('7#11', 'Dominant 7 sharp 11', '7(♯11)', 'Altered', [0, 4, 7, 10, 18], [0, 4, 10, 18]),
  quality('7b9#11', 'Dominant 7 flat 9 sharp 11', '7(♭9♯11)', 'Altered', [0, 4, 7, 10, 13, 18], [0, 4, 10, 13, 18]),
  quality('7b13', 'Dominant 7 flat 13', '7(♭13)', 'Altered', [0, 4, 7, 10, 20], [0, 4, 10, 20]),
  quality('7b9b13', 'Dominant 7 flat 9 flat 13', '7(♭9♭13)', 'Altered', [0, 4, 7, 10, 13, 20], [0, 4, 10, 13, 20]),
  quality('13b9', 'Dominant 13 flat 9', '13(♭9)', 'Altered', [0, 4, 7, 10, 13, 21], [0, 4, 10, 13, 21]),
  quality('13#11', 'Dominant 13 sharp 11', '13(♯11)', 'Altered', [0, 4, 7, 10, 14, 18, 21], [0, 4, 10, 18, 21]),
  quality('13b9#11', 'Dominant 13 flat 9 sharp 11', '13(♭9♯11)', 'Altered', [0, 4, 7, 10, 13, 18, 21], [0, 4, 10, 13, 18, 21]),
  quality('shell3', 'Major 3rd shell', '(3)', 'Shells', [0, 4]),
  quality('shellm3', 'Minor 3rd shell', '(♭3)', 'Shells', [0, 3]),
  quality('shell7', 'Flat 7th shell', '(♭7)', 'Shells', [0, 10]),
  quality('shellMaj7', 'Major 7th shell', '(7)', 'Shells', [0, 11]),
  quality('tritone', 'Tritone shell', '(♭5)', 'Shells', [0, 6]),
] as const;

export type ChordQualityId = (typeof CHORD_QUALITIES)[number]['id'];
export type ChordSpacing = 'any' | 'close' | 'spread';
export type Fret = number | null;

export interface ChordLayer {
  readonly rootPc: number;
  readonly quality: ChordQualityId;
}

export interface ChordSpec extends ChordLayer {
  readonly inversion: number;
  readonly spacing: ChordSpacing;
  /** Omit the harmonic root from the grip. Inversion then selects its lowest remaining tone. */
  readonly rootless?: boolean;
  readonly bassPc?: number;
  /** When set, the main chord sounds entirely above this chord. */
  readonly lower?: ChordLayer;
}

export interface ChordShape {
  /** Same physical string order as tuning.midiNotes (first string first). */
  readonly frets: readonly Fret[];
}

export interface LayerTones {
  readonly allowed: number;
  readonly required: number;
  /** At least one of these tones is required for the generic altered dominant. */
  readonly alterations: number;
}

export const DEFAULT_CHORD_SPEC: ChordSpec = { rootPc: 0, quality: 'major', inversion: 0, spacing: 'any' };

const qualities = new Map(CHORD_QUALITIES.map((q) => [q.id, q]));

/** Looks up the metadata and interval definitions for a chord quality identifier. */
export function getChordQuality(id: ChordQualityId) {
  return qualities.get(id)!;
}

/** Returns the named degree of a chord tone while preserving compound tensions. */
export function getChordIntervalLabel(interval: number, quality: ChordQualityId): string | undefined {
  if (interval === 9 && quality === 'dim7') return '♭♭7';
  if (interval === 15 && quality === 'quartal') return '♭3';
  return DEGREE_BY_INTERVAL.get(interval);
}

export function canOmitRoot(spec: ChordSpec): boolean {
  return spec.bassPc === undefined && !spec.lower && getChordQuality(spec.quality).intervals.length >= 3;
}

export function validRootPolicy(spec: ChordSpec): boolean {
  return !spec.rootless || (canOmitRoot(spec) && Number.isInteger(spec.inversion) && spec.inversion > 0
    && spec.inversion < getChordQuality(spec.quality).intervals.length);
}

type VoicedLayer = ChordLayer & Pick<ChordSpec, 'rootless'>;

/** Catalog order always starts with the root. Leave the harmonic definition intact. */
export function voicedIntervals(layer: VoicedLayer): readonly number[] {
  const intervals = getChordQuality(layer.quality).intervals;
  return layer.rootless ? intervals.slice(1) : intervals;
}

/** Resolves the required lowest sounding pitch class for a chord specification. */
export function bassPitchClass(spec: ChordSpec): number {
  const layer = spec.lower ?? spec;
  const member = getChordQuality(layer.quality).intervals[spec.inversion];
  return spec.bassPc ?? (layer.rootPc + (member ?? 0)) % 12;
}

/** Backing pitches when a study or guide-tone exercise has no explicit grip. */
export function fallbackChordPitches(chord: ChordSpec): number[] {
  return [36 + bassPitchClass(chord), ...[chord.lower, chord].flatMap(layer =>
    layer ? voicedIntervals(layer).map(n => n + layer.rootPc + (layer === chord && chord.lower ? 60 : 48)) : [])];
}

/** Keep the Chords root picker’s mixed spelling in Auto. */
export function formatChordRoot(pc: number, style: AccidentalStyle = 'auto'): string {
  return style === 'auto' ? CHORD_NOTE_NAMES[((pc % 12) + 12) % 12]! : formatPitchClassName(pc, style);
}

/** A written chord symbol may choose a different root, lower-layer, or bass spelling from the picker. */
export function formatChordMember(
  pc: number,
  chord: Pick<ChordSpec, 'rootPc' | 'quality' | 'lower' | 'bassPc'>,
  rootName = formatChordRoot(chord.rootPc),
  lowerRootName?: string,
  bassName?: string,
): string | undefined {
  const pitchClass = ((pc % 12) + 12) % 12;
  for (const layer of [chord, chord.lower]) {
    if (!layer) continue;
    const member = getChordQuality(layer.quality)?.intervals.find(n => (layer.rootPc + n) % 12 === pitchClass);
    if (member === undefined) continue;
    const degree = getChordIntervalLabel(member, layer.quality);
    if (degree) {
      return formatDegreeNote(
        pitchClass,
        layer === chord ? rootName : (lowerRootName ?? formatChordRoot(layer.rootPc)),
        degree,
      );
    }
  }
  if (chord.bassPc !== undefined && ((chord.bassPc % 12) + 12) % 12 === pitchClass) {
    if (bassName) return bassName;
    return rootName.length > 1
      ? formatPitchClassName(pitchClass, rootName[1] === '♭' ? 'flats' : 'sharps')
      : formatChordRoot(pitchClass);
  }
}

/** Spell sounding notes and inversions by their chord degree in Auto. */
export function formatChordNote(
  pc: number,
  style: AccidentalStyle = 'auto',
  chord?: Pick<ChordSpec, 'rootPc' | 'quality' | 'lower'>,
): string {
  if (!chord || style !== 'auto') return formatChordRoot(pc, style);
  const member = formatChordMember(pc, chord);
  if (member) return member;
  // Independent basses have no chord degree. Match the root's accidental when it has one.
  const root = formatChordRoot(chord.rootPc);
  if (root.includes('♭')) return formatPitchClassName(pc, 'flats');
  if (root.includes('♯')) return formatPitchClassName(pc, 'sharps');
  return formatChordRoot(pc);
}

/** Keep inversion indices stable when the root is omitted and spell the bass by its own layer. */
export function chordInversionOptions(spec: ChordSpec, style: AccidentalStyle = 'auto') {
  const layer = spec.lower ?? spec;
  return getChordQuality(layer.quality).intervals.flatMap((interval, index) =>
    spec.rootless && index === 0 ? [] : [{ index, note: formatChordNote(layer.rootPc + interval, style, layer) }],
  );
}

/** Formats a chord, slash chord, or polychord as a display symbol. */
export function formatChordSymbol(spec: ChordSpec, style: AccidentalStyle = 'auto'): string {
  const symbol = (layer: ChordLayer) => formatChordRoot(layer.rootPc, style) + getChordQuality(layer.quality).symbol;
  const bass = bassPitchClass(spec);
  const bassLayer = spec.lower ?? spec;
  const suffix = !spec.rootless && bass !== bassLayer.rootPc ? '/' + formatChordNote(bass, style, bassLayer) : '';
  return spec.lower ? symbol(spec) + ' over ' + symbol(spec.lower) + suffix : symbol(spec) + suffix;
}

/** Formats a high-to-low fret array into standard low-to-high chord tab notation. */
export function formatFretTab(frets: readonly Fret[]): string {
  return [...frets]
    .reverse()
    .map((fret) => fret ?? 'x')
    .join(' ');
}

/** Computes the visible fret window (minimum, maximum, first row, and row count) for a shape. */
export function computeFretWindow(frets: readonly Fret[]) {
  const stopped = frets.filter((fret): fret is number => fret !== null && fret > 0);
  const min = stopped.length ? Math.min(...stopped) : 0;
  const max = Math.max(0, ...stopped);
  const start = max > 4 ? min : 1;
  return { min, max, start, rows: Math.max(4, max - start + 1) };
}

/** Builds bitmasks of allowed, required, and alteration pitch classes for a chord layer. */
export function layerTones(layer: VoicedLayer): LayerTones {
  const q = getChordQuality(layer.quality);
  const mask = (intervals: readonly number[]) =>
    intervals.reduce((bits, n) => bits | (1 << ((n + layer.rootPc) % 12)), 0);
  const allowed = mask(voicedIntervals(layer));
  const required = mask(q.required) & allowed;
  return { allowed, required, alterations: q.id === '7alt' ? allowed & ~required : 0 };
}

/** Checks whether a pitch-class bitmask satisfies a chord layer's allowed and required tones. */
export function fitsLayer(mask: number, layer: LayerTones): boolean {
  return !(mask & ~layer.allowed) && (mask & layer.required) === layer.required
    && (!layer.alterations || Boolean(mask & layer.alterations));
}

/** Checks whether a voicing's outer-voice semitone span matches the requested spacing mode. */
export function fitsSpacing(spacing: ChordSpacing, range: number): boolean {
  return spacing === 'any' || (spacing === 'close' ? range <= 12 : range > 12);
}

// A barre may cross a higher-fretted or skipped string. Crossing a sounding open or lower
// fret interrupts it and requires another finger for later notes on the same fret.
export function fingerCount(frets: readonly Fret[]): number {
  let fingers = 0;
  let barred = 0;
  for (const fret of frets) {
    if (fret === null) continue;
    barred &= (1 << (fret + 1)) - 1;
    if (fret > 0 && !(barred & (1 << fret))) {
      fingers++;
      barred |= 1 << fret;
    }
  }
  return fingers;
}

function pitchClassMask(pitches: readonly number[]): number {
  return pitches.reduce((bits, n) => bits | (1 << (n % 12)), 0);
}

export type ChordShapeError = 'format' | 'range' | 'reach' | 'bass' | 'spacing' | 'tones';

/** Keep manual entry feedback and saved shape validation in sync. */
export function chordShapeError(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  shape: ChordShape,
  fretCount: FretCountOption = NUM_FRETS,
  handSpan?: HandSpanCalibration,
): ChordShapeError | null {
  if (!validRootPolicy(spec)) return 'tones';
  if (shape.frets.length !== tuning.midiNotes.length) return 'format';
  const notes: number[] = [];
  let minFret = Infinity;
  let maxFret = 0;
  for (const [i, fret] of shape.frets.entries()) {
    if (fret === null) continue;
    if (!Number.isInteger(fret) || fret < 0 || fret > fretCount) return 'range';
    if (fret > 0) minFret = Math.min(minFret, fret);
    maxFret = Math.max(maxFret, fret);
    notes.push(tuning.midiNotes[i]! + fret);
  }
  if (!notes.length) return 'tones';
  if (!fitsHandSpan(minFret, maxFret, handSpan) || fingerCount(shape.frets) > 4) return 'reach';

  notes.sort((a, b) => a - b);
  const bass = bassPitchClass(spec);
  if (notes[0]! % 12 !== bass) return 'bass';
  if (!fitsSpacing(spec.spacing, notes.at(-1)! - notes[0]!)) return 'spacing';

  const upper = layerTones(spec);
  const lower = spec.lower ? layerTones(spec.lower) : upper;
  if (!(lower.allowed & (1 << bass))) notes.shift(); // Independent slash bass below both layers.
  const matches = !spec.lower ? fitsLayer(pitchClassMask(notes), upper)
    : notes.some((midi, cut) => cut > 0 && midi > notes[cut - 1]!
      && fitsLayer(pitchClassMask(notes.slice(0, cut)), lower)
      && fitsLayer(pitchClassMask(notes.slice(cut)), upper));
  return matches ? null : 'tones';
}

/** Validates playability, bass, spacing, and harmonic membership of a chord fingering. */
export function isChordShapeValid(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  shape: ChordShape,
  fretCount: FretCountOption = NUM_FRETS,
  handSpan?: HandSpanCalibration,
): boolean {
  return chordShapeError(spec, tuning, shape, fretCount, handSpan) === null;
}
