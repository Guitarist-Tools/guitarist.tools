import { MIN_TRACK_LOOP_SEC } from './trackLoopMath';
import type { GridPulse } from './types';

export interface BeatLoop {
  start: number;
  end: number;
}

/** Only physical beats can anchor a snapped loop. Song end closes the final beat. */
export function loopTargets(pulses: readonly GridPulse[], duration: number): number[] {
  const times = pulses.filter(p => p.time < duration).map(p => p.time);
  times.push(duration);
  return times;
}

function nearest(times: readonly number[], pointer: number, valid: (time: number) => boolean) {
  let best: number | undefined;
  for (const time of times) {
    if (valid(time) && (best == null || Math.abs(time - pointer) < Math.abs(best - pointer))) {
      best = time;
    }
  }
  return best;
}

/** Keep the dragged edge on a beat even for tiny selections or tightly spaced pulses. */
export function snapBeatLoop(times: readonly number[], from: number, to: number): BeatLoop | null {
  const first = times[0];
  const last = times.at(-1);
  if (first == null || last == null || last <= MIN_TRACK_LOOP_SEC) return null;
  const forward = to >= from;
  const anchor = nearest(times, from, t => (forward ? last - t : t - first) >= MIN_TRACK_LOOP_SEC);
  if (anchor == null) return null;
  const edge = nearest(times, to, t => (forward ? t - anchor : anchor - t) >= MIN_TRACK_LOOP_SEC);
  if (edge == null) return null;
  return forward ? { start: anchor, end: edge } : { start: edge, end: anchor };
}

/** Snap only the moving handle. The fixed end may be a hand-entered time between beats. */
export function snapLoopEdge(
  times: readonly number[], range: BeatLoop, edge: keyof BeatLoop, time: number,
): BeatLoop | null {
  const target = nearest(times, time, t =>
    (edge === 'start' ? range.end - t : t - range.start) >= MIN_TRACK_LOOP_SEC);
  return target == null ? null : { ...range, [edge]: target };
}

/** Preserve the opposite edge and any sub-millisecond precision behind a displayed beat time. */
export function setLoopEdge(
  times: readonly number[], range: BeatLoop, edge: keyof BeatLoop, time: number,
): BeatLoop | null {
  const duration = times.at(-1);
  if (!Number.isFinite(time) || duration == null || duration <= MIN_TRACK_LOOP_SEC) return null;
  const snapped = nearest(times, time, t => Math.round(t * 1000) === Math.round(time * 1000));
  const next = { ...range, [edge]: snapped ?? time };
  return next.start >= 0 && next.end <= duration && next.end - next.start >= MIN_TRACK_LOOP_SEC ? next : null;
}

export function stepLoopEdge(
  times: readonly number[], range: BeatLoop, edge: keyof BeatLoop, direction: -1 | 1,
): BeatLoop | null {
  const time = range[edge];
  const adjacent = nearest(times, time, t => direction === 1 ? t > time : t < time);
  return adjacent == null ? null : setLoopEdge(times, range, edge, adjacent);
}
