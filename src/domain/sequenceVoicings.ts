import { bassPitchClass, getChordQuality, type ChordShape, type ChordSpec } from './chordCatalog';
import { colorVariants, colorVariantsForMelody } from './chordColors';
import type { ChordSequence, SequenceChord } from './chordSequence';
import { withChordShape } from './chordTranspose';
import {
  chordShapeDistance,
  findChordVoicings,
  followNotesCost,
  handPosition,
  isChordShapeValid,
} from './chordVoicings';
import type { HandSpanCalibration } from './handSpan';
import type { FretCountOption } from './modes/types';
import type { GuitarTuningConfig } from './tuning';
import { identifyVoicingFamilies } from './voicingFamily';
import type { BassMotionMode, MelodyTarget, VoicingOptions } from './voicingOptions';

export {
  compactVoicingOptions,
  pruneVoicingOptions,
  validVoicingOptions,
  type BassMotionMode,
  type MelodyTarget,
  type PruneVoicingOptionsContext,
  type VoicingOptions,
} from './voicingOptions';

// Cap every layer, retaining alternatives from different inversions. Edge costs
// are calculated once and reused when solving for each possible starting grip.
const MAX_CHOICES = 32;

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

function movement(a: Candidate, b: Candidate, hand: boolean, bassMotion: BassMotionMode = 'smooth') {
  const bassDiff = Math.abs(a.pitches[0]! - b.pitches[0]!);
  const topDiff = Math.abs(a.pitches.at(-1)! - b.pitches.at(-1)!);
  let bassCost: number;
  if (bassMotion === 'walking') {
    bassCost = bassDiff === 1 || bassDiff === 2 ? 0.2
      : bassDiff === 0 ? 2.2
        : bassDiff > 5 ? 0.6 * bassDiff
          : 0.45 * bassDiff;
  } else if (bassMotion === 'free') {
    bassCost = 0;
  } else {
    bassCost = 0.45 * bassDiff;
  }
  const motion = voiceMotion(a.pitches, b.pitches) + bassCost + 0.35 * topDiff;
  const distance = chordShapeDistance(a.frets, b.frets);
  return hand ? distance + 0.2 * motion : motion + 0.2 * distance;
}

function alternatives(
  chord: SequenceChord,
  options: VoicingOptions,
  root: NonNullable<VoicingOptions['root']>,
  melodyTarget: MelodyTarget | null,
) {
  const base = chord.spec;
  const spacing = options.spacing && options.spacing !== 'written' ? options.spacing : base.spacing;
  const spec = { ...base, spacing };
  if (base.lower || base.bassPc !== undefined) return root === 'rootless' ? [] : [[spec]];
  const keep = options.bass === 'keep' || options.lockedBass?.includes(chord.id);
  const bass = keep ? bassPitchClass(base) : options.bass === 'root' ? base.rootPc : undefined;
  const colors = melodyTarget && (melodyTarget.autoExtend || options.extensions)
    ? colorVariantsForMelody(spec, melodyTarget.topMidi, root, !!options.extensions)
    : colorVariants(spec, root, !!options.extensions);
  // Rootless variants can already carry different low notes. Expand each family once.
  const families = new Map<string, ChordSpec[]>();
  for (const color of colors) {
    const key = color.quality + (color.rootless ? '-rootless' : '');
    if (families.has(key)) continue;
    families.set(key, getChordQuality(color.quality).intervals.flatMap((_, inversion) => {
      if (color.rootless && inversion === 0) return [];
      const inverted = { ...color, inversion };
      return bass === undefined || bassPitchClass(inverted) === bass ? [inverted] : [];
    }));
  }
  return [...families.values()];
}

function roundRobin(groups: Candidate[][], size: number) {
  const result: Candidate[] = [];
  for (let rank = 0; result.length < size; rank++) {
    const before = result.length;
    for (const group of groups) {
      const item = group[rank];
      if (item) result.push(item);
      if (result.length === size) break;
    }
    if (result.length === before) break;
  }
  return result;
}

function scoreCandidates(
  items: readonly { frets: Frets }[],
  next: ChordSpec,
  originalSpec: ChordSpec,
  originalPosition: number | null,
  tuning: GuitarTuningConfig,
  seen: Set<string>,
  numFrets: FretCountOption,
  handSpan?: HandSpanCalibration,
  melodyTarget?: MelodyTarget | null,
): Candidate[] {
  const members = getChordQuality(next.quality).intervals.length - (next.rootless ? 1 : 0);
  const targetVoices = Math.min(tuning.stringCount, members, 4);
  const followNotes = melodyTarget?.followNotes;
  return items.flatMap(({ frets }) => {
    const id = frets.join(',');
    if (seen.has(id)) return [];
    seen.add(id);
    const pitches = gripPitches(frets, tuning);
    const followPenalty = followNotes?.length
      ? followNotesCost(frets, followNotes, tuning, numFrets, handSpan)
      : 0;
    if (!Number.isFinite(followPenalty)) return [];
    const strings = frets.flatMap((f, i) => f === null ? [] : [i]);
    const skipped = strings.at(-1)! - strings[0]! + 1 - strings.length;
    const position = handPosition(frets);
    const span = Math.max(0, Math.max(...frets.map(f => f ?? 0)) - position);
    const stretchPenalty = Math.max(0, span - 3) * 1.4;
    const drift = originalPosition !== null ? Math.abs(position - originalPosition) : position;
    const cost = 0.25 * drift + 0.85 * skipped + 0.18 * span + stretchPenalty + followPenalty
      + 1.1 * Math.abs(pitches.length - targetVoices)
      + (bassPitchClass(next) === bassPitchClass(originalSpec) ? 0 : 0.6)
      + (next.quality === originalSpec.quality ? 0 : 0.5)
      + (!!next.rootless === !!originalSpec.rootless ? 0 : 0.5);
    return [{ spec: next, frets, pitches, cost }];
  }).sort((a, b) => a.cost - b.cost);
}

function choices(
  chord: SequenceChord,
  tuning: GuitarTuningConfig,
  options: VoicingOptions,
  numFrets: FretCountOption,
  cache: Map<string, ChordShape[]>,
  handSpan?: HandSpanCalibration,
  melodyTarget: MelodyTarget | null = null,
  deadlineMs?: number,
): Candidate[] {
  const { frets: original, spec } = chord;
  const root = options.root ?? (spec.rootless ? 'rootless' : 'include');
  if (root === 'rootless' && options.bass === 'root') return [];
  const [from, to] = options.range ?? [0, numFrets];
  const topMidi = melodyTarget?.topMidi;
  const followNotes = melodyTarget?.followNotes;
  const voicingFamily = options.voicingFamily;
  const accept = (frets: Frets) => frets.every((fret, index) => fret === null ||
    (fret >= from && fret <= to && (!options.strings || options.strings.includes(index + 1))));
  const matchesTarget = (targetSpec: ChordSpec, frets: Frets) =>
    (topMidi === undefined || gripPitches(frets, tuning).at(-1) === topMidi)
    && (!voicingFamily || identifyVoicingFamilies(targetSpec, tuning, frets).some(f => f.kind === voicingFamily));
  if (original && options.lockedGrips?.includes(chord.id)) {
    if (root !== 'optional' && (root === 'rootless') !== !!spec.rootless) return [];
    return isChordShapeValid(spec, tuning, { frets: original }, numFrets, handSpan)
      && matchesTarget(spec, original)
      ? [{ spec, frets: original, pitches: gripPitches(original, tuning), cost: 0 }] : [];
  }
  const seen = new Set<string>();
  const result: Candidate[] = [];
  const originalPosition = original ? handPosition(original) : null;
  function inversionChoices(next: ChordSpec) {
    const key = JSON.stringify([next, topMidi, followNotes]);
    let shapes = cache.get(key);
    if (!shapes) {
      shapes = findChordVoicings(
        next,
        tuning,
        MAX_CHOICES,
        numFrets,
        null,
        undefined,
        accept,
        handSpan,
        { handSpan, topMidi, followNotes, voicingFamily, deadlineMs },
      );
      cache.set(key, shapes);
    }
    const items = original && accept(original)
      && isChordShapeValid(next, tuning, { frets: original }, numFrets, handSpan)
      && matchesTarget(next, original)
      ? [{ frets: original }, ...shapes] : shapes;
    const group = scoreCandidates(items, next, spec, originalPosition, tuning, seen, numFrets, handSpan, melodyTarget);
    // A hand-picked voicing can sit outside the normal ranking window.
    const index = group.findIndex(item => item.frets === original);
    if (index >= 0) result.push(...group.splice(index, 1));
    return group;
  }
  // Avoid spending every slot on the first few qualities when many colors are enabled.
  const ranked = alternatives(chord, options, root, melodyTarget)
    .map(family => roundRobin(family.map(inversionChoices), MAX_CHOICES));
  return result.concat(roundRobin(ranked, MAX_CHOICES - result.length));
}

function bestPath(layers: Candidate[][], edges: number[][][], loop: boolean, weights: number[][]): Candidate[] {
  const first = layers[0]!;
  let best = Infinity;
  let path: Candidate[] = [];
  for (let start = 0; start < (loop ? first.length : 1); start++) {
    let costs = weights[0]!.map((cost, i) => !loop || i === start ? cost : Infinity);
    const previous: number[][] = [];
    for (let k = 1; k < layers.length; k++) {
      const parents: number[] = [];
      const nextCosts = weights[k]!.map((weight, i) => {
        const transitions = edges[k]![i]!;
        let min = Infinity, parent = 0;
        for (let j = 0; j < costs.length; j++) {
          const cost = costs[j]! + transitions[j]!;
          if (cost < min) { min = cost; parent = j; }
        }
        parents.push(parent);
        return min + weight;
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

type ColorChange = (spec: ChordSpec, index: number) => boolean;

// After finding the best path, give an as-yet-unheard option one turn. Constrain
// just one chord and let the path search decide how to voice all its neighbors.
function featureColor(layers: Candidate[][], weights: number[][], changes: ColorChange[], rows: ChordSequence[]) {
  for (const changed of changes) {
    if (rows.some(row => row.chords.some((chord, i) => changed(chord.spec, i)))) continue;
    let target = -1;
    let penalty = Infinity;
    for (const [i, layer] of layers.entries()) {
      const lowest = Math.min(...weights[i]!);
      for (const [j, candidate] of layer.entries()) {
        const delta = weights[i]![j]! - lowest;
        if (delta < penalty && changed(candidate.spec, i)) {
          target = i;
          penalty = delta;
        }
      }
    }
    if (target < 0) continue;
    const copy = weights.slice();
    copy[target] = layers[target]!.map((candidate, j) =>
      changed(candidate.spec, target) ? weights[target]![j]! : Infinity);
    return copy;
  }
  return weights;
}

function buildTransitionEdges(
  layers: Candidate[][],
  loop: boolean,
  hand: boolean,
  bassMotion: BassMotionMode,
): number[][][] {
  // Repeating changes share candidates and transition costs, never variation penalties.
  const transitions = new Map<Candidate[], Map<Candidate[], number[][]>>();
  return layers.map((layer, k) => {
    if (!k && !loop) return [];
    const previous = layers[(k || layers.length) - 1]!;
    const from = transitions.get(layer) ?? new Map<Candidate[], number[][]>();
    let matrix = from.get(previous);
    if (!matrix) {
      matrix = layer.map(a => previous.map(b => movement(b, a, hand, bassMotion)));
      from.set(previous, matrix);
      transitions.set(layer, from);
    }
    return matrix;
  });
}

function penalizePath(path: Candidate[], layers: Candidate[][], weights: number[][], chords: readonly SequenceChord[]) {
  path.forEach((selected, i) => {
    const pitches = selected.pitches.join();
    for (const [j, candidate] of layers[i]!.entries()) {
      // A different grip with the same added tension still sounds like the same color.
      if (candidate.spec.quality === selected.spec.quality && candidate.spec.quality !== chords[i]!.spec.quality) {
        weights[i]![j]! += 8;
      }
      if (candidate === selected) weights[i]![j]! += 12;
      else if (candidate.pitches.join() === pitches) weights[i]![j]! += 6;
    }
  });
}

/** Rank playable voice-led realizations across a chord progression and optional loop return. */
export function solveVoicings(
  sequence: ChordSequence,
  options: VoicingOptions = {},
  numFrets: FretCountOption = 24,
  handSpan?: HandSpanCalibration,
) {
  const cache = new Map<string, ChordShape[]>();
  const repeated = new Map<string, Candidate[]>();
  const { chords, tuning } = sequence;
  const deadlineMs = Date.now() + 2500;
  const layers: Candidate[][] = [];
  for (let index = 0; index < chords.length; index++) {
    const c = chords[index]!;
    const melodyTarget = options.melodyTargets?.[index] ?? null;
    const key = JSON.stringify([
      c.spec, c.frets, options.lockedBass?.includes(c.id), options.lockedGrips?.includes(c.id), melodyTarget,
    ]);
    let layer = repeated.get(key);
    if (!layer) {
      if (Date.now() > deadlineMs) {
        return { blocked: index, proposals: [], best: undefined };
      }
      layer = choices(c, tuning, options, numFrets, cache, handSpan, melodyTarget, deadlineMs);
      repeated.set(key, layer);
    }
    if (!layer.length) {
      return { blocked: index, proposals: [], best: undefined };
    }
    layers.push(layer);
  }
  const blocked = -1;
  const proposals: ChordSequence[] = [];
  if (!layers.length) return { blocked, proposals, best: undefined };
  const loop = options.loop !== false && layers.length > 1;
  const edges = buildTransitionEdges(layers, loop, options.priority === 'hand', options.bassMotion ?? 'smooth');
  const weights = layers.map(layer => layer.map(c => c.cost));
  const changes: ColorChange[] = [];
  if (options.extensions) changes.push((spec, i) => spec.quality !== chords[i]!.spec.quality);
  if (options.root === 'optional') changes.push((spec, i) => !!spec.rootless !== !!chords[i]!.spec.rootless);
  const signature = (steps: readonly SequenceChord[]) => steps.map(c => c.frets?.join(',')).join('|');
  const used = new Set([signature(chords)]);
  const maxProposals = Math.min(6, Math.max(1, Math.round(options.maxProposals ?? 3)));
  const maxAttempts = Math.max(6, maxProposals * 2);
  let best: ChordSequence | undefined;
  for (let attempt = 0; attempt < maxAttempts && proposals.length < maxProposals; attempt++) {
    const path = bestPath(layers, edges, loop, attempt ? featureColor(layers, weights, changes, proposals) : weights);
    const result = { ...sequence, chords: path.map(({ spec, frets }, i) => {
      const chord = chords[i]!;
      if (chord.frets === frets && chord.spec === spec) return chord;
      if (chord.frets && options.lockedGrips?.includes(chord.id)) return chord;
      return withChordShape({ ...chord, spec }, { frets }, tuning);
    }) };
    best ??= result;
    const key = signature(result.chords);
    if (!used.has(key)) { proposals.push(result); used.add(key); }
    // Prefer a different register or inversion on the next search, without
    // introducing random changes to a result the player has already heard.
    penalizePath(path, layers, weights, chords);
  }
  return { blocked, proposals, best };
}

/** Return up to three distinct voice-led alternatives for a chord sequence. */
export function proposeVoicings(
  sequence: ChordSequence,
  options?: VoicingOptions,
  numFrets?: FretCountOption,
  handSpan?: HandSpanCalibration,
) {
  return solveVoicings(sequence, options, numFrets, handSpan).proposals;
}
