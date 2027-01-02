import { getDefaultExerciseBufferFrames, RHYTHM_BUFFER_OPTIONS } from '../audio/nativeBufferDefaults';
import {
  normalizeBendStringFilter,
  type BendIntervalId,
  type BendMode,
  type BendOrderMode,
  type BendPrecisionId,
  type BendStringFilter,
  BEND_CURVE_SHAPES,
  type BendCurveShapeId,
} from './bendSettings';
import {
  BARRE_CHORD_PROGRESSIONS,
  BARRE_CHORDS,
  DEFAULT_BARRE_CHORD_PROGRESSION_ID,
} from './barreChords';
import type { CallResponseBars, CallResponseDifficulty } from './callResponseRhythm';
import {
  DEFAULT_EXERCISE_TAB,
  INTERACTIVE_EXERCISES,
  type ExerciseTabId,
} from './exercisesCatalog';
import { LEGATO_DRILLS, type LegatoDrillId } from './legato';
import {
  DEFAULT_STUDIO_METRONOME_PATTERN,
  METRONOME_BPM_RANGE,
  normalizeStudioPattern,
  studioNoteForSubdivision,
  subdivisionForStudioNote,
  type StudioMetronomePattern,
} from './studioMetronome';
import { SCALE_DEFINITIONS } from './music';
import {
  DEFAULT_OPEN_CHORD_PROGRESSION_ID,
  OPEN_CHORD_PROGRESSIONS,
  OPEN_CHORDS,
} from './openChordCatalog';
import { RHYTHM_PATTERNS, type RhythmPatternId } from './rhythm';
import { SYMMETRIC_SCALES, getSymmetricCollectionRoots } from './scaleCatalog';
import {
  createDefaultBpmRampConfig,
  createDefaultPercentRampConfig,
  GALLOP_BPM_RAMP_BOUNDS,
  sanitizeSpeedRampConfig,
  TAB_SPEED_RAMP_BOUNDS,
  type SpeedRampBounds,
  type SpeedRampConfig,
} from './speedRamp';
import {
  DEFAULT_STRUMMING_PATTERN_ID,
  STRUMMING_PATTERNS,
  type StrumPracticeMode,
} from './strummingPatterns';
import type { CagedShape, ScaleType, Subdivision } from './types';
import type { PositionMaskKind } from './modes/types';

export type ClickSubdivision = '1/2' | '1/4' | '1/8' | '1/16';
export const STUDIO_PANELS = ['fretboard', 'metronome', 'tuner'] as const;
export type ToolsPanelId = (typeof STUDIO_PANELS)[number];
export type ScaleExplorerCategoryId = 'families' | 'symmetric' | 'pentatonic' | 'bebop-blues';
export type ScaleExplorerFamilyId = 'major' | 'melodic-minor' | 'harmonic-minor';
export type SymmetricScaleId = 'whole-tone' | 'diminished-hw' | 'diminished-wh';
export type PentatonicVariantId = 'major' | 'minor' | 'ryukyu' | 'inaka-bushi' | 'iwato' | 'kumoi';
export type BebopBluesVariantId = 'dominant-bebop' | 'major-bebop' | 'major-blues' | 'minor-blues';
export type AccidentalStyle = 'auto' | 'sharps' | 'flats';
export type ChordChartView = 'fingerings' | 'staff' | 'grand';

export function normalizeAccidentalStyle(value: unknown): AccidentalStyle {
  return value === 'sharps' || value === 'flats' ? value : 'auto';
}

export function normalizeChordChartView(value: unknown): ChordChartView {
  return value === 'staff' || value === 'grand' ? value : 'fingerings';
}

export interface GallopExercisePrefs {
  readonly patternId: RhythmPatternId;
  readonly clickSubdivision: ClickSubdivision;
  readonly playBars: number;
  readonly restBars: number;
  readonly threshold: number;
  readonly fineTrimMs: number;
  readonly bufferFrames: number;
  readonly speedRamp: SpeedRampConfig;
}

export interface CallResponseExercisePrefs {
  readonly difficulty: CallResponseDifficulty;
  readonly bars: CallResponseBars;
  readonly bpm: number;
  readonly clickEnabled: boolean;
  readonly earMode: boolean;
  readonly autoLoop: boolean;
  readonly speedRamp: SpeedRampConfig;
}

export interface ExercisesNavPrefs {
  readonly lastTab: ExerciseTabId;
  readonly railCollapsed: boolean;
}

export interface BendingExercisePrefs {
  readonly mode: BendMode;
  readonly intervalId: BendIntervalId | 'mix';
  readonly stringFilter: BendStringFilter;
  readonly precision: BendPrecisionId;
  readonly autoAdvance: boolean;
  readonly orderMode: BendOrderMode;
  readonly startMidi: number | null;
  readonly endMidi: number | null;
  readonly curveShape: BendCurveShapeId;
  readonly curveDurationMs: number;
}

export interface LegatoExercisePrefs {
  readonly drillId: LegatoDrillId;
  readonly baseFret: number;
  readonly stringIndex: number;
}

export interface CagedExercisePrefs {
  readonly keyIndex: number;
  readonly scaleType: ScaleType;
  readonly labelMode: 'notes' | 'intervals';
  readonly showPentatonic: boolean;
  readonly showChord: boolean;
  readonly showBluesNote: boolean;
  readonly autoAdvance: boolean;
  readonly heatmapScope: CagedShape | 'ALL';
}

export interface TempoNudge {
  readonly unit: 'bpm' | 'percent';
  readonly value: number;
}

export const TEMPO_NUDGE_RANGE = { min: 1, max: 99 } as const;
export const DEFAULT_TEMPO_NUDGE: TempoNudge = { unit: 'bpm', value: 5 };

export interface ToolsPreferences {
  readonly visiblePanels: readonly ToolsPanelId[];
  readonly cagedKeyIndex: number;
  readonly cagedScaleType: ScaleType;
  readonly cagedShape: CagedShape | 'ALL';
  readonly cagedLabelMode: 'notes' | 'intervals';
  readonly cagedShowPentatonic: boolean;
  readonly cagedShowChord: boolean;
  readonly cagedShowBluesNote: boolean;
  readonly metronomeBpm: number;
  readonly metronomePattern: StudioMetronomePattern;
  readonly tempoNudge: TempoNudge;
}

export interface ScaleExplorerPrefs {
  readonly category: ScaleExplorerCategoryId;
  readonly parentRootPc: number;
  readonly family: ScaleExplorerFamilyId;
  readonly modeDegree: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly symmetricVariant: SymmetricScaleId;
  readonly symmetricCollection: 0 | 1 | 2;
  readonly symmetricRootPc?: number;
  readonly pentatonicVariant: PentatonicVariantId;
  readonly pentatonicRelativeMinor: boolean;
  readonly bebopVariant: BebopBluesVariantId;
  readonly positionMask: PositionMaskKind;
  readonly positionIndex: number;
  readonly fretMin: number;
  readonly fretMax: number;
  readonly labelMode: 'notes' | 'intervals';
  readonly accidentalStyle: AccidentalStyle;
  readonly highlightedDegrees: readonly string[];
}

export interface BassPatternsPrefs {
  readonly keyIndex: number;
  readonly scaleType: ScaleType;
  readonly patternKind: 'full-neck' | '3nps' | 'berklee' | 'horizontal' | 'bass-cell' | 'fret-range';
  readonly positionIndex: number;
  readonly fretMin: number;
  readonly fretMax: number;
  readonly labelMode: 'notes' | 'intervals';
  readonly showGuideTones: boolean;
  readonly autoAdvance: boolean;
}

export type TabPlaybackCursor = 'note' | 'bar';

export interface TabPlayerPreferences {
  readonly metronomeEnabled: boolean;
  readonly metronomeBeatsPerBar: number;
  readonly metronomeCountInBeats: number;
  readonly countInOnLoopDefault: boolean;
  readonly playbackCursor: TabPlaybackCursor;
  readonly playbackVolume: number;
  readonly speedRatio: number;
  readonly loopEnabled: boolean;
  readonly autoAdvance: boolean;
  readonly speedRamp: SpeedRampConfig;
}

export interface OpenChordsExercisePrefs {
  readonly progressionId: string;
  readonly bpm: number;
  readonly beatsPerChord: 1 | 2 | 4;
  readonly autoRampEnabled: boolean;
  readonly rampTargetBpm: number;
  readonly rampStepBpm: number;
  readonly rampPassesPerStep: number;
  readonly rampMinAccuracyPct: number;
}

export interface StrummingExercisePrefs {
  readonly patternId: string;
  readonly practiceMode: StrumPracticeMode;
  readonly chordStyle: 'open' | 'barre';
  readonly singleChordId: string;
  readonly progressionId: string;
  readonly bpm: number;
  readonly autoRampEnabled: boolean;
  readonly rampTargetBpm: number;
  readonly rampStepBpm: number;
  readonly rampPassesPerStep: number;
  readonly rampMinAccuracyPct: number;
}

export interface ExercisePreferences {
  readonly exercisesNav: ExercisesNavPrefs;
  readonly gallop: GallopExercisePrefs;
  readonly callResponse: CallResponseExercisePrefs;
  readonly openChords: OpenChordsExercisePrefs;
  readonly barreChords: OpenChordsExercisePrefs;
  readonly strumming: StrummingExercisePrefs;
  readonly bending: BendingExercisePrefs;
  readonly legato: LegatoExercisePrefs;
  readonly caged: CagedExercisePrefs;
  readonly chords: {
    readonly showFourNoteSources: boolean;
    readonly accidentalStyle: AccidentalStyle;
    readonly chartView: ChordChartView;
  };
  readonly scaleExplorer: ScaleExplorerPrefs;
  readonly bassPatterns: BassPatternsPrefs;
  readonly tools: ToolsPreferences;
  readonly tabPlayer: TabPlayerPreferences;
}

export const DEFAULT_EXERCISE_PREFS: ExercisePreferences = {
  exercisesNav: {
    lastTab: DEFAULT_EXERCISE_TAB,
    railCollapsed: false,
  },
  gallop: {
    patternId: 'gallop',
    clickSubdivision: '1/4',
    playBars: 2,
    restBars: 1,
    threshold: 0.015,
    fineTrimMs: 0,
    bufferFrames: getDefaultExerciseBufferFrames(),
    speedRamp: createDefaultBpmRampConfig(135, GALLOP_BPM_RAMP_BOUNDS),
  },
  callResponse: {
    difficulty: 'intermediate',
    bars: 1,
    bpm: 96,
    clickEnabled: true,
    earMode: false,
    autoLoop: true,
    speedRamp: createDefaultBpmRampConfig(96, GALLOP_BPM_RAMP_BOUNDS),
  },
  openChords: {
    progressionId: DEFAULT_OPEN_CHORD_PROGRESSION_ID,
    bpm: 72,
    beatsPerChord: 4,
    autoRampEnabled: false,
    rampTargetBpm: 120,
    rampStepBpm: 5,
    rampPassesPerStep: 2,
    rampMinAccuracyPct: 0,
  },
  barreChords: {
    progressionId: DEFAULT_BARRE_CHORD_PROGRESSION_ID,
    bpm: 64,
    beatsPerChord: 4,
    autoRampEnabled: false,
    rampTargetBpm: 112,
    rampStepBpm: 5,
    rampPassesPerStep: 2,
    rampMinAccuracyPct: 0,
  },
  strumming: {
    patternId: DEFAULT_STRUMMING_PATTERN_ID,
    practiceMode: 'progression',
    chordStyle: 'open',
    singleChordId: 'G',
    progressionId: DEFAULT_OPEN_CHORD_PROGRESSION_ID,
    bpm: 84,
    autoRampEnabled: false,
    rampTargetBpm: 124,
    rampStepBpm: 5,
    rampPassesPerStep: 2,
    rampMinAccuracyPct: 0,
  },
  bending: {
    mode: 'regular',
    intervalId: 'full',
    stringFilter: 'all',
    precision: 'standard',
    autoAdvance: true,
    orderMode: 'random',
    startMidi: null,
    endMidi: null,
    curveShape: 'bend-release',
    curveDurationMs: 3000,
  },
  legato: {
    drillId: 'hammer-climb',
    baseFret: 7,
    stringIndex: 2,
  },
  caged: {
    keyIndex: 4,
    scaleType: 'minor-pentatonic',
    labelMode: 'notes',
    showPentatonic: true,
    showChord: false,
    showBluesNote: false,
    autoAdvance: false,
    heatmapScope: 'ALL',
  },
  chords: { showFourNoteSources: true, accidentalStyle: 'auto', chartView: 'fingerings' },
  scaleExplorer: {
    category: 'families',
    parentRootPc: 0,
    family: 'major',
    modeDegree: 1,
    symmetricVariant: 'diminished-hw',
    symmetricCollection: 0,
    pentatonicVariant: 'major',
    pentatonicRelativeMinor: false,
    bebopVariant: 'dominant-bebop',
    positionMask: 'full-neck',
    positionIndex: 0,
    fretMin: 0,
    fretMax: 12,
    labelMode: 'notes',
    accidentalStyle: 'auto',
    highlightedDegrees: ['1', '3', '5', '7'],
  },
  bassPatterns: {
    keyIndex: 4,
    scaleType: 'minor-pentatonic',
    patternKind: '3nps',
    positionIndex: 0,
    fretMin: 0,
    fretMax: 12,
    labelMode: 'notes',
    showGuideTones: true,
    autoAdvance: false,
  },
  tools: {
    visiblePanels: ['fretboard'],
    cagedKeyIndex: 4,
    cagedScaleType: 'minor',
    cagedShape: 'G',
    cagedLabelMode: 'notes',
    cagedShowPentatonic: true,
    cagedShowChord: false,
    cagedShowBluesNote: false,
    metronomeBpm: 120,
    metronomePattern: DEFAULT_STUDIO_METRONOME_PATTERN,
    tempoNudge: DEFAULT_TEMPO_NUDGE,
  },
  tabPlayer: {
    metronomeEnabled: false,
    metronomeBeatsPerBar: 0,
    metronomeCountInBeats: 4,
    countInOnLoopDefault: true,
    playbackCursor: 'note',
    playbackVolume: 0.82,
    speedRatio: 1.0,
    loopEnabled: false,
    autoAdvance: false,
    speedRamp: createDefaultPercentRampConfig(TAB_SPEED_RAMP_BOUNDS),
  },
};

const VALID_EXERCISE_TAB_IDS: ReadonlySet<string> = new Set(INTERACTIVE_EXERCISES.map((ex) => ex.id));
const VALID_CALL_RESPONSE_DIFFS: ReadonlySet<string> = new Set([
  'beginner',
  'intermediate',
  'advanced',
]);

const VALID_CLICK_SUBDIVISIONS: ReadonlySet<string> = new Set<ClickSubdivision>([
  '1/2',
  '1/4',
  '1/8',
  '1/16',
]);
const VALID_PATTERN_IDS: ReadonlySet<string> = new Set(RHYTHM_PATTERNS.map((p) => p.id));
const VALID_OPEN_CHORD_PROG_IDS: ReadonlySet<string> = new Set(
  OPEN_CHORD_PROGRESSIONS.map((p) => p.id),
);
const VALID_BARRE_CHORD_PROG_IDS: ReadonlySet<string> = new Set(
  BARRE_CHORD_PROGRESSIONS.map((p) => p.id),
);
const VALID_STRUM_PATTERN_IDS: ReadonlySet<string> = new Set(
  STRUMMING_PATTERNS.map((p) => p.id),
);
const VALID_OPEN_CHORD_IDS: ReadonlySet<string> = new Set(Object.keys(OPEN_CHORDS));
const VALID_BARRE_CHORD_IDS: ReadonlySet<string> = new Set(Object.keys(BARRE_CHORDS));
const VALID_LEGATO_IDS: ReadonlySet<string> = new Set(LEGATO_DRILLS.map((d) => d.id));
const VALID_SCALE_TYPES: ReadonlySet<string> = new Set(Object.keys(SCALE_DEFINITIONS));
const VALID_CAGED_SCOPES: ReadonlySet<string> = new Set(['ALL', 'C', 'A', 'G', 'E', 'D']);
const VALID_BEND_INTERVALS: ReadonlySet<string> = new Set([
  'quarter',
  'half',
  'full',
  'one-half',
  'two-step',
  'mix',
]);
const VALID_BEND_CURVE_SHAPES: ReadonlySet<string> = new Set(BEND_CURVE_SHAPES.map((s) => s.id));
const VALID_BEND_CURVE_DURATIONS: ReadonlySet<number> = new Set([2200, 3000, 4000]);

export function normalizeSubdivision(raw: unknown, fallback: Subdivision = 1): Subdivision {
  return raw === 1 || raw === 2 || raw === 3 || raw === 4 ? raw : fallback;
}

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function normalizeOptionalMidi(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.max(21, Math.min(96, Math.round(raw)));
}

function normalizeSpeedRampPrefs(
  raw: unknown,
  fallback: SpeedRampConfig,
  bounds: SpeedRampBounds,
): SpeedRampConfig {
  if (!raw || typeof raw !== 'object') return fallback;
  const src = raw as Partial<SpeedRampConfig>;
  return sanitizeSpeedRampConfig(
    {
      enabled: typeof src.enabled === 'boolean' ? src.enabled : fallback.enabled,
      startValue:
        typeof src.startValue === 'number' && Number.isFinite(src.startValue)
          ? src.startValue
          : fallback.startValue,
      targetValue:
        typeof src.targetValue === 'number' && Number.isFinite(src.targetValue)
          ? src.targetValue
          : fallback.targetValue,
      stepValue:
        typeof src.stepValue === 'number' && Number.isFinite(src.stepValue)
          ? src.stepValue
          : fallback.stepValue,
      passesPerStep:
        typeof src.passesPerStep === 'number' && Number.isFinite(src.passesPerStep)
          ? src.passesPerStep
          : fallback.passesPerStep,
      minAccuracyPct:
        typeof src.minAccuracyPct === 'number' && Number.isFinite(src.minAccuracyPct)
          ? src.minAccuracyPct
          : fallback.minAccuracyPct,
    },
    bounds,
  );
}

const VALID_EXPLORER_CATEGORIES: ReadonlySet<string> = new Set([
  'families',
  'symmetric',
  'pentatonic',
  'bebop-blues',
]);
const VALID_EXPLORER_FAMILIES: ReadonlySet<string> = new Set([
  'major',
  'melodic-minor',
  'harmonic-minor',
]);
const VALID_SYMMETRIC_SCALES: ReadonlySet<string> = new Set([
  'whole-tone',
  'diminished-hw',
  'diminished-wh',
]);
const VALID_PENTATONIC_VARIANTS: ReadonlySet<string> = new Set([
  'major',
  'minor',
  'ryukyu',
  'inaka-bushi',
  'iwato',
  'kumoi',
]);
const VALID_BEBOP_VARIANTS: ReadonlySet<string> = new Set([
  'dominant-bebop',
  'major-bebop',
  'major-blues',
  'minor-blues',
]);
const VALID_POSITION_MASKS: ReadonlySet<string> = new Set([
  'full-neck',
  'caged',
  '3nps',
  'berklee',
  'horizontal',
  'fret-range',
  'bass-cell',
]);
const VALID_BASS_PATTERN_KINDS: ReadonlySet<string> = new Set([
  'full-neck',
  '3nps',
  'berklee',
  'horizontal',
  'bass-cell',
  'fret-range',
]);

export function normalizeScaleExplorerPrefs(raw: unknown): ScaleExplorerPrefs {
  const d = DEFAULT_EXERCISE_PREFS.scaleExplorer;
  if (!raw || typeof raw !== 'object') return d;
  const s = raw as Partial<ScaleExplorerPrefs>;
  const modeDegreeNum = Math.round(clampFinite(s.modeDegree, 1, 7, d.modeDegree)) as
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7;
  const symmetricVariant =
    typeof s.symmetricVariant === 'string' && VALID_SYMMETRIC_SCALES.has(s.symmetricVariant)
      ? s.symmetricVariant
      : d.symmetricVariant;
  const maxSymmetricCollection = SYMMETRIC_SCALES[symmetricVariant].distinctCollections - 1;
  const symmetricCollection = Math.round(
    clampFinite(s.symmetricCollection, 0, maxSymmetricCollection, d.symmetricCollection),
  ) as 0 | 1 | 2;
  const hasSymmetricRoot = s.symmetricRootPc !== undefined
    && getSymmetricCollectionRoots(symmetricVariant, symmetricCollection).includes(s.symmetricRootPc);
  const fretMin = Math.round(clampFinite(s.fretMin, 0, 20, d.fretMin));
  const fretMax = Math.max(fretMin + 3, Math.round(clampFinite(s.fretMax, 3, 24, d.fretMax)));
  const highlightedDegrees = Array.isArray(s.highlightedDegrees)
    ? Array.from(
        new Set(
          s.highlightedDegrees
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 8)
            .map((v) => v.trim()),
        ),
      ).slice(0, 16)
    : [...d.highlightedDegrees];

  return {
    category:
      typeof s.category === 'string' && VALID_EXPLORER_CATEGORIES.has(s.category)
        ? (s.category as ScaleExplorerCategoryId)
        : d.category,
    parentRootPc: Math.round(clampFinite(s.parentRootPc, 0, 11, d.parentRootPc)),
    family:
      typeof s.family === 'string' && VALID_EXPLORER_FAMILIES.has(s.family)
        ? (s.family as ScaleExplorerFamilyId)
        : d.family,
    modeDegree: modeDegreeNum,
    symmetricVariant,
    symmetricCollection,
    ...(hasSymmetricRoot ? { symmetricRootPc: s.symmetricRootPc } : {}),
    pentatonicVariant:
      typeof s.pentatonicVariant === 'string' && VALID_PENTATONIC_VARIANTS.has(s.pentatonicVariant)
        ? (s.pentatonicVariant as PentatonicVariantId)
        : d.pentatonicVariant,
    pentatonicRelativeMinor:
      typeof s.pentatonicRelativeMinor === 'boolean'
        ? s.pentatonicRelativeMinor
        : d.pentatonicRelativeMinor,
    bebopVariant:
      typeof s.bebopVariant === 'string' && VALID_BEBOP_VARIANTS.has(s.bebopVariant)
        ? (s.bebopVariant as BebopBluesVariantId)
        : d.bebopVariant,
    positionMask:
      typeof s.positionMask === 'string' && VALID_POSITION_MASKS.has(s.positionMask)
        ? (s.positionMask as PositionMaskKind)
        : d.positionMask,
    positionIndex: Math.round(clampFinite(s.positionIndex, 0, 7, d.positionIndex)),
    fretMin,
    fretMax: Math.min(24, fretMax),
    labelMode: s.labelMode === 'intervals' ? 'intervals' : 'notes',
    accidentalStyle: normalizeAccidentalStyle(s.accidentalStyle),
    highlightedDegrees,
  };
}

function normalizeBassPatternsPrefs(raw: unknown): BassPatternsPrefs {
  const d = DEFAULT_EXERCISE_PREFS.bassPatterns;
  if (!raw || typeof raw !== 'object') return d;
  const b = raw as Partial<BassPatternsPrefs>;
  const fretMin = Math.round(clampFinite(b.fretMin, 0, 20, d.fretMin));
  const fretMax = Math.min(24, Math.max(fretMin + 3, Math.round(clampFinite(b.fretMax, 3, 24, d.fretMax))));
  return {
    keyIndex: Math.round(clampFinite(b.keyIndex, 0, 11, d.keyIndex)),
    scaleType:
      typeof b.scaleType === 'string' && VALID_SCALE_TYPES.has(b.scaleType)
        ? (b.scaleType as ScaleType)
        : d.scaleType,
    patternKind:
      typeof b.patternKind === 'string' && VALID_BASS_PATTERN_KINDS.has(b.patternKind)
        ? (b.patternKind as BassPatternsPrefs['patternKind'])
        : d.patternKind,
    positionIndex: Math.round(clampFinite(b.positionIndex, 0, 7, d.positionIndex)),
    fretMin,
    fretMax,
    labelMode: b.labelMode === 'intervals' ? 'intervals' : 'notes',
    showGuideTones: typeof b.showGuideTones === 'boolean' ? b.showGuideTones : d.showGuideTones,
    autoAdvance: typeof b.autoAdvance === 'boolean' ? b.autoAdvance : d.autoAdvance,
  };
}

function normalizeStudioPanels(panels: unknown, legacyTab: unknown): readonly ToolsPanelId[] {
  if (Array.isArray(panels)) {
    const valid = STUDIO_PANELS.filter((panel) => panels.includes(panel));
    if (valid.length || panels.length === 0) return valid;
  }
  return legacyTab === 'metronome' || legacyTab === 'tuner' ? [legacyTab] : ['fretboard'];
}

function normalizeTempoNudge(raw: unknown): TempoNudge {
  if (!raw || typeof raw !== 'object' || !('unit' in raw) || !('value' in raw)) return DEFAULT_TEMPO_NUDGE;
  const { unit, value } = raw;
  if ((unit !== 'bpm' && unit !== 'percent') || typeof value !== 'number' || !Number.isInteger(value)
    || value < TEMPO_NUDGE_RANGE.min || value > TEMPO_NUDGE_RANGE.max) return DEFAULT_TEMPO_NUDGE;
  return { unit, value };
}

/** Share the exercise's note value while retaining custom Studio notes and edited dots. */
export function syncStudioSubdivision(prefs: ExercisePreferences, subdivision: Subdivision): ExercisePreferences {
  const pattern = prefs.tools?.metronomePattern;
  const note = studioNoteForSubdivision(subdivision);
  if (!pattern || pattern.note === note || !subdivisionForStudioNote(pattern.note) ||
      Object.keys(pattern.overrides).length > 0) return prefs;
  return { ...prefs, tools: { ...prefs.tools, metronomePattern: { ...pattern, note } } };
}

export function normalizeExercisePreferences(raw: unknown, legacySubdivision: Subdivision = 1): ExercisePreferences {
  const src = raw && typeof raw === 'object' ? (raw as Partial<ExercisePreferences>) : {};
  const nav: Partial<ExercisesNavPrefs> =
    src.exercisesNav && typeof src.exercisesNav === 'object' ? src.exercisesNav : {};
  const g: Partial<GallopExercisePrefs> =
    src.gallop && typeof src.gallop === 'object' ? src.gallop : {};
  const cr: Partial<CallResponseExercisePrefs> =
    src.callResponse && typeof src.callResponse === 'object' ? src.callResponse : {};
  const oc: Partial<OpenChordsExercisePrefs> =
    src.openChords && typeof src.openChords === 'object' ? src.openChords : {};
  const bc: Partial<OpenChordsExercisePrefs> =
    src.barreChords && typeof src.barreChords === 'object' ? src.barreChords : {};
  const st: Partial<StrummingExercisePrefs> =
    src.strumming && typeof src.strumming === 'object' ? src.strumming : {};
  const strumPracticeMode: StrumPracticeMode =
    st.practiceMode === 'muted' || st.practiceMode === 'single' ? st.practiceMode : 'progression';
  const strumChordStyle: 'open' | 'barre' = st.chordStyle === 'barre' ? 'barre' : 'open';
  const validStrumProgs =
    strumChordStyle === 'barre' ? VALID_BARRE_CHORD_PROG_IDS : VALID_OPEN_CHORD_PROG_IDS;
  const defaultStrumProg =
    strumChordStyle === 'barre'
      ? DEFAULT_BARRE_CHORD_PROGRESSION_ID
      : DEFAULT_OPEN_CHORD_PROGRESSION_ID;
  const validStrumSingleChords =
    strumChordStyle === 'barre' ? VALID_BARRE_CHORD_IDS : VALID_OPEN_CHORD_IDS;
  const defaultStrumSingleChord = strumChordStyle === 'barre' ? 'F' : 'G';
  const b: Partial<BendingExercisePrefs> =
    src.bending && typeof src.bending === 'object' ? src.bending : {};
  const l: Partial<LegatoExercisePrefs> =
    src.legato && typeof src.legato === 'object' ? src.legato : {};
  const c: Partial<CagedExercisePrefs> =
    src.caged && typeof src.caged === 'object' ? src.caged : {};
  const t: Partial<ToolsPreferences> & { activeTool?: unknown; metronomeBeatsPerBar?: number } =
    src.tools && typeof src.tools === 'object' ? src.tools : {};
  const tp: Partial<TabPlayerPreferences> =
    src.tabPlayer && typeof src.tabPlayer === 'object' ? src.tabPlayer : {};

  return {
    exercisesNav: {
      lastTab:
        typeof nav.lastTab === 'string' && VALID_EXERCISE_TAB_IDS.has(nav.lastTab)
          ? (nav.lastTab as ExerciseTabId)
          : DEFAULT_EXERCISE_PREFS.exercisesNav.lastTab,
      railCollapsed:
        typeof nav.railCollapsed === 'boolean'
          ? nav.railCollapsed
          : DEFAULT_EXERCISE_PREFS.exercisesNav.railCollapsed,
    },
    gallop: {
      patternId:
        typeof g.patternId === 'string' && VALID_PATTERN_IDS.has(g.patternId)
          ? (g.patternId as RhythmPatternId)
          : DEFAULT_EXERCISE_PREFS.gallop.patternId,
      clickSubdivision:
        typeof g.clickSubdivision === 'string' && VALID_CLICK_SUBDIVISIONS.has(g.clickSubdivision)
          ? (g.clickSubdivision as ClickSubdivision)
          : DEFAULT_EXERCISE_PREFS.gallop.clickSubdivision,
      playBars: Math.round(clampFinite(g.playBars, 1, 16, DEFAULT_EXERCISE_PREFS.gallop.playBars)),
      restBars: Math.round(clampFinite(g.restBars, 0, 8, DEFAULT_EXERCISE_PREFS.gallop.restBars)),
      threshold: Math.round(clampFinite(g.threshold, 0.003, 0.25, DEFAULT_EXERCISE_PREFS.gallop.threshold) * 1000) / 1000,
      fineTrimMs: Math.round(clampFinite(g.fineTrimMs, -100, 100, DEFAULT_EXERCISE_PREFS.gallop.fineTrimMs) * 10) / 10,
      bufferFrames: (RHYTHM_BUFFER_OPTIONS as readonly number[]).includes(Number(g.bufferFrames))
        ? Number(g.bufferFrames)
        : DEFAULT_EXERCISE_PREFS.gallop.bufferFrames,
      speedRamp: normalizeSpeedRampPrefs(
        g.speedRamp,
        DEFAULT_EXERCISE_PREFS.gallop.speedRamp,
        GALLOP_BPM_RAMP_BOUNDS,
      ),
    },
    callResponse: {
      difficulty:
        typeof cr.difficulty === 'string' && VALID_CALL_RESPONSE_DIFFS.has(cr.difficulty)
          ? (cr.difficulty as CallResponseDifficulty)
          : DEFAULT_EXERCISE_PREFS.callResponse.difficulty,
      bars: cr.bars === 2 ? 2 : 1,
      bpm: Math.round(clampFinite(cr.bpm, 40, 240, DEFAULT_EXERCISE_PREFS.callResponse.bpm)),
      clickEnabled:
        typeof cr.clickEnabled === 'boolean'
          ? cr.clickEnabled
          : DEFAULT_EXERCISE_PREFS.callResponse.clickEnabled,
      earMode:
        typeof cr.earMode === 'boolean'
          ? cr.earMode
          : DEFAULT_EXERCISE_PREFS.callResponse.earMode,
      autoLoop:
        typeof cr.autoLoop === 'boolean'
          ? cr.autoLoop
          : DEFAULT_EXERCISE_PREFS.callResponse.autoLoop,
      speedRamp: normalizeSpeedRampPrefs(
        cr.speedRamp,
        DEFAULT_EXERCISE_PREFS.callResponse.speedRamp,
        GALLOP_BPM_RAMP_BOUNDS,
      ),
    },
    openChords: {
      progressionId:
        typeof oc.progressionId === 'string' && VALID_OPEN_CHORD_PROG_IDS.has(oc.progressionId)
          ? oc.progressionId
          : DEFAULT_EXERCISE_PREFS.openChords.progressionId,
      bpm: Math.round(clampFinite(oc.bpm, 40, 200, DEFAULT_EXERCISE_PREFS.openChords.bpm)),
      beatsPerChord:
        oc.beatsPerChord === 1 || oc.beatsPerChord === 2 || oc.beatsPerChord === 4
          ? oc.beatsPerChord
          : DEFAULT_EXERCISE_PREFS.openChords.beatsPerChord,
      autoRampEnabled:
        typeof oc.autoRampEnabled === 'boolean'
          ? oc.autoRampEnabled
          : DEFAULT_EXERCISE_PREFS.openChords.autoRampEnabled,
      rampTargetBpm: Math.round(
        clampFinite(oc.rampTargetBpm, 40, 240, DEFAULT_EXERCISE_PREFS.openChords.rampTargetBpm),
      ),
      rampStepBpm: Math.round(
        clampFinite(oc.rampStepBpm, 1, 30, DEFAULT_EXERCISE_PREFS.openChords.rampStepBpm),
      ),
      rampPassesPerStep: Math.round(
        clampFinite(
          oc.rampPassesPerStep,
          1,
          32,
          DEFAULT_EXERCISE_PREFS.openChords.rampPassesPerStep,
        ),
      ),
      rampMinAccuracyPct: Math.round(
        clampFinite(
          oc.rampMinAccuracyPct,
          0,
          100,
          DEFAULT_EXERCISE_PREFS.openChords.rampMinAccuracyPct,
        ),
      ),
    },
    barreChords: {
      progressionId:
        typeof bc.progressionId === 'string' && VALID_BARRE_CHORD_PROG_IDS.has(bc.progressionId)
          ? bc.progressionId
          : DEFAULT_EXERCISE_PREFS.barreChords.progressionId,
      bpm: Math.round(clampFinite(bc.bpm, 40, 200, DEFAULT_EXERCISE_PREFS.barreChords.bpm)),
      beatsPerChord:
        bc.beatsPerChord === 1 || bc.beatsPerChord === 2 || bc.beatsPerChord === 4
          ? bc.beatsPerChord
          : DEFAULT_EXERCISE_PREFS.barreChords.beatsPerChord,
      autoRampEnabled:
        typeof bc.autoRampEnabled === 'boolean'
          ? bc.autoRampEnabled
          : DEFAULT_EXERCISE_PREFS.barreChords.autoRampEnabled,
      rampTargetBpm: Math.round(
        clampFinite(bc.rampTargetBpm, 40, 240, DEFAULT_EXERCISE_PREFS.barreChords.rampTargetBpm),
      ),
      rampStepBpm: Math.round(
        clampFinite(bc.rampStepBpm, 1, 30, DEFAULT_EXERCISE_PREFS.barreChords.rampStepBpm),
      ),
      rampPassesPerStep: Math.round(
        clampFinite(
          bc.rampPassesPerStep,
          1,
          32,
          DEFAULT_EXERCISE_PREFS.barreChords.rampPassesPerStep,
        ),
      ),
      rampMinAccuracyPct: Math.round(
        clampFinite(
          bc.rampMinAccuracyPct,
          0,
          100,
          DEFAULT_EXERCISE_PREFS.barreChords.rampMinAccuracyPct,
        ),
      ),
    },
    strumming: {
      patternId:
        typeof st.patternId === 'string' && VALID_STRUM_PATTERN_IDS.has(st.patternId)
          ? st.patternId
          : DEFAULT_EXERCISE_PREFS.strumming.patternId,
      practiceMode: strumPracticeMode,
      chordStyle: strumChordStyle,
      singleChordId:
        typeof st.singleChordId === 'string' && validStrumSingleChords.has(st.singleChordId)
          ? st.singleChordId
          : defaultStrumSingleChord,
      progressionId:
        typeof st.progressionId === 'string' && validStrumProgs.has(st.progressionId)
          ? st.progressionId
          : defaultStrumProg,
      bpm: Math.round(clampFinite(st.bpm, 40, 200, DEFAULT_EXERCISE_PREFS.strumming.bpm)),
      autoRampEnabled:
        typeof st.autoRampEnabled === 'boolean'
          ? st.autoRampEnabled
          : DEFAULT_EXERCISE_PREFS.strumming.autoRampEnabled,
      rampTargetBpm: Math.round(
        clampFinite(st.rampTargetBpm, 40, 240, DEFAULT_EXERCISE_PREFS.strumming.rampTargetBpm),
      ),
      rampStepBpm: Math.round(
        clampFinite(st.rampStepBpm, 1, 30, DEFAULT_EXERCISE_PREFS.strumming.rampStepBpm),
      ),
      rampPassesPerStep: Math.round(
        clampFinite(
          st.rampPassesPerStep,
          1,
          32,
          DEFAULT_EXERCISE_PREFS.strumming.rampPassesPerStep,
        ),
      ),
      rampMinAccuracyPct: Math.round(
        clampFinite(
          st.rampMinAccuracyPct,
          0,
          100,
          DEFAULT_EXERCISE_PREFS.strumming.rampMinAccuracyPct,
        ),
      ),
    },
    bending: {
      mode: b.mode === 'unison' ? 'unison' : b.mode === 'curve' ? 'curve' : 'regular',
      intervalId:
        typeof b.intervalId === 'string' && VALID_BEND_INTERVALS.has(b.intervalId)
          ? (b.intervalId as BendIntervalId | 'mix')
          : DEFAULT_EXERCISE_PREFS.bending.intervalId,
      stringFilter: normalizeBendStringFilter(b.stringFilter),
      precision: b.precision === 'studio' ? 'studio' : 'standard',
      autoAdvance:
        typeof b.autoAdvance === 'boolean' ? b.autoAdvance : DEFAULT_EXERCISE_PREFS.bending.autoAdvance,
      orderMode: b.orderMode === 'sequential' ? 'sequential' : 'random',
      startMidi: normalizeOptionalMidi(b.startMidi),
      endMidi: normalizeOptionalMidi(b.endMidi),
      curveShape:
        typeof b.curveShape === 'string' && VALID_BEND_CURVE_SHAPES.has(b.curveShape)
          ? (b.curveShape as BendCurveShapeId)
          : DEFAULT_EXERCISE_PREFS.bending.curveShape,
      curveDurationMs:
        typeof b.curveDurationMs === 'number' && VALID_BEND_CURVE_DURATIONS.has(b.curveDurationMs)
          ? b.curveDurationMs
          : DEFAULT_EXERCISE_PREFS.bending.curveDurationMs,
    },
    legato: {
      drillId:
        typeof l.drillId === 'string' && VALID_LEGATO_IDS.has(l.drillId)
          ? (l.drillId as LegatoDrillId)
          : DEFAULT_EXERCISE_PREFS.legato.drillId,
      baseFret: Math.round(clampFinite(l.baseFret, 1, 17, DEFAULT_EXERCISE_PREFS.legato.baseFret)),
      stringIndex: Math.round(clampFinite(l.stringIndex, 0, 7, DEFAULT_EXERCISE_PREFS.legato.stringIndex)),
    },
    caged: {
      keyIndex: Math.round(clampFinite(c.keyIndex, 0, 11, DEFAULT_EXERCISE_PREFS.caged.keyIndex)),
      scaleType:
        typeof c.scaleType === 'string' && VALID_SCALE_TYPES.has(c.scaleType)
          ? (c.scaleType as ScaleType)
          : DEFAULT_EXERCISE_PREFS.caged.scaleType,
      labelMode: c.labelMode === 'intervals' ? 'intervals' : 'notes',
      showPentatonic:
        typeof c.showPentatonic === 'boolean'
          ? c.showPentatonic
          : DEFAULT_EXERCISE_PREFS.caged.showPentatonic,
      showChord: typeof c.showChord === 'boolean' ? c.showChord : DEFAULT_EXERCISE_PREFS.caged.showChord,
      showBluesNote:
        typeof c.showBluesNote === 'boolean' ? c.showBluesNote : DEFAULT_EXERCISE_PREFS.caged.showBluesNote,
      autoAdvance:
        typeof c.autoAdvance === 'boolean' ? c.autoAdvance : DEFAULT_EXERCISE_PREFS.caged.autoAdvance,
      heatmapScope:
        typeof c.heatmapScope === 'string' && VALID_CAGED_SCOPES.has(c.heatmapScope)
          ? (c.heatmapScope as CagedShape | 'ALL')
          : DEFAULT_EXERCISE_PREFS.caged.heatmapScope,
    },
    chords: {
      showFourNoteSources: src.chords?.showFourNoteSources !== false,
      accidentalStyle: normalizeAccidentalStyle(src.chords?.accidentalStyle),
      chartView: normalizeChordChartView(src.chords?.chartView),
    },
    scaleExplorer: normalizeScaleExplorerPrefs(src.scaleExplorer),
    bassPatterns: normalizeBassPatternsPrefs(src.bassPatterns),
    tools: {
      visiblePanels: normalizeStudioPanels(t.visiblePanels, t.activeTool),
      cagedKeyIndex: Math.round(
        clampFinite(t.cagedKeyIndex, 0, 11, DEFAULT_EXERCISE_PREFS.tools.cagedKeyIndex),
      ),
      cagedScaleType:
        typeof t.cagedScaleType === 'string' && VALID_SCALE_TYPES.has(t.cagedScaleType)
          ? (t.cagedScaleType as ScaleType)
          : DEFAULT_EXERCISE_PREFS.tools.cagedScaleType,
      cagedShape:
        typeof t.cagedShape === 'string' && VALID_CAGED_SCOPES.has(t.cagedShape)
          ? (t.cagedShape as CagedShape | 'ALL')
          : DEFAULT_EXERCISE_PREFS.tools.cagedShape,
      cagedLabelMode: t.cagedLabelMode === 'intervals' ? 'intervals' : 'notes',
      cagedShowPentatonic:
        typeof t.cagedShowPentatonic === 'boolean'
          ? t.cagedShowPentatonic
          : DEFAULT_EXERCISE_PREFS.tools.cagedShowPentatonic,
      cagedShowChord:
        typeof t.cagedShowChord === 'boolean'
          ? t.cagedShowChord
          : DEFAULT_EXERCISE_PREFS.tools.cagedShowChord,
      cagedShowBluesNote:
        typeof t.cagedShowBluesNote === 'boolean'
          ? t.cagedShowBluesNote
          : DEFAULT_EXERCISE_PREFS.tools.cagedShowBluesNote,
      metronomeBpm: Math.round(clampFinite(
        t.metronomeBpm, METRONOME_BPM_RANGE.min, METRONOME_BPM_RANGE.max, DEFAULT_EXERCISE_PREFS.tools.metronomeBpm,
      )),
      metronomePattern: normalizeStudioPattern(t.metronomePattern, t.metronomeBeatsPerBar, legacySubdivision),
      tempoNudge: normalizeTempoNudge(t.tempoNudge),
    },
    tabPlayer: {
      metronomeEnabled:
        typeof tp.metronomeEnabled === 'boolean'
          ? tp.metronomeEnabled
          : DEFAULT_EXERCISE_PREFS.tabPlayer.metronomeEnabled,
      metronomeBeatsPerBar: Math.round(
        clampFinite(
          tp.metronomeBeatsPerBar,
          0,
          16,
          DEFAULT_EXERCISE_PREFS.tabPlayer.metronomeBeatsPerBar,
        ),
      ),
      metronomeCountInBeats: Math.round(
        clampFinite(
          tp.metronomeCountInBeats,
          0,
          16,
          DEFAULT_EXERCISE_PREFS.tabPlayer.metronomeCountInBeats,
        ),
      ),
      countInOnLoopDefault:
        typeof tp.countInOnLoopDefault === 'boolean'
          ? tp.countInOnLoopDefault
          : DEFAULT_EXERCISE_PREFS.tabPlayer.countInOnLoopDefault,
      playbackCursor:
        tp.playbackCursor === 'bar' || tp.playbackCursor === 'note'
          ? tp.playbackCursor
          : DEFAULT_EXERCISE_PREFS.tabPlayer.playbackCursor,
      playbackVolume:
        Math.round(
          clampFinite(tp.playbackVolume, 0, 1.5, DEFAULT_EXERCISE_PREFS.tabPlayer.playbackVolume) *
            100,
        ) / 100,
      speedRatio:
        Math.round(
          clampFinite(tp.speedRatio, 0.25, 1.5, DEFAULT_EXERCISE_PREFS.tabPlayer.speedRatio) * 100,
        ) / 100,
      loopEnabled:
        typeof tp.loopEnabled === 'boolean'
          ? tp.loopEnabled
          : DEFAULT_EXERCISE_PREFS.tabPlayer.loopEnabled,
      autoAdvance:
        typeof tp.autoAdvance === 'boolean'
          ? tp.autoAdvance
          : DEFAULT_EXERCISE_PREFS.tabPlayer.autoAdvance,
      speedRamp: normalizeSpeedRampPrefs(
        tp.speedRamp,
        DEFAULT_EXERCISE_PREFS.tabPlayer.speedRamp,
        TAB_SPEED_RAMP_BOUNDS,
      ),
    },
  };
}
