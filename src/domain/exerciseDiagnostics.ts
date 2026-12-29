/**
 * Diagnostics and actionable pattern discovery across guitar exercises:
 * timing bias/jitter, bend intonation, legato purity, weak-spot hotspots, and coaching insights.
 */

import type { ExerciseTabId } from './exercisesCatalog';
import type { PracticeActivityEntry, RhythmSubdivisionKey } from './practiceActivity';
import {
  exerciseCopyId,
  meanOf,
  resolveExerciseTabId,
  round1,
  type ExerciseMasteryCard,
  type SkillPillarScore,
  type SpeedAccuracyFrontier,
} from './exerciseAnalytics';
import {
  computeActivePlayPct,
  computeTargetNoteAccuracyPct,
  extractEntryStrayHits,
  filterSubstantiveRhythmEntries,
} from './rhythmMetrics';

export interface SubdivisionDiagnostic {
  readonly key: RhythmSubdivisionKey;
  readonly attempts: number;
  readonly hits: number;
  readonly tightHits: number;
  readonly accuracyPct: number;
  readonly tightHitPct: number;
  readonly avgOffsetMs: number | null;
}

export interface RestSubdivisionDiagnostic {
  readonly key: RhythmSubdivisionKey;
  readonly strayCount: number;
  readonly cleanPct: number;
}

export interface RhythmProgressionSummary {
  readonly runCount: number;
  readonly noteAccuracyPct: number | null;
  readonly avgTightHitPct: number | null;
  readonly strayHits: number;
  readonly strayRatePct: number | null;
  readonly avgActivePlayPct: number | null;
  readonly accuracyDeltaPct: number | null;
  readonly tightHitDeltaPct: number | null;
  /** Positive means timing jitter/spread shrank (tighter consistency). */
  readonly stdDevImprovementMs: number | null;
  /** Positive means |timing offset| moved closer to 0 ms. */
  readonly offsetImprovementMs: number | null;
  readonly bpmDelta: number | null;
  readonly avgFatigueAccuracyDeltaPct: number | null;
  readonly avgFatigueOffsetDriftMs: number | null;
  readonly subdivisions: readonly SubdivisionDiagnostic[];
  readonly restSubdivisions: readonly RestSubdivisionDiagnostic[];
  readonly weakestSubdivision: SubdivisionDiagnostic | null;
}

export interface TimingDiagnosticProfile {
  readonly runCount: number;
  readonly avgOffsetMs: number;
  readonly avgStdDevMs: number | null;
  readonly avgTightHitPct: number | null;
  readonly avgEarlyHitPct: number | null;
  readonly direction: 'early' | 'late' | 'centered';
  /** Positive means |offset| decreased (tighter) from early runs to recent runs. */
  readonly improvementMs: number | null;
  /** Positive means timing spread/jitter decreased from early runs to recent runs. */
  readonly stdDevImprovementMs: number | null;
  /** Positive means tight-hit share increased from early runs to recent runs. */
  readonly tightHitDeltaPct: number | null;
  readonly subdivisions: readonly SubdivisionDiagnostic[];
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

const SUBDIVISION_KEYS: readonly RhythmSubdivisionKey[] = ['1', 'e', '&', 'a', 'trip', 'let'];

/**
 * Splits per-subdivision metrics into played target strokes (`1`, `&`, `a`, etc.) and silent
 * rest-slot stray counters (e.g. `e` in a gallop where `hits === 0`).
 */
function buildPartitionedSubdivisions(
  entries: readonly PracticeActivityEntry[],
): {
  played: SubdivisionDiagnostic[];
  rest: RestSubdivisionDiagnostic[];
} {
  const agg = new Map<
    RhythmSubdivisionKey,
    { attempts: number; hits: number; tightHits: number; weightedOffsetSum: number; offsetWeight: number }
  >();
  let totalCycles = 0;

  for (const entry of entries) {
    const stats = entry.metrics.subdivisionStats;
    if (!stats) continue;
    if (entry.metrics.completedCycles && entry.metrics.completedCycles > 0) {
      totalCycles += entry.metrics.completedCycles;
    }
    for (const key of SUBDIVISION_KEYS) {
      const s = stats[key];
      if (!s || s.attempts <= 0) continue;
      let bucket = agg.get(key);
      if (!bucket) {
        bucket = { attempts: 0, hits: 0, tightHits: 0, weightedOffsetSum: 0, offsetWeight: 0 };
        agg.set(key, bucket);
      }
      bucket.attempts += s.attempts;
      bucket.hits += s.hits;
      bucket.tightHits += s.tightHits;
      if (s.avgOffsetMs !== undefined && Number.isFinite(s.avgOffsetMs)) {
        const weight = Math.max(1, s.hits);
        bucket.weightedOffsetSum += s.avgOffsetMs * weight;
        bucket.offsetWeight += weight;
      }
    }
  }

  const all: SubdivisionDiagnostic[] = [];
  for (const key of SUBDIVISION_KEYS) {
    const b = agg.get(key);
    if (!b || b.attempts <= 0) continue;
    all.push({
      key,
      attempts: b.attempts,
      hits: b.hits,
      tightHits: b.tightHits,
      accuracyPct: Math.round((b.hits / b.attempts) * 100),
      tightHitPct: Math.round((b.tightHits / b.attempts) * 100),
      avgOffsetMs: b.offsetWeight > 0 ? round1(b.weightedOffsetSum / b.offsetWeight) : null,
    });
  }

  const hasAnyPlayed = all.some((s) => s.hits > 0);
  if (!hasAnyPlayed) {
    return { played: all, rest: [] };
  }

  const played = all.filter((s) => s.hits > 0);
  const maxPlayedAttempts = Math.max(...played.map((s) => s.attempts), 1);
  const expectedBeats = Math.max(totalCycles * 4, maxPlayedAttempts);
  const rest: RestSubdivisionDiagnostic[] = all
    .filter((s) => s.hits === 0 && s.attempts > 0)
    .map((s) => ({
      key: s.key,
      strayCount: s.attempts,
      cleanPct: Math.max(0, Math.min(100, Math.round((1 - s.attempts / expectedBeats) * 100))),
    }));

  return { played, rest };
}

/** Aggregates per-subdivision (`1`, `&`, `a`) accuracy, tight pocket %, and average drift across runs. */
export function buildSubdivisionBreakdown(
  entries: readonly PracticeActivityEntry[],
): SubdivisionDiagnostic[] {
  return buildPartitionedSubdivisions(entries).played;
}

function halfSplitDelta(values: readonly number[], minCount = 2): number | null {
  if (values.length < minCount) return null;
  const split = Math.floor(values.length / 2);
  if (split <= 0 || split >= values.length) return null;
  return round1((meanOf(values.slice(split)) ?? 0) - (meanOf(values.slice(0, split)) ?? 0));
}

/** Computes strumming & timing progression deltas and per-stroke breakdown for a rhythm item drill-down. */
export function buildRhythmProgressionSummary(
  entries: readonly PracticeActivityEntry[],
): RhythmProgressionSummary | null {
  const substantive = filterSubstantiveRhythmEntries(entries);
  const chron = [...substantive].sort((a, b) => Date.parse(a.endedAtIso) - Date.parse(b.endedAtIso));
  const accs = chron
    .map((e) => computeTargetNoteAccuracyPct(e))
    .filter((v): v is number => v !== null);
  const tights = chron
    .map((e) => e.metrics.tightHitPct)
    .filter((v): v is number => v !== undefined && Number.isFinite(v));
  const stdDevs = chron
    .map((e) => e.metrics.timingStdDevMs)
    .filter((v): v is number => v !== undefined && Number.isFinite(v));
  const absOffsets = chron
    .map((e) => e.metrics.avgTimingOffsetMs)
    .filter((v): v is number => v !== undefined && Number.isFinite(v))
    .map(Math.abs);
  const bpms = chron
    .map((e) => e.metrics.peakBpm ?? e.metrics.bpm)
    .filter((v): v is number => v !== undefined && Number.isFinite(v));
  const activePlayPcts = chron
    .map((e) => computeActivePlayPct(e))
    .filter((v): v is number => v !== null);
  const fatigueAccDeltas = chron
    .map((e) => e.metrics.fatigueAccuracyDeltaPct)
    .filter((v): v is number => v !== undefined && Number.isFinite(v));
  const fatigueOffsetDrifts = chron
    .map((e) => e.metrics.fatigueOffsetDriftMs)
    .filter((v): v is number => v !== undefined && Number.isFinite(v));
  const { played: subdivisions, rest: restSubdivisions } = buildPartitionedSubdivisions(chron);

  const hasTimingData =
    tights.length > 0 ||
    stdDevs.length > 0 ||
    absOffsets.length > 0 ||
    subdivisions.length > 0 ||
    restSubdivisions.length > 0;
  if (!hasTimingData) return null;

  const stdDelta = halfSplitDelta(stdDevs, 2);
  const offsetDelta = halfSplitDelta(absOffsets, 2);
  const playedTargetSubs = subdivisions.filter((s) => s.attempts >= 3 && s.hits > 0);
  const weakestSubdivision =
    playedTargetSubs.length >= 2
      ? [...playedTargetSubs].sort(
          (a, b) => a.accuracyPct - b.accuracyPct || a.tightHitPct - b.tightHitPct,
        )[0] ?? null
      : null;

  const totalSubAttempts = subdivisions.reduce((sum, s) => sum + s.attempts, 0);
  const totalSubHits = subdivisions.reduce((sum, s) => sum + s.hits, 0);
  const totalSubTight = subdivisions.reduce((sum, s) => sum + s.tightHits, 0);
  const totalEntryHits = chron.reduce((sum, e) => sum + (e.metrics.hits ?? 0), 0);
  const strayHits = chron.reduce((sum, e) => sum + extractEntryStrayHits(e), 0);
  const totalEvaluatedHits = totalSubHits > 0 ? totalSubHits : totalEntryHits;

  const noteAccuracyPct =
    totalSubAttempts > 0
      ? Math.round((totalSubHits / totalSubAttempts) * 100)
      : accs.length > 0
        ? Math.round(meanOf(accs)!)
        : null;
  const avgTightHitPct =
    totalSubAttempts > 0
      ? Math.round((totalSubTight / totalSubAttempts) * 100)
      : tights.length > 0
        ? Math.round(meanOf(tights)!)
        : null;
  const strayRatePct =
    strayHits > 0 && totalEvaluatedHits + strayHits > 0
      ? Math.round((strayHits / (totalEvaluatedHits + strayHits)) * 100)
      : null;
  const avgActivePlayPct =
    activePlayPcts.length > 0 ? Math.round(meanOf(activePlayPcts)!) : null;

  return {
    runCount: chron.length,
    noteAccuracyPct,
    avgTightHitPct,
    strayHits,
    strayRatePct,
    avgActivePlayPct,
    accuracyDeltaPct: halfSplitDelta(accs, 2),
    tightHitDeltaPct: halfSplitDelta(tights, 2),
    stdDevImprovementMs: stdDelta !== null ? round1(-stdDelta) : null,
    offsetImprovementMs: offsetDelta !== null ? round1(-offsetDelta) : null,
    bpmDelta: halfSplitDelta(bpms, 2),
    avgFatigueAccuracyDeltaPct: fatigueAccDeltas.length > 0 ? round1(meanOf(fatigueAccDeltas)!) : null,
    avgFatigueOffsetDriftMs: fatigueOffsetDrifts.length > 0 ? round1(meanOf(fatigueOffsetDrifts)!) : null,
    subdivisions,
    restSubdivisions,
    weakestSubdivision,
  };
}

function buildTimingProfile(chron: readonly PracticeActivityEntry[]): TimingDiagnosticProfile | null {
  const allTimingEntries = chron.filter((e) => e.metrics.avgTimingOffsetMs !== undefined);
  const timingEntries = filterSubstantiveRhythmEntries(allTimingEntries);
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

  const stdRawDelta = halfSplitDelta(stdDevs, 4);
  const stdDevImprovementMs = stdRawDelta !== null ? round1(-stdRawDelta) : null;
  const tightHitDeltaPct = halfSplitDelta(tights, 4);

  return {
    runCount: timingEntries.length,
    avgOffsetMs,
    avgStdDevMs: stdDevs.length > 0 ? round1(meanOf(stdDevs)!) : null,
    avgTightHitPct: tights.length > 0 ? round1(meanOf(tights)!) : null,
    avgEarlyHitPct: earlies.length > 0 ? round1(meanOf(earlies)!) : null,
    direction: avgOffsetMs <= -6 ? 'early' : avgOffsetMs >= 6 ? 'late' : 'centered',
    improvementMs,
    stdDevImprovementMs,
    tightHitDeltaPct,
    subdivisions: buildSubdivisionBreakdown(timingEntries),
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
