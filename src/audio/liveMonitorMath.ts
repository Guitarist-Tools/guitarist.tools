/** Input trim range for live play-through, in dB. */
export const MONITOR_TRIM_MIN_DB = -12;
export const MONITOR_TRIM_MAX_DB = 12;

export type MonitorLatencyTier = 'tight' | 'playable' | 'noticeable';

/** Guitarists feel delay past ~10 ms; past ~20 ms it gets in the way of playing. */
export function classifyMonitorLatency(latencyMs: number): MonitorLatencyTier {
  if (latencyMs <= 10) return 'tight';
  if (latencyMs <= 20) return 'playable';
  return 'noticeable';
}

export function clampTrimDb(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.min(MONITOR_TRIM_MAX_DB, Math.max(MONITOR_TRIM_MIN_DB, db));
}
