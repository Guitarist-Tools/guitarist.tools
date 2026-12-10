import { getChordQuality, type ChordShape, type ChordSpec } from './chordVoicings';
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

function findRelation(
  shape: ChordShape, tuning: GuitarTuningConfig,
  extensions: ReadonlyMap<number, Extension>, preferred: ReadonlyMap<string, number>,
): ShapeRelation | null {
  if (shape.frets.length !== tuning.midiNotes.length) return null;
  const stops = shape.frets.flatMap((fret, string) => fret === null ? [] : [{ string, midi: tuning.midiNotes[string]! + fret }]);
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
    const frets = shape.frets.map((fret, string) => removed.has(string) ? null : fret);
    const rank = preferred.get(frets.join(',')) ?? Infinity;
    if (best && rank >= bestRank) continue;
    const group = getVoicingGroup(stops.filter((stop) => !removed.has(stop.string)).map((stop) => stop.midi));
    if (group === null) continue;
    best = { group, parent: { frets }, extensions: added.map((stop) => stop.label) };
    bestRank = rank;
  }
  return best;
}

/** Orders the current chord's playable shapes by V-System group and exact four-note source. */
export function groupChordShapes(
  chord: ChordSpec, tuning: GuitarTuningConfig, choices: readonly ChordShape[],
  context: { source?: ChordShape | null; previousGroups?: readonly ShapeGroup[] } = {},
): ShapeGroup[] {
  const extensions = new Map<number, Extension>();
  // Each layer of a polychord can give the same pitch a different harmonic role.
  if (!chord.lower) {
    const { intervals } = getChordQuality(chord.quality);
    for (const tone of CHORD_TONE_CHIPS) {
      const interval = 12 + tone.semitone;
      if (tone.group === 'extension' && intervals.includes(interval)) {
        extensions.set((chord.rootPc + interval) % 12, { interval, label: tone.label });
      }
    }
  }

  const { source, previousGroups = [] } = context;
  const previousParents = previousGroups.flatMap(({ clusters }) => clusters.map(({ parent }) => parent));
  const preferred = new Map<string, number>();
  for (const shape of [source, ...choices, ...previousParents]) {
    if (!shape || shape.frets.filter((fret) => fret !== null).length !== 4) continue;
    const key = shape.frets.join(',');
    if (!preferred.has(key)) preferred.set(key, preferred.size);
  }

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
  return [...groups].sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity)).map(([group, byParent]) => {
    const clusters = [...byParent.values()];
    // Keep the active source in its old slot within the family as siblings appear or disappear.
    const anchor = source?.frets.join(',');
    const previous = previousGroups.find((entry) => entry.group === group);
    if (anchor && previous) {
      const before = previous.clusters.findIndex(({ parent }) => parent?.frets.join(',') === anchor);
      const after = clusters.findIndex(({ parent }) => parent?.frets.join(',') === anchor);
      if (before >= 0 && after >= 0 && before !== after) {
        const [retained] = clusters.splice(after, 1);
        clusters.splice(before, 0, retained!);
      }
    }
    return { group, clusters };
  });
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
