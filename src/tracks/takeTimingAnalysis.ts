/**
 * Pure Recorded Take Timing & Muting Analyzer.
 * Overlays a captured DI waveform envelope onto a song's beat grid and optional tab rest/stop
 * windows, applying an interactive user-adjustable delay offset in wall-clock milliseconds.
 */

import type { TabBar } from '../domain/tabModel';
import type { EffectiveBeat } from './beatMapMath';
import type { CapturedDiEnvelope, DiEnvelopeBin } from './diEnvelopeRecorder';

export const MIN_TAKE_DELAY_OFFSET_MS = -250;
export const MAX_TAKE_DELAY_OFFSET_MS = 250;

export type TakeBarIssueKind = 'rushing' | 'dragging' | 'weak-attack' | 'mute-bleed';

export interface RestStopWindow {
  readonly startSec: number;
  readonly endSec: number;
  readonly barNumber: number;
}

export interface DetectedTakeOnset {
  readonly songTimeSec: number;
  readonly peak: number;
  readonly nearestGridSec: number;
  /** Signed wall-clock timing error in ms (negative = early/rushing, positive = late/dragging). */
  readonly deltaMs: number;
  readonly status: 'locked' | 'early' | 'late';
  readonly isWeakAttack: boolean;
}

export interface TakeBarDiagnostic {
  readonly barNumber: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly onsetCount: number;
  readonly avgOffsetMs: number | null;
  readonly absOffsetMs: number | null;
  readonly weakAttackCount: number;
  readonly muteBleedRatio: number;
  readonly issues: readonly TakeBarIssueKind[];
  readonly severity: number;
}

export interface TakeCoachingHint {
  readonly id: string;
  readonly startBar: number;
  readonly endBar: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly primaryIssue: TakeBarIssueKind;
  readonly avgOffsetMs: number | null;
  readonly muteBleedPct: number;
  readonly weakStrokeCount: number;
  readonly severity: number;
}

export interface TakeTimingAnalysisResult {
  readonly delayOffsetMs: number;
  readonly songStartSec: number;
  readonly songEndSec: number;
  readonly onsets: readonly DetectedTakeOnset[];
  readonly bars: readonly TakeBarDiagnostic[];
  readonly restWindows: readonly RestStopWindow[];
  readonly hints: readonly TakeCoachingHint[];
  readonly overallAvgOffsetMs: number | null;
  readonly lockedPct: number;
  readonly flaggedBarCount: number;
  readonly medianAttackPeak: number;
}

const DRIFT_FLAG_MS = 18;
const WEAK_ATTACK_RATIO = 0.45;
const MUTE_BLEED_RMS_RATIO = 0.24;
const ONSET_MIN_GAP_WALL_SEC = 0.055;

export function clampTakeDelayOffsetMs(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  return Math.round(Math.max(MIN_TAKE_DELAY_OFFSET_MS, Math.min(MAX_TAKE_DELAY_OFFSET_MS, ms)));
}

/** Builds bar spans (`startSec`, `endSec`, 1-based `barNumber`) from effective beats. */
export function buildBarSpans(
  effectiveBeats: readonly EffectiveBeat[],
): Array<{ readonly barNumber: number; readonly startSec: number; readonly endSec: number }> {
  if (effectiveBeats.length < 2) return [];
  const downbeats = effectiveBeats.filter((b) => b.isDownbeat);
  const anchors = downbeats.length >= 2 ? downbeats : effectiveBeats.filter((_, i) => i % 4 === 0);
  if (anchors.length < 2) return [];

  const spans: Array<{ barNumber: number; startSec: number; endSec: number }> = [];
  for (let i = 0; i < anchors.length; i += 1) {
    const startSec = anchors[i]!.time;
    const next = anchors[i + 1];
    const prev = anchors[i - 1];
    const endSec = next ? next.time : startSec + (prev ? startSec - prev.time : 2.0);
    if (endSec > startSec + 0.05) {
      spans.push({ barNumber: i + 1, startSec, endSec });
    }
  }
  return spans;
}

/** Extracts silent rest-stop windows from synced tab bars mapped onto song bar spans. */
export function extractTabRestWindows(
  bars: readonly TabBar[] | null | undefined,
  barSpans: ReadonlyArray<{ readonly barNumber: number; readonly startSec: number; readonly endSec: number }>,
): RestStopWindow[] {
  if (!bars || bars.length === 0 || barSpans.length === 0) return [];
  const windows: RestStopWindow[] = [];
  const count = Math.min(bars.length, barSpans.length);

  for (let b = 0; b < count; b += 1) {
    const tabBar = bars[b]!;
    const span = barSpans[b]!;
    const cols = tabBar.columns;
    if (!cols || cols.length === 0) continue;

    const totalSteps = Math.max(1, tabBar.stepsPerBar || cols.length);
    const barDur = span.endSec - span.startSec;
    const stepDur = barDur / totalSteps;
    for (const col of cols) {
      const isRest = !col.notes || col.notes.length === 0;
      const colSteps = Math.max(1, isRest ? (col.restDurationSteps ?? 1) : 1);
      const startSec = span.startSec + col.stepInBar * stepDur;
      const endSec = span.startSec + Math.min(totalSteps, col.stepInBar + colSteps) * stepDur;
      if (isRest && endSec - startSec >= 0.14) {
        const prev = windows[windows.length - 1];
        if (prev && prev.barNumber === span.barNumber && Math.abs(prev.endSec - startSec) < 0.02) {
          windows[windows.length - 1] = { ...prev, endSec };
        } else {
          windows.push({ startSec, endSec, barNumber: span.barNumber });
        }
      }
    }
  }
  return windows;
}

/** Shifts a DI bin's song timestamp by `-delayOffsetMs` in wall-clock time. */
export function shiftBinSongTime(bin: DiEnvelopeBin, delayOffsetMs: number): number {
  return bin.songTimeSec - (delayOffsetMs / 1000) * bin.playbackRate;
}

function buildGridSubdivisions(effectiveBeats: readonly EffectiveBeat[]): number[] {
  if (effectiveBeats.length < 2) return [];
  const points: number[] = [];
  for (let i = 0; i < effectiveBeats.length - 1; i += 1) {
    const t0 = effectiveBeats[i]!.time;
    const t1 = effectiveBeats[i + 1]!.time;
    const step = (t1 - t0) / 4;
    if (step <= 0.01) continue;
    for (let s = 0; s < 4; s += 1) {
      points.push(t0 + s * step);
    }
  }
  points.push(effectiveBeats[effectiveBeats.length - 1]!.time);
  return points;
}

function findNearestGridTime(sortedGrid: readonly number[], t: number): number {
  let lo = 0;
  let hi = sortedGrid.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedGrid[mid]! < t) lo = mid + 1;
    else hi = mid;
  }
  const cand = sortedGrid[lo]!;
  if (lo > 0) {
    const prev = sortedGrid[lo - 1]!;
    if (Math.abs(t - prev) < Math.abs(cand - t)) return prev;
  }
  return cand;
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function detectRawOnsets(
  bins: readonly DiEnvelopeBin[],
): Array<{ readonly bin: DiEnvelopeBin; readonly peak: number }> {
  if (bins.length < 5) return [];
  const activePeaks = bins.map((b) => b.peak).filter((p) => p > 0.015);
  if (activePeaks.length === 0) return [];
  const medPeak = medianOf(activePeaks);
  const minPeak = Math.max(0.025, medPeak * 0.24);

  const out: Array<{ bin: DiEnvelopeBin; peak: number }> = [];
  let lastWall = -1;

  for (let i = 1; i < bins.length - 1; i += 1) {
    const prev = bins[i - 1]!;
    const cur = bins[i]!;
    const next = bins[i + 1]!;
    if (cur.peak < minPeak) continue;
    if (cur.peak <= prev.peak || cur.peak < next.peak) continue;
    const baseline = Math.min(prev.peak, bins[Math.max(0, i - 2)]!.peak);
    const flux = cur.peak - baseline;
    if (flux < minPeak * 0.32) continue;
    if (lastWall >= 0 && cur.wallTimeSec - lastWall < ONSET_MIN_GAP_WALL_SEC) continue;
    lastWall = cur.wallTimeSec;
    out.push({ bin: cur, peak: cur.peak });
  }
  return out;
}

/** Searches `-200..+200 ms` in 2 ms steps to find the delay offset minimizing median onset error. */
export function findOptimalDelayOffsetMs(
  envelope: CapturedDiEnvelope,
  effectiveBeats: readonly EffectiveBeat[],
): number {
  const grid = buildGridSubdivisions(effectiveBeats);
  const rawOnsets = detectRawOnsets(envelope.bins);
  if (grid.length < 4 || rawOnsets.length < 4) return 0;

  let bestOffset = 0;
  let bestScore = Infinity;

  for (let candidate = -200; candidate <= 200; candidate += 2) {
    let absSum = 0;
    for (const o of rawOnsets) {
      const shifted = shiftBinSongTime(o.bin, candidate);
      const nearest = findNearestGridTime(grid, shifted);
      const deltaMs = ((shifted - nearest) / o.bin.playbackRate) * 1000;
      absSum += Math.min(80, Math.abs(deltaMs));
    }
    const avgAbs = absSum / rawOnsets.length;
    if (avgAbs < bestScore) {
      bestScore = avgAbs;
      bestOffset = candidate;
    }
  }
  return clampTakeDelayOffsetMs(bestOffset);
}

/** Evaluates a captured DI envelope against the beat grid & rest stops at a given delay offset. */
export function analyzeRecordedTake(
  envelope: CapturedDiEnvelope,
  effectiveBeats: readonly EffectiveBeat[],
  options: {
    readonly delayOffsetMs?: number;
    readonly tabBars?: readonly TabBar[] | null;
  } = {},
): TakeTimingAnalysisResult {
  const delayOffsetMs = clampTakeDelayOffsetMs(options.delayOffsetMs ?? 0);
  const grid = buildGridSubdivisions(effectiveBeats);
  const barSpans = buildBarSpans(effectiveBeats);
  const tabRestWindows = extractTabRestWindows(options.tabBars, barSpans);

  const rawOnsets = detectRawOnsets(envelope.bins);
  const medianAttackPeak = rawOnsets.length > 0 ? medianOf(rawOnsets.map((o) => o.peak)) : 0;
  const weakPeakCutoff = medianAttackPeak * WEAK_ATTACK_RATIO;

  const onsets: DetectedTakeOnset[] = rawOnsets.map((o) => {
    const shiftedSec = shiftBinSongTime(o.bin, delayOffsetMs);
    const nearestGridSec = grid.length > 0 ? findNearestGridTime(grid, shiftedSec) : shiftedSec;
    const deltaMs = Math.round(((shiftedSec - nearestGridSec) / o.bin.playbackRate) * 1000);
    const status: DetectedTakeOnset['status'] =
      Math.abs(deltaMs) <= DRIFT_FLAG_MS ? 'locked' : deltaMs < 0 ? 'early' : 'late';
    return {
      songTimeSec: shiftedSec,
      peak: o.peak,
      nearestGridSec,
      deltaMs,
      status,
      isWeakAttack: medianAttackPeak > 0 && o.peak < weakPeakCutoff,
    };
  });

  const bleedFloor = Math.max(0.025, medianAttackPeak * MUTE_BLEED_RMS_RATIO);
  const activeBarSpans = barSpans.filter(
    (s) => s.endSec >= envelope.songStartSec - 0.5 && s.startSec <= envelope.songEndSec + 0.5,
  );

  const barDiagnostics: TakeBarDiagnostic[] = activeBarSpans.map((span) => {
    const barOnsets = onsets.filter(
      (o) => o.songTimeSec >= span.startSec && o.songTimeSec < span.endSec,
    );
    const avgOffsetMs =
      barOnsets.length > 0
        ? Math.round((barOnsets.reduce((sum, o) => sum + o.deltaMs, 0) / barOnsets.length) * 10) / 10
        : null;
    const absOffsetMs =
      barOnsets.length > 0
        ? Math.round((barOnsets.reduce((sum, o) => sum + Math.abs(o.deltaMs), 0) / barOnsets.length) * 10) / 10
        : null;
    const weakAttackCount = barOnsets.filter((o) => o.isWeakAttack).length;

    const barRests = tabRestWindows.filter((r) => r.barNumber === span.barNumber);
    let restBinCount = 0;
    let bleedBinCount = 0;

    if (barRests.length > 0) {
      for (const bin of envelope.bins) {
        const t = shiftBinSongTime(bin, delayOffsetMs);
        if (t < span.startSec || t >= span.endSec) continue;
        const inRest = barRests.some((r) => t >= r.startSec + 0.035 && t <= r.endSec - 0.025);
        if (!inRest) continue;
        restBinCount += 1;
        if (bin.rms > bleedFloor) bleedBinCount += 1;
      }
    } else {
      // Fallback: when backing-track stem RMS drops near silence (< 0.012), DI should also quiet down.
      for (const bin of envelope.bins) {
        const t = shiftBinSongTime(bin, delayOffsetMs);
        if (t < span.startSec || t >= span.endSec) continue;
        if (bin.backingRms > 0 && bin.backingRms < 0.012) {
          restBinCount += 1;
          if (bin.rms > bleedFloor) bleedBinCount += 1;
        }
      }
    }

    const muteBleedRatio = restBinCount >= 4 ? bleedBinCount / restBinCount : 0;
    const issues: TakeBarIssueKind[] = [];
    if (avgOffsetMs !== null && avgOffsetMs <= -DRIFT_FLAG_MS) issues.push('rushing');
    if (avgOffsetMs !== null && avgOffsetMs >= DRIFT_FLAG_MS) issues.push('dragging');
    if (weakAttackCount >= 2 && barOnsets.length >= 3 && weakAttackCount / barOnsets.length >= 0.35) {
      issues.push('weak-attack');
    }
    if (muteBleedRatio >= 0.35) issues.push('mute-bleed');

    const severity =
      (avgOffsetMs !== null ? Math.max(0, Math.abs(avgOffsetMs) - DRIFT_FLAG_MS) * 1.4 : 0) +
      weakAttackCount * 4 +
      Math.round(muteBleedRatio * 40);

    return {
      barNumber: span.barNumber,
      startSec: span.startSec,
      endSec: span.endSec,
      onsetCount: barOnsets.length,
      avgOffsetMs,
      absOffsetMs,
      weakAttackCount,
      muteBleedRatio,
      issues,
      severity,
    };
  });

  const hints = groupFlaggedBarsIntoHints(barDiagnostics);
  const overallAvgOffsetMs =
    onsets.length > 0
      ? Math.round((onsets.reduce((s, o) => s + o.deltaMs, 0) / onsets.length) * 10) / 10
      : null;
  const lockedCount = onsets.filter((o) => o.status === 'locked').length;
  const lockedPct = onsets.length > 0 ? Math.round((lockedCount / onsets.length) * 100) : 0;

  return {
    delayOffsetMs,
    songStartSec: envelope.songStartSec,
    songEndSec: envelope.songEndSec,
    onsets,
    bars: barDiagnostics,
    restWindows: tabRestWindows,
    hints,
    overallAvgOffsetMs,
    lockedPct,
    flaggedBarCount: barDiagnostics.filter((b) => b.issues.length > 0).length,
    medianAttackPeak,
  };
}

function groupFlaggedBarsIntoHints(bars: readonly TakeBarDiagnostic[]): TakeCoachingHint[] {
  const flagged = bars.filter((b) => b.issues.length > 0);
  if (flagged.length === 0) return [];

  const groups: TakeBarDiagnostic[][] = [];
  for (const bar of flagged) {
    const lastGroup = groups[groups.length - 1];
    const prev = lastGroup?.[lastGroup.length - 1];
    const samePrimaryIssue = prev !== undefined && prev.issues[0] === bar.issues[0];
    if (lastGroup && prev && samePrimaryIssue && bar.barNumber - prev.barNumber <= 1 && lastGroup.length < 4) {
      lastGroup.push(bar);
    } else {
      groups.push([bar]);
    }
  }

  return groups
    .map((group): TakeCoachingHint => {
      const first = group[0]!;
      const last = group[group.length - 1]!;
      const issueCounts = new Map<TakeBarIssueKind, number>();
      let offSum = 0;
      let offCount = 0;
      let maxBleed = 0;
      let weakSum = 0;
      let sevSum = 0;

      for (const b of group) {
        sevSum += b.severity;
        weakSum += b.weakAttackCount;
        if (b.muteBleedRatio > maxBleed) maxBleed = b.muteBleedRatio;
        if (b.avgOffsetMs !== null) {
          offSum += b.avgOffsetMs;
          offCount += 1;
        }
        for (const issue of b.issues) {
          issueCounts.set(issue, (issueCounts.get(issue) ?? 0) + 1);
        }
      }

      const primaryIssue =
        [...issueCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'dragging';
      return {
        id: `hint-b${first.barNumber}-b${last.barNumber}`,
        startBar: first.barNumber,
        endBar: last.barNumber,
        startSec: first.startSec,
        endSec: last.endSec,
        primaryIssue,
        avgOffsetMs: offCount > 0 ? Math.round((offSum / offCount) * 10) / 10 : null,
        muteBleedPct: Math.round(maxBleed * 100),
        weakStrokeCount: weakSum,
        severity: Math.round(sevSum),
      };
    })
    .sort((a, b) => b.severity - a.severity || a.startBar - b.startBar)
    .slice(0, 5);
}
