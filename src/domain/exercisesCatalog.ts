import type { RhythmPatternId } from './rhythm';

export type ExerciseCategoryId = 'chords' | 'rhythm' | 'lead' | 'fretboard';

export type ExerciseTabId =
  | 'gallop-sync'
  | 'call-response'
  | 'open-chords'
  | 'barre-chords'
  | 'strumming'
  | 'bending'
  | 'legato'
  | 'caged-shapes'
  | 'scale-heatmap';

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
}

export const DEFAULT_EXERCISE_TAB: ExerciseTabId = 'gallop-sync';

/** Ordered skill categories for the scalable Exercises sidebar & grouped selector. */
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
  },
  {
    id: 'call-response',
    category: 'rhythm',
    label: 'Call & Response',
    icon: 'hearing',
    description: 'Listen to a 1–2 bar rhythmic guitar motif and echo it back with millisecond timing grading.',
  },
  {
    id: 'open-chords',
    category: 'chords',
    label: 'Open Chords',
    icon: 'music_note',
    description: 'Most common open-chord progressions in beat with a metronome, live fretboard feedback, and auto-speed ramp.',
  },
  {
    id: 'barre-chords',
    category: 'chords',
    label: 'Barre Chords',
    icon: 'straighten',
    description: 'Movable E-shape and A-shape barre chord progressions with live fretboard feedback and auto-speed ramp.',
  },
  {
    id: 'strumming',
    category: 'chords',
    label: 'Strumming Patterns',
    icon: 'swipe_vertical',
    description: 'Most common guitar strumming patterns across open or barre chord progressions with progressive speedup.',
  },
  {
    id: 'bending',
    category: 'lead',
    label: 'Bend Intonation',
    icon: 'show_chart',
    description: 'Live cent-accurate pitch tracker for regular, unison, and continuous bend curves.',
  },
  {
    id: 'legato',
    category: 'lead',
    label: 'Legato Practice',
    icon: 'waves',
    description: 'Hammer-on, pull-off, trill, and 3NPS legato purity and speed trainer.',
  },
  {
    id: 'caged-shapes',
    category: 'fretboard',
    label: 'CAGED Shapes',
    icon: 'view_module',
    description: 'Interactive 5-shape C → A → G → E → D fretboard stepper with live pitch recognition.',
  },
  {
    id: 'scale-heatmap',
    category: 'fretboard',
    label: 'Scale Heatmap',
    icon: 'local_fire_department',
    description: 'Free-play live pitch density heatmap across the full neck or any CAGED box.',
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

const EXERCISE_TAB_ALIASES: Readonly<Record<string, ExerciseTabId>> = {
  'gallop-sync': 'gallop-sync',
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
  if (!value) return DEFAULT_EXERCISE_TAB;
  const normalized = value.trim().toLowerCase();
  return EXERCISE_TAB_ALIASES[normalized] ?? DEFAULT_EXERCISE_TAB;
}

/**
 * Parses a `?pattern=` query parameter into a valid `RhythmPatternId`.
 */
export function parseRhythmPatternParam(value: string | null): RhythmPatternId {
  if (!value) return 'gallop';
  const normalized = value.trim().toLowerCase() as RhythmPatternId;
  return VALID_RHYTHM_PATTERNS.has(normalized) ? normalized : 'gallop';
}
