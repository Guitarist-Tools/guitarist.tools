export interface ParsedPercentResult {
  readonly value: number;
  readonly wasClamped: boolean;
}

/**
 * Parses a typed percentage string (accepting optional `%` suffix and whitespace),
 * rounds to the nearest integer, and clamps it into `[min, max]`.
 * Returns `null` when the input does not contain a valid finite number.
 */
export function parseAndClampPercent(
  raw: string,
  min: number,
  max: number,
): ParsedPercentResult | null {
  const cleaned = raw.trim().replace(/%$/, '').trim();
  if (cleaned.length === 0) return null;
  if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(cleaned)) return null;
  const numeric = Number(cleaned);
  if (!Number.isFinite(numeric)) return null;
  const rounded = Math.round(numeric);
  const clamped = Math.max(min, Math.min(max, rounded));
  return { value: clamped, wasClamped: clamped !== rounded };
}
