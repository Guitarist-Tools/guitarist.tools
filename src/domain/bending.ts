import { NOTES } from './music';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from './tuning';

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

export interface BendNoteOption {
  readonly midi: number;
  readonly label: string;
}

export interface BendIntervalSpec {
  id: BendIntervalId;
  label: string;
  shortLabel: string;
  cents: number;
  semitones: number;
  description: string;
  supportedInUnison: boolean;
  /** Minimum fret where this bend is physically comfortable on standard 9-46 strings. */
  minFret: number;
  maxFret: number;
}

export const BEND_INTERVALS: readonly BendIntervalSpec[] = [
  {
    id: 'quarter',
    label: '¼ Bend',
    shortLabel: '¼',
    cents: 50,
    semitones: 0.5,
    description: 'Blues micro-curl (+50¢) — minor-3rd nudge & vocal grit',
    supportedInUnison: false,
    minFret: 5,
    maxFret: 15,
  },
  {
    id: 'half',
    label: '½ Bend',
    shortLabel: '½',
    cents: 100,
    semitones: 1,
    description: 'Half-step (+100¢) — b5 → 5th, m3 → M3, tense blues/metal lead',
    supportedInUnison: true,
    minFret: 5,
    maxFret: 16,
  },
  {
    id: 'full',
    label: 'Full Bend',
    shortLabel: '1',
    cents: 200,
    semitones: 2,
    description: 'Whole-step (+200¢) — the essential rock, blues & metal bend',
    supportedInUnison: true,
    minFret: 7,
    maxFret: 17,
  },
  {
    id: 'one-half',
    label: '1½ Bend',
    shortLabel: '1½',
    cents: 300,
    semitones: 3,
    description: 'Minor-3rd screamer (+300¢) — Gilmour, Slash & thrash climaxes',
    supportedInUnison: true,
    minFret: 9,
    maxFret: 17,
  },
  {
    id: 'two-step',
    label: '2-Step Bend',
    shortLabel: '2',
    cents: 400,
    semitones: 4,
    description: 'Major-3rd giant bend (+400¢) — high-register expressive reach',
    supportedInUnison: false,
    minFret: 11,
    maxFret: 17,
  },
];

export const BEND_PRECISION_TOLERANCE_CENTS: Record<BendPrecisionId, number> = {
  standard: 15,
  studio: 8,
};

export interface BendPrompt {
  id: string;
  mode: BendMode;
  interval: BendIntervalSpec;
  /** 0 = high e, 1 = B, 2 = G, 3 = D */
  bendStringIndex: number;
  bendStringLabel: string;
  bendFret: number;
  baseMidi: number;
  baseNoteName: string;
  targetMidiExact: number;
  targetNoteName: string;
  targetCents: number;
  /** Present only in `'unison'` mode: stationary upper string fretted at exact target pitch. */
  anchorStringIndex?: number;
  anchorStringLabel?: string;
  anchorFret?: number;
}

export function getBendIntervalSpec(id: BendIntervalId): BendIntervalSpec {
  return BEND_INTERVALS.find((b) => b.id === id) ?? BEND_INTERVALS[2]!;
}

export function midiToFrequencyHz(midiExact: number): number {
  return 440 * Math.pow(2, (midiExact - 69) / 12);
}

export function formatExactMidiNote(midiExact: number): string {
  const nearest = Math.round(midiExact);
  const offsetCents = Math.round((midiExact - nearest) * 100);
  const name = `${NOTES[((nearest % 12) + 12) % 12] ?? ''}${Math.floor(nearest / 12) - 1}`;
  if (Math.abs(offsetCents) >= 25) {
    return `${name} ${offsetCents > 0 ? '+¼' : '−¼'}`;
  }
  return name;
}

const STRING_COMFORT_PRIORITY: Readonly<Record<number, number>> = {
  2: 0, // G string (classic bend ergonomics)
  1: 1, // B string
  0: 2, // high e string
  3: 3, // D string
};

function resolveAllowedIntervals(mode: BendMode, intervalId: BendIntervalId | 'mix'): readonly BendIntervalSpec[] {
  const allowed = mode === 'unison' ? BEND_INTERVALS.filter((b) => b.supportedInUnison) : BEND_INTERVALS;
  if (intervalId === 'mix') return allowed;
  return [allowed.find((b) => b.id === intervalId) ?? getBendIntervalSpec('full')];
}

function resolveCandidateBendStrings(
  mode: BendMode,
  interval: BendIntervalSpec,
  stringFilter: BendStringFilter,
): readonly number[] {
  const sanitized = sanitizeBendStringFilterForMode(stringFilter, mode);
  if (sanitized === 'all') {
    if (mode === 'unison') {
      return interval.semitones >= 3 ? [1, 2] : [1, 2, 3];
    }
    return interval.semitones >= 3 ? [0, 1, 2] : [0, 1, 2, 3];
  }
  return typeof sanitized === 'number' ? [sanitized] : sanitized;
}

function buildPromptForPosition(
  mode: BendMode,
  interval: BendIntervalSpec,
  bendStringIndex: number,
  bendFret: number,
  tuning: GuitarTuningConfig,
  stringLabels: readonly string[],
  anchorStringIndex?: number,
  anchorFret?: number,
): BendPrompt {
  const bendStringRoot = tuning.midiNotes[bendStringIndex] ?? 55;
  const baseMidi = bendStringRoot + bendFret;
  if (mode === 'unison' && anchorStringIndex !== undefined && anchorFret !== undefined) {
    const anchorRoot = tuning.midiNotes[anchorStringIndex] ?? 64;
    const targetMidiExact = anchorRoot + anchorFret;
    return {
      id: `unison-${interval.id}-s${bendStringIndex}-f${bendFret}`,
      mode: 'unison',
      interval,
      bendStringIndex,
      bendStringLabel: stringLabels[bendStringIndex] ?? 'G',
      bendFret,
      baseMidi,
      baseNoteName: formatExactMidiNote(baseMidi),
      targetMidiExact,
      targetNoteName: formatExactMidiNote(targetMidiExact),
      targetCents: interval.cents,
      anchorStringIndex,
      anchorStringLabel: stringLabels[anchorStringIndex] ?? 'B',
      anchorFret,
    };
  }
  const targetMidiExact = baseMidi + interval.semitones;
  const resolvedMode = mode === 'curve' ? 'curve' : 'regular';
  return {
    id: `${resolvedMode}-${interval.id}-s${bendStringIndex}-f${bendFret}`,
    mode: resolvedMode,
    interval,
    bendStringIndex,
    bendStringLabel: stringLabels[bendStringIndex] ?? 'G',
    bendFret,
    baseMidi,
    baseNoteName: formatExactMidiNote(baseMidi),
    targetMidiExact,
    targetNoteName: formatExactMidiNote(targetMidiExact),
    targetCents: interval.cents,
  };
}

function enumerateRawBendPrompts(opts: {
  mode: BendMode;
  intervalId: BendIntervalId | 'mix';
  stringFilter: BendStringFilter;
  tuning?: GuitarTuningConfig;
}): BendPrompt[] {
  const tuning = opts.tuning ?? DEFAULT_GUITAR_TUNING_CONFIG;
  const stringLabels = getTuningStringLabels(tuning);
  const intervals = resolveAllowedIntervals(opts.mode, opts.intervalId);
  const out: BendPrompt[] = [];

  for (const interval of intervals) {
    const strings = resolveCandidateBendStrings(opts.mode, interval, opts.stringFilter);
    for (const bendStringIndex of strings) {
      const bendStringRoot = tuning.midiNotes[bendStringIndex] ?? 55;
      if (opts.mode === 'unison') {
        const anchorStringIndex = Math.max(0, bendStringIndex - 1);
        const anchorRoot = tuning.midiNotes[anchorStringIndex] ?? 64;
        const fretOffset = anchorRoot - bendStringRoot - Math.round(interval.semitones);
        const minAnchorFret = Math.max(5, interval.minFret - fretOffset);
        const maxAnchorFret = Math.min(15, interval.maxFret - fretOffset);
        for (let anchorFret = minAnchorFret; anchorFret <= maxAnchorFret; anchorFret++) {
          const bendFret = anchorFret + fretOffset;
          out.push(
            buildPromptForPosition(
              'unison',
              interval,
              bendStringIndex,
              bendFret,
              tuning,
              stringLabels,
              anchorStringIndex,
              anchorFret,
            ),
          );
        }
      } else {
        for (let bendFret = interval.minFret; bendFret <= interval.maxFret; bendFret++) {
          out.push(
            buildPromptForPosition(
              opts.mode === 'curve' ? 'curve' : 'regular',
              interval,
              bendStringIndex,
              bendFret,
              tuning,
              stringLabels,
            ),
          );
        }
      }
    }
  }
  return out;
}

/**
 * Lists every playable base (starting) note for the current bending mode, interval, string filter,
 * and tuning so Start Note / End Note pickers stay 100% playable on the neck.
 */
export function getAvailableBendNoteOptions(opts: {
  mode: BendMode;
  intervalId: BendIntervalId | 'mix';
  stringFilter: BendStringFilter;
  tuning?: GuitarTuningConfig;
}): BendNoteOption[] {
  const raw = enumerateRawBendPrompts(opts);
  const byMidi = new Map<number, BendPrompt>();
  for (const item of raw) {
    const existing = byMidi.get(item.baseMidi);
    if (!existing || isMoreComfortablePrompt(item, existing)) {
      byMidi.set(item.baseMidi, item);
    }
  }
  const normalizedFilter = normalizeBendStringFilter(opts.stringFilter);
  const singleString = typeof normalizedFilter === 'number';
  return Array.from(byMidi.values())
    .sort((a, b) => a.baseMidi - b.baseMidi)
    .map((p) => ({
      midi: p.baseMidi,
      label: singleString ? `${p.baseNoteName} (${p.bendStringLabel}-${p.bendFret})` : p.baseNoteName,
    }));
}

function isMoreComfortablePrompt(candidate: BendPrompt, incumbent: BendPrompt): boolean {
  const candPrio = STRING_COMFORT_PRIORITY[candidate.bendStringIndex] ?? 9;
  const incPrio = STRING_COMFORT_PRIORITY[incumbent.bendStringIndex] ?? 9;
  if (candPrio !== incPrio) return candPrio < incPrio;
  return Math.abs(candidate.bendFret - 12) < Math.abs(incumbent.bendFret - 12);
}

/**
 * Returns the ordered sequence of playable bend prompts for sequential or ranged random practice.
 * When `startMidi > endMidi`, the sequence walks descending from `startMidi` down to `endMidi`.
 */
export function listBendCandidates(opts: {
  mode: BendMode;
  intervalId: BendIntervalId | 'mix';
  stringFilter: BendStringFilter;
  tuning?: GuitarTuningConfig;
  startMidi?: number | null;
  endMidi?: number | null;
  deduplicateByPitch?: boolean;
}): BendPrompt[] {
  const raw = enumerateRawBendPrompts(opts);
  if (raw.length === 0) return [];

  const hasStart = typeof opts.startMidi === 'number' && Number.isFinite(opts.startMidi);
  const hasEnd = typeof opts.endMidi === 'number' && Number.isFinite(opts.endMidi);
  const minMidi =
    hasStart && hasEnd
      ? Math.min(opts.startMidi!, opts.endMidi!)
      : hasStart
        ? opts.startMidi!
        : -Infinity;
  const maxMidi =
    hasStart && hasEnd
      ? Math.max(opts.startMidi!, opts.endMidi!)
      : hasEnd
        ? opts.endMidi!
        : Infinity;

  const filtered = raw.filter((p) => p.baseMidi >= minMidi && p.baseMidi <= maxMidi);
  const pool = filtered.length > 0 ? filtered : raw;

  let normalized = pool;
  if (opts.deduplicateByPitch) {
    const byMidi = new Map<number, BendPrompt>();
    for (const item of pool) {
      const existing = byMidi.get(item.baseMidi);
      if (!existing || isMoreComfortablePrompt(item, existing)) {
        byMidi.set(item.baseMidi, item);
      }
    }
    normalized = Array.from(byMidi.values());
  }

  const descending = hasStart && hasEnd && opts.startMidi! > opts.endMidi!;
  return [...normalized].sort((a, b) => {
    if (a.baseMidi !== b.baseMidi) {
      return descending ? b.baseMidi - a.baseMidi : a.baseMidi - b.baseMidi;
    }
    if (a.bendStringIndex !== b.bendStringIndex) {
      return (STRING_COMFORT_PRIORITY[a.bendStringIndex] ?? 9) - (STRING_COMFORT_PRIORITY[b.bendStringIndex] ?? 9);
    }
    return a.interval.cents - b.interval.cents;
  });
}

export interface ResolvedBendAssignment {
  readonly prompt: BendPrompt;
  readonly sequenceIndex: number;
  readonly sequenceTotal: number;
}

/**
 * Resolves the next bend prompt according to `orderMode`:
 * - `'sequential'`: steps chromatically from `startMidi` to `endMidi` (ascending or descending) and wraps cleanly.
 * - `'random'`: picks a random playable bend within `[startMidi, endMidi]` avoiding immediate repeats.
 */
export function resolveNextBendPrompt(opts: {
  mode: BendMode;
  intervalId: BendIntervalId | 'mix';
  stringFilter: BendStringFilter;
  orderMode?: BendOrderMode;
  startMidi?: number | null;
  endMidi?: number | null;
  sequenceIndex?: number;
  tuning?: GuitarTuningConfig;
  previousId?: string;
  random?: () => number;
}): ResolvedBendAssignment {
  const orderMode: BendOrderMode = opts.orderMode ?? 'random';
  const rand = opts.random ?? Math.random;

  if (orderMode === 'sequential') {
    const sequence = listBendCandidates({
      mode: opts.mode,
      intervalId: opts.intervalId,
      stringFilter: opts.stringFilter,
      tuning: opts.tuning,
      startMidi: opts.startMidi,
      endMidi: opts.endMidi,
      deduplicateByPitch: true,
    });
    if (sequence.length > 0) {
      const idx = ((opts.sequenceIndex ?? 0) % sequence.length + sequence.length) % sequence.length;
      const basePrompt = sequence[idx]!;
      // In 'mix' interval mode, still pick a musical interval for this step while preserving note order
      if (opts.intervalId === 'mix') {
        const samePitchPool = listBendCandidates({
          mode: opts.mode,
          intervalId: 'mix',
          stringFilter: opts.stringFilter,
          tuning: opts.tuning,
          startMidi: basePrompt.baseMidi,
          endMidi: basePrompt.baseMidi,
          deduplicateByPitch: false,
        });
        const chosen =
          samePitchPool[Math.floor(rand() * samePitchPool.length) % samePitchPool.length] ?? basePrompt;
        return { prompt: chosen, sequenceIndex: idx, sequenceTotal: sequence.length };
      }
      return { prompt: basePrompt, sequenceIndex: idx, sequenceTotal: sequence.length };
    }
  }

  const hasRange =
    (typeof opts.startMidi === 'number' && Number.isFinite(opts.startMidi)) ||
    (typeof opts.endMidi === 'number' && Number.isFinite(opts.endMidi));

  if (hasRange) {
    const candidates = listBendCandidates({
      mode: opts.mode,
      intervalId: opts.intervalId,
      stringFilter: opts.stringFilter,
      tuning: opts.tuning,
      startMidi: opts.startMidi,
      endMidi: opts.endMidi,
      deduplicateByPitch: false,
    });
    if (candidates.length > 0) {
      const withoutPrev =
        candidates.length > 1 && opts.previousId
          ? candidates.filter((c) => c.id !== opts.previousId)
          : candidates;
      const pool = withoutPrev.length > 0 ? withoutPrev : candidates;
      const picked = pool[Math.floor(rand() * pool.length) % pool.length]!;
      return { prompt: picked, sequenceIndex: 0, sequenceTotal: candidates.length };
    }
  }

  const prompt = createBendPrompt({
    mode: opts.mode,
    intervalId: opts.intervalId,
    stringFilter: opts.stringFilter,
    tuning: opts.tuning,
    previousId: opts.previousId,
    random: rand,
  });
  return { prompt, sequenceIndex: 0, sequenceTotal: 0 };
}

/**
 * Generates a playable, musically authentic guitar bend prompt for either Regular or Unison mode.
 * `stringFilter`: `'all'` picks from idiomatic lead strings (e/B/G, plus D for half/full),
 * or pass `0 | 1 | 2 | 3` to focus on one specific bent string.
 */
export function createBendPrompt(opts: {
  mode: BendMode;
  intervalId: BendIntervalId | 'mix';
  stringFilter: BendStringFilter;
  tuning?: GuitarTuningConfig;
  previousId?: string;
  random?: () => number;
}): BendPrompt {
  const tuning = opts.tuning ?? DEFAULT_GUITAR_TUNING_CONFIG;
  const stringLabels = getTuningStringLabels(tuning);
  const rand = opts.random ?? Math.random;
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length) % arr.length]!;

  const allowedIntervals =
    opts.mode === 'unison'
      ? BEND_INTERVALS.filter((b) => b.supportedInUnison)
      : BEND_INTERVALS;

  const interval =
    opts.intervalId === 'mix'
      ? pick(allowedIntervals)
      : allowedIntervals.find((b) => b.id === opts.intervalId) ?? getBendIntervalSpec('full');

  // Unison bends bend a lower string (B=1, G=2, or D=3) up to the adjacent upper anchor string (e=0, B=1, or G=2)
  const candidateBendStrings = resolveCandidateBendStrings(
    opts.mode,
    interval,
    opts.stringFilter,
  );

  for (let attempt = 0; attempt < 16; attempt++) {
    const bendStringIndex = pick(candidateBendStrings);
    const bendStringRoot = tuning.midiNotes[bendStringIndex] ?? 55;

    if (opts.mode === 'unison') {
      const anchorStringIndex = Math.max(0, bendStringIndex - 1);
      const anchorRoot = tuning.midiNotes[anchorStringIndex] ?? 64;
      const stringGapSemitones = anchorRoot - bendStringRoot;
      const fretOffset = stringGapSemitones - Math.round(interval.semitones);
      const minAnchorFret = Math.max(5, interval.minFret - fretOffset);
      const maxAnchorFret = Math.min(15, interval.maxFret - fretOffset);
      const span = Math.max(1, maxAnchorFret - minAnchorFret + 1);
      const anchorFret = minAnchorFret + Math.floor(rand() * span);
      const bendFret = anchorFret + fretOffset;
      const baseMidi = bendStringRoot + bendFret;
      const targetMidiExact = anchorRoot + anchorFret;
      const id = `unison-${interval.id}-s${bendStringIndex}-f${bendFret}`;
      if (id === opts.previousId && attempt < 12) continue;

      return {
        id,
        mode: 'unison',
        interval,
        bendStringIndex,
        bendStringLabel: stringLabels[bendStringIndex] ?? 'G',
        bendFret,
        baseMidi,
        baseNoteName: formatExactMidiNote(baseMidi),
        targetMidiExact,
        targetNoteName: formatExactMidiNote(targetMidiExact),
        targetCents: interval.cents,
        anchorStringIndex,
        anchorStringLabel: stringLabels[anchorStringIndex] ?? 'B',
        anchorFret,
      };
    }

    const span = Math.max(1, interval.maxFret - interval.minFret + 1);
    const bendFret = interval.minFret + Math.floor(rand() * span);
    const baseMidi = bendStringRoot + bendFret;
    const targetMidiExact = baseMidi + interval.semitones;
    const resolvedMode = opts.mode === 'curve' ? 'curve' : 'regular';
    const id = `${resolvedMode}-${interval.id}-s${bendStringIndex}-f${bendFret}`;
    if (id === opts.previousId && attempt < 12) continue;

    return {
      id,
      mode: resolvedMode,
      interval,
      bendStringIndex,
      bendStringLabel: stringLabels[bendStringIndex] ?? 'G',
      bendFret,
      baseMidi,
      baseNoteName: formatExactMidiNote(baseMidi),
      targetMidiExact,
      targetNoteName: formatExactMidiNote(targetMidiExact),
      targetCents: interval.cents,
    };
  }

  // Deterministic fallback (3rd string fret 14 full bend)
  const fallbackInterval = getBendIntervalSpec('full');
  const fallbackBaseMidi = (tuning.midiNotes[2] ?? 55) + 14;
  return {
    id: 'regular-full-s2-f14',
    mode: opts.mode,
    interval: fallbackInterval,
    bendStringIndex: 2,
    bendStringLabel: stringLabels[2] ?? 'G',
    bendFret: 14,
    baseMidi: fallbackBaseMidi,
    baseNoteName: formatExactMidiNote(fallbackBaseMidi),
    targetMidiExact: fallbackBaseMidi + 2,
    targetNoteName: formatExactMidiNote(fallbackBaseMidi + 2),
    targetCents: 200,
    ...(opts.mode === 'unison'
      ? { anchorStringIndex: 1, anchorStringLabel: stringLabels[1] ?? 'B', anchorFret: 12 }
      : {}),
  };
}

export type BendLiveZone = 'idle' | 'below' | 'in-tune' | 'sharp' | 'locked';

export interface BendEvaluationSnapshot {
  zone: BendLiveZone;
  /** Cents above the unbent starting fret (0 = unbent, +200 = full bend). Null when silent/out-of-range. */
  centsAboveBase: number | null;
  /** Signed cents relative to the exact target pitch (negative = flat, positive = sharp). */
  centsError: number | null;
  /** 0..1 progress of holding the target pitch steadily in tune. */
  holdProgress: number;
  /** True on the exact tick a bend completes and locks in tune. */
  justLocked: boolean;
  /** True once the guitarist has started from below target (regular bend) or engaged the unison target. */
  sawBendRamp: boolean;
  /** Recorded cents error at lock moment (for stats). */
  lockedErrorCents: number | null;
}

const REGULAR_HOLD_MS = 260;
const UNISON_HOLD_MS = 340;
const GAP_RESET_MS = 220;
const UNISON_GLITCH_GRACE_MS = 75;

/**
 * Real-time intonation state machine for Regular & Unison guitar bends.
 * Measures exact fractional cents from live frequency, tracks smooth upward bend ramps,
 * and requires a steady in-tune hold so passing-through overshoots don't falsely lock.
 */
export class BendIntonationTracker {
  private prompt: BendPrompt;
  private toleranceCents: number;

  private sawBendRamp = false;
  private inZoneSinceMs: number | null = null;
  private lastInZoneMs: number | null = null;
  private lastSampleMs: number | null = null;
  private zoneErrors: number[] = [];
  private locked = false;
  private lockedErrorCents: number | null = null;

  constructor(prompt: BendPrompt, toleranceCents = 15) {
    this.prompt = prompt;
    this.toleranceCents = toleranceCents;
  }

  public setPrompt(prompt: BendPrompt, toleranceCents?: number): void {
    this.prompt = prompt;
    if (toleranceCents !== undefined) this.toleranceCents = toleranceCents;
    this.reset();
  }

  public setTolerance(toleranceCents: number): void {
    this.toleranceCents = toleranceCents;
  }

  public reset(): void {
    this.sawBendRamp = false;
    this.inZoneSinceMs = null;
    this.lastInZoneMs = null;
    this.lastSampleMs = null;
    this.zoneErrors = [];
    this.locked = false;
    this.lockedErrorCents = null;
  }

  public update(frequencyHz: number, nowMs: number): BendEvaluationSnapshot {
    if (this.locked) {
      return {
        zone: 'locked',
        centsAboveBase: this.prompt.targetCents + (this.lockedErrorCents ?? 0),
        centsError: this.lockedErrorCents,
        holdProgress: 1,
        justLocked: false,
        sawBendRamp: true,
        lockedErrorCents: this.lockedErrorCents,
      };
    }

    const minTrackableHz = Math.min(65, Math.max(20, midiToFrequencyHz(this.prompt.baseMidi) * 0.72));
    if (!Number.isFinite(frequencyHz) || frequencyHz < minTrackableHz || frequencyHz > 2400) {
      if (this.lastSampleMs !== null && nowMs - this.lastSampleMs > GAP_RESET_MS) {
        this.inZoneSinceMs = null;
        this.lastInZoneMs = null;
        this.zoneErrors = [];
      }
      return {
        zone: 'idle',
        centsAboveBase: null,
        centsError: null,
        holdProgress: 0,
        justLocked: false,
        sawBendRamp: this.sawBendRamp,
        lockedErrorCents: null,
      };
    }

    const baseHz = midiToFrequencyHz(this.prompt.baseMidi);
    const minTrackableCents = -75;
    const maxTrackableCents = this.prompt.targetCents + 140;

    let centsAboveBase = 1200 * Math.log2(frequencyHz / baseHz);

    // In unison double-stop bends, two strings at exact unison in ~180° phase opposition
    // cancel their fundamental and double the 2nd harmonic (2*f0 = +1200¢). Fold pure
    // octave-up unison readings back down so acoustic phase nulls never break lock tracking.
    if (
      this.prompt.mode === 'unison' &&
      centsAboveBase >= minTrackableCents + 1200 &&
      centsAboveBase <= maxTrackableCents + 1200
    ) {
      centsAboveBase -= 1200;
    }

    if (centsAboveBase < minTrackableCents || centsAboveBase > maxTrackableCents) {
      const withinUnisonGrace =
        this.prompt.mode === 'unison' &&
        this.lastInZoneMs !== null &&
        nowMs - this.lastInZoneMs <= UNISON_GLITCH_GRACE_MS;
      if (!withinUnisonGrace) {
        this.inZoneSinceMs = null;
        this.lastInZoneMs = null;
        this.zoneErrors = [];
      }
      return {
        zone: 'idle',
        centsAboveBase: null,
        centsError: null,
        holdProgress:
          withinUnisonGrace && this.inZoneSinceMs !== null
            ? Math.max(0, Math.min(1, (nowMs - this.inZoneSinceMs) / UNISON_HOLD_MS))
            : 0,
        justLocked: false,
        sawBendRamp: this.sawBendRamp,
        lockedErrorCents: null,
      };
    }

    this.lastSampleMs = nowMs;
    const centsError = centsAboveBase - this.prompt.targetCents;

    // For regular bends, require starting below the target pitch so fretting the target note doesn't bypass the bend.
    // For unison bends, the stationary anchor string rings at target pitch simultaneously, so direct unison lock is valid.
    if (this.prompt.mode === 'unison') {
      this.sawBendRamp = true;
    } else if (centsAboveBase < this.prompt.targetCents - Math.max(22, this.toleranceCents + 8)) {
      this.sawBendRamp = true;
    }

    const inTune = Math.abs(centsError) <= this.toleranceCents;
    const holdRequiredMs = this.prompt.mode === 'unison' ? UNISON_HOLD_MS : REGULAR_HOLD_MS;

    if (inTune && this.sawBendRamp) {
      if (this.inZoneSinceMs === null) {
        this.inZoneSinceMs = nowMs;
        this.zoneErrors = [];
      }
      this.lastInZoneMs = nowMs;
      this.zoneErrors.push(centsError);

      const elapsed = nowMs - this.inZoneSinceMs;
      const holdProgress = Math.max(0, Math.min(1, elapsed / holdRequiredMs));

      if (elapsed >= holdRequiredMs) {
        const avgError =
          this.zoneErrors.reduce((sum, e) => sum + e, 0) / Math.max(1, this.zoneErrors.length);
        const roundedErr = Math.round(avgError * 10) / 10;
        this.locked = true;
        this.lockedErrorCents = roundedErr;
        return {
          zone: 'locked',
          centsAboveBase,
          centsError: roundedErr,
          holdProgress: 1,
          justLocked: true,
          sawBendRamp: true,
          lockedErrorCents: roundedErr,
        };
      }

      return {
        zone: 'in-tune',
        centsAboveBase,
        centsError,
        holdProgress,
        justLocked: false,
        sawBendRamp: this.sawBendRamp,
        lockedErrorCents: null,
      };
    }

    // Left the target band before holding long enough
    this.inZoneSinceMs = null;
    this.lastInZoneMs = null;
    this.zoneErrors = [];

    return {
      zone: centsError > this.toleranceCents ? 'sharp' : 'below',
      centsAboveBase,
      centsError,
      holdProgress: 0,
      justLocked: false,
      sawBendRamp: this.sawBendRamp,
      lockedErrorCents: null,
    };
  }
}
