import type { BassArpeggioId, BassPatternId } from './bassCatalog';
import type { ExerciseTabId } from './exercisesCatalog';
import type { ScaleType } from './types';

export type BassTrainerId = Extract<ExerciseTabId, `bass-${string}`>;

export interface BassExerciseSettings {
  readonly selectedId: BassPatternId | BassArpeggioId;
  readonly rootIndex: number;
  readonly scaleType: ScaleType;
  /** Null starts on the lowest string, even when switching between 4, 5 and 6 strings. */
  readonly stringIndex: number | null;
  readonly berkleePosition: number | null;
  readonly octaveOffset: 0 | 1;
  readonly dotLabelMode: 'intervals' | 'fingering';
  readonly showGuideTones: boolean;
  readonly autoAdvance: boolean;
}

// Keep storage hydration independent of the bass playback and workout catalogs.
const PATTERN_IDS: readonly BassPatternId[] = [
  'root-fifth-octave', 'minor-pentatonic-box', 'major-scale-box',
  'dorian-groove', 'mixolydian-groove', 'blues-walk',
];
const ARPEGGIO_IDS: readonly BassArpeggioId[] = [
  'maj7-arpeggio', 'min7-arpeggio', 'dom7-arpeggio', 'm7b5-arpeggio',
  'ii-v-i-guide-tones', 'blues-walking-12bar',
];
export const BASS_SCALE_OPTIONS: readonly ScaleType[] = [
  'minor-pentatonic', 'major', 'minor', 'dorian', 'blues', 'major-pentatonic', 'harmonic-minor',
];

export function defaultBassExerciseSettings(trainer: BassTrainerId): BassExerciseSettings {
  return {
    selectedId: trainer === 'bass-arpeggios' ? 'maj7-arpeggio' : 'root-fifth-octave',
    rootIndex: 4, // E
    scaleType: 'minor-pentatonic',
    stringIndex: null,
    berkleePosition: null,
    octaveOffset: 0,
    dotLabelMode: 'intervals',
    showGuideTones: true,
    autoAdvance: true,
  };
}

// Six strings indexed from zero. Five full four-fret windows fit between frets 2 and 24.
const LAST_BASS_STRING_INDEX = 5;
const LAST_BERKLEE_POSITION = 5;

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function normalizeBassExerciseSettings(raw: unknown, trainer: BassTrainerId): BassExerciseSettings {
  const defaults = defaultBassExerciseSettings(trainer);
  if (!raw || typeof raw !== 'object') return defaults;
  const s = raw as Partial<BassExerciseSettings>;
  const ids = trainer === 'bass-arpeggios' ? ARPEGGIO_IDS : trainer === 'bass-patterns' ? PATTERN_IDS : [];
  const scaleDrill = trainer !== 'bass-arpeggios' && trainer !== 'bass-patterns';
  const fingering = trainer === 'bass-3nps' || trainer === 'bass-berklee';
  return {
    selectedId: ids.find((id) => id === s.selectedId) ?? defaults.selectedId,
    rootIndex: inRange(s.rootIndex, 0, 11) ? s.rootIndex : defaults.rootIndex,
    scaleType: scaleDrill && s.scaleType && BASS_SCALE_OPTIONS.includes(s.scaleType)
      ? s.scaleType : defaults.scaleType,
    stringIndex: trainer === 'bass-horizontal' && inRange(s.stringIndex, 0, LAST_BASS_STRING_INDEX) ? s.stringIndex : null,
    berkleePosition: trainer === 'bass-berklee' && inRange(s.berkleePosition, 1, LAST_BERKLEE_POSITION) ? s.berkleePosition : null,
    octaveOffset: trainer === 'bass-3nps' && s.octaveOffset === 1 ? 1 : 0,
    dotLabelMode: fingering && s.dotLabelMode === 'fingering' ? 'fingering' : 'intervals',
    showGuideTones: s.showGuideTones !== false,
    autoAdvance: s.autoAdvance !== false,
  };
}
