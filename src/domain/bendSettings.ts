export type BendMode = 'regular' | 'unison' | 'curve';

export type BendIntervalId = 'quarter' | 'half' | 'full' | 'one-half' | 'two-step';

export type BendPrecisionId = 'standard' | 'studio';

export type BendOrderMode = 'random' | 'sequential';

export type BendStringIndex = 0 | 1 | 2 | 3;

export type BendStringFilter = 'all' | BendStringIndex | readonly BendStringIndex[];

const ALL_BEND_STRINGS: readonly BendStringIndex[] = [0, 1, 2, 3];
const UNISON_BEND_STRINGS: readonly BendStringIndex[] = [1, 2, 3];

function isBendStringIndex(val: unknown): val is BendStringIndex {
  return val === 0 || val === 1 || val === 2 || val === 3;
}

/**
 * Normalizes a persisted or user-supplied bend string filter into canonical form:
 * - `'all'` when unselected, invalid, or covering all 4 bendable strings `[0, 1, 2, 3]`
 * - single `BendStringIndex` (`0 | 1 | 2 | 3`) when exactly 1 string is selected
 * - sorted deduplicated `BendStringIndex[]` when 2–3 strings are selected
 */
export function normalizeBendStringFilter(raw: unknown): BendStringFilter {
  if (raw === 'all' || raw === undefined || raw === null) return 'all';
  if (isBendStringIndex(raw)) return raw;
  if (Array.isArray(raw)) {
    const unique = Array.from(new Set(raw.filter(isBendStringIndex))).sort((a, b) => a - b);
    if (unique.length === 0 || unique.length >= ALL_BEND_STRINGS.length) return 'all';
    if (unique.length === 1) return unique[0]!;
    return unique;
  }
  return 'all';
}

/** Returns the concrete array of selected string indices for a filter under the given bend mode. */
export function getSelectedBendStrings(
  filter: BendStringFilter,
  mode: BendMode = 'regular',
): readonly BendStringIndex[] {
  const allowed = mode === 'unison' ? UNISON_BEND_STRINGS : ALL_BEND_STRINGS;
  const normalized = normalizeBendStringFilter(filter);
  if (normalized === 'all') return allowed;
  const rawList = typeof normalized === 'number' ? [normalized] : normalized;
  const valid = rawList.filter((s) => allowed.includes(s));
  return valid.length > 0 ? valid : allowed;
}

/** Ensures a string filter is valid for `mode` (strips high e in unison mode; collapses full sets to `'all'`). */
export function sanitizeBendStringFilterForMode(
  filter: BendStringFilter,
  mode: BendMode,
): BendStringFilter {
  const normalized = normalizeBendStringFilter(filter);
  if (normalized === 'all') return 'all';
  const allowed = mode === 'unison' ? UNISON_BEND_STRINGS : ALL_BEND_STRINGS;
  const rawList = typeof normalized === 'number' ? [normalized] : normalized;
  const valid = rawList.filter((s) => allowed.includes(s));
  if (valid.length === 0 || valid.length >= allowed.length) return 'all';
  if (valid.length === 1) return valid[0]!;
  return valid;
}

/** Toggles a single string in or out of a `BendStringFilter` with intuitive multi-select semantics. */
export function toggleBendStringInFilter(
  current: BendStringFilter,
  stringIdx: BendStringIndex,
  mode: BendMode,
): BendStringFilter {
  if (mode === 'unison' && stringIdx === 0) return sanitizeBendStringFilterForMode(current, mode);
  const sanitized = sanitizeBendStringFilterForMode(current, mode);
  if (sanitized === 'all') {
    return stringIdx;
  }
  const set = new Set<BendStringIndex>(typeof sanitized === 'number' ? [sanitized] : sanitized);
  if (set.has(stringIdx)) {
    set.delete(stringIdx);
  } else {
    set.add(stringIdx);
  }
  const allowed = mode === 'unison' ? UNISON_BEND_STRINGS : ALL_BEND_STRINGS;
  const sorted = Array.from(set)
    .filter((s) => allowed.includes(s))
    .sort((a, b) => a - b);
  if (sorted.length === 0 || sorted.length >= allowed.length) return 'all';
  if (sorted.length === 1) return sorted[0]!;
  return sorted;
}

/** Returns true when `stringIdx` is explicitly active (false when `'all'` is selected). */
export function isBendStringSelected(filter: BendStringFilter, stringIdx: BendStringIndex): boolean {
  if (filter === 'all') return false;
  if (typeof filter === 'number') return filter === stringIdx;
  return filter.includes(stringIdx);
}

/** Stable serialization key for React keys & config signatures (`'all'`, `'2'`, `'1,2'`). */
export function formatBendStringFilterKey(filter: BendStringFilter): string {
  const normalized = normalizeBendStringFilter(filter);
  if (normalized === 'all') return 'all';
  return typeof normalized === 'number' ? String(normalized) : normalized.join(',');
}

const DEFAULT_SHORT_STRING_LABELS = ['e', 'B', 'G', 'D'] as const;

/** Human-readable concise label for selected strings (e.g. `'All Strings'`, `'G (3)'`, `'B, G'`). */
export function formatBendStringFilterLabel(
  filter: BendStringFilter,
  stringLabels: readonly string[] = DEFAULT_SHORT_STRING_LABELS,
): string {
  const normalized = normalizeBendStringFilter(filter);
  if (normalized === 'all') return 'All Strings';
  if (typeof normalized === 'number') {
    return `${stringLabels[normalized] ?? DEFAULT_SHORT_STRING_LABELS[normalized]} (${normalized + 1})`;
  }
  return normalized
    .map((idx) => stringLabels[idx] ?? DEFAULT_SHORT_STRING_LABELS[idx])
    .join(' + ');
}

export type BendCurveShapeId = 'bend-hold' | 'bend-release' | 'pre-bend-release' | 'vibrato';

export interface BendCurveShapeSpec {
  readonly id: BendCurveShapeId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly defaultDurationMs: number;
}

export const BEND_CURVE_SHAPES: readonly BendCurveShapeSpec[] = [
  {
    id: 'bend-hold',
    label: 'Bend & Hold',
    shortLabel: 'Hold',
    description: 'Strike the base fret, bend smoothly into the target corridor, and sustain dead-center.',
    defaultDurationMs: 2600,
  },
  {
    id: 'bend-release',
    label: 'Bend & Release',
    shortLabel: 'Bend + Rel',
    description: 'Bend smoothly up to pitch, hold briefly at the peak, then release with full control back to 0¢.',
    defaultDurationMs: 3200,
  },
  {
    id: 'pre-bend-release',
    label: 'Pre-Bend & Release',
    shortLabel: 'Pre-Bend',
    description: 'Silent pre-bend up to the target pitch before plucking, then smoothly let the note fall back to base.',
    defaultDurationMs: 3000,
  },
  {
    id: 'vibrato',
    label: 'Bend + Vibrato',
    shortLabel: 'Vibrato',
    description: 'Reach target pitch cleanly, then maintain a rhythmic, even vocal vibrato centered on the target.',
    defaultDurationMs: 3400,
  },
];
