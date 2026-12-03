import type {
  BendIntervalId,
  BendMode,
  BendOrderMode,
  BendPrecisionId,
  BendStringFilter,
} from './bending';
import {
  BARRE_CHORD_PROGRESSIONS,
  BARRE_CHORDS,
  DEFAULT_BARRE_CHORD_PROGRESSION_ID,
} from './barreChords';
import { LEGATO_DRILLS, type LegatoDrillId } from './legato';
import { SCALE_DEFINITIONS } from './music';
import {
  DEFAULT_OPEN_CHORD_PROGRESSION_ID,
  OPEN_CHORD_PROGRESSIONS,
  OPEN_CHORDS,
} from './openChords';
import { RHYTHM_PATTERNS, type RhythmPatternId } from './rhythm';
import {
  DEFAULT_STRUMMING_PATTERN_ID,
  STRUMMING_PATTERNS,
  type StrumPracticeMode,
} from './strummingPatterns';
import type { CagedShape, ScaleType, Subdivision } from './types';

export type ClickSubdivision = '1/2' | '1/4' | '1/8' | '1/16';

export interface GallopExercisePrefs {
  readonly patternId: RhythmPatternId;
  readonly clickSubdivision: ClickSubdivision;
  readonly playBars: number;
  readonly restBars: number;
  readonly threshold: number;
  readonly fineTrimMs: number;
  readonly bufferFrames: number;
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

export interface ToolsPreferences {
  readonly activeTool: 'caged' | 'metronome' | 'tuner';
  readonly cagedKeyIndex: number;
  readonly cagedScaleType: ScaleType;
  readonly cagedShape: CagedShape | 'ALL';
  readonly cagedLabelMode: 'notes' | 'intervals';
  readonly cagedShowPentatonic: boolean;
  readonly cagedShowChord: boolean;
  readonly cagedShowBluesNote: boolean;
  readonly metronomeBpm: number;
  readonly metronomeBeatsPerBar: number;
}

export interface TabPlayerPreferences {
  readonly metronomeEnabled: boolean;
  readonly metronomeBeatsPerBar: number;
  readonly metronomeCountInBeats: number;
  readonly playbackVolume: number;
  readonly speedRatio: number;
  readonly loopEnabled: boolean;
}

export interface OpenChordsExercisePrefs {
  readonly progressionId: string;
  readonly bpm: number;
  readonly beatsPerChord: 1 | 2 | 4;
  readonly autoRampEnabled: boolean;
  readonly rampTargetBpm: number;
  readonly rampStepBpm: number;
  readonly rampPassesPerStep: number;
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
}

export interface ExercisePreferences {
  readonly gallop: GallopExercisePrefs;
  readonly openChords: OpenChordsExercisePrefs;
  readonly barreChords: OpenChordsExercisePrefs;
  readonly strumming: StrummingExercisePrefs;
  readonly bending: BendingExercisePrefs;
  readonly legato: LegatoExercisePrefs;
  readonly caged: CagedExercisePrefs;
  readonly tools: ToolsPreferences;
  readonly tabPlayer: TabPlayerPreferences;
}

export const DEFAULT_EXERCISE_PREFS: ExercisePreferences = {
  gallop: {
    patternId: 'gallop',
    clickSubdivision: '1/4',
    playBars: 2,
    restBars: 1,
    threshold: 0.015,
    fineTrimMs: 0,
    bufferFrames: 64,
  },
  openChords: {
    progressionId: DEFAULT_OPEN_CHORD_PROGRESSION_ID,
    bpm: 72,
    beatsPerChord: 4,
    autoRampEnabled: false,
    rampTargetBpm: 120,
    rampStepBpm: 5,
    rampPassesPerStep: 2,
  },
  barreChords: {
    progressionId: DEFAULT_BARRE_CHORD_PROGRESSION_ID,
    bpm: 64,
    beatsPerChord: 4,
    autoRampEnabled: false,
    rampTargetBpm: 112,
    rampStepBpm: 5,
    rampPassesPerStep: 2,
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
  tools: {
    activeTool: 'caged',
    cagedKeyIndex: 4,
    cagedScaleType: 'minor',
    cagedShape: 'G',
    cagedLabelMode: 'notes',
    cagedShowPentatonic: true,
    cagedShowChord: false,
    cagedShowBluesNote: false,
    metronomeBpm: 120,
    metronomeBeatsPerBar: 4,
  },
  tabPlayer: {
    metronomeEnabled: false,
    metronomeBeatsPerBar: 0,
    metronomeCountInBeats: 4,
    playbackVolume: 0.82,
    speedRatio: 1.0,
    loopEnabled: false,
  },
};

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

export function normalizeSubdivision(raw: unknown, fallback: Subdivision = 1): Subdivision {
  return raw === 1 || raw === 2 || raw === 3 || raw === 4 ? raw : fallback;
}

function clampFinite(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function normalizeOptionalMidi(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return Math.max(36, Math.min(96, Math.round(raw)));
}

function normalizeBendStringFilter(raw: unknown): BendStringFilter {
  if (raw === 'all' || raw === 0 || raw === 1 || raw === 2 || raw === 3) return raw;
  return 'all';
}

export function normalizeExercisePreferences(raw: unknown): ExercisePreferences {
  const src = raw && typeof raw === 'object' ? (raw as Partial<ExercisePreferences>) : {};
  const g: Partial<GallopExercisePrefs> =
    src.gallop && typeof src.gallop === 'object' ? src.gallop : {};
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
  const t: Partial<ToolsPreferences> =
    src.tools && typeof src.tools === 'object' ? src.tools : {};
  const tp: Partial<TabPlayerPreferences> =
    src.tabPlayer && typeof src.tabPlayer === 'object' ? src.tabPlayer : {};

  return {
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
      bufferFrames: [32, 64, 128, 256, 512].includes(Number(g.bufferFrames))
        ? Number(g.bufferFrames)
        : DEFAULT_EXERCISE_PREFS.gallop.bufferFrames,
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
    tools: {
      activeTool:
        t.activeTool === 'metronome' || t.activeTool === 'tuner' ? t.activeTool : 'caged',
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
      metronomeBpm: Math.round(
        clampFinite(t.metronomeBpm, 30, 300, DEFAULT_EXERCISE_PREFS.tools.metronomeBpm),
      ),
      metronomeBeatsPerBar: Math.round(
        clampFinite(
          t.metronomeBeatsPerBar,
          2,
          7,
          DEFAULT_EXERCISE_PREFS.tools.metronomeBeatsPerBar,
        ),
      ),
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
    },
  };
}
