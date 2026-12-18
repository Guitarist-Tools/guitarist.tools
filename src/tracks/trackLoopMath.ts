import type { EffectiveBeat } from './beatMapMath';
import { findNearestDownbeatTime } from './beatMapMath';

export interface TrackLoopRange {
  readonly startTime: number;
  readonly endTime: number;
}

export interface TrackSeekDecision {
  readonly startTime: number;
  readonly nextLoopEnabled: boolean;
  readonly nextLoopRange: TrackLoopRange | null;
}

export interface ElapsedSongSlice {
  readonly songStart: number;
  readonly songEnd: number;
  readonly audioElapsedStart: number;
}

export const MIN_TRACK_LOOP_SEC = 0.25;
const LOOP_EDGE_EPSILON_SEC = 1e-9;

/** Orders and clamps a loop selection to [0, duration], optionally snapping to bar downbeats. */
export function normalizeTrackLoopRange(
  rawA: number,
  rawB: number,
  duration: number,
  snapBeats?: readonly EffectiveBeat[],
): TrackLoopRange | null {
  if (!Number.isFinite(duration) || duration <= MIN_TRACK_LOOP_SEC) return null;

  const clampedA = clamp(rawA, 0, duration);
  const clampedB = clamp(rawB, 0, duration);
  let start = Math.min(clampedA, clampedB);
  let end = Math.max(clampedA, clampedB);

  if (snapBeats && snapBeats.length > 0) {
    const snappedStart = findNearestDownbeatTime(snapBeats, start);
    const snappedEnd = findNextOrNearestDownbeat(snapBeats, end, snappedStart, duration);
    start = clamp(snappedStart, 0, duration);
    end = clamp(snappedEnd, 0, duration);
  }

  if (end - start < MIN_TRACK_LOOP_SEC) {
    end = Math.min(duration, start + MIN_TRACK_LOOP_SEC);
    start = Math.max(0, end - MIN_TRACK_LOOP_SEC);
  }
  if (end - start < MIN_TRACK_LOOP_SEC) return null;

  return { startTime: start, endTime: end };
}

/**
 * Resizes a single loop boundary while keeping the opposite anchor pinned (never re-snapping the
 * untouched boundary even when bar snapping is enabled). Supports dragging past the anchor to invert.
 */
export function resizeTrackLoopBoundary(
  anchorTime: number,
  hoveredTime: number,
  duration: number,
  snapBeats?: readonly EffectiveBeat[],
): TrackLoopRange | null {
  if (!Number.isFinite(duration) || duration <= MIN_TRACK_LOOP_SEC) return null;

  const pinnedAnchor = clamp(anchorTime, 0, duration);
  let moving = clamp(hoveredTime, 0, duration);

  if (snapBeats && snapBeats.length > 0) {
    moving = clamp(findNearestDownbeatTime(snapBeats, moving), 0, duration);
  }

  let start = Math.min(pinnedAnchor, moving);
  let end = Math.max(pinnedAnchor, moving);

  if (end - start < MIN_TRACK_LOOP_SEC) {
    if (hoveredTime >= pinnedAnchor) {
      end = Math.min(duration, pinnedAnchor + MIN_TRACK_LOOP_SEC);
      start = Math.max(0, Math.min(pinnedAnchor, end - MIN_TRACK_LOOP_SEC));
    } else {
      start = Math.max(0, pinnedAnchor - MIN_TRACK_LOOP_SEC);
      end = Math.min(duration, Math.max(pinnedAnchor, start + MIN_TRACK_LOOP_SEC));
    }
  }
  if (end - start < MIN_TRACK_LOOP_SEC) return null;

  return { startTime: start, endTime: end };
}

/**
 * Slides an existing loop window by `deltaSec` while preserving its exact duration span
 * and clamping cleanly to `[0, duration]`.
 */
export function translateTrackLoopRange(
  initialRange: TrackLoopRange,
  deltaSec: number,
  duration: number,
  snapBeats?: readonly EffectiveBeat[],
): TrackLoopRange | null {
  if (!Number.isFinite(duration) || duration <= MIN_TRACK_LOOP_SEC) return null;
  const span = Math.max(MIN_TRACK_LOOP_SEC, Math.min(duration, initialRange.endTime - initialRange.startTime));
  const maxStart = Math.max(0, duration - span);
  let nextStart = clamp(initialRange.startTime + deltaSec, 0, maxStart);

  if (snapBeats && snapBeats.length > 0) {
    nextStart = clamp(findNearestDownbeatTime(snapBeats, nextStart), 0, maxStart);
  }

  return {
    startTime: nextStart,
    endTime: clamp(nextStart + span, nextStart + MIN_TRACK_LOOP_SEC, duration),
  };
}

/** Resolves where Play starts: from 0:00 or past loop end jumps to loop start; explicit lead-in/inside loop is kept. */
export function resolveTrackPlayStart(
  currentTime: number,
  loopEnabled: boolean,
  loopRange: TrackLoopRange | null,
): number {
  if (!loopEnabled || !loopRange) return Math.max(0, currentTime);
  if (currentTime <= 0.01 && loopRange.startTime > 0.05) {
    return loopRange.startTime;
  }
  if (currentTime <= loopRange.endTime - 0.02) {
    return Math.max(0, currentTime);
  }
  return loopRange.startTime;
}

/**
 * Matches TabPlayer seek semantics:
 * - Seeking before or inside the active loop preserves the loop (allows lead-in before loop start).
 * - Seeking past the loop end disables and clears the loop so playback continues freely.
 */
export function resolveTrackSeekWithLoop(
  targetTime: number,
  loopEnabled: boolean,
  loopRange: TrackLoopRange | null,
): TrackSeekDecision {
  const clamped = Math.max(0, targetTime);
  if (!loopEnabled || !loopRange) {
    return { startTime: clamped, nextLoopEnabled: loopEnabled, nextLoopRange: loopRange };
  }
  if (clamped > loopRange.endTime) {
    return { startTime: clamped, nextLoopEnabled: false, nextLoopRange: null };
  }
  return { startTime: clamped, nextLoopEnabled: true, nextLoopRange: loopRange };
}

/** Maps monotonic elapsed audio time since playback start to looped song position and 1-based pass number. */
export function mapElapsedToSongPosition(
  startOffset: number,
  elapsedSec: number,
  loopRange: TrackLoopRange | null,
): { readonly songTime: number; readonly passNumber: number } {
  const safeElapsed = Math.max(0, elapsedSec);
  const rawPos = startOffset + safeElapsed;

  if (!loopRange || loopRange.endTime <= loopRange.startTime ||
      rawPos < loopRange.endTime - LOOP_EDGE_EPSILON_SEC) {
    return { songTime: rawPos, passNumber: 1 };
  }

  const loopLen = loopRange.endTime - loopRange.startTime;
  const pastStart = rawPos - loopRange.startTime;
  // Fractional beat periods can land a few ulps either side of the wrap.
  // Return A exactly so half-open click windows include it and exclude B.
  const completedLoops = Math.floor((pastStart + LOOP_EDGE_EPSILON_SEC) / loopLen);
  const remainder = pastStart - completedLoops * loopLen;
  const songTime = loopRange.startTime + (remainder < LOOP_EDGE_EPSILON_SEC ? 0 : remainder);
  return { songTime, passNumber: completedLoops + 1 };
}

/** Move the transport without changing either loop edge or the beat grid. */
export function nudgeSongPosition(
  position: number,
  delta: number,
  loop: TrackLoopRange | null,
  duration: number,
): number {
  const target = position + delta;
  if (loop && position >= loop.startTime && loop.endTime > loop.startTime) {
    const span = loop.endTime - loop.startTime;
    return target - Math.floor((target - loop.startTime) / span) * span;
  }
  return clamp(target, 0, duration);
}

/**
 * Splits a monotonic elapsed-time lookahead window [elapsedStart, elapsedEnd) into contiguous
 * song-time slices, cleanly handling one or more loop boundary wraps.
 */
export function splitElapsedWindowForLoop(
  startOffset: number,
  elapsedStart: number,
  elapsedEnd: number,
  loopRange: TrackLoopRange | null,
): ElapsedSongSlice[] {
  if (elapsedEnd <= elapsedStart) return [];
  if (!loopRange || loopRange.endTime <= loopRange.startTime) {
    return [
      {
        songStart: startOffset + elapsedStart,
        songEnd: startOffset + elapsedEnd,
        audioElapsedStart: elapsedStart,
      },
    ];
  }

  const slices: ElapsedSongSlice[] = [];
  let cursorElapsed = elapsedStart;
  let { songTime } = mapElapsedToSongPosition(startOffset, elapsedStart, loopRange);

  while (cursorElapsed < elapsedEnd - LOOP_EDGE_EPSILON_SEC) {
    const remainingElapsed = elapsedEnd - cursorElapsed;
    const distToEnd = loopRange.endTime - songTime;
    const wraps = remainingElapsed >= distToEnd - LOOP_EDGE_EPSILON_SEC;
    slices.push({
      songStart: songTime,
      songEnd: wraps ? loopRange.endTime : songTime + remainingElapsed,
      audioElapsedStart: cursorElapsed,
    });
    if (!wraps || cursorElapsed + distToEnd <= cursorElapsed) break;
    cursorElapsed += distToEnd;
    songTime = loopRange.startTime;
  }

  return slices;
}

/** Formats the 1-based inclusive bar range label (e.g., "Bars 9–16") when a beat map is available. */
export function formatLoopBarRange(
  loopRange: TrackLoopRange,
  effectiveBeats: readonly EffectiveBeat[],
  formatRange?: (from: number, to: number) => string,
): string | null {
  if (effectiveBeats.length === 0) return null;

  const startBeat = findClosestBeat(effectiveBeats, loopRange.startTime);
  const endBeat = findLastBeatBefore(effectiveBeats, loopRange.endTime - 0.02) ?? startBeat;
  if (!startBeat || !endBeat) return null;

  const startBar = startBeat.barIndex + 1;
  const endBar = Math.max(startBar, endBeat.barIndex + 1);
  if (formatRange) return formatRange(startBar, endBar);
  return startBar === endBar ? `Bar ${startBar}` : `Bars ${startBar}–${endBar}`;
}

function findNextOrNearestDownbeat(
  beats: readonly EffectiveBeat[],
  targetTime: number,
  snappedStart: number,
  duration: number,
): number {
  const downbeats = beats.filter((b) => b.isDownbeat).map((b) => b.time);
  if (downbeats.length === 0) return targetTime;

  const nearest = findNearestDownbeatTime(beats, targetTime);
  if (nearest > snappedStart + MIN_TRACK_LOOP_SEC) return nearest;

  const next = downbeats.find((t) => t > snappedStart + MIN_TRACK_LOOP_SEC);
  return next ?? duration;
}

function findClosestBeat(
  beats: readonly EffectiveBeat[],
  targetTime: number,
): EffectiveBeat | null {
  if (beats.length === 0) return null;
  let best = beats[0]!;
  let bestDist = Math.abs(best.time - targetTime);
  for (let i = 1; i < beats.length; i++) {
    const candidate = beats[i]!;
    const dist = Math.abs(candidate.time - targetTime);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    } else if (candidate.time > targetTime) {
      break;
    }
  }
  return best;
}

function findLastBeatBefore(
  beats: readonly EffectiveBeat[],
  cutoffTime: number,
): EffectiveBeat | null {
  let result: EffectiveBeat | null = null;
  for (let i = 0; i < beats.length; i++) {
    const beat = beats[i]!;
    if (beat.time <= cutoffTime) {
      result = beat;
    } else {
      break;
    }
  }
  return result;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
