import { useMemo, useState } from 'react';
import type { EffectiveBeat } from './beatMapMath';
import {
  createDefaultMobileLoop,
  nudgeMobileLoopBoundary,
  scaleMobileLoopWindow,
  shiftMobileLoopWindow,
} from './mobileLoopHelpers';
import {
  formatLoopBarRange,
  normalizeTrackLoopRange,
  type TrackLoopRange,
} from './trackLoopMath';

interface UseMobileLoopControllerParams {
  readonly getDuration: () => number;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly getCurrentTime: () => number;
  readonly onSeek: (timeSec: number) => void;
}

const QUICK_LOOP_FALLBACK_SEC = 12;

/** Manages mobile A-B loop state, boundary nudging, phrase shifting, and bar labeling. */
export function useMobileLoopController({
  getDuration,
  effectiveBeats,
  getCurrentTime,
  onSeek,
}: UseMobileLoopControllerParams) {
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [loopRange, setLoopRange] = useState<TrackLoopRange | null>(null);

  const activeLoopRange = loopEnabled ? loopRange : null;

  const ensureLoopCreated = (): TrackLoopRange | null => {
    if (loopRange) return loopRange;
    const next = createDefaultMobileLoop(getCurrentTime(), getDuration(), effectiveBeats);
    if (next) {
      setLoopRange(next);
      setLoopEnabled(true);
    }
    return next;
  };

  const setLoopA = () => {
    const duration = getDuration();
    const now = getCurrentTime();
    const end =
      loopRange && loopRange.endTime > now + 0.5
        ? loopRange.endTime
        : Math.min(duration, now + QUICK_LOOP_FALLBACK_SEC);
    const next = normalizeTrackLoopRange(now, end, duration);
    if (next) {
      setLoopRange(next);
      setLoopEnabled(true);
    }
  };

  const setLoopB = () => {
    const duration = getDuration();
    const now = getCurrentTime();
    const start =
      loopRange && loopRange.startTime < now - 0.5
        ? loopRange.startTime
        : Math.max(0, now - QUICK_LOOP_FALLBACK_SEC);
    const next = normalizeTrackLoopRange(start, now, duration);
    if (next) {
      setLoopRange(next);
      setLoopEnabled(true);
    }
  };

  const toggleLoop = () => {
    if (loopRange) {
      setLoopEnabled((prev) => !prev);
      return;
    }
    ensureLoopCreated();
  };

  const updateRange = (next: TrackLoopRange) => {
    setLoopRange(next);
    setLoopEnabled(true);
  };

  const nudgeEdge = (edge: 'start' | 'end', deltaSec: number) => {
    if (!loopRange) return;
    updateRange(nudgeMobileLoopBoundary(loopRange, edge, deltaSec, getDuration()));
  };

  const shiftWindow = (direction: -1 | 1) => {
    if (!loopRange) return;
    const next = shiftMobileLoopWindow(loopRange, direction, getDuration());
    updateRange(next);
    onSeek(next.startTime);
  };

  const scaleWindow = (factor: 0.5 | 2) => {
    if (!loopRange) return;
    updateRange(scaleMobileLoopWindow(loopRange, factor, getDuration()));
  };

  const clearLoop = () => {
    setLoopRange(null);
    setLoopEnabled(false);
  };

  const barLabel = useMemo(
    () => (loopRange ? formatLoopBarRange(loopRange, effectiveBeats) : null),
    [loopRange, effectiveBeats],
  );

  return {
    loopEnabled,
    loopRange,
    activeLoopRange,
    barLabel,
    setLoopEnabled,
    ensureLoopCreated,
    setLoopA,
    setLoopB,
    toggleLoop,
    updateRange,
    nudgeEdge,
    shiftWindow,
    scaleWindow,
    clearLoop,
  };
}
