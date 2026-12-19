import type { PracticeActivityEntry } from './practiceActivity';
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

const SESSION_COVERAGE_WINDOW_MS = 10 * 60 * 1000;
const ACTIVITY_CLUSTER_GAP_MS = 30 * 60 * 1000;

/** Returns the exact planned duration (in minutes) for a workout across all its blocks. */
export function getWorkoutExactDurationMin(workout: Workout): number {
  return workout.blocks.reduce(
    (sum, block) => sum + (Number.isFinite(block.durationMin) ? Math.max(0, block.durationMin) : 0),
    0,
  );
}

/** Formats seconds into a crisp human duration such as "45s", "15m", or "2h 15m". */
export function formatLoggedDuration(totalSec: number): string {
  const safeSec = Math.max(0, Math.round(totalSec));
  if (safeSec > 0 && safeSec < 60) return `${safeSec}s`;
  const totalMin = Math.round(safeSec / 60);
  if (totalMin < 60) return `${totalMin}m`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

function isActivityCoveredBySessions(
  activity: PracticeActivityEntry,
  workoutSessions: readonly SessionRecord[],
): boolean {
  const actMs = Date.parse(activity.endedAtIso);
  if (Number.isNaN(actMs)) return true;
  for (const session of workoutSessions) {
    const sessMs = Date.parse(session.dateIso);
    if (Number.isNaN(sessMs)) continue;
    const windowStart =
      sessMs - Math.max(session.durationSec * 1000, SESSION_COVERAGE_WINDOW_MS) - 60_000;
    if (actMs >= windowStart && actMs <= sessMs + 120_000) return true;
  }
  return false;
}

function summarizeUncoveredWorkoutActivities(
  workoutActivities: readonly PracticeActivityEntry[],
  workoutSessions: readonly SessionRecord[],
): { readonly playCount: number; readonly totalLoggedSec: number; readonly lastPlayedIso: string | null } {
  const uncovered = workoutActivities
    .filter((act) => !isActivityCoveredBySessions(act, workoutSessions))
    .sort((a, b) => Date.parse(a.endedAtIso) - Date.parse(b.endedAtIso));

  if (uncovered.length === 0) {
    return { playCount: 0, totalLoggedSec: 0, lastPlayedIso: null };
  }

  let playCount = 0;
  let totalLoggedSec = 0;
  let lastPlayedIso: string | null = null;
  let prevEndMs = Number.NEGATIVE_INFINITY;

  for (const act of uncovered) {
    const endMs = Date.parse(act.endedAtIso);
    const startMs = Date.parse(act.startedAtIso);
    const anchorMs = Number.isNaN(startMs) ? endMs : startMs;
    if (playCount === 0 || Number.isNaN(anchorMs) || anchorMs - prevEndMs > ACTIVITY_CLUSTER_GAP_MS) {
      playCount += 1;
    }
    if (!Number.isNaN(endMs)) {
      prevEndMs = Math.max(prevEndMs, endMs);
    }
    totalLoggedSec += Math.max(0, act.durationSec);
    if (!lastPlayedIso || act.endedAtIso > lastPlayedIso) {
      lastPlayedIso = act.endedAtIso;
    }
  }

  return { playCount, totalLoggedSec, lastPlayedIso };
}

/**
 * Computes play count, logged practice seconds, and last played timestamp for one workout ID,
 * unifying completed/partial `SessionRecord` rows with uncovered workout-scoped `PracticeActivityEntry` runs.
 */
export function getRoutinePlayStats(
  workoutId: string,
  sessions: readonly SessionRecord[],
  activities: readonly PracticeActivityEntry[] = [],
): { readonly playCount: number; readonly totalLoggedSec: number; readonly lastPlayedIso: string | null } {
  const workoutSessions: SessionRecord[] = [];
  let playCount = 0;
  let totalLoggedSec = 0;
  let lastPlayedIso: string | null = null;

  for (const session of sessions) {
    if (session.workoutId !== workoutId) continue;
    workoutSessions.push(session);
    playCount += 1;
    totalLoggedSec += Math.max(0, session.durationSec);
    if (!lastPlayedIso || session.dateIso > lastPlayedIso) {
      lastPlayedIso = session.dateIso;
    }
  }

  if (activities.length > 0) {
    const workoutActivities = activities.filter((act) => act.workoutId === workoutId);
    const extra = summarizeUncoveredWorkoutActivities(workoutActivities, workoutSessions);
    playCount += extra.playCount;
    totalLoggedSec += extra.totalLoggedSec;
    if (extra.lastPlayedIso && (!lastPlayedIso || extra.lastPlayedIso > lastPlayedIso)) {
      lastPlayedIso = extra.lastPlayedIso;
    }
  }

  return { playCount, totalLoggedSec, lastPlayedIso };
}

/**
 * Aggregates statistics across all saved routines plus any historical sessions
 * or workout-scoped activities whose routine was later deleted or came from the legacy daily stage runner.
 */
export function buildAllRoutineStats(
  workouts: readonly Workout[],
  sessions: readonly SessionRecord[],
  activities: readonly PracticeActivityEntry[] = [],
): RoutinePlayStats[] {
  const byId = new Map<string, RoutinePlayStats>();

  for (const workout of workouts) {
    const stats = getRoutinePlayStats(workout.id, sessions, activities);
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
    const stats = getRoutinePlayStats(session.workoutId, sessions, activities);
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

  for (const act of activities) {
    if (!act.workoutId || byId.has(act.workoutId)) continue;
    const stats = getRoutinePlayStats(act.workoutId, sessions, activities);
    byId.set(act.workoutId, {
      workoutId: act.workoutId,
      workoutName: act.workoutName ?? act.title,
      exactDurationMin: Math.max(1, Math.round(stats.totalLoggedSec / Math.max(1, stats.playCount) / 60)),
      blockCount: 1,
      playCount: stats.playCount,
      totalLoggedSec: stats.totalLoggedSec,
      lastPlayedIso: stats.lastPlayedIso,
      source: 'archived',
      updatedAt: stats.lastPlayedIso ?? act.endedAtIso,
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
