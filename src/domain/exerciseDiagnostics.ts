/**
 * Diagnostics and actionable pattern discovery across guitar exercises:
 * timing bias/jitter, bend intonation, legato purity, weak-spot hotspots, and coaching insights.
 */

import type { ExerciseTabId } from './exercisesCatalog';
import type { PracticeActivityEntry } from './practiceActivity';
import {
  exerciseCopyId,
  meanOf,
  resolveExerciseTabId,
  round1,
  type ExerciseMasteryCard,
  type SkillPillarScore,
  type SpeedAccuracyFrontier,
} from './exerciseAnalytics';

export interface TimingDiagnosticProfile {
  readonly runCount: number;
  readonly avgOffsetMs: number;
  readonly avgStdDevMs: number | null;
  readonly avgTightHitPct: number | null;
  readonly avgEarlyHitPct: number | null;
  readonly direction: 'early' | 'late' | 'centered';
  /** Positive means |offset| decreased (tighter) from early runs to recent runs. */
  readonly improvementMs: number | null;
  readonly primaryExerciseId: ExerciseTabId | null;
}

export interface PitchDiagnosticProfile {
  readonly runCount: number;
  readonly avgAbsCents: number;
  readonly avgSignedCents: number | null;
  readonly tendency: 'flat' | 'sharp' | 'centered';
  /** Positive means absolute error decreased from early runs to recent runs. */
  readonly improvementCents: number | null;
}

export interface LegatoDiagnosticProfile {
  readonly runCount: number;
  readonly avgPurityPct: number | null;
  readonly peakNotesPerSec: number | null;
  readonly peakEquivBpm: number | null;
}

export interface TimingPitchDiagnostics {
  readonly timing: TimingDiagnosticProfile | null;
  readonly pitch: PitchDiagnosticProfile | null;
  readonly legato: LegatoDiagnosticProfile | null;
}

export interface WeakSpotHotspot {
  readonly target: string;
  readonly count: number;
  readonly sharePct: number;
  readonly exerciseId: ExerciseTabId | null;
  readonly exerciseLabel: string;
  readonly route: string;
}

export type ExercisePatternInsightKind =
  | 'tempo-breakdown'
  | 'rushing-dragging'
  | 'bend-tendency'
  | 'weak-hotspot'
  | 'momentum-gain'
  | 'plateau-alert'
  | 'unexplored-pillar';

export interface ExercisePatternInsight {
  readonly id: string;
  readonly kind: ExercisePatternInsightKind;
  readonly tone: 'success' | 'info' | 'accent';
  readonly actionRoute: string;
  readonly values: Record<string, string | number>;
}

function findPrimaryExercise(entries: readonly PracticeActivityEntry[]): ExerciseTabId | null {
  const counts = new Map<ExerciseTabId, number>();
  for (const entry of entries) {
    const id = resolveExerciseTabId(entry);
    if (!id) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  let topId: ExerciseTabId | null = null;
  let topCount = 0;
  for (const [id, count] of counts.entries()) {
    if (count > topCount) {
      topId = id;
      topCount = count;
    }
  }
  return topId;
}

function buildTimingProfile(chron: readonly PracticeActivityEntry[]): TimingDiagnosticProfile | null {
  const timingEntries = chron.filter((e) => e.metrics.avgTimingOffsetMs !== undefined);
  if (timingEntries.length === 0) return null;

  const offsets = timingEntries.map((e) => e.metrics.avgTimingOffsetMs!);
  const avgOffsetMs = round1(meanOf(offsets)!);
  const stdDevs = timingEntries
    .map((e) => e.metrics.timingStdDevMs)
    .filter((v): v is number => v !== undefined);
  const tights = timingEntries
    .map((e) => e.metrics.tightHitPct)
    .filter((v): v is number => v !== undefined);
  const earlies = timingEntries
    .map((e) => e.metrics.earlyHitPct)
    .filter((v): v is number => v !== undefined);

  let improvementMs: number | null = null;
  if (offsets.length >= 4) {
    const split = Math.floor(offsets.length / 2);
    const earlyAbs = meanOf(offsets.slice(0, split).map(Math.abs))!;
    const recentAbs = meanOf(offsets.slice(split).map(Math.abs))!;
    improvementMs = round1(earlyAbs - recentAbs);
  }

  return {
    runCount: timingEntries.length,
    avgOffsetMs,
    avgStdDevMs: stdDevs.length > 0 ? round1(meanOf(stdDevs)!) : null,
    avgTightHitPct: tights.length > 0 ? round1(meanOf(tights)!) : null,
    avgEarlyHitPct: earlies.length > 0 ? round1(meanOf(earlies)!) : null,
    direction: avgOffsetMs <= -6 ? 'early' : avgOffsetMs >= 6 ? 'late' : 'centered',
    improvementMs,
    primaryExerciseId: findPrimaryExercise(timingEntries),
  };
}

function buildPitchProfile(chron: readonly PracticeActivityEntry[]): PitchDiagnosticProfile | null {
  const pitchEntries = chron.filter((e) => e.metrics.avgPitchErrorCents !== undefined);
  if (pitchEntries.length === 0) return null;

  const absVals = pitchEntries.map((e) => e.metrics.avgPitchErrorCents!);
  const signedVals = pitchEntries
    .map((e) => e.metrics.avgSignedPitchErrorCents)
    .filter((v): v is number => v !== undefined);
  const avgSignedCents = signedVals.length > 0 ? round1(meanOf(signedVals)!) : null;

  let improvementCents: number | null = null;
  if (absVals.length >= 4) {
    const split = Math.floor(absVals.length / 2);
    improvementCents = round1(meanOf(absVals.slice(0, split))! - meanOf(absVals.slice(split))!);
  }

  const tendency =
    avgSignedCents === null
      ? 'centered'
      : avgSignedCents <= -6
        ? 'flat'
        : avgSignedCents >= 6
          ? 'sharp'
          : 'centered';

  return {
    runCount: pitchEntries.length,
    avgAbsCents: round1(meanOf(absVals)!),
    avgSignedCents,
    tendency,
    improvementCents,
  };
}

function buildLegatoProfile(chron: readonly PracticeActivityEntry[]): LegatoDiagnosticProfile | null {
  const legatoEntries = chron.filter(
    (e) => e.metrics.legatoPurityPct !== undefined || e.metrics.peakNotesPerSec !== undefined,
  );
  if (legatoEntries.length === 0) return null;

  const purities = legatoEntries
    .map((e) => e.metrics.legatoPurityPct)
    .filter((v): v is number => v !== undefined);
  const npsList = legatoEntries
    .map((e) => e.metrics.peakNotesPerSec)
    .filter((v): v is number => v !== undefined);
  const peakNotesPerSec = npsList.length > 0 ? round1(Math.max(...npsList)) : null;

  return {
    runCount: legatoEntries.length,
    avgPurityPct: purities.length > 0 ? round1(meanOf(purities)!) : null,
    peakNotesPerSec,
    peakEquivBpm: peakNotesPerSec !== null ? Math.round(peakNotesPerSec * 15) : null,
  };
}

/** Summarizes timing tendency/jitter, bend intonation bias, and legato purity across runs. */
export function buildTimingPitchDiagnostics(
  entries: readonly PracticeActivityEntry[],
): TimingPitchDiagnostics {
  const chron = [...entries].sort((a, b) => Date.parse(a.endedAtIso) - Date.parse(b.endedAtIso));
  return {
    timing: buildTimingProfile(chron),
    pitch: buildPitchProfile(chron),
    legato: buildLegatoProfile(chron),
  };
}

/** Aggregates specific missed chords, beat slots, bend intervals, or scale tones into ranked hotspots. */
export function buildWeakSpotHotspots(
  entries: readonly PracticeActivityEntry[],
  limit = 8,
): WeakSpotHotspot[] {
  const agg = new Map<
    string,
    { target: string; count: number; exerciseId: ExerciseTabId | null; label: string; route: string }
  >();
  let totalMisses = 0;

  for (const entry of entries) {
    const targets = entry.metrics.missedTargets;
    if (!targets) continue;
    // Copies use their own item key, name and practice link in recommendations.
    const exerciseId = exerciseCopyId(entry) ? null : resolveExerciseTabId(entry);
    const route = entry.route ?? (exerciseId ? `/exercises?tab=${exerciseId}` : '/exercises');
    for (const [target, rawCount] of Object.entries(targets)) {
      if (!Number.isFinite(rawCount) || rawCount <= 0) continue;
      const key = `${exerciseId ?? entry.itemId}::${target}`;
      totalMisses += rawCount;
      const prev = agg.get(key);
      if (prev) prev.count += rawCount;
      else agg.set(key, { target, count: rawCount, exerciseId, label: entry.title, route });
    }
  }

  if (totalMisses === 0) return [];
  return [...agg.values()]
    .sort((a, b) => b.count - a.count || a.target.localeCompare(b.target))
    .slice(0, limit)
    .map((item) => ({
      target: item.target,
      count: item.count,
      sharePct: Math.max(1, Math.round((item.count / totalMisses) * 100)),
      exerciseId: item.exerciseId,
      exerciseLabel: item.label,
      route: item.route,
    }));
}

function collectDiagnosticInsights(
  frontier: SpeedAccuracyFrontier,
  diagnostics: TimingPitchDiagnostics,
  hotspots: readonly WeakSpotHotspot[],
): ExercisePatternInsight[] {
  const out: ExercisePatternInsight[] = [];
  if (
    frontier.cleanCeilingBpm !== null &&
    frontier.breakdownBpm !== null &&
    frontier.avgAccuracyInCleanZone !== null &&
    frontier.avgAccuracyAboveCeiling !== null
  ) {
    out.push({
      id: 'tempo-breakdown',
      kind: 'tempo-breakdown',
      tone: 'accent',
      actionRoute: `/exercises?tab=${frontier.breakdownExerciseId ?? 'gallop-sync'}`,
      values: {
        cleanBpm: frontier.cleanCeilingBpm,
        cleanAcc: frontier.avgAccuracyInCleanZone,
        breakBpm: frontier.breakdownBpm,
        breakAcc: frontier.avgAccuracyAboveCeiling,
      },
    });
  }

  if (diagnostics.timing && diagnostics.timing.direction !== 'centered') {
    out.push({
      id: 'rushing-dragging',
      kind: 'rushing-dragging',
      tone: 'info',
      actionRoute: `/exercises?tab=${diagnostics.timing.primaryExerciseId ?? 'gallop-sync'}`,
      values: {
        ms: Math.abs(Math.round(diagnostics.timing.avgOffsetMs)),
        direction: diagnostics.timing.direction,
        stdDev:
          diagnostics.timing.avgStdDevMs !== null ? Math.round(diagnostics.timing.avgStdDevMs) : 0,
      },
    });
  }

  if (
    diagnostics.pitch &&
    diagnostics.pitch.tendency !== 'centered' &&
    diagnostics.pitch.avgSignedCents !== null
  ) {
    out.push({
      id: 'bend-tendency',
      kind: 'bend-tendency',
      tone: 'info',
      actionRoute: '/exercises?tab=bending',
      values: {
        cents: Math.abs(Math.round(diagnostics.pitch.avgSignedCents)),
        direction: diagnostics.pitch.tendency,
      },
    });
  }

  const topSpot = hotspots[0];
  if (topSpot && topSpot.count >= 3) {
    out.push({
      id: 'weak-hotspot',
      kind: 'weak-hotspot',
      tone: 'accent',
      actionRoute: topSpot.route,
      values: {
        target: topSpot.target,
        exercise: topSpot.exerciseLabel,
        exerciseId: topSpot.exerciseId ?? '',
        count: topSpot.count,
      },
    });
  }
  return out;
}

function collectProgressionInsights(
  exercises: readonly ExerciseMasteryCard[],
  pillars: readonly SkillPillarScore[],
): ExercisePatternInsight[] {
  const out: ExercisePatternInsight[] = [];
  const improving = exercises
    .filter((ex) => ex.trend === 'improving' && (ex.accuracyDeltaPct ?? 0) >= 5)
    .sort((a, b) => (b.accuracyDeltaPct ?? 0) - (a.accuracyDeltaPct ?? 0))[0];
  if (improving && improving.accuracyDeltaPct !== null) {
    out.push({
      id: 'momentum-gain',
      kind: 'momentum-gain',
      tone: 'success',
      actionRoute: improving.route,
      values: {
        exercise: improving.label,
        exerciseId: improving.copyId ?? improving.exerciseId,
        delta: Math.round(improving.accuracyDeltaPct),
      },
    });
  }

  const plateau = exercises.find(
    (ex) =>
      ex.runCount >= 5 &&
      ex.trend === 'steady' &&
      ex.avgAccuracyPct !== null &&
      ex.avgAccuracyPct < 88,
  );
  if (plateau) {
    out.push({
      id: 'plateau-alert',
      kind: 'plateau-alert',
      tone: 'info',
      actionRoute: plateau.route,
      values: {
        exercise: plateau.label,
        exerciseId: plateau.copyId ?? plateau.exerciseId,
        runs: plateau.runCount,
        acc: Math.round(plateau.avgAccuracyPct ?? 0),
      },
    });
  }

  const totalPracticedRuns = pillars.reduce((s, p) => s + p.runCount, 0);
  const unexploredPillar = pillars.find((p) => p.runCount === 0);
  if (totalPracticedRuns >= 2 && unexploredPillar) {
    out.push({
      id: 'unexplored-pillar',
      kind: 'unexplored-pillar',
      tone: 'info',
      actionRoute: unexploredPillar.recommendedRoute,
      values: {
        pillar: unexploredPillar.category,
      },
    });
  }
  return out;
}

/** Synthesizes prioritized, actionable playing pattern insights across all exercises. */
export function buildExercisePatternInsights(
  exercises: readonly ExerciseMasteryCard[],
  pillars: readonly SkillPillarScore[],
  frontier: SpeedAccuracyFrontier,
  diagnostics: TimingPitchDiagnostics,
  hotspots: readonly WeakSpotHotspot[],
): ExercisePatternInsight[] {
  return [
    ...collectDiagnosticInsights(frontier, diagnostics, hotspots),
    ...collectProgressionInsights(exercises, pillars),
  ].slice(0, 5);
}
