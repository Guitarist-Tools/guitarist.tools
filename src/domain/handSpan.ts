/**
 * Two-point logarithmic handspan calibration using equal-temperament fret spacing.
 *
 * Fret position measured from the nut as a fraction of scale length is `1 - 2^(-f/12)`.
 * The physical span between frets `a` and `b` is therefore proportional to:
 *   `D(a, b) = 2^(-a/12) - 2^(-b/12)` (scale length cancels out).
 *
 * Anchoring at fret 1 (`lowMaxFret`) and fret 7 (`midMaxFret`) lets players model
 * how their comfortable reach expands as frets narrow up the neck.
 */

export interface HandSpanCalibration {
  /** Highest comfortably reachable fret when the lowest stopped fret is 1 (integer 3..7). */
  readonly lowMaxFret: number;
  /** Highest comfortably reachable fret when the lowest stopped fret is 7 (integer 9..15). */
  readonly midMaxFret: number;
}

export type HandSpanPresetId = 'default' | 'standard' | 'wide' | 'extended' | 'custom';

export const HAND_SPAN_LOW_MIN = 3;
export const HAND_SPAN_LOW_MAX = 7;
export const HAND_SPAN_MID_MIN = 9;
export const HAND_SPAN_MID_MAX = 15;

export const HAND_SPAN_SUMMARY_ANCHORS = [1, 5, 7, 12] as const;

export const HAND_SPAN_PRESETS: Readonly<
  Record<Exclude<HandSpanPresetId, 'custom'>, HandSpanCalibration | undefined>
> = {
  default: undefined,
  standard: { lowMaxFret: 4, midMaxFret: 11 },
  wide: { lowMaxFret: 5, midMaxFret: 12 },
  extended: { lowMaxFret: 6, midMaxFret: 13 },
};

const NAMED_PRESETS = ['standard', 'wide', 'extended'] as const;

function fretDistance(a: number, b: number): number {
  return 2 ** (-a / 12) - 2 ** (-b / 12);
}

/** Validates and normalizes an untrusted handspan calibration value. */
export function normalizeHandSpan(raw: unknown): HandSpanCalibration | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const candidate = raw as { lowMaxFret?: unknown; midMaxFret?: unknown };
  const low = candidate.lowMaxFret;
  const mid = candidate.midMaxFret;
  if (typeof low !== 'number' || typeof mid !== 'number') return undefined;
  if (!Number.isInteger(low) || !Number.isInteger(mid)) return undefined;
  if (low < HAND_SPAN_LOW_MIN || low > HAND_SPAN_LOW_MAX) return undefined;
  if (mid < HAND_SPAN_MID_MIN || mid > HAND_SPAN_MID_MAX) return undefined;
  if (mid - 7 < low - 1) return undefined;
  return { lowMaxFret: low, midMaxFret: mid };
}

/** Returns the preset identifier matching a calibration, or `'custom'`. */
export function handSpanPresetId(handSpan: HandSpanCalibration | undefined): HandSpanPresetId {
  if (!handSpan) return 'default';
  for (const id of NAMED_PRESETS) {
    const preset = HAND_SPAN_PRESETS[id];
    if (preset && preset.lowMaxFret === handSpan.lowMaxFret && preset.midMaxFret === handSpan.midMaxFret) {
      return id;
    }
  }
  return 'custom';
}

/** Returns the highest reachable fret from `minFret` on a neck with `fretCount` frets. */
export function maxReachableFret(
  minFret: number,
  fretCount: number,
  handSpan?: HandSpanCalibration,
): number {
  if (!handSpan) return Math.min(fretCount, minFret + 3);
  const a = Math.max(1, Math.min(24, Math.round(minFret)));
  const r1 = fretDistance(1, handSpan.lowMaxFret);
  const r2 = fretDistance(7, handSpan.midMaxFret);
  const t = Math.max(0, Math.min(1, (a - 1) / 6));
  const r = r1 + t * (r2 - r1);
  const target = Math.max(2 ** (-a / 12) - r, 2 ** (-24 / 12));
  const bRaw = Math.round(-12 * Math.log2(target));
  const maxSpan = Math.min(7, (handSpan.midMaxFret - 7) + 1);
  const maxAllowed = Math.min(fretCount, a + maxSpan);
  return Math.min(fretCount, Math.max(a + 2, Math.min(maxAllowed, bRaw)));
}

/** Checks whether a shape spanning `[minFret, maxFret]` fits within the active handspan. */
export function fitsHandSpan(
  minFret: number,
  maxFret: number,
  handSpan?: HandSpanCalibration,
): boolean {
  if (!handSpan) return maxFret - minFret <= 3;
  if (!Number.isFinite(minFret) || minFret <= 0 || maxFret <= minFret) return true;
  return maxFret <= maxReachableFret(minFret, 24, handSpan);
}

/** Formats a compact reach readout at reference frets 1, 5, 7, and 12. */
export function handSpanSummary(
  handSpan: HandSpanCalibration | undefined,
  fretCount = 24,
): string {
  return HAND_SPAN_SUMMARY_ANCHORS
    .map((anchor) => `${anchor}–${maxReachableFret(anchor, fretCount, handSpan)}`)
    .join(' · ');
}
