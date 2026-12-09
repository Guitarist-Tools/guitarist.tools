import type { FretNoteGetter, FretNoteTier, FretNoteVariant } from './caged';
import { getBlueNoteIndex, getChordTones, getPentatonicNotes, isInPrimaryShapeWindow, isInShapeWindow } from './music';
import {
  formatPitchClassName,
  resolveChordToneHighlightPitchClasses,
  resolveHarmonicCollection,
  type HarmonicSelection,
  type ResolvedHarmonicCollection,
} from './scaleCatalog';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningPitchClasses,
  type GuitarTuningConfig,
} from './tuning';
import type { AccidentalStyle } from './exercisePrefs';
import type { CagedShape, ScaleType } from './types';

export type NeckPositionMask =
  | { readonly kind: 'full-neck' }
  | { readonly kind: 'caged'; readonly shape: CagedShape; readonly scaleType: ScaleType; readonly primaryOctaveOnly?: boolean }
  | { readonly kind: '3nps'; readonly positionIndex: number }
  | { readonly kind: 'berklee'; readonly positionIndex: number }
  | { readonly kind: 'horizontal'; readonly stringIndices: readonly number[] }
  | { readonly kind: 'bass-cell'; readonly positionIndex: number }
  | { readonly kind: 'fret-range'; readonly minFret: number; readonly maxFret: number };

export type ToneOverlaySpec =
  | {
      readonly kind: 'classic';
      readonly scaleType: ScaleType;
      readonly showPentatonic: boolean;
      readonly showTriads: boolean;
      readonly showBlueNote: boolean;
    }
  | {
      readonly kind: 'chord-tones';
      readonly highlightedDegrees: readonly string[];
    }
  | {
      readonly kind: 'bass-guide';
      readonly showRoot5thOctave: boolean;
      readonly showGuideTones: boolean;
    };

/** Reserved hook for future Chords & Progressions exact voicing grips overlaid on a parent scale. */
export interface VoicingGrip {
  readonly stringIndex: number;
  readonly fret: number;
  readonly finger?: number;
}

export interface UnifiedFretboardRenderOptions {
  readonly harmonic: HarmonicSelection;
  readonly mask: NeckPositionMask;
  readonly overlay: ToneOverlaySpec;
  readonly labelMode: 'notes' | 'intervals';
  readonly accidentalStyle?: AccidentalStyle;
  readonly tuning?: GuitarTuningConfig;
  readonly numFrets?: number;
  readonly playedMidiNotes?: ReadonlySet<number>;
  readonly wrongMidiNote?: number | null;
  readonly voicingGrips?: readonly VoicingGrip[];
}

/** Computes a fret window `[low, high]` for 3NPS, Berklee (4-fret), or Bass Cell positions on any tuning. */
export function computePositionFretWindow(
  collection: ResolvedHarmonicCollection,
  mask: NeckPositionMask,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
  numFrets = 24,
): readonly [number, number] | null {
  if (mask.kind === 'full-neck' || mask.kind === 'horizontal') return null;
  if (mask.kind === 'fret-range') {
    const lo = Math.max(0, Math.min(numFrets, Math.round(mask.minFret)));
    const hi = Math.max(lo, Math.min(numFrets, Math.round(mask.maxFret)));
    return [lo, hi];
  }
  if (mask.kind === 'caged') return null;

  const lowestStringPc = ((tuning.midiNotes[tuning.stringCount - 1] ?? 40) % 12 + 12) % 12;
  const scaleOffsets = collection.pitchClasses
    .map((pc) => (pc - lowestStringPc + 12) % 12)
    .sort((a, b) => a - b);

  const count = Math.max(1, scaleOffsets.length);
  const posIdx = ((mask.positionIndex % count) + count) % count;
  const anchorFret = scaleOffsets[posIdx] ?? 0;

  if (mask.kind === 'berklee') {
    const start = Math.max(0, anchorFret - 1);
    return [start, Math.min(numFrets, start + 3)];
  }
  if (mask.kind === 'bass-cell') {
    const start = Math.max(0, anchorFret);
    return [start, Math.min(numFrets, start + 4)];
  }
  // 3NPS position spans up to 5 frets cleanly across adjacent strings
  return [anchorFret, Math.min(numFrets, anchorFret + 5)];
}

/** Computes exact `(stringIndex, fret)` cells for a 3-note-per-string position on ANY tuning (4–8 strings). */
export function build3NpsPositionCells(
  collection: ResolvedHarmonicCollection,
  positionIndex: number,
  tuning: GuitarTuningConfig = DEFAULT_GUITAR_TUNING_CONFIG,
  numFrets = 24,
): Set<string> {
  const cells = new Set<string>();
  const lowestIdx = tuning.stringCount - 1;
  const lowestOpen = tuning.midiNotes[lowestIdx] ?? 40;

  const candidateStarts: number[] = [];
  for (let f = 0; f < 12; f++) {
    if (collection.pitchClassSet.has(((lowestOpen + f) % 12 + 12) % 12)) {
      candidateStarts.push(f);
    }
  }
  if (candidateStarts.length === 0) return cells;

  const posIdx = ((positionIndex % candidateStarts.length) + candidateStarts.length) % candidateStarts.length;
  let nextMinMidi = lowestOpen + candidateStarts[posIdx]!;

  for (let s = lowestIdx; s >= 0; s--) {
    const openMidi = tuning.midiNotes[s] ?? 40;
    let picked = 0;
    let searchMidi = Math.max(openMidi, nextMinMidi);
    const maxMidi = openMidi + numFrets;
    while (picked < 3 && searchMidi <= maxMidi) {
      const pc = ((searchMidi % 12) + 12) % 12;
      if (collection.pitchClassSet.has(pc)) {
        const fret = searchMidi - openMidi;
        cells.add(`${s}:${fret}`);
        picked++;
        nextMinMidi = searchMidi + 1;
      }
      searchMidi++;
    }
  }
  return cells;
}

/** Tests whether `(stringIndex, fret)` lies inside a `NeckPositionMask`. */
export function isCellInPositionMask(
  stringIndex: number,
  fret: number,
  collection: ResolvedHarmonicCollection,
  mask: NeckPositionMask,
  tuning: GuitarTuningConfig,
  numFrets: number,
  precomputed3Nps?: ReadonlySet<string>,
): boolean {
  switch (mask.kind) {
    case 'full-neck':
      return true;
    case 'horizontal':
      return mask.stringIndices.includes(stringIndex);
    case 'fret-range': {
      const lo = Math.max(0, Math.min(numFrets, Math.round(mask.minFret)));
      const hi = Math.max(lo, Math.min(numFrets, Math.round(mask.maxFret)));
      return fret >= lo && fret <= hi;
    }
    case 'caged':
      return mask.primaryOctaveOnly
        ? isInPrimaryShapeWindow(stringIndex, fret, mask.shape, collection.rootPc, mask.scaleType)
        : isInShapeWindow(stringIndex, fret, mask.shape, collection.rootPc, mask.scaleType);
    case '3nps':
      return precomputed3Nps ? precomputed3Nps.has(`${stringIndex}:${fret}`) : true;
    case 'berklee':
    case 'bass-cell': {
      const win = computePositionFretWindow(collection, mask, tuning, numFrets);
      return win ? fret >= win[0] && fret <= win[1] : true;
    }
  }
}

/** Creates a unified `<Fretboard>` note resolver powering Classic, Advanced, and Bass explorers. */
export function createUnifiedFretNoteGetter(options: UnifiedFretboardRenderOptions): FretNoteGetter {
  const {
    harmonic,
    mask,
    overlay,
    labelMode,
    accidentalStyle = 'auto',
    tuning = DEFAULT_GUITAR_TUNING_CONFIG,
    numFrets = 24,
    playedMidiNotes,
    wrongMidiNote,
    voicingGrips,
  } = options;

  const collection = resolveHarmonicCollection(harmonic, accidentalStyle);
  const stringRoots = getTuningPitchClasses(tuning);
  const precomputed3Nps =
    mask.kind === '3nps' ? build3NpsPositionCells(collection, mask.positionIndex, tuning, numFrets) : undefined;
  const gripSet = voicingGrips ? new Set(voicingGrips.map((g) => `${g.stringIndex}:${g.fret}`)) : null;

  const chordHighlightPcs =
    overlay.kind === 'chord-tones'
      ? resolveChordToneHighlightPitchClasses(collection.rootPc, overlay.highlightedDegrees)
      : null;

  const classicPentatonic =
    overlay.kind === 'classic' ? new Set(getPentatonicNotes(collection.rootPc, overlay.scaleType)) : null;
  const classicTriad =
    overlay.kind === 'classic' ? new Set(getChordTones(collection.rootPc, overlay.scaleType)) : null;
  const classicBlue = overlay.kind === 'classic' ? getBlueNoteIndex(collection.rootPc) : -1;

  const bassCorePcs = new Set([collection.rootPc, (collection.rootPc + 7) % 12]);
  const bassGuidePcs = new Set([
    (collection.rootPc + 3) % 12,
    (collection.rootPc + 4) % 12,
    (collection.rootPc + 10) % 12,
    (collection.rootPc + 11) % 12,
  ]);

  return (stringIndex, fret, midiNote) => {
    const stringRoot = stringRoots[stringIndex];
    if (stringRoot === undefined) return null;

    const pc = (stringRoot + fret) % 12;
    const inMask = isCellInPositionMask(stringIndex, fret, collection, mask, tuning, numFrets, precomputed3Nps);
    const isBlueOverlay = overlay.kind === 'classic' && overlay.showBlueNote && pc === classicBlue;
    const isInScale = collection.pitchClassSet.has(pc);
    const isGrip = gripSet ? gripSet.has(`${stringIndex}:${fret}`) : false;
    const isTarget = inMask && (isInScale || isBlueOverlay || isGrip);
    const isWrongLive = !isTarget && wrongMidiNote === midiNote && inMask;

    if (!isTarget && !isWrongLive) return null;

    const noteName = collection.noteNameByPc.get(pc) ?? formatPitchClassName(pc, accidentalStyle);
    const degreeLabel = collection.degreeLabelByPc.get(pc) ?? (pc === classicBlue ? '♭5' : '');
    const isRoot = pc === collection.rootPc;

    let tier: FretNoteTier = isRoot ? 'root' : 'scale';
    if (overlay.kind === 'chord-tones' && chordHighlightPcs && chordHighlightPcs.size > 0) {
      if (isRoot && chordHighlightPcs.has(pc)) tier = 'root';
      else if (chordHighlightPcs.has(pc)) tier = 'highlight';
      else tier = 'dimmed';
    } else if (overlay.kind === 'bass-guide') {
      if (isRoot) tier = 'root';
      else if (overlay.showGuideTones && bassGuidePcs.has(pc)) tier = 'highlight';
      else if (overlay.showRoot5thOctave && bassCorePcs.has(pc)) tier = 'accent';
      else tier = 'dimmed';
    } else if (isBlueOverlay && !isInScale) {
      tier = 'accent';
    }

    if (isGrip) tier = isRoot ? 'root' : 'highlight';

    const variant: FretNoteVariant =
      isRoot
        ? 'root'
        : overlay.kind === 'classic' && pc === classicBlue && (overlay.showBlueNote || overlay.scaleType === 'blues')
          ? 'blue'
          : 'scale';

    const status = isWrongLive ? 'wrong' : playedMidiNotes?.has(midiNote) ? 'hit' : undefined;

    return {
      label: labelMode === 'intervals' ? (degreeLabel || noteName) : noteName,
      variant,
      tier,
      isPentatonic:
        overlay.kind === 'classic' && overlay.showPentatonic && Boolean(classicPentatonic?.has(pc)),
      isChordTone:
        overlay.kind === 'classic' && overlay.showTriads && Boolean(classicTriad?.has(pc)),
      status,
      title: `${noteName}${degreeLabel ? ` (${degreeLabel})` : ''} · fret ${fret}`,
    };
  };
}
