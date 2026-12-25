import type { InstrumentFamily, PracticeProfileId } from './modes/types';
import type { PracticeData, Workout } from './types';

/** Filters saved routines by instrument family (untagged legacy routines default to `'guitar'`). */
export function filterWorkoutsByInstrument(
  workouts: readonly Workout[],
  instrument: InstrumentFamily,
  profile: PracticeProfileId = 'classic',
): Workout[] {
  return workouts.filter((workout) => {
    if ((workout.instrument ?? 'guitar') !== instrument) return false;
    if (profile === 'classic') return true;
    if (workout.id === 'preset-classic-daily' || workout.id.startsWith('bass-starter-')) return false;
    // Never edit a partial routine. Mixed routines remain intact and available in Classic.
    return workout.blocks.every((block) => {
      if (block.widget?.type === 'study') return block.widget.instrument === instrument;
      if (block.widget?.type === 'tab') return true;
      if (block.widget?.type === 'song') return true;
      if (block.widget && block.widget.type !== 'timer') return false;
      return !block.caged && !block.songId && block.mode !== 'caged-stepper' &&
        !['scale-caged', 'gallop', 'legato', 'bends'].includes(block.category) &&
        !/^(tech|warmup)-/.test(block.exerciseId);
    });
  });
}

/**
 * Resolves the user's active Today workout from their saved routines, scoped to the active instrument.
 * Returns `null` when no routine has been selected for Today so the UI shows the welcome screen.
 */
export function resolveActiveTodayWorkout(
  data: PracticeData,
  instrument: InstrumentFamily = data.workspaceMode?.instrument ?? 'guitar',
): Workout | null {
  const scoped = filterWorkoutsByInstrument(data.customWorkouts, instrument, data.workspaceMode?.profile);
  if (data.activeTodayWorkoutId) {
    const exact = scoped.find((w) => w.id === data.activeTodayWorkoutId);
    if (exact) return exact;
  }
  return scoped.find((w) => w.isPinned) ?? scoped[0] ?? null;
}
