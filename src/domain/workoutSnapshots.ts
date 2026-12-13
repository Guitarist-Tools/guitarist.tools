import type { LocaleCode } from '../i18n/catalog';
import { getCachedDictionary } from '../i18n/dictionaryCache';
import type { TranslationKey } from '../i18n/locales/en';
import type { TranslateFn } from '../i18n/useI18n';
import {
  isExerciseDefinitionId, normalizeExerciseDefinition, resolveExerciseDefinition,
  type ExerciseDefinition, type ExerciseLibrary,
} from './exerciseLibrary';
import type { ExerciseWidgetConfig } from './routineWidgets';
import type { Workout, WorkoutBlock } from './types';

const DEFAULT_EXERCISE_TAB_LABELS: Partial<Record<TranslationKey, string>> = {
  'exercises.tab.gallopSync': 'Gallop & Rhythm Sync',
  'exercises.tab.guideTones': 'Guide Tones Through Changes',
  'exercises.tab.displacement': 'Rhythmic Displacement',
  'exercises.tab.callResponse': 'Call & Response',
  'exercises.tab.openChords': 'Open Chords',
  'exercises.tab.barreChords': 'Barre Chords',
  'exercises.tab.strumming': 'Strumming Patterns',
  'exercises.tab.bending': 'Bend Intonation',
  'exercises.tab.legato': 'Legato Practice',
  'exercises.tab.cagedShapes': 'CAGED Shapes',
  'exercises.tab.scaleHeatmap': 'Scale Heatmap',
  'exercises.tab.bassPatterns': 'Bass Patterns',
  'exercises.tab.bassArpeggios': 'Bass Arpeggios',
  'exercises.tab.bass3nps': 'Bass 3NPS & Octave Shifts',
  'exercises.tab.bassHorizontal': 'Bass Horizontal Runs',
  'exercises.tab.bassBerklee': 'Bass Berklee Positions',
};

export function libraryWidget(definition: ExerciseDefinition, bpm?: number): ExerciseWidgetConfig {
  switch (definition.trainer) {
    case 'gallop-sync': return { type: 'gallop', patternId: definition.settings.patternId, bpm };
    case 'scale-heatmap':
    case 'heatmap-bass': return { type: 'scale-heatmap', advanced: definition.settings };
    case 'bending':
    case 'legato': return { type: definition.trainer, ...definition.settings };
    default: return { type: 'exercise', definition };
  }
}

function normalizeSnapshot(block: WorkoutBlock): WorkoutBlock {
  if (block?.widget?.type !== 'exercise') return block;
  const definition = normalizeExerciseDefinition(block.widget.definition);
  return { ...block, widget: definition ? libraryWidget(definition, block.defaultBpm) : { type: 'timer' } };
}

export function applyDefinition(block: WorkoutBlock, definition: ExerciseDefinition): WorkoutBlock {
  return {
    ...block,
    libraryExerciseId: definition.id,
    // Activity keeps the personal exercise identity after a block is detached.
    exerciseId: definition.id.startsWith('custom-') ? definition.id : block.exerciseId,
    title: definition.title,
    subtitle: definition.cues,
    cues: definition.cues.split('\n').filter(Boolean),
    widget: libraryWidget(definition, block.defaultBpm),
  };
}

/**
 * Rehydrate snapshots after a local library change, backup import or sync.
 * Keep the block's edit timestamp for independent workout edits (e.g. tempo).
 * Deletion detaches the last playable copy, including on a previously offline device.
 */
export function refreshLinkedWorkouts(
  workouts: Workout[],
  library: ExerciseLibrary,
  locale: LocaleCode = 'en',
  translate?: TranslateFn,
): Workout[] {
  const dict = translate ? undefined : getCachedDictionary(locale);
  const t: TranslateFn = translate ?? ((key) => dict?.[key] ?? DEFAULT_EXERCISE_TAB_LABELS[key] ?? key);
  return workouts.map((workout) => {
    if (!Array.isArray(workout?.blocks) ||
        !workout.blocks.some((block) => block?.libraryExerciseId || block?.widget?.type === 'exercise')) {
      return workout;
    }
    const blocks = workout.blocks.map((block) => {
      if (block?.widget?.type === 'study') return block;
      const id = block?.libraryExerciseId;
      if (!id) return normalizeSnapshot(block);
      const record = library.find((entry) => entry.id === id);
      // During startup an unloaded locale must not turn a saved default title into English.
      if (!translate && !dict && locale !== 'en' && !record && isExerciseDefinitionId(id) && !id.startsWith('custom-')) {
        return normalizeSnapshot(block);
      }
      const definition = isExerciseDefinitionId(id)
        ? record?.definition ?? resolveExerciseDefinition([], id, t)
        : undefined;
      if (definition) return applyDefinition(block, definition);
      const deletedAt = record?.updatedAtIso;
      return {
        ...normalizeSnapshot(block),
        libraryExerciseId: undefined,
        exerciseId: isExerciseDefinitionId(id) && id.startsWith('custom-') ? id : block.exerciseId,
        updatedAt: deletedAt && deletedAt > (block.updatedAt ?? '') ? deletedAt : block.updatedAt,
      };
    });
    return { ...workout, blocks };
  });
}
