import {
  CHORD_QUALITIES,
  chordShapeDistance,
  findChordVoicings,
  getChordQuality,
  isChordShapeValid,
  type ChordShape,
  type ChordSpec,
} from './chordVoicings';
import { bassPitchClass, type Fret } from './chordCatalog';
import type { HandSpanCalibration } from './handSpan';
import type { FretCountOption } from './modes/types';
import { CHORD_TONE_CHIPS } from './scaleCatalog';
import type { GuitarTuningConfig } from './tuning';
import { getVoicingGroup } from './vSystem';

export interface ShapeGroupChoice {
  shape: ChordShape;
  /** Chord intervals added to the four retained stops, e.g. ['♯11']. */
  extensions: string[];
}

export interface ShapeCluster {
  /** May be a reference diagram only when the active chord requires an extension. */
  parent: ChordShape | null;
  choices: ShapeGroupChoice[];
}

export interface ShapeGroup {
  group: number | null;
  clusters: ShapeCluster[];
}

interface ShapeRelation {
  group: number;
  parent: ChordShape;
  extensions: string[];
}

interface Extension {
  interval: number;
  label: string;
}

function buildExtensionMap(chord: ChordSpec): Map<number, Extension> {
  const extensions = new Map<number, Extension>();
  // Each layer of a polychord can give the same pitch a different harmonic role.
  if (chord.lower) return extensions;
  const { intervals } = getChordQuality(chord.quality);
  for (const tone of CHORD_TONE_CHIPS) {
    const interval = 12 + tone.semitone;
    if (tone.group === 'extension' && intervals.includes(interval)) {
      extensions.set((chord.rootPc + interval) % 12, { interval, label: tone.label });
    }
  }
  return extensions;
}

function buildPreferredParents(
  source: ChordShape | null | undefined,
  choices: readonly ChordShape[],
  previousGroups: readonly ShapeGroup[],
): Map<string, number> {
  const previousParents = previousGroups.flatMap(({ clusters }) => clusters.map(({ parent }) => parent));
  const preferred = new Map<string, number>();
  for (const shape of [source, ...choices, ...previousParents]) {
    if (!shape || shape.frets.filter((fret) => fret !== null).length !== 4) continue;
    const key = shape.frets.join(',');
    if (!preferred.has(key)) preferred.set(key, preferred.size);
  }
  return preferred;
}

function findRelation(
  shape: ChordShape,
  tuning: GuitarTuningConfig,
  extensions: ReadonlyMap<number, Extension>,
  preferred: ReadonlyMap<string, number>,
): ShapeRelation | null {
  if (shape.frets.length !== tuning.midiNotes.length) return null;
  const stops = shape.frets.flatMap((fret, string) =>
    fret === null ? [] : [{ string, midi: tuning.midiNotes[string]! + fret }]);
  if (stops.length === 4) {
    const group = getVoicingGroup(stops.map((stop) => stop.midi));
    return group === null ? null : { group, parent: shape, extensions: [] };
  }
  if (stops.length < 5 || !extensions.size || new Set(stops.map((stop) => stop.midi % 12)).size !== stops.length) {
    return null;
  }

  // Keep the actual bass, including a slash bass or a tension in the bass.
  const bass = Math.min(...stops.map((stop) => stop.midi));
  const removable = stops.flatMap((stop) => {
    const extension = extensions.get(stop.midi % 12);
    return stop.midi > bass && extension ? [{ string: stop.string, ...extension }] : [];
  }).sort((a, b) => a.interval - b.interval);
  const addedCount = stops.length - 4;
  if (removable.length < addedCount) return null;

  let best: ShapeRelation | null = null;
  let bestRank = Infinity;
  // Try subsets with the highest compound extensions removed first. In the absence of
  // an exact source, this relates maj9(♯11) to maj9 and maj13 to maj9 when possible.
  for (let mask = (1 << removable.length) - 1; mask > 0; mask--) {
    const added = removable.filter((_, index) => mask & (1 << index));
    if (added.length !== addedCount) continue;
    const removed = new Set(added.map((stop) => stop.string));
    const frets = shape.frets.map((fret, string) => (removed.has(string) ? null : fret));
    const rank = preferred.get(frets.join(',')) ?? Infinity;
    if (best && rank >= bestRank) continue;
    const group = getVoicingGroup(stops.filter((stop) => !removed.has(stop.string)).map((stop) => stop.midi));
    if (group === null) continue;
    best = { group, parent: { frets }, extensions: added.map((stop) => stop.label) };
    bestRank = rank;
  }
  return best;
}

function anchorClusterOrder(
  clusters: ShapeCluster[],
  group: number | null,
  source: ChordShape | null | undefined,
  previousGroups: readonly ShapeGroup[],
): ShapeCluster[] {
  const anchor = source?.frets.join(',');
  const previous = previousGroups.find((entry) => entry.group === group);
  if (!anchor || !previous) return clusters;
  const before = previous.clusters.findIndex(({ parent }) => parent?.frets.join(',') === anchor);
  const after = clusters.findIndex(({ parent }) => parent?.frets.join(',') === anchor);
  if (before < 0 || after < 0 || before === after) return clusters;
  const ordered = [...clusters];
  const [retained] = ordered.splice(after, 1);
  ordered.splice(before, 0, retained!);
  return ordered;
}

/** Orders the current chord's playable shapes by V-System group and exact four-note source. */
export function groupChordShapes(
  chord: ChordSpec,
  tuning: GuitarTuningConfig,
  choices: readonly ChordShape[],
  context: { source?: ChordShape | null; previousGroups?: readonly ShapeGroup[] } = {},
): ShapeGroup[] {
  const extensions = buildExtensionMap(chord);
  const { source, previousGroups = [] } = context;
  const preferred = buildPreferredParents(source, choices, previousGroups);

  const groups = new Map<number | null, Map<string, ShapeCluster>>();
  for (const shape of choices) {
    const relation = findRelation(shape, tuning, extensions, preferred);
    const id = relation?.group ?? null;
    const clusters = groups.get(id) ?? new Map<string, ShapeCluster>();
    const key = relation?.parent.frets.join(',') ?? '';
    const cluster: ShapeCluster = clusters.get(key) ?? { parent: relation?.parent ?? null, choices: [] };
    const choice = { shape, extensions: relation?.extensions ?? [] };
    if (relation && !choice.extensions.length) cluster.choices.unshift(choice);
    else cluster.choices.push(choice);
    clusters.set(key, cluster);
    groups.set(id, clusters);
  }

  return [...groups]
    .sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity))
    .map(([group, byParent]) => ({
      group,
      clusters: anchorClusterOrder([...byParent.values()], group, source, previousGroups),
    }));
}

/** Looks up the displayed family and exact source of a playable choice. */
export function locateChordShape(groups: readonly ShapeGroup[], frets: ChordShape['frets'] | null) {
  if (!frets) return null;
  const key = frets.join(',');
  for (const { group, clusters } of groups) {
    for (const { parent, choices } of clusters) {
      const choice = choices.find(({ shape }) => shape.frets.join(',') === key);
      if (choice) return { group, parent, extensions: choice.extensions };
    }
  }
  return null;
}

/** Name a four-stop source only when the retained chord degrees identify a catalog quality. */
export function identifySourceChord(
  chord: ChordSpec,
  tuning: GuitarTuningConfig,
  source: ChordShape,
): ChordSpec | undefined {
  if (chord.lower || source.frets.length !== tuning.stringCount) return undefined;
  const pitches = source.frets.flatMap((fret, i) => fret === null ? [] : [tuning.midiNotes[i]! + fret]);
  const pitchClasses = new Set(pitches.map(midi => midi % 12));
  const bass = bassPitchClass(chord);
  if (pitches.length !== 4 || pitchClasses.size !== 4 || Math.min(...pitches) % 12 !== bass) return undefined;

  // Keep the original harmonic roles: the same fret can be a sharp eleventh or a flat fifth.
  const retained = getChordQuality(chord.quality).intervals.filter(n => pitchClasses.has((chord.rootPc + n) % 12));
  const hasIndependentBass = chord.bassPc === bass && !retained.some(n => (chord.rootPc + n) % 12 === bass);
  if (retained.length + Number(hasIndependentBass) !== pitchClasses.size) return undefined;

  let best: ChordSpec | undefined;
  let fewestMembers = Infinity;
  for (const quality of CHORD_QUALITIES) {
    if (!quality.required.every(member => (chord.rootless && member === 0) || retained.includes(member))
      || !retained.every(member => quality.intervals.includes(member))) continue;
    const bassIndex = quality.intervals.findIndex(n => (chord.rootPc + n) % 12 === bass);
    if (bassIndex < 0 && !hasIndependentBass) continue;
    const candidate: ChordSpec = { ...chord, quality: quality.id, inversion: Math.max(0, bassIndex), spacing: 'any' };
    if (!isChordShapeValid(candidate, tuning, source, 24)) continue;
    // Prefer the quality that implies the fewest omitted tones. Equal matches are ambiguous.
    if (quality.intervals.length < fewestMembers) {
      best = candidate;
      fewestMembers = quality.intervals.length;
    } else if (quality.intervals.length === fewestMembers) {
      best = undefined;
    }
  }
  return best;
}

/** Keeps nearby and familiar shapes in stable picker slots as the user edits chord harmony. */
export function matchShapeChoices(
  spec: ChordSpec,
  tuning: GuitarTuningConfig,
  numFrets: FretCountOption | undefined,
  reference: readonly Fret[] | null,
  previous: readonly ChordShape[],
  handSpan?: HandSpanCalibration,
): { shapes: ChordShape[]; frets: readonly Fret[] | null } {
  const nearby = findChordVoicings(spec, tuning, undefined, numFrets, reference, undefined, undefined, handSpan);
  const closest = nearby[0];
  if (!reference || !closest) return { shapes: nearby, frets: closest?.frets ?? null };

  const slots = Array<ChordShape | undefined>(nearby.length).fill(undefined);
  const oldSlot = previous.findIndex((shape) => chordShapeDistance(reference, shape.frets) === 0);
  slots[Math.min(slots.length - 1, Math.max(0, oldSlot))] = closest;
  const used = new Set([closest.frets.join(',')]);

  for (const [slot, shape] of previous.slice(0, slots.length).entries()) {
    const key = shape.frets.join(',');
    if (!slots[slot] && !used.has(key) && isChordShapeValid(spec, tuning, shape, numFrets, handSpan)) {
      slots[slot] = shape;
      used.add(key);
    }
  }

  // Alternate familiar and nearby shapes so players can still explore other neck positions.
  const familiar = findChordVoicings(spec, tuning, undefined, numFrets, undefined, undefined, undefined, handSpan);
  for (let i = 0; i < nearby.length && used.size < slots.length; i++) {
    for (const shape of [familiar[i], nearby[i]]) {
      if (!shape || used.size >= slots.length) continue;
      const key = shape.frets.join(',');
      if (used.has(key)) continue;
      let bestSlot = -1;
      let bestDistance = Infinity;
      for (let slot = 0; slot < slots.length; slot++) {
        if (slots[slot]) continue;
        const old = previous[slot];
        const distance = old ? chordShapeDistance(old.frets, shape.frets) : Infinity;
        if (bestSlot < 0 || distance < bestDistance) {
          bestSlot = slot;
          bestDistance = distance;
        }
      }
      if (bestSlot >= 0) {
        slots[bestSlot] = shape;
        used.add(key);
      }
    }
  }
  return { shapes: slots.filter((shape): shape is ChordShape => shape !== undefined), frets: closest.frets };
}
