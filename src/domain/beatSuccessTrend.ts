/**
 * Pure domain series builder pairing beat-hit success (on-grid accuracy %) with BPM progression
 * over time for rhythm and tempo-graded exercises (e.g., Gallop & Rhythm Sync).
 */

import type { PracticeActivityEntry } from './practiceActivity';

export interface BeatSuccessBpmPoint {
  readonly id: string;
  readonly iso: string;
  readonly accuracyPct: number;
  readonly bpm: number;
  readonly startBpm?: number;
  readonly bpmDelta: number | null;
  readonly tightHitPct?: number;
  readonly hits?: number;
  readonly attempts?: number;
}

export interface BeatSuccessBpmSeries {
  readonly points: readonly BeatSuccessBpmPoint[];
  readonly minBpm: number;
  readonly maxBpm: number;
  readonly minAccuracyPct: number;
  readonly maxAccuracyPct: number;
  readonly netBpmChange: number | null;
  readonly latestAccuracyPct: number | null;
}

function finiteOrUndefined(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function isBeatTimingEntry(entry: PracticeActivityEntry): boolean {
  return (
    entry.category === 'rhythm' ||
    entry.exerciseType === 'gallop-sync' ||
    entry.exerciseType === 'call-response' ||
    entry.exerciseType === 'strumming' ||
    entry.metrics.tightHitPct !== undefined ||
    entry.metrics.avgTimingOffsetMs !== undefined ||
    entry.metrics.timingStdDevMs !== undefined ||
    entry.metrics.subdivisionStats !== undefined
  );
}

function computeBpmDomain(bpms: readonly number[]): { minBpm: number; maxBpm: number } {
  const rawMin = Math.min(...bpms);
  const rawMax = Math.max(...bpms);
  if (rawMin === rawMax) {
    const lo = Math.max(0, rawMin - 10);
    return { minBpm: lo, maxBpm: Math.max(lo + 10, rawMax + 10) };
  }
  const pad = Math.max(4, Math.round((rawMax - rawMin) * 0.14));
  const lo = Math.max(0, rawMin - pad);
  return { minBpm: lo, maxBpm: Math.max(lo + 10, rawMax + pad) };
}

function computeAccuracyFloor(accuracies: readonly number[]): number {
  const rawMin = Math.min(...accuracies);
  const stepped = Math.floor(rawMin / 10) * 10;
  return Math.max(0, Math.min(40, stepped));
}

/** Builds a chronological beat-hit success + BPM series with safe, non-inverted axis domains. */
export function buildBeatSuccessBpmSeries(
  entries: readonly PracticeActivityEntry[],
): BeatSuccessBpmSeries {
  const chron = [...entries].sort((a, b) => Date.parse(a.endedAtIso) - Date.parse(b.endedAtIso));
  const points: BeatSuccessBpmPoint[] = [];

  for (const entry of chron) {
    if (!isBeatTimingEntry(entry)) continue;
    const accuracy = finiteOrUndefined(entry.metrics.accuracyPct);
    const baseBpm = finiteOrUndefined(entry.metrics.bpm);
    const peakBpm = finiteOrUndefined(entry.metrics.peakBpm);
    const bpm = peakBpm ?? baseBpm;
    if (accuracy === undefined || bpm === undefined) continue;

    const prevBpm = points.length > 0 ? points[points.length - 1]!.bpm : null;
    const clampedAccuracy = Math.max(0, Math.min(100, Math.round(accuracy * 10) / 10));
    const roundedBpm = Math.round(bpm);
    const startBpm =
      baseBpm !== undefined && Math.round(baseBpm) < roundedBpm ? Math.round(baseBpm) : undefined;

    points.push({
      id: entry.id,
      iso: entry.endedAtIso,
      accuracyPct: clampedAccuracy,
      bpm: roundedBpm,
      startBpm,
      bpmDelta: prevBpm !== null ? roundedBpm - prevBpm : null,
      tightHitPct: finiteOrUndefined(entry.metrics.tightHitPct),
      hits: finiteOrUndefined(entry.metrics.hits),
      attempts: finiteOrUndefined(entry.metrics.attempts),
    });
  }

  if (points.length === 0) {
    return {
      points: [],
      minBpm: 60,
      maxBpm: 160,
      minAccuracyPct: 40,
      maxAccuracyPct: 100,
      netBpmChange: null,
      latestAccuracyPct: null,
    };
  }

  const { minBpm, maxBpm } = computeBpmDomain(points.map((p) => p.bpm));
  const minAccuracyPct = computeAccuracyFloor(points.map((p) => p.accuracyPct));
  const first = points[0]!;
  const latest = points[points.length - 1]!;

  return {
    points,
    minBpm,
    maxBpm,
    minAccuracyPct,
    maxAccuracyPct: 100,
    netBpmChange: points.length >= 2 ? latest.bpm - first.bpm : null,
    latestAccuracyPct: latest.accuracyPct,
  };
}

/** Formats the live readout text for a single run in the Beat Success & BPM chart. */
export function formatBeatSuccessPointSummary(
  pt: BeatSuccessBpmPoint,
  dateLabel: string,
  onGridLabel: string,
  tightShortLabel: string,
): string {
  const bpmRange = pt.startBpm !== undefined ? `${pt.startBpm}→${pt.bpm} BPM` : `${pt.bpm} BPM`;
  const deltaText =
    pt.bpmDelta !== null && pt.bpmDelta !== 0
      ? ` (${pt.bpmDelta > 0 ? '+' : ''}${pt.bpmDelta})`
      : '';
  const hitsText =
    pt.hits !== undefined && pt.attempts !== undefined && pt.attempts > 0
      ? ` (${Math.round(pt.hits)}/${Math.round(pt.attempts)})`
      : '';
  const tightText =
    pt.tightHitPct !== undefined ? ` · ${Math.round(pt.tightHitPct)}% ${tightShortLabel}` : '';
  return `${dateLabel} · ${Math.round(pt.accuracyPct)}% ${onGridLabel}${hitsText} · ${bpmRange}${deltaText}${tightText}`;
}
