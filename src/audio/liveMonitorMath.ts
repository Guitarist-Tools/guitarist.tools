/** Input trim range for live play-through, in dB. */
export const MONITOR_TRIM_MIN_DB = -12;
export const MONITOR_TRIM_MAX_DB = 12;

/** Live play-through master output volume range, in percent (0–100%). */
export const OUTPUT_VOLUME_MIN_PCT = 0;
export const OUTPUT_VOLUME_MAX_PCT = 100;
export const DEFAULT_OUTPUT_VOLUME_PCT = 100;

/** Front-of-chain input noise gate range (Neural DSP-style), in dBFS. */
export const INPUT_GATE_MIN_DB = -90;
export const INPUT_GATE_MAX_DB = -20;
/** Thresholds at or below this value bypass the gate completely. */
export const INPUT_GATE_OFF_DB = -89;
/**
 * Sane guitar DI default: silences typical interface & pickup hum (-75 to -60 dBFS)
 * before pedals/amp while preserving light clean picking and natural sustain on -12 dBFS inputs.
 */
export const DEFAULT_INPUT_GATE_DB = -56;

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

export function clampOutputVolumePct(pct: number): number {
  if (!Number.isFinite(pct)) return DEFAULT_OUTPUT_VOLUME_PCT;
  return Math.min(OUTPUT_VOLUME_MAX_PCT, Math.max(OUTPUT_VOLUME_MIN_PCT, Math.round(pct)));
}

/**
 * Maps a 0–100% output volume slider onto a linear DSP multiplier using a quadratic audio taper
 * (`0%` = silence, `50%` ≈ -12 dB, `100%` = `maxVolume`) for smooth headphone control.
 */
export function outputVolumePctToGain(pct: number, maxVolume: number): number {
  const safeMax = Number.isFinite(maxVolume) ? Math.max(0, maxVolume) : 0;
  const norm = clampOutputVolumePct(pct) / OUTPUT_VOLUME_MAX_PCT;
  return norm * norm * safeMax;
}

export function clampInputGateDb(db: number): number {
  if (!Number.isFinite(db)) return DEFAULT_INPUT_GATE_DB;
  return Math.min(INPUT_GATE_MAX_DB, Math.max(INPUT_GATE_MIN_DB, Math.round(db)));
}

export function isInputGateEnabled(db: number): boolean {
  return Number.isFinite(db) && db > INPUT_GATE_OFF_DB;
}

/**
 * Maps an active gate threshold onto the input meter's 0–1 scale (-60…0 dBFS),
 * or returns `null` when the gate is off or below the meter floor.
 */
export function gateThresholdToMeterPos(db: number): number | null {
  if (!isInputGateEnabled(db) || db < -60) return null;
  return Math.min(1, Math.max(0, (db + 60) / 60));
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

/** Front-of-chain mains hum & rumble cleanup mode (runs before input gate & pedals). */
export type InputHumFilterMode = 'off' | '60hz' | '50hz';

export function normalizeInputHumFilter(value: string | null | undefined): InputHumFilterMode {
  if (value === '60hz' || value === '50hz') return value;
  return 'off';
}

/** Snapshot of the active input device's OS-level hardware/driver volume control. */
export interface OsInputGainInfo {
  available: boolean;
  /** Normalized OS input volume scalar (`0..1`). */
  scalar: number;
  db: number | null;
  minDb: number | null;
  maxDb: number | null;
}

/**
 * Computes a lowered OS input gain scalar (`0..1`) after stepping down by `reduceDb`,
 * using the driver's reported dB range when available or a 24 dB fallback range.
 */
export function computeLoweredOsGainScalar(info: OsInputGainInfo, reduceDb: number): number {
  const cur = Number.isFinite(info.scalar) ? Math.min(1, Math.max(0, info.scalar)) : 1;
  const step = Number.isFinite(reduceDb) ? Math.abs(reduceDb) : 0;
  if (step <= 0) return cur;
  if (
    info.db !== null &&
    info.minDb !== null &&
    info.maxDb !== null &&
    Number.isFinite(info.db) &&
    Number.isFinite(info.minDb) &&
    Number.isFinite(info.maxDb) &&
    info.maxDb > info.minDb
  ) {
    const targetDb = Math.min(info.maxDb, Math.max(info.minDb, info.db - step));
    return Math.min(1, Math.max(0, (targetDb - info.minDb) / (info.maxDb - info.minDb)));
  }
  return Math.min(1, Math.max(0, cur - step / 24));
}

export interface LearnedGateResult {
  gateDb: number;
  floorDb: number;
}

/**
 * Derives an input noise gate threshold from idle linear peak readings collected while silent.
 * Adds `marginDb` (default +5 dB) above the measured idle ceiling so broadband cable hiss and
 * pickup hum clamp reliably without choking soft picking on quiet interfaces.
 */
export function computeLearnedGateDb(
  samples: readonly number[],
  marginDb = 5,
): LearnedGateResult | null {
  const valid = samples.filter((s) => Number.isFinite(s) && s >= 0);
  if (valid.length === 0) return null;
  const peak = Math.max(...valid);
  const rawFloorDb = linearToDbfs(peak);
  if (rawFloorDb === null) {
    return { gateDb: DEFAULT_INPUT_GATE_DB, floorDb: -90 };
  }
  const floorDb = Math.max(-90, Math.round(rawFloorDb));
  const safeMargin = Number.isFinite(marginDb) ? Math.max(1, marginDb) : 5;
  const targetDb = Math.max(-72, Math.ceil(rawFloorDb + safeMargin));
  return { gateDb: clampInputGateDb(targetDb), floorDb };
}

/** Meter position (0–1 over -60…0 dBFS) of the expected peak, for the target tick. */
export const EXPECTED_INPUT_METER_POS = (EXPECTED_INPUT_PEAK_DBFS + 60) / 60;
