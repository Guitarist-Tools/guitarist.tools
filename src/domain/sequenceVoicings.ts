import { bassPitchClass, getChordQuality, type ChordShape, type ChordSpec } from './chordCatalog';
import type { ChordSequence, SequenceChord } from './chordSequence';
import { withChordShape } from './chordTranspose';
import { chordShapeDistance, findChordVoicings, handPosition, isChordShapeValid } from './chordVoicings';
import type { FretCountOption } from './modes/types';
import type { GuitarTuningConfig } from './tuning';

export interface VoicingOptions {
  spacing?: ChordSpec['spacing'] | 'written';
  bass?: 'free' | 'keep' | 'root';
  priority?: 'voices' | 'hand';
  loop?: boolean;
  range?: readonly [number, number];
  /** One-based physical string numbers. Omit for the entire instrument. */
  strings?: readonly number[];
  lockedBass?: readonly string[];
  lockedGrips?: readonly string[];
}

const ALLOWED_OPTION_KEYS = new Set<string>([
  'spacing', 'bass', 'priority', 'loop', 'range', 'strings', 'lockedBass', 'lockedGrips',
]);
const VALID_SPACINGS = new Set<string>(['written', 'any', 'close', 'spread']);
const VALID_BASS_MODES = new Set<string>(['free', 'keep', 'root']);
const VALID_PRIORITIES = new Set<string>(['voices', 'hand']);
const MAX_FRET = 24;
const MAX_LOCKED_IDS = 256;
// Cap every layer, retaining alternatives from different inversions. Edge costs
// are calculated once and reused when solving for each possible starting grip.
const MAX_CHOICES = 32;

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isValidIdList(ids: unknown): boolean {
  if (ids === undefined) return true;
  return Array.isArray(ids) && ids.length <= MAX_LOCKED_IDS
    && ids.every(id => typeof id === 'string' && id.length > 0);
}

function isValidStringList(strings: unknown, maxStrings: number): boolean {
  if (strings === undefined) return true;
  if (!Array.isArray(strings) || strings.length > maxStrings) return false;
  if (!strings.every(n => isIntInRange(n, 1, maxStrings))) return false;
  return new Set(strings).size === strings.length;
}

/** Validate serialized voicing options against allowed keys, bounds, and string count. */
export function validVoicingOptions(o: unknown, maxStrings = 8): o is VoicingOptions {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  const record = o as Record<string, unknown>;
  if (!Object.keys(record).every(key => ALLOWED_OPTION_KEYS.has(key))) return false;
  const { spacing, bass, priority, loop, range, strings, lockedBass, lockedGrips } = record;
  return (spacing === undefined || (typeof spacing === 'string' && VALID_SPACINGS.has(spacing)))
    && (bass === undefined || (typeof bass === 'string' && VALID_BASS_MODES.has(bass)))
    && (priority === undefined || (typeof priority === 'string' && VALID_PRIORITIES.has(priority)))
    && (loop === undefined || typeof loop === 'boolean')
    && (range === undefined || (Array.isArray(range) && range.length === 2
      && isIntInRange(range[0], 0, MAX_FRET) && isIntInRange(range[1], range[0], MAX_FRET)))
    && isValidStringList(strings, maxStrings)
    && isValidIdList(lockedBass)
    && isValidIdList(lockedGrips);
}

/** Omit undefined fields and empty lock arrays; return undefined if no options remain. */
export function compactVoicingOptions(options?: VoicingOptions): VoicingOptions | undefined {
  if (!options) return undefined;
  const next: VoicingOptions = {};
  if (options.spacing !== undefined) next.spacing = options.spacing;
  if (options.bass !== undefined) next.bass = options.bass;
  if (options.priority !== undefined) next.priority = options.priority;
  if (options.loop !== undefined) next.loop = options.loop;
  if (options.range !== undefined) next.range = options.range;
  if (options.strings !== undefined) next.strings = options.strings;
  if (options.lockedBass?.length) next.lockedBass = options.lockedBass;
  if (options.lockedGrips?.length) next.lockedGrips = options.lockedGrips;
  return Object.keys(next).length ? next : undefined;
}

function fretsEqual(a: ChordShape['frets'] | null, b: ChordShape['frets'] | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((fret, index) => fret === b[index]);
}

export interface PruneVoicingOptionsContext {
  previousChords?: readonly SequenceChord[];
  stringCount?: number;
  unlockIds?: readonly string[];
}

/** Drop stale string selections and chord locks after tuning, chord-spec, or deletion edits. */
export function pruneVoicingOptions(
  options: VoicingOptions | undefined,
  chords: readonly SequenceChord[],
  context?: PruneVoicingOptionsContext,
): VoicingOptions | undefined {
  if (!options) return undefined;
  const chordById = new Map(chords.map(chord => [chord.id, chord]));
  const previousById = context?.previousChords
    ? new Map(context.previousChords.map(chord => [chord.id, chord]))
    : undefined;
  const unlockSet = context?.unlockIds ? new Set(context.unlockIds) : undefined;
  const next: VoicingOptions = { ...options };

  if (next.strings !== undefined && context?.stringCount !== undefined) {
    const kept = next.strings.filter(n => n >= 1 && n <= context.stringCount!);
    next.strings = !kept.length || kept.length === context.stringCount ? undefined : kept;
  }
  if (next.lockedBass !== undefined) {
    next.lockedBass = next.lockedBass.filter(id => chordById.has(id));
  }
  if (next.lockedGrips !== undefined) {
    next.lockedGrips = next.lockedGrips.filter(id => {
      if (unlockSet?.has(id)) return false;
      const current = chordById.get(id);
      if (!current?.frets) return false;
      const previous = previousById?.get(id);
      return !previous || fretsEqual(previous.frets, current.frets);
    });
  }
  return compactVoicingOptions(next);
}

type Frets = ChordShape['frets'];
interface Candidate {
  spec: ChordSpec;
  frets: Frets;
  pitches: number[];
  cost: number;
}

/** Return sorted sounding MIDI pitches for a grip in the given tuning. */
export function gripPitches(frets: Frets, tuning: GuitarTuningConfig) {
  return frets.flatMap((f, i) => f === null ? [] : [tuning.midiNotes[i]! + f]).sort((a, b) => a - b);
}

const leap = (n: number) => n + Math.max(0, n - 2) * 0.7;

/** Match ordered sounding voices without crossing. An omitted voice mustn't shift
 * every higher pair by one. Give adding/removing a voice a cost of five semitones. */
export function voiceMotion(a: readonly number[], b: readonly number[]): number {
  if (a.length === b.length) {
    let total = 0;
    for (let i = 0; i < a.length; i++) total += leap(Math.abs(a[i]! - b[i]!));
    return total;
  }
  const costs = Array.from({ length: b.length + 1 }, (_, i) => i * 5);
  for (const pitch of a) {
    let previous = costs[0]!;
    costs[0] = previous + 5;
    for (let j = 1; j <= b.length; j++) {
      const above = costs[j]!;
      costs[j] = Math.min(above + 5, costs[j - 1]! + 5, previous + leap(Math.abs(pitch - b[j - 1]!)));
      previous = above;
    }
  }
  return costs[b.length]!;
}

function movement(a: Candidate, b: Candidate, hand: boolean) {
  const motion = voiceMotion(a.pitches, b.pitches)
    + 0.45 * Math.abs(a.pitches[0]! - b.pitches[0]!)
    + 0.35 * Math.abs(a.pitches.at(-1)! - b.pitches.at(-1)!);
  const distance = chordShapeDistance(a.frets, b.frets);
  return hand ? distance + 0.2 * motion : motion + 0.2 * distance;
}

function alternatives(chord: SequenceChord, options: VoicingOptions) {
  const base = chord.spec;
  const spacing = options.spacing && options.spacing !== 'written' ? options.spacing : base.spacing;
  const spec = { ...base, spacing };
  if (base.lower || base.bassPc !== undefined) return [spec];
  const keep = options.bass === 'keep' || options.lockedBass?.includes(chord.id);
  const bass = keep ? bassPitchClass(base) : options.bass === 'root' ? base.rootPc : undefined;
  return getChordQuality(spec.quality).intervals.flatMap((_, inversion) => {
    const inverted = { ...spec, inversion };
    return bass === undefined || bassPitchClass(inverted) === bass ? [inverted] : [];
  });
}

function scoreCandidates(
  items: readonly { frets: Frets }[],
  next: ChordSpec,
  originalSpec: ChordSpec,
  originalFrets: Frets | null,
  tuning: GuitarTuningConfig,
  seen: Set<string>,
): Candidate[] {
  return items.flatMap(({ frets }) => {
    const id = frets.join(',');
    if (seen.has(id)) return [];
    seen.add(id);
    const pitches = gripPitches(frets, tuning);
    const strings = frets.flatMap((f, i) => f === null ? [] : [i]);
    const skipped = strings.at(-1)! - strings[0]! + 1 - strings.length;
    const position = handPosition(frets);
    const span = Math.max(0, Math.max(...frets.map(f => f ?? 0)) - position);
    const drift = originalFrets ? Math.abs(position - handPosition(originalFrets)) : position;
    const targetVoices = Math.min(tuning.stringCount, getChordQuality(next.quality).intervals.length, 4);
    const cost = 0.25 * drift + 0.85 * skipped + 0.18 * span
      + 1.1 * Math.abs(pitches.length - targetVoices)
      + (bassPitchClass(next) === bassPitchClass(originalSpec) ? 0 : 0.6);
    return [{ spec: next, frets, pitches, cost }];
  }).sort((a, b) => a.cost - b.cost);
}

function choices(chord: SequenceChord, tuning: GuitarTuningConfig, options: VoicingOptions,
  numFrets: FretCountOption, cache: Map<string, ChordShape[]>): Candidate[] {
  const { frets: original, spec } = chord;
  const [from, to] = options.range ?? [0, numFrets];
  const accept = (frets: Frets) => frets.every((fret, index) => fret === null ||
    (fret >= from && fret <= to && (!options.strings || options.strings.includes(index + 1))));
  if (original && options.lockedGrips?.includes(chord.id)) {
    return isChordShapeValid(spec, tuning, { frets: original }, numFrets)
      ? [{ spec, frets: original, pitches: gripPitches(original, tuning), cost: 0 }] : [];
  }
  const seen = new Set<string>();
  const groups = alternatives(chord, options).map(next => {
    const key = JSON.stringify(next);
    let shapes = cache.get(key);
    if (!shapes) {
      shapes = findChordVoicings(next, tuning, MAX_CHOICES, numFrets, null, undefined, accept);
      cache.set(key, shapes);
    }
    const items = original && accept(original) && isChordShapeValid(next, tuning, { frets: original }, numFrets)
      ? [{ frets: original }, ...shapes] : shapes;
    return scoreCandidates(items, next, spec, original, tuning, seen);
  });
  const result: Candidate[] = [];
  // A hand-picked voicing can sit outside the normal ranking window.
  for (const group of groups) {
    const index = group.findIndex(item => item.frets === original);
    if (index >= 0) result.push(...group.splice(index, 1));
  }
  for (let rank = 0; rank <= MAX_CHOICES && result.length < MAX_CHOICES; rank++) {
    for (const group of groups) {
      const item = group[rank];
      if (item) result.push(item);
      if (result.length === MAX_CHOICES) break;
    }
  }
  return result;
}

function bestPath(layers: Candidate[][], edges: number[][][], loop: boolean): Candidate[] {
  const first = layers[0]!;
  let best = Infinity;
  let path: Candidate[] = [];
  for (let start = 0; start < (loop ? first.length : 1); start++) {
    let costs = first.map((c, i) => !loop || i === start ? c.cost : Infinity);
    const previous: number[][] = [];
    for (let k = 1; k < layers.length; k++) {
      const parents: number[] = [];
      const nextCosts = layers[k]!.map((c, i) => {
        const transitions = edges[k]![i]!;
        let min = Infinity, parent = 0;
        for (let j = 0; j < costs.length; j++) {
          const cost = costs[j]! + transitions[j]!;
          if (cost < min) { min = cost; parent = j; }
        }
        parents.push(parent);
        return min + c.cost;
      });
      previous.push(parents);
      costs = nextCosts;
    }
    costs.forEach((cost, end) => {
      const total = cost + (loop ? edges[0]![start]![end]! : 0);
      if (total >= best) return;
      best = total;
      let index = end;
      path = [];
      for (let k = layers.length - 1; k >= 0; k--) {
        path[k] = layers[k]![index]!;
        if (k) index = previous[k - 1]![index]!;
      }
    });
  }
  return path;
}

/** Rank playable voice-led realizations across a chord progression and optional loop return. */
export function solveVoicings(sequence: ChordSequence, options: VoicingOptions = {}, numFrets: FretCountOption = 24) {
  const cache = new Map<string, ChordShape[]>();
  const { chords, tuning } = sequence;
  const layers = chords.map(c => choices(c, tuning, options, numFrets, cache));
  const blocked = layers.findIndex(layer => !layer.length);
  const proposals: ChordSequence[] = [];
  if (!layers.length || blocked !== -1) return { blocked, proposals, best: undefined };
  const loop = options.loop !== false && layers.length > 1;
  const edges = layers.map((layer, k) => k || loop ? layer.map(a =>
    layers[(k || layers.length) - 1]!.map(b => movement(b, a, options.priority === 'hand'))) : []);
  const signature = (steps: readonly SequenceChord[]) => steps.map(c => c.frets?.join(',')).join('|');
  const used = new Set([signature(chords)]);
  let best: ChordSequence | undefined;
  for (let attempt = 0; attempt < 6 && proposals.length < 3; attempt++) {
    const path = bestPath(layers, edges, loop);
    const result = { ...sequence, chords: path.map(({ spec, frets }, i) => {
      const chord = chords[i]!;
      if (chord.frets === frets && chord.spec === spec) return chord;
      return withChordShape({ ...chord, spec }, { frets }, tuning);
    }) };
    best ??= result;
    const key = signature(result.chords);
    if (!used.has(key)) { proposals.push(result); used.add(key); }
    // Prefer a different register or inversion on the next search, without
    // introducing random changes to a result the player has already heard.
    path.forEach((selected, i) => {
      for (const candidate of layers[i]!) {
        if (candidate === selected) candidate.cost += 12;
        else if (candidate.pitches.join() === selected.pitches.join()) candidate.cost += 6;
      }
    });
  }
  return { blocked, proposals, best };
}

/** Return up to three distinct voice-led alternatives for a chord sequence. */
export function proposeVoicings(sequence: ChordSequence, options?: VoicingOptions, numFrets?: FretCountOption) {
  return solveVoicings(sequence, options, numFrets).proposals;
}
