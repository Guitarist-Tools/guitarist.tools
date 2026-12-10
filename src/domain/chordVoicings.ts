import { NUM_FRETS } from './music';
import type { FretCountOption } from './modes/types';
import { OPEN_CHORDS } from './openChords';
import { DEFAULT_GUITAR_TUNING_CONFIG, type GuitarTuningConfig } from './tuning';

export const CHORD_NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'] as const;

type QualityGroup = 'Triads' | 'Sevenths' | 'Extensions' | 'Altered';

function quality<Id extends string>(
  id: Id, label: string, symbol: string, group: QualityGroup, intervals: readonly number[],
  required = intervals, classic = false,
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
  quality('7', 'Dominant 7', '7', 'Sevenths', [0, 4, 7, 10], [0, 4, 10], true),
  quality('maj7', 'Major 7', 'maj7', 'Sevenths', [0, 4, 7, 11], [0, 4, 11], true),
  quality('m7', 'Minor 7', 'm7', 'Sevenths', [0, 3, 7, 10], [0, 3, 10], true),
  quality('m7b5', 'Half-diminished', 'ø7', 'Sevenths', [0, 3, 6, 10]),
  quality('dim7', 'Diminished 7', 'dim7', 'Sevenths', [0, 3, 6, 9]),
  quality('mMaj7', 'Minor–major 7', 'm(maj7)', 'Sevenths', [0, 3, 7, 11], [0, 3, 11]),
  quality('7sus4', 'Dominant 7 sus4', '7sus4', 'Sevenths', [0, 5, 7, 10], [0, 5, 10]),
  quality('6', 'Major 6', '6', 'Extensions', [0, 4, 7, 9], [0, 4, 9]),
  quality('m6', 'Minor 6', 'm6', 'Extensions', [0, 3, 7, 9], [0, 3, 9]),
  quality('add9', 'Add 9', 'add9', 'Extensions', [0, 4, 7, 14], [0, 4, 14], true),
  quality('69', 'Six-nine', '6/9', 'Extensions', [0, 4, 7, 9, 14], [0, 4, 9, 14]),
  quality('9', 'Dominant 9', '9', 'Extensions', [0, 4, 7, 10, 14], [0, 4, 10, 14]),
  quality('maj9', 'Major 9', 'maj9', 'Extensions', [0, 4, 7, 11, 14], [0, 4, 11, 14]),
  quality('m9', 'Minor 9', 'm9', 'Extensions', [0, 3, 7, 10, 14], [0, 3, 10, 14]),
  quality('mMaj9', 'Minor–major 9', 'm(maj9)', 'Extensions', [0, 3, 7, 11, 14], [0, 3, 11, 14]),
  quality('9sus4', 'Dominant 9 sus4', '9sus4', 'Extensions', [0, 5, 7, 10, 14], [0, 5, 10, 14]),
  quality('11', 'Dominant 11', '11', 'Extensions', [0, 4, 7, 10, 14, 17], [0, 10, 17]),
  quality('m11', 'Minor 11', 'm11', 'Extensions', [0, 3, 7, 10, 14, 17], [0, 3, 10, 17]),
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
  quality('7#11', 'Dominant 7 sharp 11', '7(♯11)', 'Altered', [0, 4, 7, 10, 18], [0, 4, 10, 18]),
  quality('7b13', 'Dominant 7 flat 13', '7(♭13)', 'Altered', [0, 4, 7, 10, 20], [0, 4, 10, 20]),
  quality('7b9b13', 'Dominant 7 flat 9 flat 13', '7(♭9♭13)', 'Altered', [0, 4, 7, 10, 13, 20], [0, 4, 10, 13, 20]),
  quality('13b9', 'Dominant 13 flat 9', '13(♭9)', 'Altered', [0, 4, 7, 10, 13, 21], [0, 4, 10, 13, 21]),
] as const;

export type ChordQualityId = typeof CHORD_QUALITIES[number]['id'];
export type ChordSpacing = 'any' | 'close' | 'spread';

interface ChordLayer {
  readonly rootPc: number;
  readonly quality: ChordQualityId;
}

export interface ChordSpec extends ChordLayer {
  readonly inversion: number;
  readonly spacing: ChordSpacing;
  readonly bassPc?: number;
  /** When set, the main chord sounds entirely above this chord. */
  readonly lower?: ChordLayer;
}

export interface ChordShape {
  /** Same physical string order as tuning.midiNotes (first string first). */
  readonly frets: readonly (number | null)[];
}

export const DEFAULT_CHORD_SPEC: ChordSpec = { rootPc: 0, quality: 'major', inversion: 0, spacing: 'any' };

const qualities = new Map(CHORD_QUALITIES.map((q) => [q.id, q]));
export function getChordQuality(id: ChordQualityId) {
  return qualities.get(id)!;
}

function bassPitchClass(spec: ChordSpec): number {
  const layer = spec.lower ?? spec;
  const member = getChordQuality(layer.quality).intervals[spec.inversion];
  return spec.bassPc ?? (layer.rootPc + (member ?? 0)) % 12;
}

export function formatChordSymbol(spec: ChordSpec): string {
  const symbol = (layer: ChordLayer) => CHORD_NOTE_NAMES[layer.rootPc] + getChordQuality(layer.quality).symbol;
  const bass = bassPitchClass(spec);
  const bassLayer = spec.lower ?? spec;
  const suffix = bass !== bassLayer.rootPc ? '/' + CHORD_NOTE_NAMES[bass] : '';
  return spec.lower ? symbol(spec) + ' over ' + symbol(spec.lower) + suffix : symbol(spec) + suffix;
}

interface LayerTones {
  allowed: number;
  required: number;
  /** At least one of these tones is required for the generic altered dominant. */
  alterations: number;
}

function layerTones(layer: ChordLayer): LayerTones {
  const q = getChordQuality(layer.quality);
  const mask = (intervals: readonly number[]) =>
    intervals.reduce((bits, n) => bits | (1 << ((n + layer.rootPc) % 12)), 0);
  const allowed = mask(q.intervals);
  const required = mask(q.required);
  return { allowed, required, alterations: q.id === '7alt' ? allowed & ~required : 0 };
}

function fitsLayer(mask: number, layer: LayerTones): boolean {
  return !(mask & ~layer.allowed) && (mask & layer.required) === layer.required
    && (!layer.alterations || Boolean(mask & layer.alterations));
}

function fitsSpacing(spacing: ChordSpacing, range: number): boolean {
  return spacing === 'any' || (spacing === 'close' ? range <= 12 : range > 12);
}

// A barre may cross a higher-fretted or skipped string. Crossing a sounding open or lower
// fret interrupts it and requires another finger for later notes on the same fret.
function fingerCount(frets: readonly (number | null)[]): number {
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

export function isChordShapeValid(
  spec: ChordSpec, tuning: GuitarTuningConfig, shape: ChordShape, fretCount: FretCountOption = NUM_FRETS,
): boolean {
  if (shape.frets.length !== tuning.midiNotes.length) return false;
  const notes: number[] = [];
  let minFret = Infinity;
  let maxFret = 0;
  for (const [i, fret] of shape.frets.entries()) {
    if (fret === null) continue;
    if (!Number.isInteger(fret) || fret < 0 || fret > fretCount) return false;
    if (fret > 0) minFret = Math.min(minFret, fret);
    maxFret = Math.max(maxFret, fret);
    notes.push(tuning.midiNotes[i]! + fret);
  }
  if (!notes.length || maxFret - minFret > 3 || fingerCount(shape.frets) > 4) return false;
  notes.sort((a, b) => a - b);
  const bass = bassPitchClass(spec);
  if (notes[0]! % 12 !== bass || !fitsSpacing(spec.spacing, notes.at(-1)! - notes[0]!)) return false;
  const upper = layerTones(spec);
  const lower = spec.lower ? layerTones(spec.lower) : upper;
  if (!(lower.allowed & (1 << bass))) notes.shift(); // Independent slash bass below both layers.
  const mask = (pitches: readonly number[]) => pitches.reduce((bits, n) => bits | (1 << (n % 12)), 0);
  if (!spec.lower) return fitsLayer(mask(notes), upper);
  return notes.some((midi, cut) => cut > 0 && midi > notes[cut - 1]!
    && fitsLayer(mask(notes.slice(0, cut)), lower) && fitsLayer(mask(notes.slice(cut)), upper));
}

type Fret = number | null;
interface ShapeTemplate {
  root: number;
  quality: ChordQualityId;
  frets: readonly Fret[];
}

const openQualities: Record<keyof typeof OPEN_CHORDS, ChordQualityId> = {
  C: 'major', D: 'major', E: 'major', F: 'major', G: 'major', A: 'major',
  Am: 'minor', Em: 'minor', Dm: 'minor', C7: '7', D7: '7', E7: '7', A7: '7',
  B7: '7', G7: '7', Cadd9: 'add9', Fmaj7: 'maj7',
};

// Movable jazz fingerings, written first string first. All templates are checked against
// actual MIDI pitches, bass, spacing and finger reach after transposition.
const templates: ShapeTemplate[] = [
  ...Object.values(OPEN_CHORDS).map((c) => ({ root: c.rootPc, quality: openQualities[c.id], frets: c.frets })),
  { root: 2, quality: 'minor', frets: [null, 3, 2, null, null, 1] }, // Dm/F
  { root: 0, quality: 'major', frets: [0, 1, 0, 2, 1, null] }, // C/B♭
  { root: 0, quality: 'maj7', frets: [null, 5, 4, 5, 3, null] },
  { root: 0, quality: 'maj7', frets: [null, 8, 9, 9, null, 8] },
  { root: 0, quality: 'm7', frets: [null, 4, 3, 5, 3, null] },
  { root: 0, quality: 'm7', frets: [null, 8, 8, 8, null, 8] },
  { root: 0, quality: '7', frets: [null, 5, 3, 5, 3, null] },
  { root: 0, quality: '7', frets: [null, 8, 9, 8, null, 8] },
  { root: 0, quality: 'm7b5', frets: [null, 4, 3, 4, 3, null] },
  { root: 0, quality: 'dim7', frets: [null, 4, 2, 4, 3, null] },
  { root: 0, quality: 'maj9', frets: [null, 3, 4, 2, 3, null] },
  { root: 0, quality: 'm9', frets: [null, 3, 3, 1, 3, null] },
  { root: 0, quality: '9', frets: [3, 3, 3, 2, 3, null] },
  { root: 0, quality: '11', frets: [3, 3, 3, 3, 3, null] },
  { root: 0, quality: '13', frets: [null, 10, 9, 8, null, 8] },
  { root: 0, quality: '7alt', frets: [null, 4, 3, 2, 3, null] },
  { root: 0, quality: '7#9', frets: [null, 4, 3, 2, 3, null] },
];

function preferredShapes(spec: ChordSpec, tuning: GuitarTuningConfig, fretCount: FretCountOption): ChordShape[] {
  if (spec.lower || tuning.stringCount < 6) return [];
  const standard = DEFAULT_GUITAR_TUNING_CONFIG.midiNotes;
  const detune = tuning.midiNotes[0]! - standard[0]!;
  if (!standard.every((midi, i) => tuning.midiNotes[i]! - midi === detune)) return [];
  const matches: ChordShape[] = [];
  for (const template of templates) {
    if (template.quality !== spec.quality) continue;
    const shift = ((spec.rootPc - template.root - detune) % 12 + 12) % 12;
    for (const offset of [shift - 12, shift]) {
      const frets = template.frets.map((f) => f === null ? null : f + offset);
      while (frets.length < tuning.stringCount) frets.push(null);
      if (isChordShapeValid(spec, tuning, { frets }, fretCount)) matches.push({ frets });
    }
  }
  return matches.sort((a, b) => Math.max(...a.frets.map((f) => f ?? 0)) - Math.max(...b.frets.map((f) => f ?? 0)));
}

/** Enumerate one occurrence of each selected chord member in each layer. Familiar shapes
 * with doublings are also included above. Transposed shells retain their defining tensions. */
function memberSets(layer: LayerTones, bass?: number): number[][] {
  const sets: number[][] = [];
  const bassBit = bass === undefined ? 0 : 1 << bass;
  const required = layer.required | bassBit;
  const optional = layer.allowed & ~required;
  for (let subset = optional; ; subset = (subset - 1) & optional) {
    const mask = required | subset;
    if (!layer.alterations || (mask & layer.alterations)) {
      const pcs: number[] = [];
      for (let pc = 0; pc < 12; pc++) if (mask & (1 << pc)) pcs.push(pc);
      sets.push(pcs);
    }
    if (!subset) break;
  }
  return sets;
}

interface Stop {
  string: number;
  fret: number;
  midi: number;
}

interface Voice {
  pc: number;
  upper: boolean;
}

function scoreShape(frets: readonly Fret[], tuning: GuitarTuningConfig, spec: ChordSpec,
  position: number): number | null {
  let minFret = Infinity;
  let maxFret = 0;
  let lowestPitch = Infinity;
  let highestPitch = -Infinity;
  let firstString = frets.length;
  let lastString = -1;
  let voices = 0;
  for (const [i, fret] of frets.entries()) {
    if (fret === null) continue;
    if (fret > 0) minFret = Math.min(minFret, fret);
    maxFret = Math.max(maxFret, fret);
    const pitch = tuning.midiNotes[i]! + fret;
    lowestPitch = Math.min(lowestPitch, pitch);
    highestPitch = Math.max(highestPitch, pitch);
    firstString = Math.min(firstString, i);
    lastString = i;
    voices++;
  }
  // Each shape belongs to just one hand position, including all-open shapes.
  if ((Number.isFinite(minFret) ? minFret : 1) !== position) return null;
  if (!fitsSpacing(spec.spacing, highestPitch - lowestPitch)) return null;
  const skips = lastString - firstString + 1 - voices;
  return position * 0.8 + skips * 2 + Math.max(0, maxFret - minFret)
    + Math.abs(voices - (spec.lower ? 6 : 4)) * 0.6;
}

function handPosition(frets: readonly Fret[]): number {
  const stopped = frets.filter((fret): fret is number => fret !== null && fret > 0);
  return stopped.length ? Math.min(...stopped) : 1;
}

// Activating or muting a string costs the same as moving a sounding voice one fret.
function stringMotion(previous: Fret, next: Fret): number {
  if (previous === next) return 0;
  if (previous === null || next === null) return 3;
  return 2 + Math.abs(previous - next);
}

/** Physical distance for two fingerings in the same tuning, including the hand-position shift. */
export function chordShapeDistance(reference: readonly Fret[], candidate: readonly Fret[]): number {
  if (reference.length !== candidate.length) return Infinity;
  const shift = Math.abs(handPosition(candidate) - handPosition(reference));
  return candidate.reduce<number>((sum, fret, i) => sum + stringMotion(reference[i]!, fret), shift);
}

function minimumVoices(layer: LayerTones, bassBit = 0): number {
  const tones = layer.required | bassBit;
  let count = layer.alterations && !(tones & layer.alterations) ? 1 : 0;
  for (let mask = tones; mask; mask &= mask - 1) count++;
  return count;
}

/** Search actual string assignments so doubled notes in the original shape can stay put. */
function visitNearbyShapes(
  spec: ChordSpec, tuning: GuitarTuningConfig, fretCount: FretCountOption, reference: readonly Fret[],
  offer: (frets: readonly Fret[], score: number, motion: number) => void,
  maxMotion: () => number,
) {
  const upper = layerTones(spec);
  const lower = spec.lower ? layerTones(spec.lower) : upper;
  const bassBit = 1 << bassPitchClass(spec);
  const allowed = upper.allowed | lower.allowed | bassBit;
  const required = upper.required | lower.required | bassBit;
  const voicesNeeded = minimumVoices(lower, bassBit) + (spec.lower ? minimumVoices(upper) : 0);
  if (voicesNeeded > tuning.stringCount) return;
  const referencePosition = handPosition(reference);
  const positions = Array.from({ length: fretCount }, (_, i) => i + 1)
    .sort((a, b) => Math.abs(a - referencePosition) - Math.abs(b - referencePosition));
  const frets: Fret[] = Array<Fret>(tuning.stringCount).fill(null);

  for (const position of positions) {
    const shift = Math.abs(position - referencePosition);
    if (shift > maxMotion()) break;
    const choices = tuning.midiNotes.map((open, index) => {
      const previous = reference[index]!;
      const options = [{ fret: null as Fret, bit: 0, motion: stringMotion(previous, null) }];
      const add = (fret: number) => {
        const bit = 1 << ((open + fret) % 12);
        if (bit & allowed) options.push({ fret, bit, motion: stringMotion(previous, fret) });
      };
      add(0);
      for (let fret = position; fret <= Math.min(position + 3, fretCount); fret++) add(fret);
      return options.sort((a, b) => a.motion - b.motion);
    });
    const remaining = [0];
    for (let i = choices.length - 1; i >= 0; i--) {
      remaining.unshift(choices[i]!.reduce((mask, stop) => mask | stop.bit, remaining[0]!));
    }
    function place(string: number, mask: number, motion: number, voices: number) {
      // Future stops can only add movement. The pitch mask also prunes impossible extensions.
      if (voices + frets.length - string < voicesNeeded || (required & ~(mask | remaining[string]!)) !== 0) return;
      if (string === frets.length) {
        const score = scoreShape(frets, tuning, spec, position);
        if (score !== null && isChordShapeValid(spec, tuning, { frets }, fretCount)) offer(frets, score, motion);
        return;
      }
      for (const stop of choices[string]!) {
        if (motion + stop.motion > maxMotion()) break;
        frets[string] = stop.fret;
        place(string + 1, mask | stop.bit, motion + stop.motion, voices + Number(stop.fret !== null));
      }
    }
    place(0, 0, shift, 0);
  }
}

/** Returns distinct, playable shapes across four-fret hand positions on the current neck. */
export function findChordVoicings(
  spec: ChordSpec, tuning: GuitarTuningConfig, limit = 16, fretCount: FretCountOption = NUM_FRETS,
  referenceFrets?: readonly Fret[] | null,
): ChordShape[] {
  if (limit <= 0) return [];
  const reference = referenceFrets?.length === tuning.stringCount && referenceFrets.some((f) => f !== null)
    && referenceFrets.every((f) => f === null || (Number.isInteger(f) && f >= 0 && f <= fretCount))
    ? referenceFrets : null;
  const ranked: { shape: ChordShape; score: number; motion: number }[] = [];
  const seen = new Set<string>();
  const offer = (frets: readonly Fret[], score: number, motion = 0) => {
    const worst = ranked.at(-1);
    if (worst && ranked.length >= limit && (motion > worst.motion || (motion === worst.motion && score >= worst.score))) return;
    if (fingerCount(frets) > 4) return;
    const key = frets.join(',');
    if (seen.has(key)) return;
    seen.add(key);
    const index = ranked.findIndex((entry) => entry.motion > motion || (entry.motion === motion && entry.score > score));
    ranked.splice(index < 0 ? ranked.length : index, 0, { shape: { frets: [...frets] }, score, motion });
    if (ranked.length > limit) ranked.pop();
  };
  preferredShapes(spec, tuning, fretCount).forEach(({ frets }, index) => {
    const motion = reference ? chordShapeDistance(reference, frets) : 0;
    offer(frets, index - 1000, motion);
  });

  if (reference) {
    visitNearbyShapes(spec, tuning, fretCount, reference, offer,
      () => ranked.length < limit ? Infinity : ranked.at(-1)!.motion);
    return ranked.map((entry) => entry.shape);
  }

  const bass = bassPitchClass(spec);
  const bottomSets = memberSets(layerTones(spec.lower ?? spec), bass);
  const topSets = spec.lower ? memberSets(layerTones(spec)) : [[]];
  const plans: Voice[][] = [];
  for (const bottom of bottomSets) {
    for (const top of topSets) {
      if (bottom.length + top.length > tuning.stringCount) continue;
      plans.push([
        { pc: bass, upper: false },
        ...bottom.filter((pc) => pc !== bass).map((pc) => ({ pc, upper: false })),
        ...top.map((pc) => ({ pc, upper: true })),
      ]);
    }
  }
  const frets: Fret[] = Array<Fret>(tuning.stringCount).fill(null);

  for (let start = 1; start <= fretCount; start++) {
    const stops = Array.from({ length: 12 }, (): Stop[] => []);
    tuning.midiNotes.forEach((open, string) => {
      const add = (fret: number) => {
        const midi = open + fret;
        stops[midi % 12]!.push({ string, fret, midi });
      };
      add(0);
      for (let fret = start; fret <= Math.min(fretCount, start + 3); fret++) add(fret);
    });

    for (const plan of plans) {
      if (plan.some((voice) => !stops[voice.pc]!.length)) continue;
      // Bass first, then the most constrained chord members first.
      const ordered = [plan[0]!, ...plan.slice(1).sort((a, b) => stops[a.pc]!.length - stops[b.pc]!.length)];
      const place = (i: number, bassMidi: number, lowerMax: number, upperMin: number) => {
        if (i === ordered.length) {
          const score = scoreShape(frets, tuning, spec, start);
          if (score !== null) offer(frets, score);
          return;
        }
        const voice = ordered[i]!;
        for (const stop of stops[voice.pc]!) {
          if (frets[stop.string] !== null || (i > 0 && stop.midi <= bassMidi)) continue;
          if (voice.upper ? stop.midi <= lowerMax : stop.midi >= upperMin) continue;
          if (spec.spacing === 'close' && i > 0 && stop.midi - bassMidi > 12) continue;
          frets[stop.string] = stop.fret;
          place(i + 1, i === 0 ? stop.midi : bassMidi,
            voice.upper ? lowerMax : Math.max(lowerMax, stop.midi),
            voice.upper ? Math.min(upperMin, stop.midi) : upperMin);
          frets[stop.string] = null;
        }
      };
      place(0, 0, -Infinity, Infinity);
    }
  }
  return ranked.map((r) => r.shape);
}
