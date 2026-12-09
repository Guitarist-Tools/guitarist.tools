import type { InstrumentFamily } from './modes/types';
import type { PracticeData, Workout } from './types';

/** Filters saved routines by instrument family (untagged legacy routines default to `'guitar'`). */
export function filterWorkoutsByInstrument(
  workouts: readonly Workout[],
  instrument: InstrumentFamily,
): Workout[] {
  return workouts.filter((w) => (w.instrument ?? 'guitar') === instrument);
}

/**
 * Resolves the user's active Today workout from their saved routines, scoped to the active instrument.
 * Returns `null` when no routine has been selected for Today so the UI shows the welcome screen.
 */
export function resolveActiveTodayWorkout(
  data: PracticeData,
  instrument: InstrumentFamily = data.workspaceMode?.instrument ?? 'guitar',
): Workout | null {
  const scoped = filterWorkoutsByInstrument(data.customWorkouts, instrument);
  if (data.activeTodayWorkoutId) {
    const exact = scoped.find((w) => w.id === data.activeTodayWorkoutId);
    if (exact) return exact;
  }
  return scoped.find((w) => w.isPinned) ?? scoped[0] ?? null;
}
