/**
 * Pure domain analytics engine for Guitar Exercise Progression,
 * Skill Mastery across all interactive drills, and Speed-vs-Accuracy Frontier.
 */

import {
  EXERCISE_CATEGORIES,
  INTERACTIVE_EXERCISES,
  type ExerciseCategoryId,
  type ExerciseTabId,
} from './exercisesCatalog';
import { exerciseTab, type ExerciseLibrary, type Trainer } from './exerciseLibrary';
import type { PracticeActivityEntry } from './practiceActivity';

export type ProgressionTrend = 'improving' | 'steady' | 'declining' | 'unexplored';

export interface ExerciseMasteryCard {
  readonly exerciseId: ExerciseTabId;
  readonly copyId?: string;
  readonly category: ExerciseCategoryId;
  readonly label: string;
  readonly icon: string;
  readonly route: string;
  readonly drilldownItemId: string | null;
  readonly runCount: number;
  readonly totalDurationSec: number;
  readonly lastPracticedIso: string | null;
  readonly masteryScore: number;
  readonly trend: ProgressionTrend;
  readonly accuracyDeltaPct: number | null;
  readonly avgAccuracyPct: number | null;
  readonly latestAccuracyPct: number | null;
  readonly bestBpm: number | null;
  readonly targetBpm: number | null;
  readonly cleanCeilingBpm: number | null;
  readonly breakdownBpm: number | null;
  readonly avgTimingOffsetMs: number | null;
  readonly avgTimingStdDevMs: number | null;
  readonly avgTightHitPct: number | null;
  readonly avgPitchErrorCents: number | null;
  readonly avgLegatoPurityPct: number | null;
  readonly peakNotesPerSec: number | null;
  readonly bestCoveragePct: number | null;
}

export interface SkillPillarScore {
  readonly category: ExerciseCategoryId;
  readonly label: string;
  readonly icon: string;
  readonly score: number;
  readonly runCount: number;
  readonly totalDurationSec: number;
  readonly avgAccuracyPct: number | null;
  readonly practicedExercises: number;
  readonly totalExercises: number;
  readonly recommendedRoute: string;
}

export interface SpeedAccuracyPoint {
  readonly id: string;
  readonly itemId: string;
  readonly exerciseId: ExerciseTabId | null;
  readonly title: string;
  readonly dateIso: string;
  readonly bpm: number;
  readonly accuracyPct: number;
  readonly recencyWeight: number;
  readonly timingOffsetMs?: number;
  readonly timingStdDevMs?: number;
  readonly detail?: string;
}

export interface SpeedAccuracyFrontier {
  readonly points: readonly SpeedAccuracyPoint[];
  readonly cleanCeilingBpm: number | null;
  readonly breakdownBpm: number | null;
  readonly breakdownExerciseId: ExerciseTabId | null;
  readonly minBpm: number;
  readonly maxBpm: number;
  readonly avgAccuracyInCleanZone: number | null;
  readonly avgAccuracyAboveCeiling: number | null;
}

const CLEAN_ACCURACY_THRESHOLD = 85;
const BREAKDOWN_ACCURACY_THRESHOLD = 75;
const DAY_MS = 24 * 60 * 60 * 1000;

const EXERCISE_ID_SET: ReadonlySet<string> = new Set(INTERACTIVE_EXERCISES.map((ex) => ex.id));

/** Resolves an activity entry's canonical `ExerciseTabId` from `exerciseType` or `itemId`. */
export function resolveExerciseTabId(
  entry: Pick<PracticeActivityEntry, 'exerciseType' | 'itemId'>,
): ExerciseTabId | null {
  if (entry.exerciseType && EXERCISE_ID_SET.has(entry.exerciseType)) {
    return entry.exerciseType as ExerciseTabId;
  }
  if (entry.itemId.startsWith('exercise:')) {
    const seg = entry.itemId.split(':')[1] ?? '';
    if (EXERCISE_ID_SET.has(seg)) return seg as ExerciseTabId;
  }
  return null;
}

// Variants of a built-in share its mastery card. A personal copy keeps its
// own card across edits to the variant, title and workout assignment.
export function exerciseCopyId(entry: PracticeActivityEntry): string | undefined {
  return /^exercise:[^:]+:(custom-[a-z0-9-]+)$/.exec(entry.itemId)?.[1];
}

function heatmapTrainerForEntry(entry: PracticeActivityEntry): Trainer {
  if (entry.instrument === 'bass') return 'heatmap-bass';
  return entry.itemId.startsWith('exercise:scale-heatmap:advanced:') ? 'scale-heatmap' : 'classic-heatmap';
}

/** Apply current names at read time, preserving recorded variants, metrics and deep links. */
export function resolveExerciseHistory(
  entries: readonly PracticeActivityEntry[],
  library: ExerciseLibrary,
  defaults: Readonly<Record<ExerciseTabId, string>>,
): readonly PracticeActivityEntry[] {
  if (!library.length) return entries;
  const definitions = new Map(library.map(({ id, definition }) => [id, definition]));
  return entries.map((entry) => {
    if (entry.source !== 'exercise') return entry;
    const tab = resolveExerciseTabId(entry);
    if (!tab) return entry;
    const copyId = exerciseCopyId(entry);
    if (copyId) {
      const copy = definitions.get(copyId);
      return copy
        ? { ...entry, title: copy.title, route: `/exercises?tab=${copyId}` }
        : { ...entry, route: '/exercises' };
    }
    const trainer = tab === 'scale-heatmap' ? heatmapTrainerForEntry(entry) : tab;
    if (!definitions.has(trainer)) return entry;
    const name = definitions.get(trainer)?.title ?? defaults[tab];
    // Legacy Gallop stores the pattern as the primary title.
    return tab === 'gallop-sync' ? { ...entry, subtitle: name } : { ...entry, title: name };
  });
}

export function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

export function meanOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function collectNumbers(
  entries: readonly PracticeActivityEntry[],
  getter: (entry: PracticeActivityEntry) => number | undefined,
): number[] {
  const out: number[] = [];
  for (const entry of entries) {
    const val = getter(entry);
    if (val !== undefined && Number.isFinite(val)) out.push(val);
  }
  return out;
}

function computeRecencyScore(lastIso: string | null, nowMs: number): number {
  if (!lastIso) return 0;
  const ageDays = Math.max(0, (nowMs - Date.parse(lastIso)) / DAY_MS);
  if (ageDays <= 3) return 100;
  if (ageDays <= 7) return 85;
  if (ageDays <= 14) return 65;
  if (ageDays <= 30) return 45;
  return 20;
}

function computeProgressionTrend(
  chronological: readonly PracticeActivityEntry[],
): { trend: ProgressionTrend; accuracyDeltaPct: number | null } {
  if (chronological.length === 0) return { trend: 'unexplored', accuracyDeltaPct: null };
  const graded = collectNumbers(chronological, (e) => e.metrics.accuracyPct);
  let accuracyDeltaPct: number | null = null;
  if (graded.length >= 4) {
    const split = Math.floor(graded.length / 2);
    accuracyDeltaPct = round1((meanOf(graded.slice(split)) ?? 0) - (meanOf(graded.slice(0, split)) ?? 0));
    if (accuracyDeltaPct >= 4) return { trend: 'improving', accuracyDeltaPct };
    if (accuracyDeltaPct <= -4) return { trend: 'declining', accuracyDeltaPct };
  }

  // Detect real strumming/pocket tightening even when BPM or broad on-grid accuracy stays steady
  const tightHits = collectNumbers(chronological, (e) => e.metrics.tightHitPct);
  if (tightHits.length >= 4) {
    const split = Math.floor(tightHits.length / 2);
    const tightDelta = round1((meanOf(tightHits.slice(split)) ?? 0) - (meanOf(tightHits.slice(0, split)) ?? 0));
    if (tightDelta >= 5) return { trend: 'improving', accuracyDeltaPct: accuracyDeltaPct ?? tightDelta };
    if (tightDelta <= -5) return { trend: 'declining', accuracyDeltaPct: accuracyDeltaPct ?? tightDelta };
  }

  const stdDevs = collectNumbers(chronological, (e) => e.metrics.timingStdDevMs);
  if (stdDevs.length >= 4) {
    const split = Math.floor(stdDevs.length / 2);
    const stdImprovement = round1((meanOf(stdDevs.slice(0, split)) ?? 0) - (meanOf(stdDevs.slice(split)) ?? 0));
    if (stdImprovement >= 3) return { trend: 'improving', accuracyDeltaPct };
    if (stdImprovement <= -3) return { trend: 'declining', accuracyDeltaPct };
  }

  const bpms = collectNumbers(chronological, (e) => e.metrics.peakBpm ?? e.metrics.bpm);
  if (bpms.length >= 3 && bpms[bpms.length - 1]! - bpms[0]! >= 5) {
    return { trend: 'improving', accuracyDeltaPct };
  }
  return { trend: 'steady', accuracyDeltaPct };
}

function computeExerciseMasteryScore(params: {
  readonly entries: readonly PracticeActivityEntry[];
  readonly avgAccuracyPct: number | null;
  readonly bestBpm: number | null;
  readonly targetBpm: number | null;
  readonly avgTimingStdDevMs: number | null;
  readonly bestCoveragePct: number | null;
  readonly nowMs: number;
}): number {
  const { entries, avgAccuracyPct, bestBpm, targetBpm, avgTimingStdDevMs, bestCoveragePct, nowMs } =
    params;
  if (entries.length === 0) return 0;
  const latestIso = entries[entries.length - 1]?.endedAtIso ?? null;
  const totalSec = entries.reduce((sum, e) => sum + e.durationSec, 0);
  const volumeScore = Math.min(100, entries.length * 14 + totalSec / 18);
  const recencyScore = computeRecencyScore(latestIso, nowMs);
  const qualityScore = avgAccuracyPct ?? bestCoveragePct ?? Math.min(85, 50 + entries.length * 6);
  const tempoScore =
    bestBpm !== null && targetBpm !== null && targetBpm > 0
      ? Math.min(100, (bestBpm / targetBpm) * 100)
      : qualityScore;
  const consistencyBonus =
    avgTimingStdDevMs !== null
      ? Math.max(0, Math.min(100, 100 - avgTimingStdDevMs * 2))
      : qualityScore;

  const weighted =
    qualityScore * 0.45 +
    tempoScore * 0.2 +
    consistencyBonus * 0.15 +
    volumeScore * 0.1 +
    recencyScore * 0.1;
  return Math.max(1, Math.min(100, Math.round(weighted)));
}

function findTempoThresholds(points: readonly SpeedAccuracyPoint[]): {
  cleanCeilingBpm: number | null;
  breakdownBpm: number | null;
  breakdownExerciseId: ExerciseTabId | null;
} {
  let cleanCeilingBpm: number | null = null;
  for (const pt of points) {
    if (pt.accuracyPct >= CLEAN_ACCURACY_THRESHOLD) {
      cleanCeilingBpm = cleanCeilingBpm === null ? pt.bpm : Math.max(cleanCeilingBpm, pt.bpm);
    }
  }
  let breakdownBpm: number | null = null;
  let breakdownExerciseId: ExerciseTabId | null = null;
  for (const pt of points) {
    if (
      pt.accuracyPct < BREAKDOWN_ACCURACY_THRESHOLD &&
      (cleanCeilingBpm === null || pt.bpm > cleanCeilingBpm)
    ) {
      if (breakdownBpm === null || pt.bpm < breakdownBpm) {
        breakdownBpm = pt.bpm;
        breakdownExerciseId = pt.exerciseId;
      }
    }
  }
  return { cleanCeilingBpm, breakdownBpm, breakdownExerciseId };
}

/** Computes the Speed-vs-Accuracy frontier, clean tempo ceiling, and breakdown BPM. */
export function buildSpeedAccuracyFrontier(
  entries: readonly PracticeActivityEntry[],
): SpeedAccuracyFrontier {
  const gradedWithTempo = entries
    .filter(
      (e) =>
        e.metrics.accuracyPct !== undefined &&
        (e.metrics.bpm !== undefined || e.metrics.peakBpm !== undefined),
    )
    .sort((a, b) => Date.parse(a.endedAtIso) - Date.parse(b.endedAtIso));

  const total = gradedWithTempo.length;
  const points: SpeedAccuracyPoint[] = gradedWithTempo.map((entry, idx) => ({
    id: entry.id,
    itemId: entry.itemId,
    exerciseId: resolveExerciseTabId(entry),
    title: entry.title,
    dateIso: entry.endedAtIso,
    bpm: entry.metrics.bpm ?? entry.metrics.peakBpm ?? 0,
    accuracyPct: entry.metrics.accuracyPct!,
    recencyWeight: total <= 1 ? 1 : round1(0.35 + (idx / (total - 1)) * 0.65),
    timingOffsetMs: entry.metrics.avgTimingOffsetMs,
    timingStdDevMs: entry.metrics.timingStdDevMs,
    detail: entry.metrics.detail,
  }));

  if (points.length === 0) {
    return {
      points: [],
      cleanCeilingBpm: null,
      breakdownBpm: null,
      breakdownExerciseId: null,
      minBpm: 60,
      maxBpm: 160,
      avgAccuracyInCleanZone: null,
      avgAccuracyAboveCeiling: null,
    };
  }

  const { cleanCeilingBpm, breakdownBpm, breakdownExerciseId } = findTempoThresholds(points);
  const below =
    cleanCeilingBpm !== null
      ? points.filter((p) => p.bpm <= cleanCeilingBpm).map((p) => p.accuracyPct)
      : [];
  const above =
    cleanCeilingBpm !== null
      ? points.filter((p) => p.bpm > cleanCeilingBpm).map((p) => p.accuracyPct)
      : [];

  return {
    points,
    cleanCeilingBpm,
    breakdownBpm,
    breakdownExerciseId,
    minBpm: Math.min(...points.map((p) => p.bpm)),
    maxBpm: Math.max(...points.map((p) => p.bpm)),
    avgAccuracyInCleanZone: below.length > 0 ? Math.round(meanOf(below)!) : null,
    avgAccuracyAboveCeiling: above.length > 0 ? Math.round(meanOf(above)!) : null,
  };
}

function groupByExercise(
  entries: readonly PracticeActivityEntry[],
  heatmapTrainer?: Trainer,
): Map<string, PracticeActivityEntry[]> {
  const grouped = new Map<string, PracticeActivityEntry[]>();
  for (const entry of entries) {
    if (entry.source !== 'exercise') continue;
    const exId = resolveExerciseTabId(entry);
    if (!exId) continue;
    const copy = exerciseCopyId(entry);
    if (!copy && exId === 'scale-heatmap' && heatmapTrainer && heatmapTrainerForEntry(entry) !== heatmapTrainer) continue;
    const id = copy ?? exId;
    const list = grouped.get(id);
    if (list) list.push(entry);
    else grouped.set(id, [entry]);
  }
  return grouped;
}

function summarizeExerciseCard(
  spec: (typeof INTERACTIVE_EXERCISES)[number],
  periodList: readonly PracticeActivityEntry[],
  allList: readonly PracticeActivityEntry[],
  nowMs: number,
): ExerciseMasteryCard {
  const chron = [...periodList].sort((a, b) => Date.parse(a.endedAtIso) - Date.parse(b.endedAtIso));
  const allChron = [...allList].sort((a, b) => Date.parse(a.endedAtIso) - Date.parse(b.endedAtIso));
  const latest = chron[chron.length - 1] ?? allChron[allChron.length - 1] ?? null;

  const accs = collectNumbers(chron, (e) => e.metrics.accuracyPct);
  const bpms = collectNumbers(chron, (e) => e.metrics.peakBpm ?? e.metrics.bpm);
  const targets = collectNumbers(chron, (e) => e.metrics.targetBpm);
  const timings = collectNumbers(chron, (e) => e.metrics.avgTimingOffsetMs);
  const stdDevs = collectNumbers(chron, (e) => e.metrics.timingStdDevMs);
  const tightHits = collectNumbers(chron, (e) => e.metrics.tightHitPct);
  const pitches = collectNumbers(chron, (e) => e.metrics.avgPitchErrorCents);
  const purities = collectNumbers(chron, (e) => e.metrics.legatoPurityPct);
  const npsList = collectNumbers(chron, (e) => e.metrics.peakNotesPerSec);
  const covs = chron
    .filter((e) => e.metrics.coverageCompleted !== undefined && (e.metrics.coverageTotal ?? 0) > 0)
    .map((e) => Math.min(100, Math.round((e.metrics.coverageCompleted! / e.metrics.coverageTotal!) * 100)));

  const avgAccuracyPct = accs.length > 0 ? round1(meanOf(accs)!) : null;
  const bestBpm = bpms.length > 0 ? Math.max(...bpms) : null;
  const targetBpm = targets.length > 0 ? targets[targets.length - 1]! : null;
  const avgTimingStdDevMs = stdDevs.length > 0 ? round1(meanOf(stdDevs)!) : null;
  const bestCoveragePct = covs.length > 0 ? Math.max(...covs) : null;
  const frontier = buildSpeedAccuracyFrontier(chron);
  const { trend, accuracyDeltaPct } = computeProgressionTrend(chron);

  return {
    exerciseId: spec.id,
    category: spec.category,
    label: spec.label,
    icon: spec.icon,
    route: `/exercises?tab=${spec.id}`,
    drilldownItemId: latest?.itemId ?? null,
    runCount: chron.length,
    totalDurationSec: chron.reduce((sum, e) => sum + e.durationSec, 0),
    lastPracticedIso: latest?.endedAtIso ?? null,
    masteryScore: computeExerciseMasteryScore({
      entries: chron,
      avgAccuracyPct,
      bestBpm,
      targetBpm,
      avgTimingStdDevMs,
      bestCoveragePct,
      nowMs,
    }),
    trend,
    accuracyDeltaPct,
    avgAccuracyPct,
    latestAccuracyPct: accs.length > 0 ? accs[accs.length - 1]! : null,
    bestBpm,
    targetBpm,
    cleanCeilingBpm: frontier.cleanCeilingBpm,
    breakdownBpm: frontier.breakdownBpm,
    avgTimingOffsetMs: timings.length > 0 ? round1(meanOf(timings)!) : null,
    avgTimingStdDevMs,
    avgTightHitPct: tightHits.length > 0 ? round1(meanOf(tightHits)!) : null,
    avgPitchErrorCents: pitches.length > 0 ? round1(meanOf(pitches)!) : null,
    avgLegatoPurityPct: purities.length > 0 ? round1(meanOf(purities)!) : null,
    peakNotesPerSec: npsList.length > 0 ? Math.max(...npsList) : null,
    bestCoveragePct,
  };
}

function summarizeSkillPillar(
  cat: (typeof EXERCISE_CATEGORIES)[number],
  exercises: readonly ExerciseMasteryCard[],
): SkillPillarScore {
  const group = exercises.filter((ex) => ex.category === cat.id);
  const practiced = group.filter((ex) => ex.runCount > 0);
  const accs = practiced.map((ex) => ex.avgAccuracyPct).filter((v): v is number => v !== null);
  const score =
    group.length > 0
      ? Math.round(group.reduce((sum, ex) => sum + ex.masteryScore, 0) / group.length)
      : 0;
  const weakest = [...group].sort((a, b) => a.masteryScore - b.masteryScore)[0];
  return {
    category: cat.id,
    label: cat.label,
    icon: cat.icon,
    score,
    runCount: group.reduce((sum, ex) => sum + ex.runCount, 0),
    totalDurationSec: group.reduce((sum, ex) => sum + ex.totalDurationSec, 0),
    avgAccuracyPct: accs.length > 0 ? round1(meanOf(accs)!) : null,
    practicedExercises: practiced.length,
    totalExercises: group.length,
    recommendedRoute: weakest?.route ?? '/exercises',
  };
}

/** Builds per-exercise mastery cards and skill-pillar radar scores, optionally scoped to allowed exercises. */
export function buildExerciseMasteryOverview(
  periodEntries: readonly PracticeActivityEntry[],
  allEntries: readonly PracticeActivityEntry[],
  now = new Date(),
  allowedExerciseIds?: ReadonlySet<ExerciseTabId>,
  scope?: { readonly library: ExerciseLibrary; readonly heatmapTrainer?: Trainer },
): { exercises: ExerciseMasteryCard[]; pillars: SkillPillarScore[] } {
  const nowMs = now.getTime();
  const byExercise = groupByExercise(periodEntries, scope?.heatmapTrainer);
  const allByExercise = groupByExercise(allEntries, scope?.heatmapTrainer);

  const visibleSpecs = allowedExerciseIds
    ? INTERACTIVE_EXERCISES.filter((spec) => allowedExerciseIds.has(spec.id))
    : INTERACTIVE_EXERCISES;

  const exercises = visibleSpecs.map((spec) =>
    summarizeExerciseCard(spec, byExercise.get(spec.id) ?? [], allByExercise.get(spec.id) ?? [], nowMs),
  );
  for (const { id, definition } of scope?.library ?? []) {
    if (!definition || id === definition.trainer) continue;
    const tab = exerciseTab(definition.trainer);
    if (tab === 'scale-heatmap' && scope?.heatmapTrainer && definition.trainer !== scope.heatmapTrainer) continue;
    const spec = visibleSpecs.find((exercise) => exercise.id === tab);
    if (!spec) continue;
    exercises.push({
      ...summarizeExerciseCard(spec, byExercise.get(id) ?? [], allByExercise.get(id) ?? [], nowMs),
      copyId: id,
      label: definition.title,
      route: `/exercises?tab=${id}`,
    });
  }
  const pillars = EXERCISE_CATEGORIES.map((cat) => summarizeSkillPillar(cat, exercises)).filter(
    (pillar) => !allowedExerciseIds || pillar.totalExercises > 0,
  );
  return { exercises, pillars };
}
