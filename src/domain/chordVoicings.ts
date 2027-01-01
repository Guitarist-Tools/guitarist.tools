import { maxReachableFret, type HandSpanCalibration } from './handSpan';
import { NUM_FRETS } from './music';
import type { FretCountOption } from './modes/types';
import { OPEN_CHORDS } from './openChordCatalog';
import { DEFAULT_GUITAR_TUNING_CONFIG, type GuitarTuningConfig } from './tuning';
import {
  bassPitchClass,
  fingerCount,
  fitsSpacing,
  isChordShapeValid,
  layerTones,
  validRootPolicy,
  type ChordQualityId,
  type ChordShape,
  type ChordSpec,
  type Fret,
  type LayerTones,
} from './chordCatalog';

export {
  CHORD_NOTE_NAMES,
  CHORD_QUALITIES,
  DEFAULT_CHORD_SPEC,
  computeFretWindow,
  formatChordNote,
  formatChordRoot,
  formatChordSymbol,
  formatFretTab,
  getChordQuality,
  isChordShapeValid,
  type ChordQualityId,
  type ChordShape,
  type ChordSpacing,
  type ChordSpec,
} from './chordCatalog';

interface ShapeTemplate {
  readonly root: number;
  readonly quality: ChordQualityId;
  readonly frets: readonly Fret[];
}

interface Stop {
  readonly string: number;
  readonly fret: number;
  readonly midi: number;
}

interface Voice {
  readonly pc: number;
  readonly upper: boolean;
}

interface StringChoice {
  readonly fret: Fret;
  readonly bit: number;
  readonly motion: number;
}

type ShapeOffer = (frets: readonly Fret[], score: number, motion?: number) => void;

const OPEN_QUALITIES: Record<keyof typeof OPEN_CHORDS, ChordQualityId> = {
  C: 'major', D: 'major', E: 'major', F: 'major', G: 'major', A: 'major',
  Am: 'minor', Em: 'minor', Dm: 'minor', C7: '7', D7: '7', E7: '7', A7: '7',
  B7: '7', G7: '7', Cadd9: 'add9', Fmaj7: 'maj7',
};

// Movable jazz fingerings, written first string first. All templates are checked against
// actual MIDI pitches, bass, spacing and finger reach after transposition.
const SHAPE_TEMPLATES: readonly ShapeTemplate[] = [
  ...Object.values(OPEN_CHORDS).map((c) => ({ root: c.rootPc, quality: OPEN_QUALITIES[c.id], frets: c.frets })),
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

function preferredShapes(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  fretCount: FretCountOption,
  handSpan?: HandSpanCalibration,
): ChordShape[] {
  if (spec.lower || tuning.stringCount < 6) return [];
  const standard = DEFAULT_GUITAR_TUNING_CONFIG.midiNotes;
  const detune = tuning.midiNotes[0]! - standard[0]!;
  if (!standard.every((midi, i) => tuning.midiNotes[i]! - midi === detune)) return [];
  const matches: ChordShape[] = [];
  for (const template of SHAPE_TEMPLATES) {
    if (template.quality !== spec.quality) continue;
    const shift = ((spec.rootPc - template.root - detune) % 12 + 12) % 12;
    for (const offset of [shift - 12, shift]) {
      const frets = template.frets.map((f) => (f === null ? null : f + offset));
      while (frets.length < tuning.stringCount) frets.push(null);
      if (isChordShapeValid(spec, tuning, { frets }, fretCount, handSpan)) matches.push({ frets });
    }
  }
  return matches.sort((a, b) => Math.max(...a.frets.map((f) => f ?? 0)) - Math.max(...b.frets.map((f) => f ?? 0)));
}

/** Enumerate one occurrence of each selected chord member in each layer. */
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

function scoreShape(
  frets: readonly Fret[],
  tuning: GuitarTuningConfig,
  spec: ChordSpec,
  position: number,
): number | null {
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
  const span = Math.max(0, maxFret - minFret);
  const stretchPenalty = Math.max(0, span - 3) * 1.4;
  return position * 0.8 + skips * 2 + span + stretchPenalty
    + Math.abs(voices - (spec.lower ? 6 : 4)) * 0.6;
}

/** Lowest stopped fret. A shape made entirely of open strings uses first position. */
export function handPosition(frets: readonly Fret[]): number {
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

const MAX_WIDE_SPAN_NODES_PER_POSITION = 50_000;

function buildStringChoices(
  tuning: GuitarTuningConfig,
  reference: readonly Fret[],
  position: number,
  fretCount: FretCountOption,
  allowed: number,
  handSpan?: HandSpanCalibration,
): StringChoice[][] {
  const maxFret = maxReachableFret(position, fretCount, handSpan);
  return tuning.midiNotes.map((open, index) => {
    const previous = reference[index]!;
    const options: StringChoice[] = [{ fret: null, bit: 0, motion: stringMotion(previous, null) }];
    const add = (fret: number) => {
      const bit = 1 << ((open + fret) % 12);
      if (bit & allowed) options.push({ fret, bit, motion: stringMotion(previous, fret) });
    };
    add(0);
    for (let fret = position; fret <= maxFret; fret++) add(fret);
    return options.sort((a, b) => a.motion - b.motion);
  });
}

function buildRemainingMasks(choices: readonly (readonly StringChoice[])[]): number[] {
  const remaining = [0];
  for (let i = choices.length - 1; i >= 0; i--) {
    remaining.unshift(choices[i]!.reduce((mask, stop) => mask | stop.bit, remaining[0]!));
  }
  return remaining;
}

/** Search actual string assignments so doubled notes in the original shape can stay put. */
function visitNearbyShapes(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  fretCount: FretCountOption,
  reference: readonly Fret[],
  handPositions: readonly number[],
  offer: ShapeOffer,
  maxMotion: () => number,
  handSpan?: HandSpanCalibration,
) {
  const upper = layerTones(spec);
  const lower = spec.lower ? layerTones(spec.lower) : upper;
  const bassBit = 1 << bassPitchClass(spec);
  const allowed = upper.allowed | lower.allowed | bassBit;
  const required = upper.required | lower.required | bassBit;
  const voicesNeeded = minimumVoices(lower, bassBit) + (spec.lower ? minimumVoices(upper) : 0);
  if (voicesNeeded > tuning.stringCount) return;

  const referencePosition = handPosition(reference);
  const positions = [...handPositions]
    .sort((a, b) => Math.abs(a - referencePosition) - Math.abs(b - referencePosition));
  const frets: Fret[] = Array<Fret>(tuning.stringCount).fill(null);

  for (const position of positions) {
    const shift = Math.abs(position - referencePosition);
    if (shift > maxMotion()) break;
    const choices = buildStringChoices(tuning, reference, position, fretCount, allowed, handSpan);
    const remaining = buildRemainingMasks(choices);
    const wideSpan = maxReachableFret(position, fretCount, handSpan) - position > 3;
    let nodes = 0;

    const place = (string: number, mask: number, motion: number, voices: number) => {
      if (wideSpan && ++nodes > MAX_WIDE_SPAN_NODES_PER_POSITION) return;
      // Future stops can only add movement. The pitch mask also prunes impossible extensions.
      if (voices + frets.length - string < voicesNeeded || (required & ~(mask | remaining[string]!)) !== 0) return;
      if (string === frets.length) {
        const score = scoreShape(frets, tuning, spec, position);
        if (score !== null && isChordShapeValid(spec, tuning, { frets }, fretCount, handSpan)) offer(frets, score, motion);
        return;
      }
      for (const stop of choices[string]!) {
        if (motion + stop.motion > maxMotion()) break;
        frets[string] = stop.fret;
        place(string + 1, mask | stop.bit, motion + stop.motion, voices + Number(stop.fret !== null));
      }
    };
    place(0, 0, shift, 0);
  }
}

function buildVoicePlans(spec: ChordSpec, stringCount: number): Voice[][] {
  const bass = bassPitchClass(spec);
  const bottomSets = memberSets(layerTones(spec.lower ?? spec), bass);
  const topSets = spec.lower ? memberSets(layerTones(spec)) : [[]];
  const plans: Voice[][] = [];
  for (const bottom of bottomSets) {
    for (const top of topSets) {
      if (bottom.length + top.length > stringCount) continue;
      plans.push([
        { pc: bass, upper: false },
        ...bottom.filter((pc) => pc !== bass).map((pc) => ({ pc, upper: false })),
        ...top.map((pc) => ({ pc, upper: true })),
      ]);
    }
  }
  return plans;
}

function searchAllPositions(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  fretCount: FretCountOption,
  offer: ShapeOffer,
  handSpan?: HandSpanCalibration,
) {
  const plans = buildVoicePlans(spec, tuning.stringCount);
  const frets: Fret[] = Array<Fret>(tuning.stringCount).fill(null);

  for (let start = 1; start <= fretCount; start++) {
    const maxFret = maxReachableFret(start, fretCount, handSpan);
    const stops = Array.from({ length: 12 }, (): Stop[] => []);
    tuning.midiNotes.forEach((open, string) => {
      const add = (fret: number) => {
        const midi = open + fret;
        stops[midi % 12]!.push({ string, fret, midi });
      };
      add(0);
      for (let fret = start; fret <= maxFret; fret++) add(fret);
    });

    for (const plan of plans) {
      if (plan.some((voice) => !stops[voice.pc]!.length)) continue;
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
          place(
            i + 1,
            i === 0 ? stop.midi : bassMidi,
            voice.upper ? lowerMax : Math.max(lowerMax, stop.midi),
            voice.upper ? Math.min(upperMin, stop.midi) : upperMin,
          );
          frets[stop.string] = null;
        }
      };
      place(0, 0, -Infinity, Infinity);
    }
  }
}

/** Returns distinct, playable shapes across hand positions on the current neck. */
export function findChordVoicings(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  limit = 16,
  fretCount: FretCountOption = NUM_FRETS,
  referenceFrets?: readonly Fret[] | null,
  handPositions?: readonly number[],
  accept?: (frets: readonly Fret[]) => boolean,
  handSpan?: HandSpanCalibration,
): ChordShape[] {
  if (limit <= 0 || !validRootPolicy(spec)) return [];
  const positions = handPositions ?? Array.from({ length: fretCount }, (_, i) => i + 1);
  // Bounded searches need doubled voices too: adding a stop can put the hand inside the window.
  const fallback = handPositions ? Array<Fret>(tuning.stringCount).fill(null) : null;
  const reference = referenceFrets?.length === tuning.stringCount
    && referenceFrets.some((f) => f !== null)
    && referenceFrets.every((f) => f === null || (Number.isInteger(f) && f >= 0 && f <= fretCount))
    ? referenceFrets : fallback;

  const ranked: { shape: ChordShape; score: number; motion: number }[] = [];
  const all = limit === Infinity;
  const seen = new Set<string>();
  const offer: ShapeOffer = (frets, score, motion = 0) => {
    const worst = ranked.at(-1);
    if (worst && ranked.length >= limit && (motion > worst.motion || (motion === worst.motion && score >= worst.score))) return;
    if (fingerCount(frets) > 4 || (accept && !accept(frets))) return;
    const key = frets.join(',');
    if (seen.has(key)) return;
    seen.add(key);
    // Full catalogs can have thousands of entries. Defer sorting until the search is complete.
    const index = all ? -1 : ranked.findIndex((entry) => entry.motion > motion || (entry.motion === motion && entry.score > score));
    const entry = { shape: { frets: [...frets] }, score, motion };
    if (index < 0) ranked.push(entry);
    else ranked.splice(index, 0, entry);
    if (ranked.length > limit) ranked.pop();
  };

  preferredShapes(spec, tuning, fretCount, handSpan).forEach(({ frets }, index) => {
    if (positions.includes(handPosition(frets))) {
      offer(frets, index - 1000, reference ? chordShapeDistance(reference, frets) : 0);
    }
  });

  if (reference) {
    visitNearbyShapes(spec, tuning, fretCount, reference, positions, offer,
      () => (ranked.length < limit ? Infinity : ranked.at(-1)!.motion), handSpan);
  } else {
    searchAllPositions(spec, tuning, fretCount, offer, handSpan);
  }
  if (all) ranked.sort((a, b) => a.motion - b.motion || a.score - b.score);
  return ranked.map((entry) => entry.shape);
}
