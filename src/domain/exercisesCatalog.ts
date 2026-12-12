import type { TranslationKey } from '../i18n/locales/en';
import { isCapabilityVisibleInMode } from './modes/specs';
import type { CapabilityRequirement, ResolvedWorkspaceMode } from './modes/types';
import type { RhythmPatternId } from './rhythm';

export type ExerciseCategoryId = 'chords' | 'rhythm' | 'lead' | 'fretboard';

export type ExerciseTabId =
  | 'gallop-sync'
  | 'guide-tones'
  | 'rhythmic-displacement'
  | 'call-response'
  | 'open-chords'
  | 'barre-chords'
  | 'strumming'
  | 'bending'
  | 'legato'
  | 'caged-shapes'
  | 'scale-heatmap'
  | 'bass-patterns'
  | 'bass-arpeggios'
  | 'bass-3nps'
  | 'bass-horizontal'
  | 'bass-berklee';

export const EXERCISE_LABEL_KEYS: Readonly<Record<ExerciseTabId, TranslationKey>> = {
  'gallop-sync': 'exercises.tab.gallopSync',
  'guide-tones': 'exercises.tab.guideTones',
  'rhythmic-displacement': 'exercises.tab.displacement',
  'call-response': 'exercises.tab.callResponse',
  'open-chords': 'exercises.tab.openChords',
  'barre-chords': 'exercises.tab.barreChords',
  strumming: 'exercises.tab.strumming',
  bending: 'exercises.tab.bending',
  legato: 'exercises.tab.legato',
  'caged-shapes': 'exercises.tab.cagedShapes',
  'scale-heatmap': 'exercises.tab.scaleHeatmap',
  'bass-patterns': 'exercises.tab.bassPatterns',
  'bass-arpeggios': 'exercises.tab.bassArpeggios',
  'bass-3nps': 'exercises.tab.bass3nps',
  'bass-horizontal': 'exercises.tab.bassHorizontal',
  'bass-berklee': 'exercises.tab.bassBerklee',
};

export interface ExerciseCategorySpec {
  readonly id: ExerciseCategoryId;
  readonly label: string;
  readonly icon: string;
}

export interface InteractiveExerciseSpec {
  readonly id: ExerciseTabId;
  readonly category: ExerciseCategoryId;
  readonly label: string;
  readonly icon: string;
  readonly description: string;
  readonly requirement?: CapabilityRequirement;
}

export const DEFAULT_EXERCISE_TAB: ExerciseTabId = 'gallop-sync';

/** Ordered skill categories for Exercises and Statistics. */
export const EXERCISE_CATEGORIES: readonly ExerciseCategorySpec[] = [
  { id: 'chords', label: 'Chords & Strumming', icon: 'music_note' },
  { id: 'rhythm', label: 'Rhythm & Timing', icon: 'graphic_eq' },
  { id: 'lead', label: 'Lead Technique', icon: 'show_chart' },
  { id: 'fretboard', label: 'Fretboard & Scales', icon: 'view_module' },
];

/**
 * Canonical ordered list of all standalone interactive exercises available under Practice -> Exercises.
 */
export const INTERACTIVE_EXERCISES: readonly InteractiveExerciseSpec[] = [
  {
    id: 'gallop-sync',
    category: 'rhythm',
    label: 'Gallop & Rhythm Sync',
    icon: 'graphic_eq',
    description: 'Real-time onset detection for gallops, reverse gallops, downpicking, and 16ths.',
    requirement: { instruments: ['guitar', 'bass'] },
  },
  {
    id: 'call-response',
    category: 'rhythm',
    label: 'Call & Response',
    icon: 'hearing',
    description: 'Listen to a 1–2 bar rhythmic guitar motif and echo it back with millisecond timing grading.',
    requirement: { instruments: ['guitar', 'bass'] },
  },
  {
    id: 'open-chords',
    category: 'chords',
    label: 'Open Chords',
    icon: 'music_note',
    description: 'Most common open-chord progressions in beat with a metronome, live fretboard feedback, and auto-speed ramp.',
    requirement: { instruments: ['guitar'] },
  },
  {
    id: 'barre-chords',
    category: 'chords',
    label: 'Barre Chords',
    icon: 'straighten',
    description: 'Movable E-shape and A-shape barre chord progressions with live fretboard feedback and auto-speed ramp.',
    requirement: { instruments: ['guitar'] },
  },
  {
    id: 'strumming',
    category: 'chords',
    label: 'Strumming Patterns',
    icon: 'swipe_vertical',
    description: 'Most common guitar strumming patterns across open or barre chord progressions with progressive speedup.',
    requirement: { instruments: ['guitar'] },
  },
  {
    id: 'bending',
    category: 'lead',
    label: 'Bend Intonation',
    icon: 'show_chart',
    description: 'Live cent-accurate pitch tracker for regular, unison, and continuous bend curves.',
    requirement: { instruments: ['guitar'] },
  },
  {
    id: 'legato',
    category: 'lead',
    label: 'Legato Practice',
    icon: 'waves',
    description: 'Hammer-on, pull-off, trill, and 3NPS legato purity and speed trainer.',
    requirement: { instruments: ['guitar', 'bass'] },
  },
  {
    id: 'caged-shapes',
    category: 'fretboard',
    label: 'CAGED Shapes',
    icon: 'view_module',
    description: 'Interactive 5-shape C → A → G → E → D fretboard stepper with live pitch recognition.',
    requirement: { instruments: ['guitar'], pedagogyTag: 'caged' },
  },
  {
    id: 'scale-heatmap',
    category: 'fretboard',
    label: 'Scale Heatmap',
    icon: 'local_fire_department',
    description: 'Free-play live pitch density heatmap across the full neck or any CAGED box.',
    requirement: { instruments: ['guitar', 'bass'] },
  },
  {
    id: 'guide-tones',
    category: 'chords',
    label: 'Guide Tones Through Changes',
    icon: 'linear_scale',
    description: 'Connect thirds and sevenths across chord changes.',
    requirement: { instruments: ['guitar'], profile: 'advanced' },
  },
  {
    id: 'rhythmic-displacement',
    category: 'rhythm',
    label: 'Rhythmic Displacement',
    icon: 'bar_chart',
    description: 'Loop or echo a displaced phrase in 4/4, 5/8 or 7/8.',
    requirement: { instruments: ['guitar'], profile: 'advanced' },
  },
  {
    id: 'bass-patterns',
    category: 'fretboard',
    label: 'Bass Scale Patterns',
    icon: 'grid_4x4',
    description: 'Interactive 4/5/6-string bass groove boxes, root-fifth-octave cells, and modal neck positions with live pitch tracking.',
    requirement: { instruments: ['bass'] },
  },
  {
    id: 'bass-arpeggios',
    category: 'fretboard',
    label: 'Bass Arpeggios & Walking',
    icon: 'stairs',
    description: 'Outline Maj7, Min7, Dom7, m7b5 arpeggios and ii–V–I walking guide-tone lines across the bass neck.',
    requirement: { instruments: ['bass'] },
  },
  {
    id: 'bass-3nps',
    category: 'fretboard',
    label: 'Bass 3NPS & Octave Shifts',
    icon: 'trending_up',
    description: 'Diagonal three-notes-per-string cells with suggested fingering and octave-link shifts across 4, 5, or 6 strings.',
    requirement: { instruments: ['bass'] },
  },
  {
    id: 'bass-horizontal',
    category: 'fretboard',
    label: 'Bass Horizontal Runs',
    icon: 'swap_horiz',
    description: 'Single-string ascending and descending scale runs up to fret 15 to build horizontal neck fluency.',
    requirement: { instruments: ['bass'] },
  },
  {
    id: 'bass-berklee',
    category: 'fretboard',
    label: 'Bass Berklee Positions',
    icon: 'view_week',
    description: 'Contiguous four-fret closed hand positions tiling the neck with suggested fingering and position focus.',
    requirement: { instruments: ['bass'] },
  },
];

/** Returns exercises grouped under each category in canonical display order. */
export function getGroupedInteractiveExercises(): readonly {
  readonly category: ExerciseCategorySpec;
  readonly exercises: readonly InteractiveExerciseSpec[];
}[] {
  return EXERCISE_CATEGORIES.map((category) => ({
    category,
    exercises: INTERACTIVE_EXERCISES.filter((ex) => ex.category === category.id),
  })).filter((group) => group.exercises.length > 0);
}

/** Returns visible exercises for the active workspace mode grouped by skill category. */
export function getGroupedInteractiveExercisesForMode(mode: ResolvedWorkspaceMode): readonly {
  readonly category: ExerciseCategorySpec;
  readonly exercises: readonly InteractiveExerciseSpec[];
}[] {
  return EXERCISE_CATEGORIES.map((category) => ({
    category,
    exercises: INTERACTIVE_EXERCISES.filter(
      (ex) => ex.category === category.id && isCapabilityVisibleInMode(ex.requirement, mode),
    ),
  })).filter((group) => group.exercises.length > 0);
}

/** Resolves the active exercise tab; explicit `?tab=` deep links always open with an out-of-mode flag. */
export function resolveExerciseTabForMode(
  mode: ResolvedWorkspaceMode,
  rawTabParam: string | null,
  savedLastTab: ExerciseTabId,
): { readonly tab: ExerciseTabId; readonly outsideCurrentMode: boolean } {
  const visibleIds = new Set(
    INTERACTIVE_EXERCISES.filter((ex) => isCapabilityVisibleInMode(ex.requirement, mode)).map(
      (ex) => ex.id,
    ),
  );
  if (rawTabParam) {
    const parsed = parseExerciseTabParam(rawTabParam);
    return { tab: parsed, outsideCurrentMode: !visibleIds.has(parsed) };
  }
  if (visibleIds.has(savedLastTab)) {
    return { tab: savedLastTab, outsideCurrentMode: false };
  }
  const fallback = visibleIds.has(mode.instrument.defaultExerciseTab)
    ? mode.instrument.defaultExerciseTab
    : (Array.from(visibleIds)[0] ?? DEFAULT_EXERCISE_TAB);
  return { tab: fallback, outsideCurrentMode: false };
}

const EXERCISE_TAB_ALIASES: Readonly<Record<string, ExerciseTabId>> = {
  'gallop-sync': 'gallop-sync',
  'guide-tones': 'guide-tones',
  'rhythmic-displacement': 'rhythmic-displacement',
  gallop: 'gallop-sync',
  rhythm: 'gallop-sync',
  'call-response': 'call-response',
  'call-and-response': 'call-response',
  call: 'call-response',
  'open-chords': 'open-chords',
  chords: 'open-chords',
  'chord-progressions': 'open-chords',
  'barre-chords': 'barre-chords',
  barre: 'barre-chords',
  strumming: 'strumming',
  strum: 'strumming',
  'strumming-patterns': 'strumming',
  bending: 'bending',
  bend: 'bending',
  legato: 'legato',
  'caged-shapes': 'caged-shapes',
  'caged-scales': 'caged-shapes',
  caged: 'caged-shapes',
  'scale-heatmap': 'scale-heatmap',
  heatmap: 'scale-heatmap',
  'bass-patterns': 'bass-patterns',
  'bass-scales': 'bass-patterns',
  'bass-arpeggios': 'bass-arpeggios',
  'bass-walking': 'bass-arpeggios',
  'walking-bass': 'bass-arpeggios',
  'bass-3nps': 'bass-3nps',
  '3nps-bass': 'bass-3nps',
  'bass-horizontal': 'bass-horizontal',
  'horizontal-bass': 'bass-horizontal',
  'bass-berklee': 'bass-berklee',
  'berklee-bass': 'bass-berklee',
};

const VALID_RHYTHM_PATTERNS: ReadonlySet<RhythmPatternId> = new Set([
  'gallop',
  'reverse-gallop',
  'downpicking',
  'sixteenths',
]);

/**
 * Parses a `?tab=` query parameter into a valid `ExerciseTabId`, supporting legacy aliases.
 */
export function parseExerciseTabParam(value: string | null): ExerciseTabId {
  return knownExerciseTab(value) ?? DEFAULT_EXERCISE_TAB;
}

export function knownExerciseTab(value: string | null): ExerciseTabId | undefined {
  const normalized = value?.trim().toLowerCase();
  return normalized && Object.hasOwn(EXERCISE_TAB_ALIASES, normalized) ? EXERCISE_TAB_ALIASES[normalized] : undefined;
}

/**
 * Parses a `?pattern=` query parameter into a valid `RhythmPatternId`.
 */
export function parseRhythmPatternParam(value: string | null): RhythmPatternId {
  if (!value) return 'gallop';
  const normalized = value.trim().toLowerCase() as RhythmPatternId;
  return VALID_RHYTHM_PATTERNS.has(normalized) ? normalized : 'gallop';
}
