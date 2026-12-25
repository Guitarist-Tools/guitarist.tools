/**
 * Pure helper utilities for interpreting rhythm/gallop practice telemetry cleanly across
 * both legacy sessions (where silent rest-slot strays were mixed into `attempts`) and
 * newer sessions (where `strayHits` is recorded separately).
 */

import type { PracticeActivityEntry, RhythmSubdivisionKey } from './practiceActivity';

const SHORT_ABORT_MAX_DURATION_SEC = 30;
const SHORT_ABORT_MAX_CYCLES = 5;
const SHORT_ABORT_MAX_ATTEMPTS = 20;
const MIN_DURATION_FOR_ACTIVE_RATIO_SEC = 15;
const SUBDIVISION_KEYS: readonly RhythmSubdivisionKey[] = ['1', 'e', '&', 'a'];

/** Identifies tiny aborted takes (<30s, <5 bars, <20 attempts) that would skew rhythm trends. */
export function isShortAbortedRhythmRun(entry: PracticeActivityEntry): boolean {
  const isRhythm =
    entry.category === 'rhythm' ||
    entry.exerciseType === 'gallop-sync' ||
    entry.exerciseType === 'call-response';
  if (!isRhythm) return false;
  const cycles = entry.metrics.completedCycles ?? 0;
  const attempts = entry.metrics.attempts ?? 0;
  return (
    entry.durationSec < SHORT_ABORT_MAX_DURATION_SEC &&
    cycles < SHORT_ABORT_MAX_CYCLES &&
    attempts < SHORT_ABORT_MAX_ATTEMPTS
  );
}

/**
 * Drops short aborted rhythm runs from aggregate averages/trends when substantive runs exist,
 * while preserving everything if the user only has short runs.
 */
export function filterSubstantiveRhythmEntries(
  entries: readonly PracticeActivityEntry[],
): PracticeActivityEntry[] {
  const substantive = entries.filter((entry) => !isShortAbortedRhythmRun(entry));
  return substantive.length > 0 ? substantive : [...entries];
}

/**
 * Computes active playing share (%) as played 4/4 bars vs elapsed session duration.
 * Only applies to `gallop-sync` entries where `completedCycles` strictly represents 4/4 bars.
 */
export function computeActivePlayPct(entry: PracticeActivityEntry): number | null {
  if (entry.exerciseType !== 'gallop-sync') return null;
  const cycles = entry.metrics.completedCycles;
  const bpm = entry.metrics.bpm;
  if (
    cycles === undefined ||
    bpm === undefined ||
    !Number.isFinite(cycles) ||
    !Number.isFinite(bpm) ||
    cycles <= 0 ||
    bpm <= 0 ||
    entry.durationSec < MIN_DURATION_FOR_ACTIVE_RATIO_SEC
  ) {
    return null;
  }
  const barSec = (60 / bpm) * 4;
  const elapsedBars = entry.durationSec / barSec;
  if (!Number.isFinite(elapsedBars) || elapsedBars <= 0) return null;
  return Math.max(1, Math.min(100, Math.round((cycles / elapsedBars) * 100)));
}

/**
 * Returns stray/ghost hits for a rhythm session, falling back to legacy silent-rest-slot
 * stray counts (`subdivisionStats.e` with `hits === 0`) on older persisted entries.
 */
export function extractEntryStrayHits(entry: PracticeActivityEntry): number {
  const explicit = entry.metrics.strayHits;
  if (explicit !== undefined && Number.isFinite(explicit) && explicit > 0) {
    return Math.round(explicit);
  }
  const subs = entry.metrics.subdivisionStats;
  if (!subs) return 0;
  const hasPlayedSub = SUBDIVISION_KEYS.some((k) => (subs[k]?.hits ?? 0) > 0);
  if (!hasPlayedSub) return 0;
  let restStrays = 0;
  for (const key of SUBDIVISION_KEYS) {
    const stat = subs[key];
    if (stat && stat.attempts > 0 && stat.hits === 0) {
      restStrays += stat.attempts;
    }
  }
  return restStrays;
}

export interface TargetNoteCounts {
  readonly hits: number;
  readonly attempts: number;
  readonly accuracyPct: number;
}

/**
 * Computes target-note hits, attempts, and accuracy (%) excluding rest-slot strays so readouts
 * stay internally consistent across both legacy and newer runs.
 */
export function computeTargetNoteCounts(entry: PracticeActivityEntry): TargetNoteCounts | null {
  const subs = entry.metrics.subdivisionStats;
  if (subs) {
    let noteHits = 0;
    let noteAttempts = 0;
    for (const key of SUBDIVISION_KEYS) {
      const stat = subs[key];
      if (!stat || stat.attempts <= 0 || stat.hits <= 0) continue;
      noteHits += stat.hits;
      noteAttempts += stat.attempts;
    }
    if (noteAttempts > 0) {
      return {
        hits: noteHits,
        attempts: noteAttempts,
        accuracyPct: Math.round((noteHits / noteAttempts) * 1000) / 10,
      };
    }
  }
  const acc = entry.metrics.accuracyPct;
  if (acc === undefined || !Number.isFinite(acc)) return null;
  const hits =
    entry.metrics.hits !== undefined && Number.isFinite(entry.metrics.hits)
      ? Math.round(entry.metrics.hits)
      : 0;
  const attempts =
    entry.metrics.attempts !== undefined && Number.isFinite(entry.metrics.attempts)
      ? Math.round(entry.metrics.attempts)
      : 0;
  return { hits, attempts, accuracyPct: acc };
}

/**
 * Computes target-note hit accuracy (%) excluding rest-slot strays for both legacy and new runs.
 */
export function computeTargetNoteAccuracyPct(entry: PracticeActivityEntry): number | null {
  return computeTargetNoteCounts(entry)?.accuracyPct ?? null;
}
