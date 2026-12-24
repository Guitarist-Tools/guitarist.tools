import { EXERCISES } from '../data/exercises';
import { exerciseTab } from './exerciseLibrary';
import { INTERACTIVE_EXERCISES } from './exercisesCatalog';
import type { InstrumentFamily } from './modes/types';
import { getRhythmBpmId, getRhythmPattern, RHYTHM_PATTERNS } from './rhythm';
import type { StudyLibrary } from './studyTypes';
import type {
  PracticeActivityEntry,
  PracticeCategoryKey,
  PracticeSourceKind,
} from './practiceActivity';
import type { BpmLogEntry, PracticeData, SessionRecord } from './types';

export type StatsTimeRange = '7d' | '30d' | '90d' | 'all';
export type StatsSourceFilter = 'all' | PracticeSourceKind;
export type StatsInstrumentFilter = 'all' | InstrumentFamily;

export interface OverviewKpis {
  totalDurationSec: number;
  previousDurationSec: number;
  durationDeltaPct: number | null;
  totalRuns: number;
  runsBySource: Record<PracticeSourceKind, number>;
  currentStreakDays: number;
  longestStreakDays: number;
  activeDaysInPeriod: number;
  avgAccuracyPct: number | null;
  gradedRunCount: number;
  avgSessionSec: number;
  guitarInRatioPct: number | null;
}

export interface HeatmapDayCell {
  dateKey: string;
  dateMs: number;
  durationSec: number;
  runCount: number;
  level: 0 | 1 | 2 | 3 | 4;
  entries: PracticeActivityEntry[];
}

export interface VolumeBucket {
  key: string;
  label: string;
  workoutSec: number;
  exerciseSec: number;
  tabSec: number;
  songSec: number;
  totalSec: number;
  runCount: number;
}

export interface CategoryBreakdownRow {
  category: PracticeCategoryKey;
  durationSec: number;
  sharePct: number;
  runCount: number;
  avgAccuracyPct: number | null;
  lastPracticedIso: string | null;
}

export interface PracticeItemSummary {
  itemId: string;
  source: PracticeSourceKind;
  category: PracticeCategoryKey;
  title: string;
  subtitle?: string;
  exerciseType?: string;
  route?: string;
  runCount: number;
  totalDurationSec: number;
  avgDurationSec: number;
  lastPracticedIso: string;
  bestBpm: number | null;
  latestBpm: number | null;
  targetBpm: number | null;
  maxSpeedPct: number | null;
  latestSpeedPct: number | null;
  avgAccuracyPct: number | null;
  bestAccuracyPct: number | null;
  latestAccuracyPct: number | null;
  bestStreak: number | null;
  avgTimingOffsetMs: number | null;
  avgTimingStdDevMs: number | null;
  avgTightHitPct: number | null;
  avgPitchErrorCents: number | null;
  avgSignedPitchErrorCents: number | null;
  avgLegatoPurityPct: number | null;
  bestCoveragePct: number | null;
  peakNotesPerSec: number | null;
  totalCycles: number;
  totalHits: number;
  totalAttempts: number;
  /** Chronological oldest-to-newest runs for drill-down trend charts. */
  entries: PracticeActivityEntry[];
}

export interface UnifiedBpmRecord {
  exerciseId: string;
  itemId?: string;
  title: string;
  bestBpm: number;
  latestBpm: number;
  targetBpm?: number;
  avgAccuracyPct?: number | null;
  avgTightHitPct?: number | null;
  avgTimingStdDevMs?: number | null;
  logCount: number;
  history: BpmLogEntry[];
}

export interface PracticeInsight {
  id: string;
  tone: 'success' | 'info' | 'accent';
  kind: 'top-focus' | 'accuracy-strong' | 'timing-tendency' | 'pitch-tendency' | 'neglected-area' | 'streak-momentum';
  values: Record<string, string | number>;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WORKOUT_DEDUP_WINDOW_MS = 10 * 60 * 1000;

/** Formats a Date or ISO timestamp into local YYYY-MM-DD calendar key. */
export function toLocalDateKey(input: Date | string): string {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) return input;
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return typeof input === 'string' ? input.slice(0, 10) : '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function sessionToSyntheticActivity(session: SessionRecord): PracticeActivityEntry {
  const endMs = Date.parse(session.dateIso);
  const safeDur = Math.max(1, Math.round(session.durationSec));
  const startIso = Number.isNaN(endMs)
    ? session.dateIso
    : new Date(Math.max(0, endMs - safeDur * 1000)).toISOString();
  return {
    id: `legacy-${session.id}`,
    source: 'workout',
    category: 'workout',
    itemId: `workout:${session.workoutId}`,
    title: session.workoutName,
    ...(session.instrument ? { instrument: session.instrument } : {}),
    workoutId: session.workoutId,
    workoutName: session.workoutName,
    route: `/session/${encodeURIComponent(session.workoutId)}`,
    startedAtIso: startIso,
    endedAtIso: session.dateIso,
    durationSec: safeDur,
    metrics: {
      completedCycles: session.completedBlockIds.length,
    },
  };
}

/** Filters practice entries by instrument family (legacy untagged entries default to `'guitar'`). */
export function filterActivitiesByInstrument(
  entries: readonly PracticeActivityEntry[],
  filter: StatsInstrumentFilter,
): PracticeActivityEntry[] {
  if (filter === 'all') return [...entries];
  return entries.filter((entry) => (entry.instrument ?? 'guitar') === filter);
}

/** Filters BPM logs by instrument family (legacy untagged logs default to `'guitar'`). */
export function filterBpmLogsByInstrument(
  logs: readonly BpmLogEntry[],
  filter: StatsInstrumentFilter,
): BpmLogEntry[] {
  if (filter === 'all') return [...logs];
  return logs.filter((entry) => (entry.instrument ?? 'guitar') === filter);
}

/**
 * Merges persisted `practiceActivities` with legacy `SessionRecord` entries that do not already
 * have detailed child activity rows recorded in the same workout run window.
 */
export function buildUnifiedActivityFeed(data: Pick<PracticeData, 'sessions' | 'practiceActivities'>): PracticeActivityEntry[] {
  const activities = Array.isArray(data.practiceActivities) ? data.practiceActivities : [];
  const sessions = Array.isArray(data.sessions) ? data.sessions : [];

  const merged: PracticeActivityEntry[] = [...activities];

  for (const session of sessions) {
    const sessMs = Date.parse(session.dateIso);
    const hasDetailedCoverage = activities.some((act) => {
      if (act.workoutId !== session.workoutId) return false;
      const actMs = Date.parse(act.endedAtIso);
      if (Number.isNaN(sessMs) || Number.isNaN(actMs)) return true;
      const windowStart = sessMs - Math.max(session.durationSec * 1000, WORKOUT_DEDUP_WINDOW_MS) - 60_000;
      return actMs >= windowStart && actMs <= sessMs + 120_000;
    });
    if (!hasDetailedCoverage) {
      merged.push(sessionToSyntheticActivity(session));
    }
  }

  merged.sort((a, b) => Date.parse(b.endedAtIso) - Date.parse(a.endedAtIso));
  return merged;
}

function getRangeDays(range: StatsTimeRange): number | null {
  if (range === '7d') return 7;
  if (range === '30d') return 30;
  if (range === '90d') return 90;
  return null;
}

/** Filters activities into the selected time window and the immediately preceding window for deltas. */
export function filterActivitiesByPeriod(
  entries: readonly PracticeActivityEntry[],
  range: StatsTimeRange,
  source: StatsSourceFilter,
  now = new Date(),
): { current: PracticeActivityEntry[]; previous: PracticeActivityEntry[] } {
  const bySource =
    source === 'all' ? entries : entries.filter((entry) => entry.source === source);

  const days = getRangeDays(range);
  if (days === null) {
    return { current: [...bySource], previous: [] };
  }

  const nowMs = now.getTime();
  const currentStartMs = nowMs - days * DAY_MS;
  const prevStartMs = currentStartMs - days * DAY_MS;

  const current: PracticeActivityEntry[] = [];
  const previous: PracticeActivityEntry[] = [];

  for (const entry of bySource) {
    const ts = Date.parse(entry.endedAtIso);
    if (Number.isNaN(ts)) continue;
    if (ts >= currentStartMs && ts <= nowMs + DAY_MS) {
      current.push(entry);
    } else if (ts >= prevStartMs && ts < currentStartMs) {
      previous.push(entry);
    }
  }

  return { current, previous };
}

/** Computes current and longest consecutive-day streaks across all unified practice entries. */
export function computeUnifiedStreaks(
  entries: readonly PracticeActivityEntry[],
  today = new Date(),
): { currentStreakDays: number; longestStreakDays: number } {
  if (entries.length === 0) return { currentStreakDays: 0, longestStreakDays: 0 };

  const daySet = new Set<string>();
  for (const entry of entries) {
    const key = toLocalDateKey(entry.endedAtIso);
    if (key) daySet.add(key);
  }
  if (daySet.size === 0) return { currentStreakDays: 0, longestStreakDays: 0 };

  // Current streak ending today or yesterday
  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let currentStreakDays = 0;
  if (!daySet.has(toLocalDateKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (daySet.has(toLocalDateKey(cursor))) {
    currentStreakDays += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  // Longest all-time streak across sorted unique calendar keys
  const sortedDays = [...daySet].sort();
  let longestStreakDays = 1;
  let running = 1;
  for (let i = 1; i < sortedDays.length; i += 1) {
    const prevParts = sortedDays[i - 1]!.split('-').map(Number);
    const currParts = sortedDays[i]!.split('-').map(Number);
    const prevDate = new Date(prevParts[0]!, (prevParts[1]! - 1), prevParts[2]!);
    const currDate = new Date(currParts[0]!, (currParts[1]! - 1), currParts[2]!);
    const diffDays = Math.round((currDate.getTime() - prevDate.getTime()) / DAY_MS);
    if (diffDays === 1) {
      running += 1;
      if (running > longestStreakDays) longestStreakDays = running;
    } else if (diffDays > 1) {
      running = 1;
    }
  }

  return { currentStreakDays, longestStreakDays };
}

/** Computes weekly practice minutes across all unified practice sources (for Today & Statistics). */
export function getUnifiedWeeklyMinutes(
  data: Pick<PracticeData, 'sessions' | 'practiceActivities'>,
  now = new Date(),
  instrumentFilter: StatsInstrumentFilter = 'all',
): number {
  const feed = filterActivitiesByInstrument(buildUnifiedActivityFeed(data), instrumentFilter);
  const cutoffMs = now.getTime() - 7 * DAY_MS;
  let totalSec = 0;
  for (const entry of feed) {
    const ts = Date.parse(entry.endedAtIso);
    if (!Number.isNaN(ts) && ts >= cutoffMs) {
      totalSec += entry.durationSec;
    }
  }
  return Math.round(totalSec / 60);
}

/** Computes top-level KPI metrics for the filtered view plus all-time streak metrics. */
export function computeOverviewKpis(
  allEntries: readonly PracticeActivityEntry[],
  current: readonly PracticeActivityEntry[],
  previous: readonly PracticeActivityEntry[],
  now = new Date(),
): OverviewKpis {
  const runsBySource: Record<PracticeSourceKind, number> = {
    workout: 0,
    exercise: 0,
    tab: 0,
    song: 0,
  };
  const activeDayKeys = new Set<string>();
  let totalDurationSec = 0;
  let accuracySum = 0;
  let gradedRunCount = 0;
  let guitarInSec = 0;

  for (const entry of current) {
    totalDurationSec += entry.durationSec;
    runsBySource[entry.source] += 1;
    activeDayKeys.add(toLocalDateKey(entry.endedAtIso));
    if (entry.metrics.accuracyPct !== undefined) {
      accuracySum += entry.metrics.accuracyPct;
      gradedRunCount += 1;
    }
    if (entry.metrics.usedGuitarInput) {
      guitarInSec += entry.durationSec;
    }
  }

  const previousDurationSec = previous.reduce((sum, e) => sum + e.durationSec, 0);
  const durationDeltaPct =
    previousDurationSec > 0
      ? Math.round(((totalDurationSec - previousDurationSec) / previousDurationSec) * 100)
      : null;

  const { currentStreakDays, longestStreakDays } = computeUnifiedStreaks(allEntries, now);

  return {
    totalDurationSec,
    previousDurationSec,
    durationDeltaPct,
    totalRuns: current.length,
    runsBySource,
    currentStreakDays,
    longestStreakDays,
    activeDaysInPeriod: activeDayKeys.size,
    avgAccuracyPct: gradedRunCount > 0 ? Math.round((accuracySum / gradedRunCount) * 10) / 10 : null,
    gradedRunCount,
    avgSessionSec: current.length > 0 ? Math.round(totalDurationSec / current.length) : 0,
    guitarInRatioPct:
      totalDurationSec > 0 ? Math.round((guitarInSec / totalDurationSec) * 100) : null,
  };
}

/** Builds a GitHub-style calendar heatmap spanning `weeks` full weeks ending on today's week. */
export function buildPracticeHeatmap(
  entries: readonly PracticeActivityEntry[],
  weeks = 16,
  now = new Date(),
): HeatmapDayCell[] {
  const byDay = new Map<string, PracticeActivityEntry[]>();
  for (const entry of entries) {
    const key = toLocalDateKey(entry.endedAtIso);
    const list = byDay.get(key);
    if (list) list.push(entry);
    else byDay.set(key, [entry]);
  }

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const totalDays = Math.max(7, weeks * 7);
  // Align start to Sunday so columns represent Mon-Sun/Sun-Sat consistently
  const endOffset = 6 - todayStart.getDay();
  const gridEnd = new Date(todayStart.getTime() + endOffset * DAY_MS);
  const gridStart = new Date(gridEnd.getTime() - (totalDays - 1) * DAY_MS);

  const cells: HeatmapDayCell[] = [];
  for (let i = 0; i < totalDays; i += 1) {
    const day = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    const key = toLocalDateKey(day);
    const dayEntries = byDay.get(key) ?? [];
    const durationSec = dayEntries.reduce((sum, e) => sum + e.durationSec, 0);
    const level: 0 | 1 | 2 | 3 | 4 =
      durationSec <= 0
        ? 0
        : durationSec < 600
          ? 1
          : durationSec < 1500
            ? 2
            : durationSec < 2700
              ? 3
              : 4;
    cells.push({
      dateKey: key,
      dateMs: day.getTime(),
      durationSec,
      runCount: dayEntries.length,
      level,
      entries: dayEntries,
    });
  }
  return cells;
}

/** Builds daily (7d/30d) or weekly (90d/all) stacked practice volume buckets by source. */
export function buildPracticeVolumeSeries(
  entries: readonly PracticeActivityEntry[],
  range: StatsTimeRange,
  locale: string,
  now = new Date(),
): VolumeBucket[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const useWeekly = range === '90d' || range === 'all';
  const bucketCount = range === '7d' ? 7 : range === '30d' ? 30 : 12;

  const buckets: VolumeBucket[] = [];
  const bucketMap = new Map<string, VolumeBucket>();

  if (!useWeekly) {
    const fmt = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
    for (let i = bucketCount - 1; i >= 0; i -= 1) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      const key = toLocalDateKey(d);
      const b: VolumeBucket = {
        key,
        label: fmt.format(d),
        workoutSec: 0,
        exerciseSec: 0,
        tabSec: 0,
        songSec: 0,
        totalSec: 0,
        runCount: 0,
      };
      buckets.push(b);
      bucketMap.set(key, b);
    }

    for (const entry of entries) {
      const bucket = bucketMap.get(toLocalDateKey(entry.endedAtIso));
      if (!bucket) continue;
      addEntryToVolumeBucket(bucket, entry);
    }
    return buckets;
  }

  // Weekly buckets (12 recent weeks)
  const fmt = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
  const currentWeekStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - today.getDay());
  for (let w = bucketCount - 1; w >= 0; w -= 1) {
    const start = new Date(
      currentWeekStart.getFullYear(),
      currentWeekStart.getMonth(),
      currentWeekStart.getDate() - w * 7,
    );
    const key = toLocalDateKey(start);
    const b: VolumeBucket = {
      key,
      label: fmt.format(start),
      workoutSec: 0,
      exerciseSec: 0,
      tabSec: 0,
      songSec: 0,
      totalSec: 0,
      runCount: 0,
    };
    buckets.push(b);
    bucketMap.set(key, b);
  }

  for (const entry of entries) {
    const d = new Date(entry.endedAtIso);
    if (Number.isNaN(d.getTime())) continue;
    const weekStart = new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay());
    const bucket = bucketMap.get(toLocalDateKey(weekStart));
    if (!bucket) continue;
    addEntryToVolumeBucket(bucket, entry);
  }
  return buckets;
}

function addEntryToVolumeBucket(bucket: VolumeBucket, entry: PracticeActivityEntry): void {
  if (entry.source === 'workout') bucket.workoutSec += entry.durationSec;
  else if (entry.source === 'exercise') bucket.exerciseSec += entry.durationSec;
  else if (entry.source === 'tab') bucket.tabSec += entry.durationSec;
  else bucket.songSec += entry.durationSec;
  bucket.totalSec += entry.durationSec;
  bucket.runCount += 1;
}

const ALL_CATEGORIES: readonly PracticeCategoryKey[] = [
  'rhythm',
  'chords',
  'lead',
  'fretboard',
  'tabs',
  'songs',
  'workout',
];

/** Summarizes practice balance across skill categories. */
export function buildCategoryBreakdown(
  entries: readonly PracticeActivityEntry[],
): CategoryBreakdownRow[] {
  const totalSec = entries.reduce((sum, e) => sum + e.durationSec, 0);
  const map = new Map<
    PracticeCategoryKey,
    { durationSec: number; runCount: number; accSum: number; accCount: number; latestIso: string | null }
  >();

  for (const cat of ALL_CATEGORIES) {
    map.set(cat, { durationSec: 0, runCount: 0, accSum: 0, accCount: 0, latestIso: null });
  }

  for (const entry of entries) {
    const agg = map.get(entry.category);
    if (!agg) continue;
    agg.durationSec += entry.durationSec;
    agg.runCount += 1;
    if (entry.metrics.accuracyPct !== undefined) {
      agg.accSum += entry.metrics.accuracyPct;
      agg.accCount += 1;
    }
    if (!agg.latestIso || Date.parse(entry.endedAtIso) > Date.parse(agg.latestIso)) {
      agg.latestIso = entry.endedAtIso;
    }
  }

  return ALL_CATEGORIES.map((category) => {
    const agg = map.get(category)!;
    return {
      category,
      durationSec: agg.durationSec,
      sharePct: totalSec > 0 ? Math.round((agg.durationSec / totalSec) * 100) : 0,
      runCount: agg.runCount,
      avgAccuracyPct: agg.accCount > 0 ? Math.round((agg.accSum / agg.accCount) * 10) / 10 : null,
      lastPracticedIso: agg.latestIso,
    };
  }).sort((a, b) => b.durationSec - a.durationSec);
}

/** Aggregates per-item summaries (each distinct exercise, tab, song, or workout) for master tables & drill-down. */
export function buildPracticeItemSummaries(
  entries: readonly PracticeActivityEntry[],
  sources?: readonly PracticeSourceKind[],
): PracticeItemSummary[] {
  const allowed = sources ? new Set(sources) : null;
  const groups = new Map<string, PracticeActivityEntry[]>();

  for (const entry of entries) {
    if (allowed && !allowed.has(entry.source)) continue;
    const list = groups.get(entry.itemId);
    if (list) list.push(entry);
    else groups.set(entry.itemId, [entry]);
  }

  const summaries: PracticeItemSummary[] = [];
  for (const [itemId, group] of groups) {
    const chronological = [...group].sort(
      (a, b) => Date.parse(a.endedAtIso) - Date.parse(b.endedAtIso),
    );
    const latest = chronological[chronological.length - 1]!;
    summaries.push(summarizeItemGroup(itemId, latest, chronological));
  }

  summaries.sort((a, b) => Date.parse(b.lastPracticedIso) - Date.parse(a.lastPracticedIso));
  return summaries;
}

function summarizeItemGroup(
  itemId: string,
  latest: PracticeActivityEntry,
  chronological: PracticeActivityEntry[],
): PracticeItemSummary {
  let totalDurationSec = 0;
  let bestBpm: number | null = null;
  let latestBpm: number | null = null;
  let targetBpm: number | null = null;
  let maxSpeedPct: number | null = null;
  let latestSpeedPct: number | null = null;
  let accSum = 0;
  let accCount = 0;
  let bestAccuracyPct: number | null = null;
  let latestAccuracyPct: number | null = null;
  let bestStreak: number | null = null;
  let timingSum = 0;
  let timingCount = 0;
  let stdDevSum = 0;
  let stdDevCount = 0;
  let tightSum = 0;
  let tightCount = 0;
  let pitchSum = 0;
  let pitchCount = 0;
  let signedPitchSum = 0;
  let signedPitchCount = 0;
  let legatoSum = 0;
  let legatoCount = 0;
  let bestCoveragePct: number | null = null;
  let peakNotesPerSec: number | null = null;
  let totalCycles = 0;
  let totalHits = 0;
  let totalAttempts = 0;

  for (const e of chronological) {
    totalDurationSec += e.durationSec;
    const m = e.metrics;
    const effectivePeakBpm = m.peakBpm ?? m.bpm;
    if (effectivePeakBpm !== undefined) {
      bestBpm = bestBpm === null ? effectivePeakBpm : Math.max(bestBpm, effectivePeakBpm);
    }
    if (m.bpm !== undefined) latestBpm = m.bpm;
    if (m.targetBpm !== undefined) targetBpm = m.targetBpm;
    if (m.speedPct !== undefined) {
      maxSpeedPct = maxSpeedPct === null ? m.speedPct : Math.max(maxSpeedPct, m.speedPct);
      latestSpeedPct = m.speedPct;
    }
    if (m.accuracyPct !== undefined) {
      accSum += m.accuracyPct;
      accCount += 1;
      bestAccuracyPct = bestAccuracyPct === null ? m.accuracyPct : Math.max(bestAccuracyPct, m.accuracyPct);
      latestAccuracyPct = m.accuracyPct;
    }
    if (m.bestStreak !== undefined) {
      bestStreak = bestStreak === null ? m.bestStreak : Math.max(bestStreak, m.bestStreak);
    }
    if (m.avgTimingOffsetMs !== undefined) {
      timingSum += m.avgTimingOffsetMs;
      timingCount += 1;
    }
    if (m.timingStdDevMs !== undefined) {
      stdDevSum += m.timingStdDevMs;
      stdDevCount += 1;
    }
    if (m.tightHitPct !== undefined) {
      tightSum += m.tightHitPct;
      tightCount += 1;
    }
    if (m.avgPitchErrorCents !== undefined) {
      pitchSum += m.avgPitchErrorCents;
      pitchCount += 1;
    }
    if (m.avgSignedPitchErrorCents !== undefined) {
      signedPitchSum += m.avgSignedPitchErrorCents;
      signedPitchCount += 1;
    }
    if (m.legatoPurityPct !== undefined) {
      legatoSum += m.legatoPurityPct;
      legatoCount += 1;
    }
    if (m.coverageCompleted !== undefined && m.coverageTotal !== undefined && m.coverageTotal > 0) {
      const pct = Math.min(100, Math.round((m.coverageCompleted / m.coverageTotal) * 100));
      bestCoveragePct = bestCoveragePct === null ? pct : Math.max(bestCoveragePct, pct);
    }
    if (m.peakNotesPerSec !== undefined) {
      peakNotesPerSec =
        peakNotesPerSec === null ? m.peakNotesPerSec : Math.max(peakNotesPerSec, m.peakNotesPerSec);
    }
    if (m.completedCycles !== undefined) totalCycles += m.completedCycles;
    if (m.hits !== undefined) totalHits += m.hits;
    if (m.attempts !== undefined) totalAttempts += m.attempts;
  }

  return {
    itemId,
    source: latest.source,
    category: latest.category,
    title: latest.title,
    subtitle: latest.subtitle,
    exerciseType: latest.exerciseType,
    route: latest.route,
    runCount: chronological.length,
    totalDurationSec,
    avgDurationSec: Math.round(totalDurationSec / chronological.length),
    lastPracticedIso: latest.endedAtIso,
    bestBpm,
    latestBpm,
    targetBpm,
    maxSpeedPct,
    latestSpeedPct,
    avgAccuracyPct: accCount > 0 ? Math.round((accSum / accCount) * 10) / 10 : null,
    bestAccuracyPct,
    latestAccuracyPct,
    bestStreak,
    avgTimingOffsetMs:
      timingCount > 0 ? Math.round((timingSum / timingCount) * 10) / 10 : null,
    avgTimingStdDevMs:
      stdDevCount > 0 ? Math.round((stdDevSum / stdDevCount) * 10) / 10 : null,
    avgTightHitPct:
      tightCount > 0 ? Math.round((tightSum / tightCount) * 10) / 10 : null,
    avgPitchErrorCents:
      pitchCount > 0 ? Math.round((pitchSum / pitchCount) * 10) / 10 : null,
    avgSignedPitchErrorCents:
      signedPitchCount > 0 ? Math.round((signedPitchSum / signedPitchCount) * 10) / 10 : null,
    avgLegatoPurityPct:
      legatoCount > 0 ? Math.round((legatoSum / legatoCount) * 10) / 10 : null,
    bestCoveragePct,
    peakNotesPerSec,
    totalCycles,
    totalHits,
    totalAttempts,
    entries: chronological,
  };
}

/** Builds BPM personal-best records across ALL logged exercise IDs (including custom/interactive drills). */
export function buildUnifiedBpmRecords(
  bpmLogs: readonly BpmLogEntry[],
  activities: readonly PracticeActivityEntry[],
  library: PracticeData['exerciseLibrary'] = [],
  defaultGallopTitle = 'Gallop & Rhythm Sync',
  studies: StudyLibrary = [],
): UnifiedBpmRecord[] {
  const exerciseMeta = new Map<string, { title: string; targetBpm?: number }>();
  const idAlias = new Map<string, string>();
  for (const ex of EXERCISES) {
    exerciseMeta.set(ex.id, { title: ex.title, targetBpm: ex.graduationBpm });
  }
  for (const ex of INTERACTIVE_EXERCISES) {
    exerciseMeta.set(ex.id, { title: ex.label });
  }
  const seenStudies = new Set<string>();
  for (const row of studies) {
    if (seenStudies.has(row.id)) continue;
    seenStudies.add(row.id);
    if (row.value?.kind === 'study' && row.value.title.trim()) {
      exerciseMeta.set(row.id, { title: row.value.title });
    }
  }
  const gallopTitle = library.find(({ id }) => id === 'gallop-sync')?.definition?.title ?? defaultGallopTitle;
  for (const { definition } of library) {
    if (!definition || definition.id === definition.trainer) continue;
    if (definition.trainer === 'classic-heatmap' || definition.trainer === 'caged-shapes') {
      const canonicalId = `exercise:${exerciseTab(definition.trainer)}:${definition.id}`;
      idAlias.set(definition.id, canonicalId);
      exerciseMeta.set(canonicalId, { title: definition.title });
      continue;
    }
    if (definition.trainer !== 'gallop-sync') continue;
    const pattern = getRhythmPattern(definition.settings.patternId);
    exerciseMeta.set(getRhythmBpmId(pattern, definition), {
      title: definition.title,
      targetBpm: pattern.graduationBpm,
    });
  }
  for (const pat of RHYTHM_PATTERNS) {
    const canonicalId = `exercise:gallop-sync:${pat.id}`;
    idAlias.set(pat.linkedExerciseId, canonicalId);
    exerciseMeta.set(canonicalId, {
      title: `${pat.title} · ${gallopTitle}`,
      targetBpm: pat.graduationBpm,
    });
  }

  const grouped = new Map<string, BpmLogEntry[]>();
  const qualityAgg = new Map<
    string,
    {
      itemId: string;
      accSum: number;
      accCount: number;
      tightSum: number;
      tightCount: number;
      stdSum: number;
      stdCount: number;
    }
  >();
  for (const log of bpmLogs) {
    const key = idAlias.get(log.exerciseId) ?? log.exerciseId;
    const list = grouped.get(key);
    if (list) list.push(log);
    else grouped.set(key, [log]);
  }

  for (const act of activities) {
    const bpmVal = act.metrics.peakBpm ?? act.metrics.bpm;
    if (!bpmVal || act.source === 'workout') continue;
    const key = idAlias.get(act.itemId) ?? act.itemId;
    if (!exerciseMeta.has(key)) {
      exerciseMeta.set(key, {
        title: act.subtitle ? `${act.title} · ${act.subtitle}` : act.title,
        targetBpm: act.metrics.targetBpm,
      });
    }
    let qa = qualityAgg.get(key);
    if (!qa) {
      qa = { itemId: act.itemId, accSum: 0, accCount: 0, tightSum: 0, tightCount: 0, stdSum: 0, stdCount: 0 };
      qualityAgg.set(key, qa);
    } else {
      qa.itemId = act.itemId;
    }
    if (act.metrics.accuracyPct !== undefined) {
      qa.accSum += act.metrics.accuracyPct;
      qa.accCount += 1;
    }
    if (act.metrics.tightHitPct !== undefined) {
      qa.tightSum += act.metrics.tightHitPct;
      qa.tightCount += 1;
    }
    if (act.metrics.timingStdDevMs !== undefined) {
      qa.stdSum += act.metrics.timingStdDevMs;
      qa.stdCount += 1;
    }
    const synthetic: BpmLogEntry = {
      id: `act-${act.id}`,
      exerciseId: key,
      bpm: bpmVal,
      subdivision: 4,
      dateIso: act.endedAtIso,
    };
    const list = grouped.get(key);
    if (list) list.push(synthetic);
    else grouped.set(key, [synthetic]);
  }

  const records: UnifiedBpmRecord[] = [];
  for (const [exerciseId, rawLogs] of grouped) {
    const history = [...rawLogs].sort((a, b) => a.dateIso.localeCompare(b.dateIso));
    if (history.length === 0) continue;
    let bestBpm = history[0]!.bpm;
    for (const item of history) {
      if (item.bpm > bestBpm) bestBpm = item.bpm;
    }
    const meta = exerciseMeta.get(exerciseId);
    const qa = qualityAgg.get(exerciseId);
    // A deleted copy may only have manual logs. Keep its last title instead of a UUID.
    const [, tab, copy] = exerciseId.split(':');
    const isModularOrCustom = exerciseId.startsWith('custom-') || exerciseId.startsWith('study-');
    const fallback = (tab && copy?.startsWith('custom-')) || isModularOrCustom
      ? history.at(-1)?.note ?? (tab ? exerciseMeta.get(tab)?.title : undefined)
      : undefined;
    records.push({
      exerciseId,
      ...(qa ? { itemId: qa.itemId } : {}),
      title: meta?.title ?? fallback ?? exerciseId,
      bestBpm,
      latestBpm: history[history.length - 1]!.bpm,
      targetBpm: meta?.targetBpm,
      ...(qa && qa.accCount > 0 ? { avgAccuracyPct: Math.round((qa.accSum / qa.accCount) * 10) / 10 } : {}),
      ...(qa && qa.tightCount > 0 ? { avgTightHitPct: Math.round((qa.tightSum / qa.tightCount) * 10) / 10 } : {}),
      ...(qa && qa.stdCount > 0 ? { avgTimingStdDevMs: Math.round((qa.stdSum / qa.stdCount) * 10) / 10 } : {}),
      logCount: history.length,
      history,
    });
  }

  records.sort((a, b) => b.bestBpm - a.bestBpm);
  return records;
}

/** Generates concise, data-driven practice insights from recent performance. */
export function buildPracticeInsights(
  kpis: OverviewKpis,
  categories: readonly CategoryBreakdownRow[],
  items: readonly PracticeItemSummary[],
): PracticeInsight[] {
  const insights: PracticeInsight[] = [];

  if (kpis.currentStreakDays >= 3) {
    insights.push({
      id: 'streak',
      tone: 'success',
      kind: 'streak-momentum',
      values: { days: kpis.currentStreakDays, best: kpis.longestStreakDays },
    });
  }

  const topCategory = categories.find((c) => c.durationSec > 0);
  if (topCategory && topCategory.sharePct >= 30) {
    insights.push({
      id: 'top-focus',
      tone: 'accent',
      kind: 'top-focus',
      values: { category: topCategory.category, pct: topCategory.sharePct },
    });
  }

  if (kpis.avgAccuracyPct !== null && kpis.gradedRunCount >= 2) {
    insights.push({
      id: 'accuracy',
      tone: kpis.avgAccuracyPct >= 85 ? 'success' : 'info',
      kind: 'accuracy-strong',
      values: { pct: Math.round(kpis.avgAccuracyPct), runs: kpis.gradedRunCount },
    });
  }

  const timingItem = items.find(
    (it) => it.avgTimingOffsetMs !== null && Math.abs(it.avgTimingOffsetMs) >= 8,
  );
  if (timingItem && timingItem.avgTimingOffsetMs !== null) {
    insights.push({
      id: 'timing',
      tone: 'info',
      kind: 'timing-tendency',
      values: {
        title: timingItem.title,
        ms: Math.abs(Math.round(timingItem.avgTimingOffsetMs)),
        direction: timingItem.avgTimingOffsetMs < 0 ? 'early' : 'late',
      },
    });
  }

  const pitchItem = items.find(
    (it) =>
      it.avgSignedPitchErrorCents !== null && Math.abs(it.avgSignedPitchErrorCents) >= 8,
  );
  if (pitchItem && pitchItem.avgSignedPitchErrorCents !== null) {
    insights.push({
      id: 'pitch',
      tone: 'info',
      kind: 'pitch-tendency',
      values: {
        title: pitchItem.title,
        cents: Math.abs(Math.round(pitchItem.avgSignedPitchErrorCents)),
        direction: pitchItem.avgSignedPitchErrorCents < 0 ? 'flat' : 'sharp',
      },
    });
  }

  const neglected = categories.find(
    (c) => c.category !== 'workout' && c.durationSec === 0,
  );
  if (neglected && kpis.totalRuns >= 2) {
    insights.push({
      id: 'neglected',
      tone: 'info',
      kind: 'neglected-area',
      values: { category: neglected.category },
    });
  }

  return insights.slice(0, 4);
}
