import type { PracticeActivityEntry } from '../domain/practiceActivity';
import type { BpmLogEntry } from '../domain/types';

export const SESSION_MEANINGFUL_PRACTICE_SEC = 30;
export const SESSION_CYCLES_MIN_SEC = 15;

export interface SessionPracticeSignalInput {
  readonly workoutId: string;
  readonly startedAtMs: number;
  readonly completedBlockIds: ReadonlySet<string>;
  readonly activities: readonly PracticeActivityEntry[];
  readonly bpmLogs: readonly BpmLogEntry[];
}

export interface SessionPracticeAssessment {
  readonly hasMeaningfulPractice: boolean;
  readonly reason: 'completed' | 'bpm-logged' | 'graded-input' | 'cycles' | 'duration' | 'none';
  readonly sessionActivityIds: readonly string[];
  readonly totalActiveSec: number;
  readonly touchedBlockCount: number;
}

export function evaluateSessionPracticeState({
  workoutId,
  startedAtMs,
  completedBlockIds,
  activities,
  bpmLogs,
}: SessionPracticeSignalInput): SessionPracticeAssessment {
  const sessionActivityIds: string[] = [];
  let totalActiveSec = 0;
  let totalCycles = 0;
  let hasGradedInput = false;

  for (const entry of activities) {
    if (entry.workoutId !== workoutId) continue;
    const startMs = Date.parse(entry.startedAtIso);
    const endMs = Date.parse(entry.endedAtIso);
    const startedInSession = Number.isFinite(startMs) && startMs >= startedAtMs - 1000;
    const endedInSession = Number.isFinite(endMs) && endMs >= startedAtMs;
    if (!startedInSession && !endedInSession) continue;

    sessionActivityIds.push(entry.id);
    totalActiveSec += entry.durationSec;
    totalCycles += entry.metrics.completedCycles ?? 0;

    const m = entry.metrics;
    if (
      (m.hits ?? 0) >= 3 ||
      (m.attempts ?? 0) >= 3 ||
      (m.coverageCompleted ?? 0) >= 1 ||
      Boolean(m.harmonicSummary?.positions.some((p) => p.tones.length > 0))
    ) {
      hasGradedInput = true;
    }
  }

  const touchedBlockCount = Math.max(completedBlockIds.size, sessionActivityIds.length > 0 ? 1 : 0);

  if (completedBlockIds.size > 0) {
    return {
      hasMeaningfulPractice: true,
      reason: 'completed',
      sessionActivityIds,
      totalActiveSec,
      touchedBlockCount: completedBlockIds.size,
    };
  }

  const hasBpmLog = bpmLogs.some((entry) => {
    const loggedMs = Date.parse(entry.dateIso);
    return Number.isFinite(loggedMs) && loggedMs >= startedAtMs;
  });
  if (hasBpmLog) {
    return {
      hasMeaningfulPractice: true,
      reason: 'bpm-logged',
      sessionActivityIds,
      totalActiveSec,
      touchedBlockCount: Math.max(1, touchedBlockCount),
    };
  }

  if (hasGradedInput) {
    return {
      hasMeaningfulPractice: true,
      reason: 'graded-input',
      sessionActivityIds,
      totalActiveSec,
      touchedBlockCount: Math.max(1, touchedBlockCount),
    };
  }

  if (totalCycles >= 2 && totalActiveSec >= SESSION_CYCLES_MIN_SEC) {
    return {
      hasMeaningfulPractice: true,
      reason: 'cycles',
      sessionActivityIds,
      totalActiveSec,
      touchedBlockCount: Math.max(1, touchedBlockCount),
    };
  }

  if (totalActiveSec >= SESSION_MEANINGFUL_PRACTICE_SEC) {
    return {
      hasMeaningfulPractice: true,
      reason: 'duration',
      sessionActivityIds,
      totalActiveSec,
      touchedBlockCount: Math.max(1, touchedBlockCount),
    };
  }

  return {
    hasMeaningfulPractice: false,
    reason: 'none',
    sessionActivityIds,
    totalActiveSec,
    touchedBlockCount: 0,
  };
}
