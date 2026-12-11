import type { EffectiveBeat } from './beatMapMath';
import {
  normalizeTrackLoopRange,
  translateTrackLoopRange,
  type TrackLoopRange,
} from './trackLoopMath';

const MIN_MOBILE_LOOP_SPAN_SEC = 0.5;
const DEFAULT_MOBILE_LOOP_BARS = 4;
const FALLBACK_LOOP_MAX_SEC = 12;
const FALLBACK_LOOP_MIN_SEC = 4;

/** Creates a sensible initial A-B loop starting near `currentTime` (4 bars if beat-mapped). */
export function createDefaultMobileLoop(
  currentTime: number,
  duration: number,
  beats: readonly EffectiveBeat[] = [],
): TrackLoopRange | null {
  if (!Number.isFinite(duration) || duration <= MIN_MOBILE_LOOP_SPAN_SEC) return null;

  const downbeats = beats.filter((b) => b.isDownbeat).map((b) => b.time);
  if (downbeats.length >= 2) {
    const startIdx = findClosestDownbeatIndex(downbeats, currentTime);
    const start = downbeats[startIdx] ?? 0;
    const endIdx = Math.min(downbeats.length - 1, startIdx + DEFAULT_MOBILE_LOOP_BARS);
    const end = endIdx > startIdx ? (downbeats[endIdx] ?? duration) : duration;
    return normalizeTrackLoopRange(start, end, duration);
  }

  const defaultSpan = Math.min(
    duration,
    Math.max(FALLBACK_LOOP_MIN_SEC, Math.min(FALLBACK_LOOP_MAX_SEC, duration * 0.25)),
  );
  const start = Math.max(0, Math.min(currentTime, Math.max(0, duration - defaultSpan)));
  const end = Math.min(duration, start + defaultSpan);
  return normalizeTrackLoopRange(start, end, duration);
}

/** Nudges either the A (`start`) or B (`end`) loop edge by `deltaSec`, enforcing a safe span. */
export function nudgeMobileLoopBoundary(
  range: TrackLoopRange,
  edge: 'start' | 'end',
  deltaSec: number,
  duration: number,
): TrackLoopRange {
  const safeDuration = Math.max(MIN_MOBILE_LOOP_SPAN_SEC, duration);
  if (edge === 'start') {
    const maxStart = Math.max(0, range.endTime - MIN_MOBILE_LOOP_SPAN_SEC);
    const nextStart = clamp(range.startTime + deltaSec, 0, maxStart);
    return { startTime: nextStart, endTime: range.endTime };
  }
  const minEnd = Math.min(safeDuration, range.startTime + MIN_MOBILE_LOOP_SPAN_SEC);
  const nextEnd = clamp(range.endTime + deltaSec, minEnd, safeDuration);
  return { startTime: range.startTime, endTime: nextEnd };
}

/** Shifts the entire loop window backward (-1) or forward (+1) by one full loop length. */
export function shiftMobileLoopWindow(
  range: TrackLoopRange,
  direction: -1 | 1,
  duration: number,
): TrackLoopRange {
  const span = Math.max(MIN_MOBILE_LOOP_SPAN_SEC, range.endTime - range.startTime);
  return translateTrackLoopRange(range, direction * span, duration) ?? range;
}

/** Halves (`0.5`) or doubles (`2`) the loop length while keeping `startTime` anchored. */
export function scaleMobileLoopWindow(
  range: TrackLoopRange,
  factor: 0.5 | 2,
  duration: number,
): TrackLoopRange {
  const safeDuration = Math.max(MIN_MOBILE_LOOP_SPAN_SEC, duration);
  const span = Math.max(MIN_MOBILE_LOOP_SPAN_SEC, range.endTime - range.startTime);
  const nextSpan = clamp(span * factor, MIN_MOBILE_LOOP_SPAN_SEC, safeDuration);
  let start = range.startTime;
  let end = start + nextSpan;
  if (end > safeDuration) {
    end = safeDuration;
    start = Math.max(0, end - nextSpan);
  }
  return { startTime: start, endTime: end };
}

/** Formats seconds with tenth-of-a-second precision for fine loop adjustment (`0:12.5`). */
export function formatLoopFineTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const wholeSecs = Math.floor(rem);
  const tenths = Math.floor((rem - wholeSecs) * 10 + 0.001) % 10;
  return `${mins}:${String(wholeSecs).padStart(2, '0')}.${tenths}`;
}

function findClosestDownbeatIndex(downbeats: readonly number[], target: number): number {
  let bestIdx = 0;
  let bestDist = Math.abs((downbeats[0] ?? 0) - target);
  for (let i = 1; i < downbeats.length; i++) {
    const dist = Math.abs((downbeats[i] ?? 0) - target);
    if (dist < bestDist) {
      bestIdx = i;
      bestDist = dist;
    }
  }
  return bestIdx;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
