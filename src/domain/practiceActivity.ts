/**
 * Unified practice telemetry model captured automatically across workouts,
 * standalone exercises, tab play-along sessions, and Songs Studio stem practice.
 */

import { normalizeHarmonicSummary, type HarmonicSummary } from './harmonicAnalysis';
import type { InstrumentFamily } from './modes/types';
export type { HarmonicSummary } from './harmonicAnalysis';

export type PracticeSourceKind = 'workout' | 'exercise' | 'tab' | 'song';

export type PracticeCategoryKey =
  | 'rhythm'
  | 'chords'
  | 'lead'
  | 'fretboard'
  | 'tabs'
  | 'songs'
  | 'workout';

export type RhythmSubdivisionKey = '1' | 'e' | '&' | 'a' | 'trip' | 'let';

export interface SubdivisionTimingStat {
  /** Total expected or stray attempts evaluated on this beat subdivision. */
  attempts: number;
  /** On-grid hits (`tight` + `close`). */
  hits: number;
  /** Tight studio-pocket hits (`<= 25ms`). */
  tightHits: number;
  /** Average signed timing offset in ms for matched hits on this subdivision. */
  avgOffsetMs?: number;
}

export interface PracticeActivityMetrics {
  /** Revision pinned at the start of this study run. */
  studyRevision?: string;
  /** Optional, ungraded single-note distribution per chord position. */
  harmonicSummary?: HarmonicSummary;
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
  /** Extra/stray attacks or ghost noise triggers detected outside expected note slots. */
  strayHits?: number;
  /** Longest consecutive hit / pass streak achieved in this run. */
  bestStreak?: number;
  /** Average signed timing offset in ms (negative = early, positive = late). */
  avgTimingOffsetMs?: number;
  /** Standard deviation of timing offsets in ms (lower = tighter consistency / less jitter). */
  timingStdDevMs?: number;
  /** Share of graded hits inside the tight studio pocket (0..100). */
  tightHitPct?: number;
  /** Share of off-center hits that rushed early rather than dragging late (0..100). */
  earlyHitPct?: number;
  /** Second-half minus first-half on-grid accuracy percentage points (negative = fatigue drop). */
  fatigueAccuracyDeltaPct?: number;
  /** Second-half minus first-half average timing offset in ms (positive = late-run dragging). */
  fatigueOffsetDriftMs?: number;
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
  /** Top weak/missed specific targets in this run (e.g., chord name, beat slot, bend interval). */
  missedTargets?: Record<string, number>;
  /** Per-subdivision rhythm timing accuracy and drift (1, e, &, a) for gallop & strumming drills. */
  subdivisionStats?: Partial<Record<RhythmSubdivisionKey, SubdivisionTimingStat>>;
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
  /** Optional instrument tag (`'bass'` for bass sessions; omitted or `'guitar'` for guitar sessions). */
  instrument?: InstrumentFamily;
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

const MAX_MISSED_TARGETS_PER_ENTRY = 12;

function sanitizeMissedTargets(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const pairs: Array<[string, number]> = [];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const label = cleanOptionalString(k, 36);
    const count = cleanFinite(v, 1, 10_000);
    if (label && count !== undefined) {
      pairs.push([label, Math.round(count)]);
    }
  }
  if (pairs.length === 0) return undefined;
  pairs.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const out: Record<string, number> = {};
  for (const [label, count] of pairs.slice(0, MAX_MISSED_TARGETS_PER_ENTRY)) {
    out[label] = count;
  }
  return out;
}

const SIXTEENTH_SUB_LABELS = ['', 'e', '&', 'a'] as const;
const TRIPLET_SUB_LABELS = ['', 'trip', 'let'] as const;
const VALID_SUBDIVISION_KEYS: readonly RhythmSubdivisionKey[] = ['1', 'e', '&', 'a', 'trip', 'let'];

/** Maps a 0-based 16th-note bar slot (0..15) to its beat subdivision key ("1", "e", "&", or "a"). */
export function formatSubdivisionKey(slotInBar: number): RhythmSubdivisionKey {
  const normalized = ((Math.floor(slotInBar) % 4) + 4) % 4;
  return (['1', 'e', '&', 'a'] as const)[normalized] ?? '1';
}

/** Maps a 0-based bar slot (16-slot or 12-slot triplet) to its subdivision key. */
export function formatBarSlotSubdivisionKey(
  slotInBar: number,
  slotsPerBar: 12 | 16 = 16,
): RhythmSubdivisionKey {
  if (slotsPerBar === 12) {
    const normalized = ((Math.floor(slotInBar) % 3) + 3) % 3;
    return (['1', 'trip', 'let'] as const)[normalized] ?? '1';
  }
  return formatSubdivisionKey(slotInBar);
}

/** Formats a 0-based bar slot (16-slot or 12-slot triplet) as musical count notation. */
export function formatBarSlotLabel(slotInBar: number, slotsPerBar: 12 | 16 = 16): string {
  if (slotsPerBar === 12) {
    const normalized = ((Math.floor(slotInBar) % 12) + 12) % 12;
    const beat = Math.floor(normalized / 3) + 1;
    const sub = TRIPLET_SUB_LABELS[normalized % 3] ?? '';
    return sub ? `${beat} ${sub}` : `${beat}`;
  }
  return formatSixteenthSlotLabel(slotInBar);
}

function sanitizeSubdivisionStats(
  raw: unknown,
): Partial<Record<RhythmSubdivisionKey, SubdivisionTimingStat>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const input = raw as Record<string, unknown>;
  const out: Partial<Record<RhythmSubdivisionKey, SubdivisionTimingStat>> = {};
  let count = 0;

  for (const key of VALID_SUBDIVISION_KEYS) {
    const entry = input[key];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const attempts = cleanFinite(rec.attempts, 1, 100_000);
    if (attempts === undefined) continue;
    const roundedAttempts = Math.round(attempts);
    const hits = Math.round(cleanFinite(rec.hits, 0, roundedAttempts) ?? 0);
    const tightHits = Math.round(cleanFinite(rec.tightHits, 0, hits) ?? 0);
    const avgOffsetMs = cleanFinite(rec.avgOffsetMs, -500, 500);
    out[key] = {
      attempts: roundedAttempts,
      hits,
      tightHits,
      ...(avgOffsetMs !== undefined ? { avgOffsetMs: Math.round(avgOffsetMs * 10) / 10 } : {}),
    };
    count += 1;
  }

  return count > 0 ? out : undefined;
}

/** Formats a 0-based 16th-note bar slot (0..15) as musical count notation ("1", "1e", "1&", "1a", ...). */
export function formatSixteenthSlotLabel(slotInBar: number): string {
  const normalized = ((Math.floor(slotInBar) % 16) + 16) % 16;
  const beat = Math.floor(normalized / 4) + 1;
  const sub = SIXTEENTH_SUB_LABELS[normalized % 4] ?? '';
  return `${beat}${sub}`;
}

/** Formats a 0-based 8th-note bar slot (0..7) as musical count notation ("1", "1&", ..., "4&"). */
export function formatEighthSlotLabel(slotIndex: number): string {
  const normalized = ((Math.floor(slotIndex) % 8) + 8) % 8;
  const beat = Math.floor(normalized / 2) + 1;
  return normalized % 2 === 0 ? `${beat}` : `${beat}&`;
}

/** Computes population standard deviation of finite numeric samples (returns undefined when < 2). */
export function computeSampleStdDev(values: readonly number[]): number | undefined {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length < 2) return undefined;
  const mean = finite.reduce((sum, v) => sum + v, 0) / finite.length;
  const variance = finite.reduce((sum, v) => sum + (v - mean) ** 2, 0) / finite.length;
  return Math.round(Math.sqrt(variance) * 10) / 10;
}

/** Builds a compact top-N missed-targets map from an accumulator Map or plain object. */
export function buildTopMissedTargets(
  counts: ReadonlyMap<string, number> | Readonly<Record<string, number>>,
  limit = MAX_MISSED_TARGETS_PER_ENTRY,
): Record<string, number> | undefined {
  const entries = counts instanceof Map ? [...counts.entries()] : Object.entries(counts);
  const valid = entries
    .filter(([label, count]) => label.trim().length > 0 && Number.isFinite(count) && count > 0)
    .map(([label, count]): [string, number] => [label.trim().slice(0, 36), Math.round(count)])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, Math.min(limit, MAX_MISSED_TARGETS_PER_ENTRY));
  if (valid.length === 0) return undefined;
  return Object.fromEntries(valid);
}

/** Sanitizes a single metrics payload, dropping non-finite values and clamping percentages. */
export function sanitizePracticeMetrics(raw: unknown): PracticeActivityMetrics {
  if (!raw || typeof raw !== 'object') return {};
  const m = raw as Record<string, unknown>;
  const out: PracticeActivityMetrics = {};

  const revision = cleanOptionalString(m.studyRevision, 160);
  if (revision) out.studyRevision = revision;
  const summary = normalizeHarmonicSummary(m.harmonicSummary);
  if (summary) out.harmonicSummary = summary;

  // Studies can play a 400 BPM pulse at 150% speed.
  const bpm = cleanFinite(m.bpm, 1, revision ? 600 : 400);
  if (bpm !== undefined) out.bpm = revision ? Math.round(bpm * 100) / 100 : Math.round(bpm);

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

  const strayHits = cleanFinite(m.strayHits, 0, 100_000);
  if (strayHits !== undefined) out.strayHits = Math.round(strayHits);

  const bestStreak = cleanFinite(m.bestStreak, 0);
  if (bestStreak !== undefined) out.bestStreak = Math.round(bestStreak);

  const avgTimingOffsetMs = cleanFinite(m.avgTimingOffsetMs, -500, 500);
  if (avgTimingOffsetMs !== undefined) out.avgTimingOffsetMs = Math.round(avgTimingOffsetMs * 10) / 10;

  const timingStdDevMs = cleanFinite(m.timingStdDevMs, 0, 300);
  if (timingStdDevMs !== undefined) out.timingStdDevMs = Math.round(timingStdDevMs * 10) / 10;

  const tightHitPct = cleanFinite(m.tightHitPct, 0, 100);
  if (tightHitPct !== undefined) out.tightHitPct = Math.round(tightHitPct * 10) / 10;

  const earlyHitPct = cleanFinite(m.earlyHitPct, 0, 100);
  if (earlyHitPct !== undefined) out.earlyHitPct = Math.round(earlyHitPct * 10) / 10;

  const fatigueAccuracyDeltaPct = cleanFinite(m.fatigueAccuracyDeltaPct, -100, 100);
  if (fatigueAccuracyDeltaPct !== undefined) {
    out.fatigueAccuracyDeltaPct = Math.round(fatigueAccuracyDeltaPct * 10) / 10;
  }

  const fatigueOffsetDriftMs = cleanFinite(m.fatigueOffsetDriftMs, -200, 200);
  if (fatigueOffsetDriftMs !== undefined) {
    out.fatigueOffsetDriftMs = Math.round(fatigueOffsetDriftMs * 10) / 10;
  }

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

  const missedTargets = sanitizeMissedTargets(m.missedTargets);
  if (missedTargets) out.missedTargets = missedTargets;

  const subdivisionStats = sanitizeSubdivisionStats(m.subdivisionStats);
  if (subdivisionStats) out.subdivisionStats = subdivisionStats;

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

  const instrument: InstrumentFamily | undefined =
    r.instrument === 'bass' || r.instrument === 'guitar' ? r.instrument : undefined;

  return {
    id,
    source,
    category,
    itemId,
    title,
    subtitle: cleanOptionalString(r.subtitle, 160),
    exerciseType: cleanOptionalString(r.exerciseType, 64),
    ...(instrument ? { instrument } : {}),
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
