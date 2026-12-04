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
/** How far from the target still counts as a good level. */
const HOT_MARGIN_DB = 4;
const QUIET_MARGIN_DB = 8;

export type InputLevelStatus = 'waiting' | 'ok' | 'hot' | 'quiet' | 'clipping';

export interface InputLevelAssessment {
  status: InputLevelStatus;
  /** Raw interface peak (before trim), dBFS. */
  peakDb: number | null;
  /** What the rig receives: peak + trim, dBFS. */
  effectiveDb: number | null;
  /** How many dB to move the interface gain (or trim) to reach the target; positive = up. */
  adjustDb: number;
}

export function linearToDbfs(peak: number): number | null {
  return peak > 0 ? 20 * Math.log10(peak) : null;
}

/** Judges the recent input peak against the level the rigs expect, counting trim. */
export function assessInputLevel(peakLinear: number, trimDb: number): InputLevelAssessment {
  const peakDb = linearToDbfs(peakLinear);
  if (peakDb === null || peakDb < SILENT_DBFS) {
    return { status: 'waiting', peakDb, effectiveDb: null, adjustDb: 0 };
  }
  const effectiveDb = peakDb + trimDb;
  const adjustDb = Math.round(EXPECTED_INPUT_PEAK_DBFS - effectiveDb);
  let status: InputLevelStatus = 'ok';
  if (peakDb >= CLIP_DBFS) status = 'clipping';
  else if (effectiveDb > EXPECTED_INPUT_PEAK_DBFS + HOT_MARGIN_DB) status = 'hot';
  else if (effectiveDb < EXPECTED_INPUT_PEAK_DBFS - QUIET_MARGIN_DB) status = 'quiet';
  // Clipping happens before trim can help, so it always asks for less interface gain.
  const adjust = status === 'clipping' ? Math.min(adjustDb, Math.round(EXPECTED_INPUT_PEAK_DBFS - peakDb)) : adjustDb;
  return { status, peakDb, effectiveDb, adjustDb: adjust };
}

/** Meter position (0–1 over -60…0 dBFS) of the expected peak, for the target tick. */
export const EXPECTED_INPUT_METER_POS = (EXPECTED_INPUT_PEAK_DBFS + 60) / 60;
