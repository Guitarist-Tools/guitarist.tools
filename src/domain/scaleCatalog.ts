import type {
  AccidentalStyle,
  BebopBluesVariantId,
  PentatonicVariantId,
  ScaleExplorerFamilyId,
  SymmetricScaleId,
} from './exercisePrefs';
import type { ScaleType } from './types';

export type HarmonicSelection =
  | {
      readonly kind: 'family-mode';
      readonly parentRootPc: number;
      readonly family: ScaleExplorerFamilyId;
      readonly modeDegree: 1 | 2 | 3 | 4 | 5 | 6 | 7;
    }
  | {
      readonly kind: 'symmetric';
      readonly variant: SymmetricScaleId;
      readonly collectionIndex: 0 | 1 | 2;
      readonly rootPc?: number;
    }
  | {
      readonly kind: 'pentatonic';
      readonly variant: PentatonicVariantId;
      readonly rootPc: number;
    }
  | {
      readonly kind: 'bebop-blues';
      readonly variant: BebopBluesVariantId;
      readonly rootPc: number;
    };

export interface ChordToneChipSpec {
  readonly id: string;
  readonly label: string;
  readonly semitone: number;
  readonly group: 'core' | 'extension';
}

export const CHORD_TONE_CHIPS: readonly ChordToneChipSpec[] = [
  { id: '1', label: '1', semitone: 0, group: 'core' },
  { id: 'b3', label: '♭3', semitone: 3, group: 'core' },
  { id: '3', label: '3', semitone: 4, group: 'core' },
  { id: '5', label: '5', semitone: 7, group: 'core' },
  { id: 'b5', label: '♭5', semitone: 6, group: 'core' },
  { id: '#5', label: '♯5', semitone: 8, group: 'core' },
  { id: 'bb7', label: '♭♭7', semitone: 9, group: 'core' },
  { id: 'b7', label: '♭7', semitone: 10, group: 'core' },
  { id: '7', label: '7', semitone: 11, group: 'core' },
  { id: 'b9', label: '♭9', semitone: 1, group: 'extension' },
  { id: '9', label: '9', semitone: 2, group: 'extension' },
  { id: '#9', label: '♯9', semitone: 3, group: 'extension' },
  { id: 'b11', label: '♭11', semitone: 4, group: 'extension' },
  { id: '11', label: '11', semitone: 5, group: 'extension' },
  { id: '#11', label: '♯11', semitone: 6, group: 'extension' },
  { id: 'b13', label: '♭13', semitone: 8, group: 'extension' },
  { id: '13', label: '13', semitone: 9, group: 'extension' },
];

const CHORD_TONE_BY_ID: ReadonlyMap<string, ChordToneChipSpec> = new Map(
  CHORD_TONE_CHIPS.map((chip) => [chip.id, chip]),
);

export interface ModeDefinition {
  readonly degree: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly name: string;
  readonly degreeLabels: readonly string[];
}

export interface ScaleFamilyDefinition {
  readonly id: ScaleExplorerFamilyId;
  readonly label: string;
  readonly intervals: readonly number[];
  readonly modes: readonly ModeDefinition[];
}

export const SCALE_FAMILIES: Readonly<Record<ScaleExplorerFamilyId, ScaleFamilyDefinition>> = {
  major: {
    id: 'major',
    label: 'Major',
    intervals: [0, 2, 4, 5, 7, 9, 11],
    modes: [
      { degree: 1, name: 'Ionian (Major)', degreeLabels: ['1', '2', '3', '4', '5', '6', '7'] },
      { degree: 2, name: 'Dorian', degreeLabels: ['1', '2', '♭3', '4', '5', '6', '♭7'] },
      { degree: 3, name: 'Phrygian', degreeLabels: ['1', '♭2', '♭3', '4', '5', '♭6', '♭7'] },
      { degree: 4, name: 'Lydian', degreeLabels: ['1', '2', '3', '♯4', '5', '6', '7'] },
      { degree: 5, name: 'Mixolydian', degreeLabels: ['1', '2', '3', '4', '5', '6', '♭7'] },
      { degree: 6, name: 'Aeolian (Natural Minor)', degreeLabels: ['1', '2', '♭3', '4', '5', '♭6', '♭7'] },
      { degree: 7, name: 'Locrian', degreeLabels: ['1', '♭2', '♭3', '4', '♭5', '♭6', '♭7'] },
    ],
  },
  'melodic-minor': {
    id: 'melodic-minor',
    label: 'Melodic Minor',
    intervals: [0, 2, 3, 5, 7, 9, 11],
    modes: [
      { degree: 1, name: 'Melodic Minor', degreeLabels: ['1', '2', '♭3', '4', '5', '6', '7'] },
      { degree: 2, name: 'Dorian ♭2', degreeLabels: ['1', '♭2', '♭3', '4', '5', '6', '♭7'] },
      { degree: 3, name: 'Lydian Augmented', degreeLabels: ['1', '2', '3', '♯4', '♯5', '6', '7'] },
      { degree: 4, name: 'Lydian Dominant', degreeLabels: ['1', '2', '3', '♯4', '5', '6', '♭7'] },
      { degree: 5, name: 'Mixolydian ♭6', degreeLabels: ['1', '2', '3', '4', '5', '♭6', '♭7'] },
      { degree: 6, name: 'Locrian ♮2', degreeLabels: ['1', '2', '♭3', '4', '♭5', '♭6', '♭7'] },
      { degree: 7, name: 'Altered (Super Locrian)', degreeLabels: ['1', '♭9', '♯9', '3', '♭5', '♭13', '♭7'] },
    ],
  },
  'harmonic-minor': {
    id: 'harmonic-minor',
    label: 'Harmonic Minor',
    intervals: [0, 2, 3, 5, 7, 8, 11],
    modes: [
      { degree: 1, name: 'Harmonic Minor', degreeLabels: ['1', '2', '♭3', '4', '5', '♭6', '7'] },
      { degree: 2, name: 'Locrian ♮6', degreeLabels: ['1', '♭2', '♭3', '4', '♭5', '6', '♭7'] },
      { degree: 3, name: 'Ionian ♯5', degreeLabels: ['1', '2', '3', '4', '♯5', '6', '7'] },
      { degree: 4, name: 'Dorian ♯4', degreeLabels: ['1', '2', '♭3', '♯4', '5', '6', '♭7'] },
      { degree: 5, name: 'Phrygian Dominant', degreeLabels: ['1', '♭2', '3', '4', '5', '♭6', '♭7'] },
      { degree: 6, name: 'Lydian ♯2', degreeLabels: ['1', '♯2', '3', '♯4', '5', '6', '7'] },
      { degree: 7, name: 'Altered Diminished', degreeLabels: ['1', '♭2', '♭3', '♭4', '♭5', '♭6', '♭♭7'] },
    ],
  },
};

export interface NamedScaleSpec {
  readonly id: string;
  readonly name: string;
  readonly intervals: readonly number[];
  readonly degreeLabels: readonly string[];
  readonly formula: string;
  readonly distinctCollections?: number;
}

export const SYMMETRIC_SCALES = {
  'whole-tone': {
    id: 'whole-tone',
    name: 'Whole Tone',
    intervals: [0, 2, 4, 6, 8, 10],
    degreeLabels: ['1', '2', '3', '♯4', '♯5', '♭7'],
    formula: '1 2 3 ♯4 ♯5 ♭7',
    distinctCollections: 2,
  },
  'diminished-hw': {
    id: 'diminished-hw',
    name: 'Diminished (Half–Whole)',
    intervals: [0, 1, 3, 4, 6, 7, 9, 10],
    degreeLabels: ['1', '♭9', '♯9', '3', '♯11', '5', '13', '♭7'],
    formula: '1 ♭9 ♯9 3 ♯11 5 13 ♭7',
    distinctCollections: 3,
  },
  'diminished-wh': {
    id: 'diminished-wh',
    name: 'Diminished (Whole–Half)',
    intervals: [0, 2, 3, 5, 6, 8, 9, 11],
    degreeLabels: ['1', '2', '♭3', '4', '♭5', '♭6', '6', '7'],
    formula: '1 2 ♭3 4 ♭5 ♭6 6 7',
    distinctCollections: 3,
  },
} as const satisfies Readonly<Record<SymmetricScaleId, NamedScaleSpec>>;

/** Roots that preserve both the collection's pitches and the selected interval pattern. */
export function getSymmetricCollectionRoots(
  variant: SymmetricScaleId,
  collectionIndex: 0 | 1 | 2,
): number[] {
  const step = SYMMETRIC_SCALES[variant].distinctCollections;
  const firstRoot = ((collectionIndex % step) + step) % step;
  return Array.from({ length: 12 / step }, (_, i) => firstRoot + i * step);
}

export const PENTATONIC_SCALES: Readonly<Record<PentatonicVariantId, NamedScaleSpec>> = {
  major: {
    id: 'major',
    name: 'Major Pentatonic',
    intervals: [0, 2, 4, 7, 9],
    degreeLabels: ['1', '2', '3', '5', '6'],
    formula: '1 2 3 5 6',
  },
  minor: {
    id: 'minor',
    name: 'Minor Pentatonic',
    intervals: [0, 3, 5, 7, 10],
    degreeLabels: ['1', '♭3', '4', '5', '♭7'],
    formula: '1 ♭3 4 5 ♭7',
  },
  ryukyu: {
    id: 'ryukyu',
    name: 'Ryukyu (Okinawan)',
    intervals: [0, 4, 5, 7, 11],
    degreeLabels: ['1', '3', '4', '5', '7'],
    formula: '1 3 4 5 7',
  },
  'inaka-bushi': {
    id: 'inaka-bushi',
    name: 'Inaka-bushi',
    intervals: [0, 1, 5, 7, 10],
    degreeLabels: ['1', '♭2', '4', '5', '♭7'],
    formula: '1 ♭2 4 5 ♭7',
  },
  iwato: {
    id: 'iwato',
    name: 'Iwato',
    intervals: [0, 1, 5, 6, 10],
    degreeLabels: ['1', '♭2', '4', '♭5', '♭7'],
    formula: '1 ♭2 4 ♭5 ♭7',
  },
  kumoi: {
    id: 'kumoi',
    name: 'Kumoi',
    intervals: [0, 2, 3, 7, 9],
    degreeLabels: ['1', '2', '♭3', '5', '6'],
    formula: '1 2 ♭3 5 6',
  },
};

export const BEBOP_BLUES_SCALES: Readonly<Record<BebopBluesVariantId, NamedScaleSpec>> = {
  'dominant-bebop': {
    id: 'dominant-bebop',
    name: 'Dominant Bebop',
    intervals: [0, 2, 4, 5, 7, 9, 10, 11],
    degreeLabels: ['1', '2', '3', '4', '5', '6', '♭7', '7'],
    formula: '1 2 3 4 5 6 ♭7 7',
  },
  'major-bebop': {
    id: 'major-bebop',
    name: 'Major Bebop',
    intervals: [0, 2, 4, 5, 7, 8, 9, 11],
    degreeLabels: ['1', '2', '3', '4', '5', '♯5', '6', '7'],
    formula: '1 2 3 4 5 ♯5 6 7',
  },
  'major-blues': {
    id: 'major-blues',
    name: 'Major Blues',
    intervals: [0, 2, 3, 4, 7, 9],
    degreeLabels: ['1', '2', '♭3', '3', '5', '6'],
    formula: '1 2 ♭3 3 5 6',
  },
  'minor-blues': {
    id: 'minor-blues',
    name: 'Minor Blues',
    intervals: [0, 3, 5, 6, 7, 10],
    degreeLabels: ['1', '♭3', '4', '♭5', '5', '♭7'],
    formula: '1 ♭3 4 ♭5 5 ♭7',
  },
};

const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const;
const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'] as const;
const NATURAL_LETTER_PCS = [0, 2, 4, 5, 7, 9, 11] as const;
const LETTER_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const MAJOR_FLAT_ROOTS = new Set([1, 3, 5, 6, 8, 10]); // Db, Eb, F, Gb, Ab, Bb
const MINOR_FLAT_ROOTS = new Set([3, 5, 8, 10]); // Eb, F, Ab, Bb (C# & F# prefer sharps in minor)

function prefersFlatRootForFamily(rootPc: number, family: ScaleExplorerFamilyId): boolean {
  const norm = ((rootPc % 12) + 12) % 12;
  return family === 'major' ? MAJOR_FLAT_ROOTS.has(norm) : MINOR_FLAT_ROOTS.has(norm);
}

/** Maps a pitch class (0..11) to sharp or flat spelling according to accidental preference. */
export function formatPitchClassName(
  pc: number,
  style: AccidentalStyle = 'auto',
  preferFlatsInAuto = false,
): string {
  const norm = ((pc % 12) + 12) % 12;
  if (style === 'sharps') return SHARP_NAMES[norm]!;
  if (style === 'flats') return FLAT_NAMES[norm]!;
  return preferFlatsInAuto ? FLAT_NAMES[norm]! : SHARP_NAMES[norm]!;
}

/** Formats a symmetric-scale root pitch class, keeping F♯ preferred over G♭ in auto spelling. */
export function formatSymmetricRootName(pc: number, style: AccidentalStyle = 'auto'): string {
  const norm = ((pc % 12) + 12) % 12;
  return formatPitchClassName(norm, style, norm !== 6 && MAJOR_FLAT_ROOTS.has(norm));
}

function getLetterIndexForNoteName(name: string): number {
  const idx = LETTER_NAMES.indexOf(name[0] as (typeof LETTER_NAMES)[number]);
  return idx >= 0 ? idx : 0;
}

/** Spell a pitch class by its scale or chord degree, with practical single-accidental fallbacks. */
export function formatDegreeNote(
  pc: number,
  rootName: string,
  degreeLabel: string,
  style: AccidentalStyle = 'auto',
  preferFlats = rootName.includes('♭'),
): string {
  if (style !== 'auto') return formatPitchClassName(pc, style);

  // Extract nominal scale step (1..7) from degree label like 'b9' -> 2, '#11' -> 4, 'b13' -> 6
  const match = degreeLabel.match(/(\d+)/);
  const rawStep = match ? Number(match[1]) : 1;
  const diatonicStep = rawStep >= 8 ? rawStep - 7 : rawStep;
  const targetLetterIdx = (getLetterIndexForNoteName(rootName) + diatonicStep - 1) % 7;
  const naturalPc = NATURAL_LETTER_PCS[targetLetterIdx]!;
  const diff = ((pc - naturalPc) % 12 + 12) % 12;

  // Keep fretboard spellings practical (avoid double-sharps / double-flats on dots)
  if (diff === 0) return LETTER_NAMES[targetLetterIdx]!;
  if (diff === 1) return `${LETTER_NAMES[targetLetterIdx]}♯`;
  if (diff === 11) return `${LETTER_NAMES[targetLetterIdx]}♭`;

  if (degreeLabel.includes('♭')) return formatPitchClassName(pc, 'flats');
  if (degreeLabel.includes('♯')) return formatPitchClassName(pc, 'sharps');
  return formatPitchClassName(pc, style, preferFlats);
}

export interface ResolvedHarmonicCollection {
  readonly selection: HarmonicSelection;
  readonly rootPc: number;
  readonly rootName: string;
  readonly intervals: readonly number[];
  readonly pitchClasses: readonly number[];
  readonly pitchClassSet: ReadonlySet<number>;
  readonly noteNameByPc: ReadonlyMap<number, string>;
  readonly degreeLabelByPc: ReadonlyMap<number, string>;
  readonly formula: string;
  readonly displayTitle: string;
  readonly parentTitle?: string;
}

interface CollectionBuildOptions {
  readonly selection: HarmonicSelection;
  readonly rootPc: number;
  readonly intervals: readonly number[];
  readonly degreeLabels: readonly string[];
  readonly displayName: string;
  readonly formula: string;
  readonly accidentalStyle: AccidentalStyle;
  readonly preferFlatRoot?: boolean;
  readonly rootNameOverride?: string;
  readonly parentTitle?: string;
}

function buildResolvedCollection(opts: CollectionBuildOptions): ResolvedHarmonicCollection {
  const {
    selection,
    rootPc,
    intervals,
    degreeLabels,
    displayName,
    formula,
    accidentalStyle,
    preferFlatRoot,
    rootNameOverride,
    parentTitle,
  } = opts;
  const normRoot = ((rootPc % 12) + 12) % 12;
  const flatRoot = preferFlatRoot ?? MAJOR_FLAT_ROOTS.has(normRoot);
  const rootName =
    accidentalStyle === 'auto' && rootNameOverride
      ? rootNameOverride
      : formatPitchClassName(normRoot, accidentalStyle, flatRoot);
  const hasFlatDegrees = degreeLabels.some((d) => d.includes('♭'));
  const hasSharpDegrees = degreeLabels.some((d) => d.includes('♯'));
  const preferFlats =
    rootName.includes('♭') ||
    (!rootName.includes('♯') &&
      (flatRoot ||
        (hasFlatDegrees && !hasSharpDegrees && normRoot !== 4 && normRoot !== 9 && normRoot !== 11)));

  const pitchClasses: number[] = [];
  const noteNameByPc = new Map<number, string>();
  const degreeLabelByPc = new Map<number, string>();

  for (let i = 0; i < intervals.length; i++) {
    const pc = (normRoot + intervals[i]!) % 12;
    const deg = degreeLabels[i] ?? '1';
    pitchClasses.push(pc);
    degreeLabelByPc.set(pc, deg);
    noteNameByPc.set(pc, formatDegreeNote(pc, rootName, deg, accidentalStyle, preferFlats));
  }

  return {
    selection,
    rootPc: normRoot,
    rootName,
    intervals,
    pitchClasses,
    pitchClassSet: new Set(pitchClasses),
    noteNameByPc,
    degreeLabelByPc,
    formula,
    displayTitle: `${rootName} ${displayName}`,
    ...(parentTitle ? { parentTitle } : {}),
  };
}

/** Resolves any `HarmonicSelection` into pitch classes, contextual enharmonic spellings, and titles. */
export function resolveHarmonicCollection(
  selection: HarmonicSelection,
  accidentalStyle: AccidentalStyle = 'auto',
): ResolvedHarmonicCollection {
  switch (selection.kind) {
    case 'family-mode': {
      const fam = SCALE_FAMILIES[selection.family];
      const modeIdx = Math.max(0, Math.min(6, selection.modeDegree - 1));
      const modeDef = fam.modes[modeIdx]!;
      const modeOffset = fam.intervals[modeIdx]!;
      const parentRoot = ((selection.parentRootPc % 12) + 12) % 12;
      const parentFlatRoot = prefersFlatRootForFamily(parentRoot, selection.family);
      const parentRootName = formatPitchClassName(parentRoot, accidentalStyle, parentFlatRoot);

      const parentCollection = buildResolvedCollection({
        selection: { ...selection, modeDegree: 1 },
        rootPc: parentRoot,
        intervals: fam.intervals,
        degreeLabels: fam.modes[0]!.degreeLabels,
        displayName: fam.modes[0]!.name,
        formula: fam.modes[0]!.degreeLabels.join(' '),
        accidentalStyle,
        preferFlatRoot: parentFlatRoot,
      });

      if (modeIdx === 0) {
        return { ...parentCollection, selection };
      }

      const modeRoot = (parentRoot + modeOffset) % 12;
      const rotatedIntervals = fam.intervals.map((_, i) => {
        const raw = fam.intervals[(modeIdx + i) % fam.intervals.length]!;
        return (raw - modeOffset + 12) % 12;
      });
      const parentSpelledModeRoot = parentCollection.noteNameByPc.get(modeRoot);
      const modeFlatPref = parentSpelledModeRoot
        ? parentSpelledModeRoot.includes('♭')
        : parentFlatRoot;

      return buildResolvedCollection({
        selection,
        rootPc: modeRoot,
        intervals: rotatedIntervals,
        degreeLabels: modeDef.degreeLabels,
        displayName: modeDef.name,
        formula: modeDef.degreeLabels.join(' '),
        accidentalStyle,
        preferFlatRoot: modeFlatPref,
        rootNameOverride: parentSpelledModeRoot,
        parentTitle: `Mode ${selection.modeDegree} of ${parentRootName} ${fam.label}`,
      });
    }

    case 'symmetric': {
      const spec = SYMMETRIC_SCALES[selection.variant];
      const maxCollections = spec.distinctCollections;
      const colIdx = ((selection.collectionIndex % maxCollections) + maxCollections) % maxCollections;
      const rootPc = selection.rootPc !== undefined ? ((selection.rootPc % 12) + 12) % 12 : colIdx;
      const effectiveColIdx = selection.rootPc !== undefined ? rootPc % maxCollections : colIdx;
      return buildResolvedCollection({
        selection,
        rootPc,
        intervals: spec.intervals,
        degreeLabels: spec.degreeLabels,
        displayName: spec.name,
        formula: spec.formula,
        accidentalStyle,
        rootNameOverride: formatSymmetricRootName(rootPc),
        parentTitle: `Collection ${effectiveColIdx + 1} of ${maxCollections}`,
      });
    }

    case 'pentatonic': {
      const spec = PENTATONIC_SCALES[selection.variant];
      const preferFlat =
        selection.variant === 'minor'
          ? MINOR_FLAT_ROOTS.has(((selection.rootPc % 12) + 12) % 12)
          : MAJOR_FLAT_ROOTS.has(((selection.rootPc % 12) + 12) % 12);
      return buildResolvedCollection({
        selection,
        rootPc: selection.rootPc,
        intervals: spec.intervals,
        degreeLabels: spec.degreeLabels,
        displayName: spec.name,
        formula: spec.formula,
        accidentalStyle,
        preferFlatRoot: preferFlat,
      });
    }

    case 'bebop-blues': {
      const spec = BEBOP_BLUES_SCALES[selection.variant];
      const preferFlat =
        selection.variant === 'minor-blues'
          ? MINOR_FLAT_ROOTS.has(((selection.rootPc % 12) + 12) % 12)
          : MAJOR_FLAT_ROOTS.has(((selection.rootPc % 12) + 12) % 12);
      return buildResolvedCollection({
        selection,
        rootPc: selection.rootPc,
        intervals: spec.intervals,
        degreeLabels: spec.degreeLabels,
        displayName: spec.name,
        formula: spec.formula,
        accidentalStyle,
        preferFlatRoot: preferFlat,
      });
    }
  }
}

/** Converts legacy Classic `ScaleType` + `keyIndex` into an equivalent `HarmonicSelection`. */
export function legacyScaleToHarmonicSelection(
  keyIndex: number,
  scaleType: ScaleType,
): HarmonicSelection {
  const norm = ((keyIndex % 12) + 12) % 12;
  switch (scaleType) {
    case 'major':
      return { kind: 'family-mode', parentRootPc: norm, family: 'major', modeDegree: 1 };
    case 'minor':
      return { kind: 'family-mode', parentRootPc: (norm + 3) % 12, family: 'major', modeDegree: 6 };
    case 'dorian':
      return { kind: 'family-mode', parentRootPc: (norm + 10) % 12, family: 'major', modeDegree: 2 };
    case 'harmonic-minor':
      return { kind: 'family-mode', parentRootPc: norm, family: 'harmonic-minor', modeDegree: 1 };
    case 'major-pentatonic':
      return { kind: 'pentatonic', variant: 'major', rootPc: norm };
    case 'minor-pentatonic':
      return { kind: 'pentatonic', variant: 'minor', rootPc: norm };
    case 'blues':
      return { kind: 'bebop-blues', variant: 'minor-blues', rootPc: norm };
    default:
      return { kind: 'pentatonic', variant: 'minor', rootPc: norm };
  }
}

/** Resolves a list of chord-tone chip IDs (e.g. `['1','3','b7','#9']`) into pitch classes relative to `rootPc`. */
export function resolveChordToneHighlightPitchClasses(
  rootPc: number,
  degreeIds: readonly string[],
): Set<number> {
  const normRoot = ((rootPc % 12) + 12) % 12;
  const out = new Set<number>();
  for (const id of degreeIds) {
    const spec = CHORD_TONE_BY_ID.get(id);
    if (spec) {
      out.add((normRoot + spec.semitone) % 12);
    }
  }
  return out;
}

const CHORD_EXTENSIONS: Readonly<Record<string, string>> = { '2': '9', '4': '11', '6': '13' };

/** Keep scale spelling on the buttons and preserve the pitches of saved enharmonic selections. */
export function resolveChordToneControls(
  collection: ResolvedHarmonicCollection,
  savedDegrees: readonly string[],
) {
  const chordLabels = new Set(Array.from(collection.degreeLabelByPc.values(), (label) =>
    label.replace(/\d+$/, (degree) => CHORD_EXTENSIONS[degree] ?? degree),
  ));
  const chips = CHORD_TONE_CHIPS.filter((chip) => chordLabels.has(chip.label));
  const selectedPitches = resolveChordToneHighlightPitchClasses(collection.rootPc, savedDegrees);
  const highlightedDegrees = chips
    .filter((chip) => selectedPitches.has((collection.rootPc + chip.semitone) % 12))
    .map((chip) => chip.id);
  return { chips, highlightedDegrees };
}

/** Sanitizes an untrusted persisted `HarmonicSelection` payload cleanly. */
export function normalizeHarmonicSelection(raw: unknown): HarmonicSelection {
  const fallback: HarmonicSelection = {
    kind: 'family-mode',
    parentRootPc: 0,
    family: 'major',
    modeDegree: 1,
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const r = raw as Record<string, unknown>;
  const clampPc = (v: unknown) =>
    typeof v === 'number' && Number.isFinite(v) ? ((Math.round(v) % 12) + 12) % 12 : 0;

  if (r.kind === 'family-mode') {
    const family: ScaleExplorerFamilyId =
      r.family === 'melodic-minor' || r.family === 'harmonic-minor' ? r.family : 'major';
    const rawDeg = typeof r.modeDegree === 'number' && Number.isFinite(r.modeDegree) ? Math.round(r.modeDegree) : 1;
    const modeDegree = Math.max(1, Math.min(7, rawDeg)) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
    return { kind: 'family-mode', parentRootPc: clampPc(r.parentRootPc), family, modeDegree };
  }
  if (r.kind === 'symmetric') {
    const variant: SymmetricScaleId =
      r.variant === 'whole-tone' || r.variant === 'diminished-wh' ? r.variant : 'diminished-hw';
    const maxCols = SYMMETRIC_SCALES[variant].distinctCollections;
    const rawCol = typeof r.collectionIndex === 'number' && Number.isFinite(r.collectionIndex) ? Math.round(r.collectionIndex) : 0;
    const collectionIndex = (((rawCol % maxCols) + maxCols) % maxCols) as 0 | 1 | 2;
    const candidateRoot =
      typeof r.rootPc === 'number' && Number.isFinite(r.rootPc) ? clampPc(r.rootPc) : undefined;
    const validRoot =
      candidateRoot !== undefined &&
      getSymmetricCollectionRoots(variant, collectionIndex).includes(candidateRoot);
    return {
      kind: 'symmetric',
      variant,
      collectionIndex,
      ...(validRoot ? { rootPc: candidateRoot } : {}),
    };
  }
  if (r.kind === 'pentatonic') {
    const variant: PentatonicVariantId =
      typeof r.variant === 'string' && Object.hasOwn(PENTATONIC_SCALES, r.variant)
        ? (r.variant as PentatonicVariantId)
        : 'major';
    return { kind: 'pentatonic', variant, rootPc: clampPc(r.rootPc) };
  }
  if (r.kind === 'bebop-blues') {
    const variant: BebopBluesVariantId =
      typeof r.variant === 'string' && Object.hasOwn(BEBOP_BLUES_SCALES, r.variant)
        ? (r.variant as BebopBluesVariantId)
        : 'dominant-bebop';
    return { kind: 'bebop-blues', variant, rootPc: clampPc(r.rootPc) };
  }
  return fallback;
}
