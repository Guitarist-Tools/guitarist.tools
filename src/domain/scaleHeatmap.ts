import type { CagedShape, ScaleType } from './types';
import {
  NOTES,
  getBlueNoteIndex,
  getChordTones,
  getIntervalName,
  getPentatonicNotes,
  getScaleNotes,
  isInPrimaryShapeWindow,
} from './music';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningPitchClasses,
  type GuitarTuningConfig,
} from './tuning';
import { formatMidiNoteName, type FretHeatLevel, type FretNoteGetter, type FretNoteVariant } from './caged';
import {
  build3NpsPositionCells,
  isCellInPositionMask,
  type NeckPositionMask,
} from './fretboardModel';
import {
  formatPitchClassName,
  type ResolvedHarmonicCollection,
} from './scaleCatalog';
import type { AccidentalStyle } from './exercisePrefs';

export { ScaleHeatmapSession } from './scaleHeatmapSession';

export interface NotePitchClassStat {
  readonly pitchClass: number;
  readonly noteName: string;
  readonly interval: string;
  readonly count: number;
  readonly percent: number;
  readonly inScale: boolean;
  readonly isRoot: boolean;
  readonly heatLevel: FretHeatLevel;
}

export interface ScaleHeatmapSnapshot {
  readonly totalPlayed: number;
  readonly inScaleCount: number;
  readonly outsideScaleCount: number;
  readonly inScaleAccuracyPct: number;
  readonly scaleDegreesHit: number;
  readonly scaleDegreesTotal: number;
  readonly countsByMidi: Readonly<Record<number, number>>;
  readonly countsByPitchClass: Readonly<Record<number, number>>;
  readonly maxMidiCount: number;
  readonly maxPitchClassCount: number;
  readonly pitchClassStats: readonly NotePitchClassStat[];
}

export interface ScaleHeatmapRenderOptions {
  readonly keyIndex: number;
  readonly scaleType: ScaleType;
  readonly shape: CagedShape | 'ALL';
  readonly labelMode: 'notes' | 'intervals';
  readonly showPentatonic: boolean;
  readonly showChord: boolean;
  readonly showBluesNote: boolean;
  readonly tuning?: GuitarTuningConfig;
  readonly snapshot: ScaleHeatmapSnapshot;
}

/** Maps a note's play count relative to the session peak count onto a 0–5 heatmap density level. */
export function computeHeatLevel(count: number, maxCount: number): FretHeatLevel {
  if (count <= 0 || maxCount <= 0) return 0;
  const ratio = count / maxCount;
  if (ratio <= 0.2) return 1;
  if (ratio <= 0.4) return 2;
  if (ratio <= 0.65) return 3;
  if (ratio <= 0.85) return 4;
  return 5;
}

function buildAllowedPitchClasses(keyIndex: number, scaleType: ScaleType, includeBluesNote: boolean): Set<number> {
  const allowed = new Set(getScaleNotes(keyIndex, scaleType));
  if (includeBluesNote) {
    allowed.add(getBlueNoteIndex(keyIndex));
  }
  return allowed;
}

/** Builds an immutable statistical snapshot from raw MIDI note play counts for a given key & scale. */
export function buildScaleHeatmapSnapshot(
  countsByMidi: Readonly<Record<number, number>>,
  keyIndex: number,
  scaleType: ScaleType,
  includeBluesNote = false,
): ScaleHeatmapSnapshot {
  const allowedSet = buildAllowedPitchClasses(keyIndex, scaleType, includeBluesNote);
  const countsByPitchClass: Record<number, number> = {};
  let totalPlayed = 0;
  let inScaleCount = 0;
  let outsideScaleCount = 0;
  let maxMidiCount = 0;

  for (const [midiKey, count] of Object.entries(countsByMidi)) {
    if (count <= 0) continue;
    const midi = Number(midiKey);
    const pc = ((midi % 12) + 12) % 12;
    totalPlayed += count;
    if (count > maxMidiCount) maxMidiCount = count;
    countsByPitchClass[pc] = (countsByPitchClass[pc] ?? 0) + count;
    if (allowedSet.has(pc)) {
      inScaleCount += count;
    } else {
      outsideScaleCount += count;
    }
  }

  let maxPitchClassCount = 0;
  for (const count of Object.values(countsByPitchClass)) {
    if (count > maxPitchClassCount) maxPitchClassCount = count;
  }

  let scaleDegreesHit = 0;
  for (const pc of allowedSet) {
    if ((countsByPitchClass[pc] ?? 0) > 0) scaleDegreesHit++;
  }

  const pitchClassStats: NotePitchClassStat[] = [];
  for (let offset = 0; offset < 12; offset++) {
    const pc = (keyIndex + offset) % 12;
    const count = countsByPitchClass[pc] ?? 0;
    const inScale = allowedSet.has(pc);
    if (!inScale && count === 0) continue;
    pitchClassStats.push({
      pitchClass: pc,
      noteName: NOTES[pc] ?? '',
      interval: getIntervalName(pc, keyIndex),
      count,
      percent: totalPlayed > 0 ? Math.round((count / totalPlayed) * 100) : 0,
      inScale,
      isRoot: pc === keyIndex % 12,
      heatLevel: computeHeatLevel(count, maxPitchClassCount),
    });
  }

  pitchClassStats.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.inScale !== b.inScale) return a.inScale ? -1 : 1;
    return ((a.pitchClass - keyIndex + 12) % 12) - ((b.pitchClass - keyIndex + 12) % 12);
  });

  return {
    totalPlayed,
    inScaleCount,
    outsideScaleCount,
    inScaleAccuracyPct: totalPlayed > 0 ? Math.round((inScaleCount / totalPlayed) * 100) : 0,
    scaleDegreesHit,
    scaleDegreesTotal: allowedSet.size,
    countsByMidi: { ...countsByMidi },
    countsByPitchClass,
    maxMidiCount,
    maxPitchClassCount,
    pitchClassStats,
  };
}

/** Creates a `<Fretboard>` note resolver that visualizes scale heatmap density and out-of-scale hits. */
export function createScaleHeatmapNoteGetter(options: ScaleHeatmapRenderOptions): FretNoteGetter {
  const {
    keyIndex,
    scaleType,
    shape,
    labelMode,
    showPentatonic,
    showChord,
    showBluesNote,
    tuning = DEFAULT_GUITAR_TUNING_CONFIG,
    snapshot,
  } = options;

  const stringRoots = getTuningPitchClasses(tuning);
  const scaleSet = buildAllowedPitchClasses(keyIndex, scaleType, showBluesNote);
  const pentatonicSet = new Set(getPentatonicNotes(keyIndex, scaleType));
  const chordSet = new Set(getChordTones(keyIndex, scaleType));
  const blueNote = getBlueNoteIndex(keyIndex);

  return (stringIndex, fret, midiNote) => {
    const stringRoot = stringRoots[stringIndex];
    if (stringRoot === undefined) return null;

    const noteIndex = (stringRoot + fret) % 12;
    const inWindow =
      shape === 'ALL' || isInPrimaryShapeWindow(stringIndex, fret, shape, keyIndex, scaleType);

    const isInScale = scaleSet.has(noteIndex);
    const playCount = snapshot.countsByMidi[midiNote] ?? 0;

    if (!inWindow) return null;
    if (!isInScale && playCount === 0) return null;

    const variant: FretNoteVariant =
      noteIndex === keyIndex
        ? 'root'
        : noteIndex === blueNote && (showBluesNote || scaleType === 'blues')
          ? 'blue'
          : 'scale';

    const noteName = NOTES[noteIndex] ?? '';
    const fullName = formatMidiNoteName(midiNote);
    const interval = getIntervalName(noteIndex, keyIndex);
    const heatLevel = computeHeatLevel(playCount, snapshot.maxMidiCount);
    const heatTone = isInScale ? 'in-scale' : 'outside';
    const pct = snapshot.totalPlayed > 0 ? Math.round((playCount / snapshot.totalPlayed) * 100) : 0;
    const countLabel =
      playCount === 0
        ? 'Not played yet'
        : `Played ${playCount} ${playCount === 1 ? 'time' : 'times'} (${pct}%)`;
    const scaleTag = isInScale ? 'In scale' : 'Outside scale';

    return {
      label: labelMode === 'intervals' ? interval : noteName,
      variant,
      isPentatonic: isInScale && showPentatonic && pentatonicSet.has(noteIndex),
      isChordTone: isInScale && showChord && chordSet.has(noteIndex),
      heatLevel,
      heatTone,
      playCount,
      tooltipDetail: `${fullName} (${interval}) · ${countLabel} · ${scaleTag}`,
      title: `${fullName} (${interval}) · fret ${fret} · ${countLabel} · ${scaleTag}`,
    };
  };
}

export interface UnifiedHeatmapRenderOptions {
  /** Free play colors every played note by frequency, including chromatic approaches. */
  readonly freePlay?: boolean;
  readonly collection: ResolvedHarmonicCollection;
  readonly mask: NeckPositionMask;
  readonly labelMode: 'notes' | 'intervals';
  readonly accidentalStyle?: AccidentalStyle;
  readonly tuning?: GuitarTuningConfig;
  readonly numFrets?: number;
  readonly snapshot: ScaleHeatmapSnapshot;
}

/** Builds a statistical heatmap snapshot against any `ResolvedHarmonicCollection` (modal, symmetric, bebop, etc.). */
export function buildUnifiedHeatmapSnapshot(
  countsByMidi: Readonly<Record<number, number>>,
  collection: ResolvedHarmonicCollection,
  accidentalStyle: AccidentalStyle = 'auto',
): ScaleHeatmapSnapshot {
  const countsByPitchClass: Record<number, number> = {};
  let totalPlayed = 0;
  let inScaleCount = 0;
  let outsideScaleCount = 0;
  let maxMidiCount = 0;

  for (const [midiKey, count] of Object.entries(countsByMidi)) {
    if (count <= 0) continue;
    const midi = Number(midiKey);
    const pc = ((midi % 12) + 12) % 12;
    totalPlayed += count;
    if (count > maxMidiCount) maxMidiCount = count;
    countsByPitchClass[pc] = (countsByPitchClass[pc] ?? 0) + count;
    if (collection.pitchClassSet.has(pc)) inScaleCount += count;
    else outsideScaleCount += count;
  }

  let maxPitchClassCount = 0;
  for (const count of Object.values(countsByPitchClass)) {
    if (count > maxPitchClassCount) maxPitchClassCount = count;
  }

  let scaleDegreesHit = 0;
  for (const pc of collection.pitchClassSet) {
    if ((countsByPitchClass[pc] ?? 0) > 0) scaleDegreesHit++;
  }

  const pitchClassStats: NotePitchClassStat[] = [];
  for (let offset = 0; offset < 12; offset++) {
    const pc = (collection.rootPc + offset) % 12;
    const count = countsByPitchClass[pc] ?? 0;
    const inScale = collection.pitchClassSet.has(pc);
    if (!inScale && count === 0) continue;
    pitchClassStats.push({
      pitchClass: pc,
      noteName: collection.noteNameByPc.get(pc) ?? formatPitchClassName(pc, accidentalStyle),
      interval: collection.degreeLabelByPc.get(pc) ?? getIntervalName(pc, collection.rootPc),
      count,
      percent: totalPlayed > 0 ? Math.round((count / totalPlayed) * 100) : 0,
      inScale,
      isRoot: pc === collection.rootPc,
      heatLevel: computeHeatLevel(count, maxPitchClassCount),
    });
  }

  pitchClassStats.sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    if (a.inScale !== b.inScale) return a.inScale ? -1 : 1;
    return ((a.pitchClass - collection.rootPc + 12) % 12) - ((b.pitchClass - collection.rootPc + 12) % 12);
  });

  return {
    totalPlayed,
    inScaleCount,
    outsideScaleCount,
    inScaleAccuracyPct: totalPlayed > 0 ? Math.round((inScaleCount / totalPlayed) * 100) : 0,
    scaleDegreesHit,
    scaleDegreesTotal: collection.pitchClassSet.size,
    countsByMidi: { ...countsByMidi },
    countsByPitchClass,
    maxMidiCount,
    maxPitchClassCount,
    pitchClassStats,
  };
}

/** Creates a `<Fretboard>` heatmap resolver for any scale family, mode, or neck position mask (4–8 strings, 22–24 frets). */
export function createUnifiedHeatmapNoteGetter(options: UnifiedHeatmapRenderOptions): FretNoteGetter {
  const {
    collection,
    mask,
    labelMode,
    accidentalStyle = 'auto',
    tuning = DEFAULT_GUITAR_TUNING_CONFIG,
    numFrets = 24,
    snapshot,
  } = options;
  const stringRoots = getTuningPitchClasses(tuning);
  const precomputed3Nps =
    mask.kind === '3nps' ? build3NpsPositionCells(collection, mask.positionIndex, tuning, numFrets) : undefined;

  return (stringIndex, fret, midiNote) => {
    const stringRoot = stringRoots[stringIndex];
    if (stringRoot === undefined) return null;
    if (!isCellInPositionMask(stringIndex, fret, collection, mask, tuning, numFrets, precomputed3Nps)) {
      return null;
    }

    const pc = (stringRoot + fret) % 12;
    const isInScale = collection.pitchClassSet.has(pc);
    const playCount = snapshot.countsByMidi[midiNote] ?? 0;
    if (!isInScale && playCount === 0) return null;

    const noteName = collection.noteNameByPc.get(pc) ?? formatPitchClassName(pc, accidentalStyle);
    const octave = Math.floor(midiNote / 12) - 1;
    const interval = collection.degreeLabelByPc.get(pc) ?? getIntervalName(pc, collection.rootPc);
    const heatLevel = computeHeatLevel(playCount, snapshot.maxMidiCount);
    const heatTone = options.freePlay || isInScale ? 'in-scale' : 'outside';
    const pct = snapshot.totalPlayed > 0 ? Math.round((playCount / snapshot.totalPlayed) * 100) : 0;
    const countLabel =
      playCount === 0
        ? 'Not played yet'
        : `Played ${playCount} ${playCount === 1 ? 'time' : 'times'} (${pct}%)`;
    const scaleTag = isInScale ? 'In scale' : 'Outside scale';

    return {
      label: labelMode === 'intervals' ? interval : noteName,
      variant: pc === collection.rootPc ? 'root' : 'scale',
      isPentatonic: false,
      isChordTone: false,
      heatLevel,
      heatTone,
      playCount,
      tooltipDetail: options.freePlay
        ? `${noteName}${octave} (${interval}) · ${playCount}× (${pct}%)`
        : `${noteName}${octave} (${interval}) · ${countLabel} · ${scaleTag}`,
      title: `${noteName}${octave} (${interval}) · fret ${fret} · ${countLabel} · ${scaleTag}`,
    };
  };
}
