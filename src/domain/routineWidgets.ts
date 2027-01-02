import type { TranslateFn } from '../i18n/useI18n';
import type { ExerciseDefinition } from './exerciseLibrary';
import {
  DEFAULT_ADVANCED_HEATMAP,
  normalizeAdvancedHeatmapSettings,
  type AdvancedHeatmapSettings,
} from './advancedHeatmap';
import { buildHarmonicFromExplorerPrefs } from './fretboardExplorerHelpers';
import {
  formatBendStringFilterLabel,
  formatExactMidiNote,
  getBendIntervalSpec,
  normalizeBendStringFilter,
  type BendIntervalId,
  type BendMode,
  type BendOrderMode,
  type BendPrecisionId,
  type BendStringFilter,
} from './bending';
import type { BendCurveShapeId } from './bendCurve';
import { getLegatoDrillSpec, type LegatoDrillId } from './legato';
import { isCapabilityVisibleInMode } from './modes/specs';
import type { CapabilityRequirement, InstrumentFamily, ResolvedWorkspaceMode } from './modes/types';
import { NOTES, SCALE_DEFINITIONS, SHAPES } from './music';
import { getRhythmPattern, type RhythmPatternId } from './rhythm';
import {
  legacyScaleToHarmonicSelection,
  normalizeHarmonicSelection,
  resolveHarmonicCollection,
  type HarmonicSelection,
} from './scaleCatalog';
import { clampSongPlaybackRate, DEFAULT_SONG_PLAYBACK_RATE } from './trackStudioPrefs';
import type { TrackLoopRange } from '../tracks/trackLoopMath';
import type { CagedConfig, ExerciseCategory, ScaleType, WorkoutBlock } from './types';

export type ExerciseWidgetType =
  | 'study'
  | 'exercise'
  | 'gallop'
  | 'bending'
  | 'legato'
  | 'caged'
  | 'scale-heatmap'
  | 'tab'
  | 'song'
  | 'timer';

export interface GallopWidgetConfig {
  readonly type: 'gallop';
  readonly patternId: RhythmPatternId;
  readonly bpm?: number;
}

export interface BendingWidgetConfig {
  readonly type: 'bending';
  readonly mode?: BendMode;
  readonly intervalId?: BendIntervalId | 'mix';
  readonly stringFilter?: BendStringFilter;
  readonly precision?: BendPrecisionId;
  readonly autoAdvance?: boolean;
  readonly orderMode?: BendOrderMode;
  readonly startMidi?: number | null;
  readonly endMidi?: number | null;
  readonly curveShape?: BendCurveShapeId;
  readonly curveDurationMs?: number;
}

export interface LegatoWidgetConfig {
  readonly type: 'legato';
  readonly drillId?: LegatoDrillId;
  readonly baseFret?: number;
  readonly stringIndex?: number;
}

export interface CagedWidgetConfig {
  readonly type: 'caged';
  readonly drillMode?: 'shapes' | 'heatmap';
  readonly keyIndex?: number;
  readonly scaleType?: ScaleType;
  readonly showPentatonic?: boolean;
  readonly showChord?: boolean;
  readonly showBluesNote?: boolean;
}

export interface ScaleHeatmapWidgetConfig {
  readonly type: 'scale-heatmap';
  readonly keyIndex?: number;
  readonly scaleType?: ScaleType;
  readonly harmonic?: HarmonicSelection;
  readonly advanced?: AdvancedHeatmapSettings;
}

export interface TabWidgetConfig {
  readonly type: 'tab';
  readonly tabId: string;
  readonly tabTitle?: string;
  readonly artist?: string;
  readonly trackId?: string;
  readonly trackName?: string;
  readonly sourceBpm?: number;
}

export interface SongWidgetConfig {
  readonly type: 'song';
  readonly trackJobId?: string;
  /** Require the selected studio arrangement when playing a block saved by ID. */
  readonly strictTrackJobId?: boolean;
  readonly songTitle?: string;
  readonly artist?: string;
  /** Detected source audio tempo, when saved with a song block. */
  readonly sourceBpm?: number;
  readonly playbackRate?: number;
  /** Optional section of the song to practice (e.g. "Solo", "Intro", "Chorus"). */
  readonly sectionQuery?: string;
  /** Exact saved marker range in source audio seconds, when available. */
  readonly sectionRange?: TrackLoopRange;
  /** Automatically select and enable looping on the section when the widget opens. */
  readonly autoLoop?: boolean;
  /** Automatically enable 1-bar count-in when the widget opens. */
  readonly autoCountIn?: boolean;
}

export interface TimerWidgetConfig {
  readonly type: 'timer';
}

export interface StudyWidgetConfig {
  readonly type: 'study';
  readonly studyId: string;
  readonly revision: string;
  readonly instrument: InstrumentFamily;
  /** Older blocks recorded only the BPM of their pinned revision or a local override. */
  readonly tempoMode?: 'exercise' | 'custom';
}

export type ExerciseWidgetConfig =
  | StudyWidgetConfig
  | { readonly type: 'exercise'; readonly definition: ExerciseDefinition }
  | GallopWidgetConfig
  | BendingWidgetConfig
  | LegatoWidgetConfig
  | CagedWidgetConfig
  | ScaleHeatmapWidgetConfig
  | TabWidgetConfig
  | SongWidgetConfig
  | TimerWidgetConfig;

export interface WidgetTypeMeta {
  readonly type: ExerciseWidgetType;
  readonly label: string;
  readonly shortLabel: string;
  readonly icon: string;
  readonly defaultCategory: ExerciseCategory;
  readonly defaultTitle: string;
  readonly defaultDurationMin: number;
  readonly defaultBpm: number;
  readonly description: string;
  readonly requirement?: CapabilityRequirement;
}

export const WIDGET_TYPE_LIST: readonly WidgetTypeMeta[] = [
  {
    type: 'study',
    label: 'Exercise',
    shortLabel: 'Exercise',
    icon: 'library_music',
    defaultCategory: 'custom',
    defaultTitle: 'Exercise',
    defaultDurationMin: 10,
    defaultBpm: 80,
    description: 'Practice a saved study.',
  },
  {
    type: 'exercise',
    label: 'Exercise',
    shortLabel: 'Exercise',
    icon: 'library_music',
    defaultCategory: 'custom',
    defaultTitle: 'Exercise',
    defaultDurationMin: 10,
    defaultBpm: 90,
    description: 'Practice a saved exercise.',
  },
  {
    type: 'caged',
    label: 'CAGED & Scale Heatmap',
    shortLabel: 'CAGED',
    icon: 'grid_on',
    defaultCategory: 'scale-caged',
    defaultTitle: 'CAGED Scale Heatmap Practice',
    defaultDurationMin: 10,
    defaultBpm: 90,
    description: 'Interactive 5-shape CAGED fretboard stepper and live pitch Scale Heatmap.',
    requirement: { instruments: ['guitar'], pedagogyTag: 'caged' },
  },
  {
    type: 'scale-heatmap',
    label: 'Scale Heatmap',
    shortLabel: 'Heatmap',
    icon: 'local_fire_department',
    defaultCategory: 'scale-caged',
    defaultTitle: 'Scale Heatmap Practice',
    defaultDurationMin: 10,
    defaultBpm: 90,
    description: 'Free-play live pitch density heatmap across the full neck for any scale or mode.',
    requirement: { instruments: ['guitar', 'bass'] },
  },
  {
    type: 'gallop',
    label: 'Gallop & Rhythm Sync',
    shortLabel: 'Gallop',
    icon: 'graphic_eq',
    defaultCategory: 'gallop',
    defaultTitle: 'Gallop & Rhythm Sync',
    defaultDurationMin: 10,
    defaultBpm: 130,
    description: 'Real-time onset detection for gallops, reverse gallops, downpicking, and 16ths.',
    requirement: { instruments: ['guitar', 'bass'] },
  },
  {
    type: 'bending',
    label: 'Bend Intonation',
    shortLabel: 'Bend',
    icon: 'show_chart',
    defaultCategory: 'bends',
    defaultTitle: 'Bend Intonation Drill',
    defaultDurationMin: 10,
    defaultBpm: 80,
    description: 'Live cent-accurate pitch tracker for regular and unison guitar bends.',
    requirement: { instruments: ['guitar'] },
  },
  {
    type: 'legato',
    label: 'Legato Practice',
    shortLabel: 'Legato',
    icon: 'waves',
    defaultCategory: 'legato',
    defaultTitle: 'Legato Hammer-On & Pull-Off',
    defaultDurationMin: 10,
    defaultBpm: 95,
    description: 'Hammer-on, pull-off, trill, and 3NPS legato purity & speed trainer.',
    requirement: { instruments: ['guitar', 'bass'] },
  },
  {
    type: 'tab',
    label: 'Tablature',
    shortLabel: 'Tab',
    icon: 'queue_music',
    defaultCategory: 'custom',
    defaultTitle: 'Tab Practice',
    defaultDurationMin: 10,
    defaultBpm: 90,
    description: 'Play a saved tab from your library with tempo, loop, and staff view.',
    requirement: { instruments: ['guitar', 'bass'] },
  },
  {
    type: 'song',
    label: 'Song Player',
    shortLabel: 'Song',
    icon: 'album',
    defaultCategory: 'song-rhythm',
    defaultTitle: 'Song Practice',
    defaultDurationMin: 15,
    defaultBpm: 120,
    description: 'Full multi-track Songs stem mixer with speed control, loop bar, and count-in.',
    requirement: { instruments: ['guitar', 'bass'] },
  },
  {
    type: 'timer',
    label: 'Drill Timer & Tab',
    shortLabel: 'Drill',
    icon: 'timer',
    defaultCategory: 'custom',
    defaultTitle: 'Custom Practice Drill',
    defaultDurationMin: 10,
    defaultBpm: 110,
    description: 'Countdown timer with metronome deck, coaching cues, and optional Tab Builder.',
    requirement: { instruments: ['guitar', 'bass'] },
  },
];

export const WIDGET_META_MAP: Readonly<Record<ExerciseWidgetType, WidgetTypeMeta>> = Object.fromEntries(
  WIDGET_TYPE_LIST.map((meta) => [meta.type, meta]),
) as Readonly<Record<ExerciseWidgetType, WidgetTypeMeta>>;

export const WIDGET_BOILERPLATE_DESCRIPTIONS: ReadonlySet<string> = new Set(
  WIDGET_TYPE_LIST.map((meta) => meta.description),
);

export interface HighLevelExercisePreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly icon: string;
  readonly defaultDurationMin: number;
  readonly requirement?: CapabilityRequirement;
  readonly buildWidget: () => ExerciseWidgetConfig;
}

export const SCALE_HEATMAP_EXERCISE_PRESET: HighLevelExercisePreset = {
  id: 'scale-heatmap',
  label: 'Scale Heatmap',
  subtitle: 'Live pitch free-play note density heatmap across any scale',
  icon: 'local_fire_department',
  defaultDurationMin: 10,
  requirement: { instruments: ['guitar', 'bass'] },
  buildWidget: () => ({
    type: 'scale-heatmap',
    keyIndex: 4,
    scaleType: 'minor-pentatonic',
  }),
};

/** High-level Builder Exercise Library items (replaces granular built-in drills). */
export const HIGH_LEVEL_EXERCISE_PRESETS: readonly HighLevelExercisePreset[] = [
  {
    id: 'caged',
    label: 'CAGED',
    subtitle: 'Fretboard shapes & scale mastery',
    icon: 'grid_on',
    defaultDurationMin: 10,
    requirement: { instruments: ['guitar'], pedagogyTag: 'caged' },
    buildWidget: () => ({
      type: 'caged',
      drillMode: 'shapes',
      keyIndex: 4,
      scaleType: 'minor-pentatonic',
      showPentatonic: true,
      showChord: false,
      showBluesNote: false,
    }),
  },
  {
    id: 'caged-shapes',
    label: 'CAGED Shapes',
    subtitle: '5-shape C → A → G → E → D stepper',
    icon: 'view_module',
    defaultDurationMin: 10,
    requirement: { instruments: ['guitar'], pedagogyTag: 'caged' },
    buildWidget: () => ({
      type: 'caged',
      drillMode: 'shapes',
      keyIndex: 4,
      scaleType: 'minor-pentatonic',
      showPentatonic: true,
      showChord: true,
      showBluesNote: false,
    }),
  },
  {
    id: 'caged-heatmap',
    label: 'CAGED Heatmap',
    subtitle: 'Live pitch free-play note density heatmap',
    icon: 'local_fire_department',
    defaultDurationMin: 10,
    requirement: { instruments: ['guitar'], pedagogyTag: 'caged' },
    buildWidget: () => ({
      type: 'caged',
      drillMode: 'heatmap',
      keyIndex: 4,
      scaleType: 'minor-pentatonic',
      showPentatonic: true,
      showChord: false,
      showBluesNote: false,
    }),
  },
  {
    id: 'galloping',
    label: 'Galloping',
    subtitle: 'Gallop, reverse gallop & picking sync',
    icon: 'graphic_eq',
    defaultDurationMin: 10,
    requirement: { instruments: ['guitar', 'bass'] },
    buildWidget: () => ({ type: 'gallop', patternId: 'gallop', bpm: 130 }),
  },
  {
    id: 'legato',
    label: 'Legato',
    subtitle: 'Hammer-ons, pull-offs, trills & 3NPS',
    icon: 'waves',
    defaultDurationMin: 10,
    requirement: { instruments: ['guitar', 'bass'] },
    buildWidget: () => ({ type: 'legato', drillId: 'hammer-climb', baseFret: 7, stringIndex: 2 }),
  },
  {
    id: 'bending',
    label: 'Bending',
    subtitle: 'Regular & unison bend pitch intonation',
    icon: 'show_chart',
    defaultDurationMin: 10,
    requirement: { instruments: ['guitar'] },
    buildWidget: () => ({ type: 'bending', mode: 'regular', intervalId: 'full', precision: 'standard' }),
  },
  {
    id: 'song',
    label: 'Song',
    subtitle: 'Multi-track Songs player & speed control',
    icon: 'album',
    defaultDurationMin: 15,
    requirement: { instruments: ['guitar', 'bass'] },
    buildWidget: () => ({ type: 'song', playbackRate: DEFAULT_SONG_PLAYBACK_RATE }),
  },
];

/** Returns Routine Builder presets visible in the active workspace mode (hiding CAGED in Advanced/Bass). */
export function getVisibleExercisePresets(
  mode: ResolvedWorkspaceMode,
): readonly HighLevelExercisePreset[] {
  const filtered = HIGH_LEVEL_EXERCISE_PRESETS.filter((preset) =>
    isCapabilityVisibleInMode(preset.requirement, mode),
  );
  const includesCagedHeatmap = filtered.some((p) => p.id === 'caged-heatmap');
  return includesCagedHeatmap ? filtered : [SCALE_HEATMAP_EXERCISE_PRESET, ...filtered];
}

/** Builds a configured `WorkoutBlock` from a high-level Exercise Library preset ID. */
export function createBlockFromPresetId(presetId: string): WorkoutBlock | null {
  const preset =
    presetId === SCALE_HEATMAP_EXERCISE_PRESET.id
      ? SCALE_HEATMAP_EXERCISE_PRESET
      : HIGH_LEVEL_EXERCISE_PRESETS.find((p) => p.id === presetId);
  if (!preset) return null;
  return createWidgetBlock(preset.buildWidget(), {
    title: preset.label === 'Song' ? 'Song Practice' : preset.label,
    subtitle: preset.subtitle,
    durationMin: preset.defaultDurationMin,
  });
}

/** Library exercises require an explicit definition from the palette. */
type StandaloneWidgetType = Exclude<ExerciseWidgetType, 'exercise' | 'study'>;

export function createDefaultWidgetConfig(type: StandaloneWidgetType): ExerciseWidgetConfig {
  const builders: Record<StandaloneWidgetType, () => ExerciseWidgetConfig> = {
    gallop: () => ({ type: 'gallop', patternId: 'gallop', bpm: 130 }),
    bending: () => ({ type: 'bending', mode: 'regular', intervalId: 'full', precision: 'standard' }),
    legato: () => ({ type: 'legato', drillId: 'hammer-climb', baseFret: 7, stringIndex: 2 }),
    caged: () => ({
      type: 'caged',
      drillMode: 'heatmap',
      keyIndex: 4,
      scaleType: 'minor-pentatonic',
      showPentatonic: true,
      showChord: false,
      showBluesNote: false,
    }),
    'scale-heatmap': () => ({
      type: 'scale-heatmap',
      keyIndex: 4,
      scaleType: 'minor-pentatonic',
    }),
    tab: () => ({ type: 'tab', tabId: '' }),
    song: () => ({ type: 'song', playbackRate: DEFAULT_SONG_PLAYBACK_RATE }),
    timer: () => ({ type: 'timer' }),
  };
  return builders[type]();
}

/** Resolves a block's effective widget config, inferring one for legacy blocks without `widget`. */
export function resolveBlockWidget(block: WorkoutBlock): ExerciseWidgetConfig {
  if (block.widget) return block.widget;
  if (block.mode === 'caged-stepper' || block.caged) {
    return {
      type: 'caged',
      drillMode: 'shapes',
      keyIndex: block.caged?.keyIndex ?? 4,
      scaleType: block.caged?.scaleType ?? 'minor-pentatonic',
      showPentatonic: block.caged?.showPentatonic ?? true,
      showChord: block.caged?.showChord ?? false,
      showBluesNote: block.caged?.showBluesNote ?? false,
    };
  }
  if (block.category === 'gallop') {
    return { type: 'gallop', patternId: 'gallop', bpm: block.defaultBpm };
  }
  if (block.category === 'bends') {
    return { type: 'bending', mode: 'regular', intervalId: 'full', precision: 'standard' };
  }
  if (block.category === 'legato') {
    return { type: 'legato', drillId: 'hammer-climb', baseFret: 7, stringIndex: 2 };
  }
  return { type: 'timer' };
}

/** Returns true when a block uses a dedicated interactive exercise or song widget. */
export function hasDedicatedSessionWidget(block: WorkoutBlock): boolean {
  return resolveBlockWidget(block).type !== 'timer';
}

/** Returns a concise human-readable badge label for a block's widget (or legacy song block). */
export function getWidgetBadgeLabel(widget: ExerciseWidgetConfig, block?: Pick<WorkoutBlock, 'songId'>, t?: TranslateFn): string {
  if (widget.type === 'study' && t) return t('stats.source.exercise');
  if (widget.type === 'tab' && t) return t('stats.source.tab');
  if (widget.type === 'caged') {
    return widget.drillMode === 'heatmap' ? 'CAGED Heatmap' : 'CAGED Shapes';
  }
  if (widget.type === 'timer' && block?.songId) {
    return 'Song';
  }
  return WIDGET_META_MAP[widget.type].shortLabel;
}

/**
 * Preserve older key/scale and harmonic widgets when opening the shared Heatmap.
 * A minor pentatonic root is stored relative to its parent major key in the explorer.
 */
export function getHeatmapSettings(widget: ScaleHeatmapWidgetConfig): AdvancedHeatmapSettings {
  if (widget.advanced) return normalizeAdvancedHeatmapSettings(widget.advanced);
  const selection = widget.harmonic
    ? normalizeHarmonicSelection(widget.harmonic)
    : legacyScaleToHarmonicSelection(widget.keyIndex ?? 4, widget.scaleType ?? 'minor-pentatonic');
  const defaults = DEFAULT_ADVANCED_HEATMAP;
  switch (selection.kind) {
    case 'family-mode':
      return {
        ...defaults,
        category: 'families',
        parentRootPc: selection.parentRootPc,
        family: selection.family,
        modeDegree: selection.modeDegree,
      };
    case 'symmetric':
      return {
        ...defaults,
        category: 'symmetric',
        symmetricVariant: selection.variant,
        symmetricCollection: selection.collectionIndex,
        symmetricRootPc: selection.rootPc,
      };
    case 'pentatonic': {
      const minor = selection.variant === 'minor';
      return {
        ...defaults,
        category: 'pentatonic',
        pentatonicVariant: selection.variant,
        pentatonicRelativeMinor: minor,
        parentRootPc: minor ? (selection.rootPc + 3) % 12 : selection.rootPc,
      };
    }
    case 'bebop-blues':
      return {
        ...defaults,
        category: 'bebop-blues',
        bebopVariant: selection.variant,
        parentRootPc: selection.rootPc,
      };
  }
}

/** Formats a short one-line parameter summary for Today, Curriculum, and Builder cards. */
export function formatWidgetSummary(block: WorkoutBlock): string {
  const widget = resolveBlockWidget(block);
  switch (widget.type) {
    case 'study':
    case 'exercise':
      return `${block.defaultBpm} BPM`;
    case 'caged': {
      const key = NOTES[widget.keyIndex ?? block.caged?.keyIndex ?? 4] ?? 'E';
      const scale = SCALE_DEFINITIONS[widget.scaleType ?? block.caged?.scaleType ?? 'minor-pentatonic'].label;
      const modeLabel = widget.drillMode === 'heatmap' ? 'Heatmap' : '5-Shape';
      return `${key} ${scale} · ${modeLabel}`;
    }
    case 'scale-heatmap': {
      const selection = buildHarmonicFromExplorerPrefs(getHeatmapSettings(widget));
      return `${resolveHarmonicCollection(selection).displayTitle} · Heatmap`;
    }
    case 'gallop': {
      const pattern = getRhythmPattern(widget.patternId);
      const bpm = widget.bpm ?? block.defaultBpm;
      return `${pattern.shortLabel} · ${bpm} BPM`;
    }
    case 'bending': {
      const mode =
        widget.mode === 'unison' ? 'Unison' : widget.mode === 'curve' ? 'Curve' : 'Regular';
      const interval = widget.intervalId === 'mix' ? 'Mixed' : getBendIntervalSpec(widget.intervalId ?? 'full').label;
      const order = widget.orderMode === 'sequential' ? 'Sequential' : 'Random';
      const normalizedStrings = normalizeBendStringFilter(widget.stringFilter);
      const stringsPart =
        normalizedStrings !== 'all' ? ` · ${formatBendStringFilterLabel(normalizedStrings)}` : '';
      const hasRange =
        typeof widget.startMidi === 'number' || typeof widget.endMidi === 'number';
      const rangePart = hasRange
        ? ` · ${typeof widget.startMidi === 'number' ? formatExactMidiNote(widget.startMidi) : 'Any'}→${typeof widget.endMidi === 'number' ? formatExactMidiNote(widget.endMidi) : 'Any'}`
        : '';
      return `${mode} · ${interval} · ${order}${stringsPart}${rangePart}`;
    }
    case 'legato': {
      const fret = widget.baseFret ?? 7;
      const spec = getLegatoDrillSpec(widget.drillId ?? 'hammer-climb');
      return `${spec.shortName} · Fret ${fret}`;
    }
    case 'tab':
      return [
        widget.tabTitle && widget.tabTitle !== block.title ? widget.tabTitle : undefined,
        widget.artist,
        widget.trackName,
        `${block.defaultBpm} BPM`,
      ].filter(Boolean).join(' · ');
    case 'song': {
      const pct = Math.round(clampSongPlaybackRate(widget.playbackRate ?? DEFAULT_SONG_PLAYBACK_RATE) * 100);
      const songLabel = widget.songTitle
        ? widget.artist
          ? `${widget.songTitle} (${widget.artist})`
          : widget.songTitle
        : 'Songs Library';
      const sectionPart = widget.sectionQuery?.trim()
        ? ` · ${widget.sectionQuery.trim()}${widget.autoLoop !== false ? ' (Loop + Count-In)' : ''}`
        : '';
      return `${songLabel}${sectionPart} · ${pct}% speed`;
    }
    case 'timer':
      return `${block.defaultBpm} BPM`;
  }
}

/** Builds a complete `CagedConfig` from a CAGED widget config (for `CagedStepper`). */
export function widgetToCagedConfig(widget: CagedWidgetConfig, existing?: CagedConfig): CagedConfig {
  return {
    keyIndex: widget.keyIndex ?? existing?.keyIndex ?? 4,
    scaleType: widget.scaleType ?? existing?.scaleType ?? 'minor-pentatonic',
    shapes: existing?.shapes?.length ? existing.shapes : [...SHAPES],
    showPentatonic: widget.showPentatonic ?? existing?.showPentatonic ?? true,
    showChord: widget.showChord ?? existing?.showChord ?? false,
    showBluesNote: widget.showBluesNote ?? existing?.showBluesNote ?? false,
  };
}

/** Creates a brand-new `WorkoutBlock` pre-configured for the given widget type. */
export function createWidgetBlock(
  widget: ExerciseWidgetConfig,
  overrides: Partial<WorkoutBlock> = {},
): WorkoutBlock {
  const meta = WIDGET_META_MAP[widget.type];
  const id = overrides.id ?? `blk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const caged = widget.type === 'caged' ? widgetToCagedConfig(widget, overrides.caged) : overrides.caged;
  const bpm =
    overrides.defaultBpm ??
    (widget.type === 'gallop' && widget.bpm
      ? widget.bpm
      : widget.type === 'tab' && widget.sourceBpm
        ? widget.sourceBpm
        : meta.defaultBpm);

  return {
    id,
    exerciseId: overrides.exerciseId ?? `widget-${widget.type}-${id}`,
    title:
      overrides.title ??
      (widget.type === 'song' && widget.songTitle
        ? widget.songTitle
        : widget.type === 'tab' && widget.tabTitle
          ? widget.tabTitle
          : meta.defaultTitle),
    subtitle: overrides.subtitle ?? '',
    category: overrides.category ?? meta.defaultCategory,
    mode: widget.type === 'caged' ? 'caged-stepper' : 'timer',
    durationMin: overrides.durationMin ?? meta.defaultDurationMin,
    defaultBpm: bpm,
    useBlockTempo: overrides.useBlockTempo,
    subdivision: overrides.subdivision ?? (widget.type === 'gallop' ? 4 : 2),
    beatsPerBar: overrides.beatsPerBar ?? 4,
    caged,
    widget,
    cues: overrides.cues ?? [],
    tab: overrides.tab,
    tabBars: overrides.tabBars,
    tabTuning: overrides.tabTuning,
    tabSourceBpm: overrides.tabSourceBpm,
    tabCapo: overrides.tabCapo,
    tabId: overrides.tabId,
    notes: overrides.notes,
    links: overrides.links,
    songId: overrides.songId,
    songPart: overrides.songPart,
  };
}
