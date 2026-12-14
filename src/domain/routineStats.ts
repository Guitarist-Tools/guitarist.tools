import type { SessionRecord, Workout } from './types';

export interface RoutinePlayStats {
  readonly workoutId: string;
  readonly workoutName: string;
  readonly exactDurationMin: number;
  readonly blockCount: number;
  readonly playCount: number;
  readonly totalLoggedSec: number;
  readonly lastPlayedIso: string | null;
  readonly source: 'voice' | 'custom' | 'built-in' | 'archived';
  readonly updatedAt: string;
}

/** Returns the exact planned duration (in minutes) for a workout across all its blocks. */
export function getWorkoutExactDurationMin(workout: Workout): number {
  return workout.blocks.reduce(
    (sum, block) => sum + (Number.isFinite(block.durationMin) ? Math.max(0, block.durationMin) : 0),
    0,
  );
}

/** Formats seconds into a crisp human duration such as "45m" or "2h 15m". */
export function formatLoggedDuration(totalSec: number): string {
  const totalMin = Math.max(0, Math.round(totalSec / 60));
  if (totalMin < 60) return `${totalMin}m`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

/** Computes play count, logged practice seconds, and last played timestamp for one workout ID. */
export function getRoutinePlayStats(
  workoutId: string,
  sessions: readonly SessionRecord[],
): { readonly playCount: number; readonly totalLoggedSec: number; readonly lastPlayedIso: string | null } {
  let playCount = 0;
  let totalLoggedSec = 0;
  let lastPlayedIso: string | null = null;

  for (const session of sessions) {
    if (session.workoutId !== workoutId) continue;
    playCount += 1;
    totalLoggedSec += Math.max(0, session.durationSec);
    if (!lastPlayedIso || session.dateIso > lastPlayedIso) {
      lastPlayedIso = session.dateIso;
    }
  }

  return { playCount, totalLoggedSec, lastPlayedIso };
}

/**
 * Aggregates statistics across all saved routines plus any historical sessions
 * whose routine was later deleted or came from the legacy daily stage runner.
 */
export function buildAllRoutineStats(
  workouts: readonly Workout[],
  sessions: readonly SessionRecord[],
): RoutinePlayStats[] {
  const byId = new Map<string, RoutinePlayStats>();

  for (const workout of workouts) {
    const stats = getRoutinePlayStats(workout.id, sessions);
    const source = workout.source ?? (workout.isBuiltIn ? 'built-in' : 'custom');
    byId.set(workout.id, {
      workoutId: workout.id,
      workoutName: workout.name,
      exactDurationMin: getWorkoutExactDurationMin(workout),
      blockCount: workout.blocks.length,
      playCount: stats.playCount,
      totalLoggedSec: stats.totalLoggedSec,
      lastPlayedIso: stats.lastPlayedIso,
      source,
      updatedAt: workout.updatedAt,
    });
  }

  for (const session of sessions) {
    if (byId.has(session.workoutId)) continue;
    const stats = getRoutinePlayStats(session.workoutId, sessions);
    byId.set(session.workoutId, {
      workoutId: session.workoutId,
      workoutName: session.workoutName,
      exactDurationMin: Math.max(1, Math.round(stats.totalLoggedSec / Math.max(1, stats.playCount) / 60)),
      blockCount: session.completedBlockIds.length,
      playCount: stats.playCount,
      totalLoggedSec: stats.totalLoggedSec,
      lastPlayedIso: stats.lastPlayedIso,
      source: 'archived',
      updatedAt: stats.lastPlayedIso ?? session.dateIso,
    });
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (b.playCount !== a.playCount) return b.playCount - a.playCount;
    const aTime = a.lastPlayedIso ?? a.updatedAt;
    const bTime = b.lastPlayedIso ?? b.updatedAt;
    return bTime.localeCompare(aTime);
  });
}

/** Returns total practice time in seconds across all logged sessions. */
export function getTotalPracticeSeconds(sessions: readonly SessionRecord[]): number {
  return sessions.reduce((sum, s) => sum + Math.max(0, s.durationSec), 0);
}
