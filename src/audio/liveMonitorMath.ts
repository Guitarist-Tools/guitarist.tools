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

/** Peak level the rigs are voiced for: the bundled DI clips peak around -14 to -12 dBFS. */
export const EXPECTED_INPUT_PEAK_DBFS = -12;
/** Below this the guitar isn't being played, so there's nothing to judge. */
const SILENT_DBFS = -45;
const CLIP_DBFS = -0.5;
/** How far above the target still counts as a good level. Quieter is never flagged: light
 * picking is expected to sit well below the target. */
const HOT_MARGIN_DB = 4;

export type InputLevelStatus = 'waiting' | 'ok' | 'hot' | 'clipping';

export interface InputLevelAssessment {
  status: InputLevelStatus;
  /** Raw interface peak (before trim), dBFS. */
  peakDb: number | null;
  /** What the rig receives: peak + trim, dBFS. */
  effectiveDb: number | null;
  /** How many dB to turn the interface gain (or trim) down to reach the target; 0 when not hot. */
  adjustDb: number;
}

export function linearToDbfs(peak: number): number | null {
  return peak > 0 ? 20 * Math.log10(peak) : null;
}

/** Flags an input that is hotter than the rigs expect (counting trim) or clipping. */
export function assessInputLevel(peakLinear: number, trimDb: number): InputLevelAssessment {
  const peakDb = linearToDbfs(peakLinear);
  if (peakDb === null || peakDb < SILENT_DBFS) {
    return { status: 'waiting', peakDb, effectiveDb: null, adjustDb: 0 };
  }
  const effectiveDb = peakDb + trimDb;
  if (peakDb >= CLIP_DBFS) {
    // Clipping happens before trim can help, so measure from the raw peak.
    return { status: 'clipping', peakDb, effectiveDb, adjustDb: Math.round(EXPECTED_INPUT_PEAK_DBFS - peakDb) };
  }
  if (effectiveDb > EXPECTED_INPUT_PEAK_DBFS + HOT_MARGIN_DB) {
    return { status: 'hot', peakDb, effectiveDb, adjustDb: Math.round(EXPECTED_INPUT_PEAK_DBFS - effectiveDb) };
  }
  return { status: 'ok', peakDb, effectiveDb, adjustDb: 0 };
}

/** Meter position (0–1 over -60…0 dBFS) of the expected peak, for the target tick. */
export const EXPECTED_INPUT_METER_POS = (EXPECTED_INPUT_PEAK_DBFS + 60) / 60;
