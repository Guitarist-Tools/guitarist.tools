import {
  buildExerciseMasteryOverview,
  buildSpeedAccuracyFrontier,
} from '../domain/exerciseAnalytics';
import {
  buildTimingPitchDiagnostics,
  buildWeakSpotHotspots,
} from '../domain/exerciseDiagnostics';
import {
  getPracticeStreak,
  getWeeklyMinutes,
} from '../domain/progress';
import type { PracticeCategoryKey, PracticeSourceKind } from '../domain/practiceActivity';
import { assertArgumentKeys, boundedInteger, McpToolError, optionalInteger, optionalString } from './arguments';
import type { ToolContext } from './tools';

type Args = Record<string, unknown>;

const SOURCES: readonly PracticeSourceKind[] = ['workout', 'exercise', 'tab', 'song'];
const CATEGORIES: readonly PracticeCategoryKey[] = ['rhythm', 'chords', 'lead', 'fretboard', 'tabs', 'songs', 'workout'];

function checkEnum<T extends string>(value: unknown, field: string, allowed: readonly T[]): T | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && allowed.includes(value as T)) return value as T;
  throw new McpToolError(`${field} must be one of: ${allowed.join(', ')}.`);
}

function getStats(context: ToolContext, args: Args) {
  assertArgumentKeys(args, ['days', 'category']);
  const days = boundedInteger(optionalInteger(args.days, 'days') ?? 30, 'days', 1, 365);
  const category = checkEnum(args.category, 'category', CATEGORIES);
  const instrument = context.mode.instrument.id;
  const now = new Date();
  const cutoffMs = now.getTime() - days * 24 * 60 * 60 * 1000;

  const sessions = context.data.sessions.filter((entry) => (entry.instrument ?? 'guitar') === instrument);
  const allActivities = context.data.practiceActivities.filter(
    (entry) => (entry.instrument ?? 'guitar') === instrument && (!category || entry.category === category),
  );
  const periodActivities = allActivities.filter((entry) => {
    const ts = Date.parse(entry.endedAtIso);
    return Number.isFinite(ts) && ts >= cutoffMs;
  });
  const periodSessions = sessions.filter((entry) => {
    const ts = Date.parse(entry.dateIso);
    return Number.isFinite(ts) && ts >= cutoffMs;
  });

  const periodDurationSec = periodActivities.reduce((sum, entry) => sum + entry.durationSec, 0);
  const mastery = buildExerciseMasteryOverview(periodActivities, allActivities, now, undefined, {
    library: context.data.exerciseLibrary ?? [],
  });
  const frontier = buildSpeedAccuracyFrontier(periodActivities);
  const diagnostics = buildTimingPitchDiagnostics(periodActivities);
  const weakSpots = buildWeakSpotHotspots(periodActivities, 8);

  const bpmByExercise = new Map<string, { latestBpm: number; bestBpm: number; logCount: number; lastDateIso: string }>();
  for (const log of [...context.data.bpmLogs].sort((a, b) => a.dateIso.localeCompare(b.dateIso))) {
    const prev = bpmByExercise.get(log.exerciseId);
    bpmByExercise.set(log.exerciseId, {
      latestBpm: log.bpm,
      bestBpm: prev ? Math.max(prev.bestBpm, log.bpm) : log.bpm,
      logCount: (prev?.logCount ?? 0) + 1,
      lastDateIso: log.dateIso,
    });
  }

  return {
    instrument,
    days,
    ...(category ? { category } : {}),
    streakDays: getPracticeStreak(sessions, now),
    weeklyMinutes: getWeeklyMinutes(sessions, now),
    periodMinutes: Math.round(periodDurationSec / 60),
    sessionCount: periodSessions.length,
    activityCount: periodActivities.length,
    pillars: mastery.pillars,
    exercises: mastery.exercises.filter((card) => card.runCount > 0),
    frontier: {
      pointCount: frontier.points.length,
      cleanCeilingBpm: frontier.cleanCeilingBpm,
      breakdownBpm: frontier.breakdownBpm,
      breakdownExerciseId: frontier.breakdownExerciseId,
      avgAccuracyInCleanZone: frontier.avgAccuracyInCleanZone,
    },
    diagnostics,
    weakSpots,
    bpmRecords: [...bpmByExercise.entries()].slice(0, 50).map(([exerciseId, stats]) => ({ exerciseId, ...stats })),
  };
}

function listHistory(context: ToolContext, args: Args) {
  assertArgumentKeys(args, ['source', 'category', 'itemId', 'query', 'days', 'offset', 'limit']);
  const source = checkEnum(args.source, 'source', SOURCES);
  const category = checkEnum(args.category, 'category', CATEGORIES);
  const itemId = optionalString(args.itemId, 'itemId')?.trim();
  const query = optionalString(args.query, 'query')?.trim().toLowerCase() ?? '';
  const days = args.days === undefined ? undefined : boundedInteger(optionalInteger(args.days, 'days'), 'days', 1, 365);
  const offset = boundedInteger(optionalInteger(args.offset, 'offset') ?? 0, 'offset', 0);
  const limit = boundedInteger(optionalInteger(args.limit, 'limit') ?? 20, 'limit', 1, 50);
  const cutoffMs = days === undefined ? undefined : Date.now() - days * 24 * 60 * 60 * 1000;
  const instrument = context.mode.instrument.id;

  const filtered = context.data.practiceActivities
    .filter((entry) => {
      if ((entry.instrument ?? 'guitar') !== instrument) return false;
      if (source && entry.source !== source) return false;
      if (category && entry.category !== category) return false;
      if (itemId && entry.itemId !== itemId) return false;
      if (cutoffMs !== undefined) {
        const ts = Date.parse(entry.endedAtIso);
        if (!Number.isFinite(ts) || ts < cutoffMs) return false;
      }
      if (query) {
        const hay = `${entry.title} ${entry.subtitle ?? ''} ${entry.workoutName ?? ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    })
    .sort((a, b) => Date.parse(b.endedAtIso) - Date.parse(a.endedAtIso));

  const end = Math.min(filtered.length, offset + limit);
  return {
    instrument,
    total: filtered.length,
    nextOffset: end < filtered.length ? end : null,
    entries: filtered.slice(offset, end).map((entry) => ({
      id: entry.id,
      source: entry.source,
      category: entry.category,
      itemId: entry.itemId,
      title: entry.title,
      ...(entry.subtitle ? { subtitle: entry.subtitle } : {}),
      ...(entry.exerciseType ? { exerciseType: entry.exerciseType } : {}),
      ...(entry.workoutId ? { workoutId: entry.workoutId, workoutName: entry.workoutName } : {}),
      startedAtIso: entry.startedAtIso,
      endedAtIso: entry.endedAtIso,
      durationSec: entry.durationSec,
      metrics: entry.metrics,
    })),
  };
}

export function statsTool(tool: string, args: Args, context: ToolContext) {
  return tool === 'get_practice_stats' ? getStats(context, args) : listHistory(context, args);
}
