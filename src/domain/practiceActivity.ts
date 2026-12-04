/**
 * Unified practice telemetry model captured automatically across workouts,
 * standalone exercises, tab play-along sessions, and Songs Studio stem practice.
 */

export type PracticeSourceKind = 'workout' | 'exercise' | 'tab' | 'song';

export type PracticeCategoryKey =
  | 'rhythm'
  | 'chords'
  | 'lead'
  | 'fretboard'
  | 'tabs'
  | 'songs'
  | 'workout';

export interface PracticeActivityMetrics {
  /** Primary tempo practiced (effective BPM). */
  bpm?: number;
  /** Peak tempo or equivalent 16th-note BPM reached during the session. */
  peakBpm?: number;
  /** Target or graduation BPM for this item, when applicable. */
  targetBpm?: number;
  /** Playback speed percentage (e.g., 75 for 75% speed on tabs or songs). */
  speedPct?: number;
  /** Overall graded accuracy in percent (0..100). */
  accuracyPct?: number;
  /** Accurate hits / nailed targets / matched notes. */
  hits?: number;
  /** Missed notes / off-grid hits / wrong chords. */
  misses?: number;
  /** Total graded attempts, rounds, or notes evaluated. */
  attempts?: number;
  /** Longest consecutive hit / pass streak achieved in this run. */
  bestStreak?: number;
  /** Average signed timing offset in ms (negative = early, positive = late). */
  avgTimingOffsetMs?: number;
  /** Average absolute pitch/bend error in cents. */
  avgPitchErrorCents?: number;
  /** Average signed pitch/bend error in cents (negative = flat, positive = sharp). */
  avgSignedPitchErrorCents?: number;
  /** Peak notes per second (legato / speed drills). */
  peakNotesPerSec?: number;
  /** Percentage of legato notes played cleanly without repicking (0..100). */
  legatoPurityPct?: number;
  /** Completed mastery items (e.g., CAGED shapes or scale degrees hit). */
  coverageCompleted?: number;
  /** Total available mastery items in the drill scope. */
  coverageTotal?: number;
  /** Completed cycles, rounds, reps, or loop passes. */
  completedCycles?: number;
  /** Whether live guitar audio input or match grading was active. */
  usedGuitarInput?: boolean;
  /** Whether a loop region was active during practice. */
  usedLoop?: boolean;
  /** Whether automatic speed ramping was enabled. */
  usedSpeedRamp?: boolean;
  /** Human-readable contextual note (pattern, interval, section, tuning, etc.). */
  detail?: string;
}

export interface PracticeActivityEntry {
  id: string;
  source: PracticeSourceKind;
  category: PracticeCategoryKey;
  /** Stable key used to group runs and drill into a specific exercise, tab, song, or workout. */
  itemId: string;
  title: string;
  subtitle?: string;
  /** Optional ExerciseTabId or widget type identifier (e.g. 'gallop-sync', 'bending'). */
  exerciseType?: string;
  /** Parent workout identifiers when practiced inside a guided routine session. */
  workoutId?: string;
  workoutName?: string;
  /** In-app route to jump straight back to practicing this item. */
  route?: string;
  startedAtIso: string;
  endedAtIso: string;
  /** Active practice duration in seconds (excludes idle time). */
  durationSec: number;
  metrics: PracticeActivityMetrics;
}

/** Cap persisted activity history so localStorage and desktop JSON stay compact and fast. */
export const MAX_STORED_PRACTICE_ACTIVITIES = 2500;

/** Minimum active duration in seconds before an ungraded practice run is persisted. */
export const MIN_PRACTICE_CAPTURE_SEC = 5;

const VALID_SOURCES: ReadonlySet<PracticeSourceKind> = new Set([
  'workout',
  'exercise',
  'tab',
  'song',
]);

const VALID_CATEGORIES: ReadonlySet<PracticeCategoryKey> = new Set([
  'rhythm',
  'chords',
  'lead',
  'fretboard',
  'tabs',
  'songs',
  'workout',
]);

function cleanFinite(value: unknown, min?: number, max?: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  let out = value;
  if (min !== undefined && out < min) out = min;
  if (max !== undefined && out > max) out = max;
  return out;
}

function cleanOptionalString(value: unknown, maxLen = 180): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

/** Sanitizes a single metrics payload, dropping non-finite values and clamping percentages. */
export function sanitizePracticeMetrics(raw: unknown): PracticeActivityMetrics {
  if (!raw || typeof raw !== 'object') return {};
  const m = raw as Record<string, unknown>;
  const out: PracticeActivityMetrics = {};

  const bpm = cleanFinite(m.bpm, 1, 400);
  if (bpm !== undefined) out.bpm = Math.round(bpm);

  const peakBpm = cleanFinite(m.peakBpm, 1, 500);
  if (peakBpm !== undefined) out.peakBpm = Math.round(peakBpm);

  const targetBpm = cleanFinite(m.targetBpm, 1, 400);
  if (targetBpm !== undefined) out.targetBpm = Math.round(targetBpm);

  const speedPct = cleanFinite(m.speedPct, 10, 250);
  if (speedPct !== undefined) out.speedPct = Math.round(speedPct);

  const accuracyPct = cleanFinite(m.accuracyPct, 0, 100);
  if (accuracyPct !== undefined) out.accuracyPct = Math.round(accuracyPct * 10) / 10;

  const hits = cleanFinite(m.hits, 0);
  if (hits !== undefined) out.hits = Math.round(hits);

  const misses = cleanFinite(m.misses, 0);
  if (misses !== undefined) out.misses = Math.round(misses);

  const attempts = cleanFinite(m.attempts, 0);
  if (attempts !== undefined) out.attempts = Math.round(attempts);

  const bestStreak = cleanFinite(m.bestStreak, 0);
  if (bestStreak !== undefined) out.bestStreak = Math.round(bestStreak);

  const avgTimingOffsetMs = cleanFinite(m.avgTimingOffsetMs, -500, 500);
  if (avgTimingOffsetMs !== undefined) out.avgTimingOffsetMs = Math.round(avgTimingOffsetMs * 10) / 10;

  const avgPitchErrorCents = cleanFinite(m.avgPitchErrorCents, 0, 300);
  if (avgPitchErrorCents !== undefined) out.avgPitchErrorCents = Math.round(avgPitchErrorCents * 10) / 10;

  const avgSignedPitchErrorCents = cleanFinite(m.avgSignedPitchErrorCents, -300, 300);
  if (avgSignedPitchErrorCents !== undefined) {
    out.avgSignedPitchErrorCents = Math.round(avgSignedPitchErrorCents * 10) / 10;
  }

  const peakNotesPerSec = cleanFinite(m.peakNotesPerSec, 0, 40);
  if (peakNotesPerSec !== undefined) out.peakNotesPerSec = Math.round(peakNotesPerSec * 10) / 10;

  const legatoPurityPct = cleanFinite(m.legatoPurityPct, 0, 100);
  if (legatoPurityPct !== undefined) out.legatoPurityPct = Math.round(legatoPurityPct * 10) / 10;

  const coverageCompleted = cleanFinite(m.coverageCompleted, 0);
  if (coverageCompleted !== undefined) out.coverageCompleted = Math.round(coverageCompleted);

  const coverageTotal = cleanFinite(m.coverageTotal, 1);
  if (coverageTotal !== undefined) out.coverageTotal = Math.round(coverageTotal);

  const completedCycles = cleanFinite(m.completedCycles, 0);
  if (completedCycles !== undefined) out.completedCycles = Math.round(completedCycles);

  if (m.usedGuitarInput === true) out.usedGuitarInput = true;
  if (m.usedLoop === true) out.usedLoop = true;
  if (m.usedSpeedRamp === true) out.usedSpeedRamp = true;

  const detail = cleanOptionalString(m.detail, 140);
  if (detail) out.detail = detail;

  return out;
}

/** Validates and normalizes an untrusted PracticeActivityEntry object; returns null if malformed. */
export function sanitizePracticeActivity(raw: unknown): PracticeActivityEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const id = cleanOptionalString(r.id, 120);
  const itemId = cleanOptionalString(r.itemId, 160);
  const title = cleanOptionalString(r.title, 160);
  const source = r.source as PracticeSourceKind;
  const category = r.category as PracticeCategoryKey;
  const startedAtIso = cleanOptionalString(r.startedAtIso, 48);
  const endedAtIso = cleanOptionalString(r.endedAtIso, 48) ?? startedAtIso;
  const durationSec = cleanFinite(r.durationSec, 1, 86400);

  if (
    !id ||
    !itemId ||
    !title ||
    !VALID_SOURCES.has(source) ||
    !VALID_CATEGORIES.has(category) ||
    !startedAtIso ||
    !endedAtIso ||
    durationSec === undefined ||
    Number.isNaN(Date.parse(startedAtIso)) ||
    Number.isNaN(Date.parse(endedAtIso))
  ) {
    return null;
  }

  return {
    id,
    source,
    category,
    itemId,
    title,
    subtitle: cleanOptionalString(r.subtitle, 160),
    exerciseType: cleanOptionalString(r.exerciseType, 64),
    workoutId: cleanOptionalString(r.workoutId, 120),
    workoutName: cleanOptionalString(r.workoutName, 160),
    route: cleanOptionalString(r.route, 240),
    startedAtIso,
    endedAtIso,
    durationSec: Math.round(durationSec),
    metrics: sanitizePracticeMetrics(r.metrics),
  };
}

/** Normalizes a persisted array of activities, sorted newest-first and capped to max capacity. */
export function normalizePracticeActivities(raw: unknown): PracticeActivityEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const valid: PracticeActivityEntry[] = [];
  for (const item of raw) {
    const clean = sanitizePracticeActivity(item);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    valid.push(clean);
  }
  valid.sort((a, b) => Date.parse(b.endedAtIso) - Date.parse(a.endedAtIso));
  return valid.slice(0, MAX_STORED_PRACTICE_ACTIVITIES);
}

/** Immutably inserts or updates a practice activity entry by `id`, keeping newest entries first. */
export function upsertPracticeActivityList(
  existing: readonly PracticeActivityEntry[],
  incoming: PracticeActivityEntry,
): PracticeActivityEntry[] {
  const clean = sanitizePracticeActivity(incoming);
  if (!clean) return [...existing];

  const idx = existing.findIndex((entry) => entry.id === clean.id);
  if (idx >= 0) {
    const updated = [...existing];
    updated[idx] = clean;
    if (idx === 0) return updated;
    updated.sort((a, b) => Date.parse(b.endedAtIso) - Date.parse(a.endedAtIso));
    return updated;
  }

  const next = [clean, ...existing];
  if (next.length > MAX_STORED_PRACTICE_ACTIVITIES) {
    return next.slice(0, MAX_STORED_PRACTICE_ACTIVITIES);
  }
  return next;
}
