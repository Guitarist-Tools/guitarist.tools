import { maxReachableFret, type HandSpanCalibration } from './handSpan';
import { NUM_FRETS } from './music';
import type { FretCountOption } from './modes/types';
import { OPEN_CHORDS } from './openChordCatalog';
import { DEFAULT_GUITAR_TUNING_CONFIG, type GuitarTuningConfig } from './tuning';
import { identifyVoicingFamilies, type VoicingFamilyKind } from './voicingFamily';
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

export interface VoicingSearchOptions {
  readonly handSpan?: HandSpanCalibration;
  readonly topMidi?: number;
  readonly followNotes?: readonly number[];
  readonly voicingFamily?: VoicingFamilyKind;
  readonly deadlineMs?: number;
}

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

function highestSoundingMidi(frets: readonly Fret[], tuning: GuitarTuningConfig): number {
  let highest = -Infinity;
  for (let i = 0; i < frets.length; i++) {
    const fret = frets[i];
    if (fret !== null && fret !== undefined) {
      highest = Math.max(highest, tuning.midiNotes[i]! + fret);
    }
  }
  return highest;
}

/**
 * Penalizes grips whose hand window makes trailing melody notes awkward or unreachable
 * without dropping lower voices. Returns `0` when no follow notes are supplied.
 */
export function followNotesCost(
  frets: readonly Fret[],
  followNotes: readonly number[] | undefined,
  tuning: GuitarTuningConfig,
  fretCount: FretCountOption = NUM_FRETS,
  handSpan?: HandSpanCalibration,
): number {
  if (!followNotes?.length) return 0;
  let minFret = Infinity;
  let topStringIndex = frets.length;
  for (let i = 0; i < frets.length; i++) {
    const fret = frets[i];
    if (fret === null || fret === undefined) continue;
    if (fret > 0) minFret = Math.min(minFret, fret);
    if (i < topStringIndex) topStringIndex = i;
  }
  if (topStringIndex === frets.length) return Infinity;
  const effectiveMin = Number.isFinite(minFret) ? minFret : 1;
  const maxReach = maxReachableFret(effectiveMin, fretCount, handSpan);

  let total = 0;
  for (const midi of followNotes) {
    let best = Infinity;
    for (let string = 0; string < tuning.midiNotes.length; string++) {
      const fret = midi - tuning.midiNotes[string]!;
      if (fret < 0 || fret > fretCount) continue;
      let cost: number;
      if (fret === 0 || (fret >= effectiveMin && fret <= maxReach)) {
        cost = string <= topStringIndex
          ? (fret === 0 ? 0 : 0.2 * Math.abs(fret - effectiveMin))
          : 2.5;
      } else {
        const shift = fret < effectiveMin ? effectiveMin - fret : fret - maxReach;
        cost = shift <= 2 ? 4 + 3 * shift : 25 + 4 * shift;
      }
      if (cost < best) best = cost;
      if (best === 0) break;
    }
    if (!Number.isFinite(best)) return Infinity;
    total += best;
  }
  return total;
}

function preferredShapes(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  fretCount: FretCountOption,
  handSpan?: HandSpanCalibration,
  topMidi?: number,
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
      if (topMidi !== undefined && highestSoundingMidi(frets, tuning) !== topMidi) continue;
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
  fretCount: FretCountOption,
  handSpan?: HandSpanCalibration,
  topMidi?: number,
  followNotes?: readonly number[],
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
  if (topMidi !== undefined && highestPitch !== topMidi) return null;
  if (!fitsSpacing(spec.spacing, highestPitch - lowestPitch)) return null;
  const followPenalty = followNotes?.length
    ? followNotesCost(frets, followNotes, tuning, fretCount, handSpan)
    : 0;
  if (!Number.isFinite(followPenalty)) return null;
  const skips = lastString - firstString + 1 - voices;
  const span = Math.max(0, maxFret - minFret);
  const stretchPenalty = Math.max(0, span - 3) * 1.4;
  return position * 0.8 + skips * 2 + span + stretchPenalty + followPenalty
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
  topMidi?: number,
): StringChoice[][] {
  const maxFret = maxReachableFret(position, fretCount, handSpan);
  return tuning.midiNotes.map((open, index) => {
    const previous = reference[index]!;
    const options: StringChoice[] = [{ fret: null, bit: 0, motion: stringMotion(previous, null) }];
    const add = (fret: number) => {
      const midi = open + fret;
      if (topMidi !== undefined && midi > topMidi) return;
      const bit = 1 << (midi % 12);
      if (bit & allowed) options.push({ fret, bit, motion: stringMotion(previous, fret) });
    };
    add(0);
    for (let fret = position; fret <= maxFret; fret++) add(fret);
    return options.sort((a, b) => a.motion - b.motion);
  });
}

function buildRemainingTopFlags(
  tuning: GuitarTuningConfig,
  choices: readonly (readonly StringChoice[])[],
  topMidi: number | undefined,
): boolean[] {
  const remaining = [false];
  for (let i = choices.length - 1; i >= 0; i--) {
    const canHitTop = topMidi !== undefined && choices[i]!.some(
      (stop) => stop.fret !== null && tuning.midiNotes[i]! + stop.fret === topMidi,
    );
    remaining.unshift(remaining[0]! || canHitTop);
  }
  return remaining;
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
  topMidi?: number,
  followNotes?: readonly number[],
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
    const choices = buildStringChoices(tuning, reference, position, fretCount, allowed, handSpan, topMidi);
    const remaining = buildRemainingMasks(choices);
    const remainingTop = topMidi !== undefined ? buildRemainingTopFlags(tuning, choices, topMidi) : null;
    if (remainingTop && !remainingTop[0]) continue;
    const wideSpan = maxReachableFret(position, fretCount, handSpan) - position > 3;
    let nodes = 0;

    const place = (string: number, mask: number, motion: number, voices: number, hasTop: boolean) => {
      if (wideSpan && ++nodes > MAX_WIDE_SPAN_NODES_PER_POSITION) return;
      // Future stops can only add movement. The pitch mask also prunes impossible extensions.
      if (voices + frets.length - string < voicesNeeded || (required & ~(mask | remaining[string]!)) !== 0) return;
      if (remainingTop && !hasTop && !remainingTop[string]) return;
      if (string === frets.length) {
        if (topMidi !== undefined && !hasTop) return;
        const score = scoreShape(frets, tuning, spec, position, fretCount, handSpan, topMidi, followNotes);
        if (score !== null && isChordShapeValid(spec, tuning, { frets }, fretCount, handSpan)) offer(frets, score, motion);
        return;
      }
      for (const stop of choices[string]!) {
        if (motion + stop.motion > maxMotion()) break;
        frets[string] = stop.fret;
        const nextHasTop = hasTop || (topMidi !== undefined && stop.fret !== null
          && tuning.midiNotes[string]! + stop.fret === topMidi);
        place(string + 1, mask | stop.bit, motion + stop.motion, voices + Number(stop.fret !== null), nextHasTop);
      }
    };
    place(0, 0, shift, 0, false);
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
  topMidi?: number,
  followNotes?: readonly number[],
  voicingFamily?: VoicingFamilyKind,
  accept?: (frets: readonly Fret[]) => boolean,
  deadlineMs?: number,
) {
  if (voicingFamily && spec.lower) return;
  if (voicingFamily === 'shell' && (spec.rootless || bassPitchClass(spec) !== spec.rootPc)) return;
  const topPc = topMidi === undefined ? -1 : ((topMidi % 12) + 12) % 12;
  const plans = buildVoicePlans(spec, tuning.stringCount)
    .filter((plan) => {
      if (topMidi !== undefined && !plan.some((voice) => voice.pc === topPc)) return false;
      if (voicingFamily === 'drop2' || voicingFamily === 'drop3') return plan.length === 4;
      if (voicingFamily === 'shell' || voicingFamily === 'quartal') return plan.length >= 3;
      return true;
    });
  if (!plans.length) return;
  const frets: Fret[] = Array<Fret>(tuning.stringCount).fill(null);

  for (let start = 1; start <= fretCount; start++) {
    if (deadlineMs !== undefined && Date.now() > deadlineMs) return;
    const maxFret = maxReachableFret(start, fretCount, handSpan);
    const wideSpan = maxFret - start > 3;
    let nodes = 0;
    const stops = Array.from({ length: 12 }, (): Stop[] => []);
    const topStops: Stop[] | null = topMidi === undefined ? null : [];
    tuning.midiNotes.forEach((open, string) => {
      const add = (fret: number) => {
        const midi = open + fret;
        if (topMidi !== undefined && midi > topMidi) return;
        const stop = { string, fret, midi };
        stops[midi % 12]!.push(stop);
        if (topStops && midi === topMidi) topStops.push(stop);
      };
      add(0);
      for (let fret = start; fret <= maxFret; fret++) add(fret);
    });
    if (topStops && !topStops.length) continue;

    for (const plan of plans) {
      if (wideSpan && nodes > MAX_WIDE_SPAN_NODES_PER_POSITION) break;
      if (deadlineMs !== undefined && Date.now() > deadlineMs) return;
      if (plan.some((voice) => !stops[voice.pc]!.length)) continue;
      const topCount = topMidi === undefined ? 0 : plan.filter((voice) => voice.pc === topPc).length;
      const pinnedTop = topCount === 1;
      const rest = plan.slice(1).sort((a, b) => {
        if (pinnedTop) {
          if (a.pc === topPc && b.pc !== topPc) return -1;
          if (b.pc === topPc && a.pc !== topPc) return 1;
        }
        return stops[a.pc]!.length - stops[b.pc]!.length;
      });
      const ordered = [plan[0]!, ...rest];
      const place = (i: number, bassMidi: number, lowerMax: number, upperMin: number, hasTop: boolean) => {
        if (wideSpan && ++nodes > MAX_WIDE_SPAN_NODES_PER_POSITION) return;
        if (deadlineMs !== undefined && (nodes & 1023) === 0 && Date.now() > deadlineMs) return;
        if (i === ordered.length) {
          if (topMidi !== undefined && !hasTop) return;
          if (fingerCount(frets) > 4 || (accept && !accept(frets))) return;
          if (voicingFamily && !identifyVoicingFamilies(spec, tuning, frets).some((f) => f.kind === voicingFamily)) return;
          const score = scoreShape(frets, tuning, spec, start, fretCount, handSpan, topMidi, followNotes);
          if (score !== null) offer(frets, score);
          return;
        }
        const voice = ordered[i]!;
        const candidates = pinnedTop && voice.pc === topPc ? topStops! : stops[voice.pc]!;
        for (const stop of candidates) {
          if (frets[stop.string] !== null || (i > 0 && stop.midi <= bassMidi)) continue;
          if (voice.upper ? stop.midi <= lowerMax : stop.midi >= upperMin) continue;
          if (spec.spacing === 'close' && i > 0 && stop.midi - bassMidi > 12) continue;
          frets[stop.string] = stop.fret;
          place(
            i + 1,
            i === 0 ? stop.midi : bassMidi,
            voice.upper ? lowerMax : Math.max(lowerMax, stop.midi),
            voice.upper ? Math.min(upperMin, stop.midi) : upperMin,
            hasTop || (topMidi !== undefined && stop.midi === topMidi),
          );
          frets[stop.string] = null;
          if (wideSpan && nodes > MAX_WIDE_SPAN_NODES_PER_POSITION) return;
        }
      };
      place(0, 0, -Infinity, Infinity, false);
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
  searchOptions?: VoicingSearchOptions,
): ChordShape[] {
  if (limit <= 0 || !validRootPolicy(spec)) return [];
  const effectiveHandSpan = searchOptions?.handSpan ?? handSpan;
  const topMidi = searchOptions?.topMidi;
  const followNotes = searchOptions?.followNotes;
  const voicingFamily = searchOptions?.voicingFamily;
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
    if (voicingFamily && !identifyVoicingFamilies(spec, tuning, frets).some((f) => f.kind === voicingFamily)) return;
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

  preferredShapes(spec, tuning, fretCount, effectiveHandSpan, topMidi).forEach(({ frets }, index) => {
    if (positions.includes(handPosition(frets))) {
      const followPenalty = followNotes?.length
        ? followNotesCost(frets, followNotes, tuning, fretCount, effectiveHandSpan)
        : 0;
      if (!Number.isFinite(followPenalty)) return;
      offer(frets, index - 1000 + followPenalty, reference ? chordShapeDistance(reference, frets) : 0);
    }
  });

  if (reference) {
    visitNearbyShapes(spec, tuning, fretCount, reference, positions, offer,
      () => (ranked.length < limit ? Infinity : ranked.at(-1)!.motion),
      effectiveHandSpan, topMidi, followNotes);
  } else {
    searchAllPositions(
      spec,
      tuning,
      fretCount,
      offer,
      effectiveHandSpan,
      topMidi,
      followNotes,
      voicingFamily,
      accept,
      searchOptions?.deadlineMs,
    );
  }
  if (all) ranked.sort((a, b) => a.motion - b.motion || a.score - b.score);
  return ranked.map((entry) => entry.shape);
}
