import type { ChordVoicingSpec } from './openChords';
import { formatEighthSlotLabel } from './practiceActivity';

export type StrumAction = 'D' | 'U' | 'X' | '-';

export type StrumPracticeMode = 'muted' | 'single' | 'progression';

/** Voicing descriptor representing all 6 strings lightly muted for pure rhythm strumming practice. */
export const MUTED_FRETBOARD_VOICING: ChordVoicingSpec = {
  id: 'muted',
  name: 'Muted Strings',
  rootPc: -1,
  frets: [null, null, null, null, null, null],
  fingers: [null, null, null, null, null, null],
  pitchClasses: [],
};

export interface StrummingPattern {
  readonly id: string;
  /** 1-based popularity rank (1 = most popular guitar strumming pattern). */
  readonly rank: number;
  readonly name: string;
  readonly style: string;
  /** 8 eighth-note slots across a 4/4 bar: `1 & 2 & 3 & 4 &`. */
  readonly slots: readonly [
    StrumAction,
    StrumAction,
    StrumAction,
    StrumAction,
    StrumAction,
    StrumAction,
    StrumAction,
    StrumAction,
  ];
}

export const STRUM_SLOT_LABELS = ['1', '&', '2', '&', '3', '&', '4', '&'] as const;

/**
 * The 12 most popular 4/4 guitar strumming patterns capturing ~95% of acoustic, pop,
 * folk, rock, reggae, country, and percussive rhythm playing — ordered by popularity.
 */
export const STRUMMING_PATTERNS: readonly StrummingPattern[] = [
  {
    id: 'island-pop',
    rank: 1,
    name: 'Island / Pop Strum',
    style: 'Pop · Acoustic',
    slots: ['D', '-', 'D', 'U', '-', 'U', 'D', 'U'],
  },
  {
    id: 'straight-8ths',
    rank: 2,
    name: 'Straight 8ths',
    style: 'Rock · Indie',
    slots: ['D', 'U', 'D', 'U', 'D', 'U', 'D', 'U'],
  },
  {
    id: 'folk-boom-chick',
    rank: 3,
    name: 'Folk / Country Basic',
    style: 'Folk · Country',
    slots: ['D', '-', 'D', 'U', 'D', '-', 'D', 'U'],
  },
  {
    id: 'quarter-ballad',
    rank: 4,
    name: 'Quarter-Note Ballad',
    style: 'Ballad · Starter',
    slots: ['D', '-', 'D', '-', 'D', '-', 'D', '-'],
  },
  {
    id: 'driving-downstrokes',
    rank: 5,
    name: 'Driving 8th Downstrokes',
    style: 'Rock · Punk',
    slots: ['D', 'D', 'D', 'D', 'D', 'D', 'D', 'D'],
  },
  {
    id: 'acoustic-anthem',
    rank: 6,
    name: 'Acoustic Anthem',
    style: '90s Acoustic',
    slots: ['D', '-', 'D', 'U', '-', 'U', 'D', '-'],
  },
  {
    id: 'chuck-groove',
    rank: 7,
    name: 'Percussive Chuck Groove',
    style: 'Pop · Funk',
    slots: ['D', '-', 'X', 'U', '-', 'U', 'X', 'U'],
  },
  {
    id: 'pop-syncopation',
    rank: 8,
    name: 'Syncopated Pop',
    style: 'Modern Pop',
    slots: ['D', '-', 'D', '-', 'U', '-', 'D', 'U'],
  },
  {
    id: 'country-train',
    rank: 9,
    name: 'Country Train Beat',
    style: 'Country · Folk',
    slots: ['D', '-', 'D', 'U', 'D', 'U', 'D', 'U'],
  },
  {
    id: 'reggae-skank',
    rank: 10,
    name: 'Offbeat Skank',
    style: 'Reggae · Ska',
    slots: ['-', 'U', '-', 'U', '-', 'U', '-', 'U'],
  },
  {
    id: 'backbeat-mute',
    rank: 11,
    name: 'Backbeat Palm Chuck',
    style: 'R&B · Acoustic',
    slots: ['D', 'U', 'X', 'U', 'D', 'U', 'X', 'U'],
  },
  {
    id: 'push-groove',
    rank: 12,
    name: 'Anticipated Push',
    style: 'Rock · Singer',
    slots: ['D', '-', '-', 'U', 'D', 'U', 'D', 'U'],
  },
];

export const DEFAULT_STRUMMING_PATTERN_ID = STRUMMING_PATTERNS[0]!.id;

export function getStrummingPattern(id: string): StrummingPattern {
  return STRUMMING_PATTERNS.find((p) => p.id === id) ?? STRUMMING_PATTERNS[0]!;
}

/** Formats a strumming pattern as compact arrows for dropdown options (e.g. `↓ · ↓↑ · ↑↓↑`). */
export function formatStrumPatternArrows(slots: readonly StrumAction[]): string {
  return slots
    .map((s) => (s === 'D' ? '↓' : s === 'U' ? '↑' : s === 'X' ? '×' : '·'))
    .join(' ');
}

/** Returns indices `0..7` that require an actual strum (Down, Up, or Chuck). */
export function getRequiredStrumSlots(pattern: StrummingPattern): readonly number[] {
  const out: number[] = [];
  pattern.slots.forEach((action, idx) => {
    if (action !== '-') out.push(idx);
  });
  return out;
}

/**
 * Matches a detected pick/strum onset timestamp (ms) against the 8 eighth-note slot timestamps
 * of the current bar. Returns the matched slot index and whether it was an expected strum or
 * an accidental hit on a rest slot.
 */
export function matchOnsetToStrumSlot(
  onsetMs: number,
  slotTimesMs: readonly number[],
  slots: readonly StrumAction[],
  eighthMs: number,
): { readonly slotIndex: number; readonly kind: 'hit' | 'extra' } | null {
  if (slotTimesMs.length === 0) return null;
  const toleranceMs = Math.max(55, Math.min(135, eighthMs * 0.44));

  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = 0; i < slotTimesMs.length; i += 1) {
    const dist = Math.abs(onsetMs - slotTimesMs[i]!);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }

  if (bestIdx < 0 || bestDist > toleranceMs) return null;
  const action = slots[bestIdx] ?? '-';
  return {
    slotIndex: bestIdx,
    kind: action === '-' ? 'extra' : 'hit',
  };
}

/** Evaluates bar strumming accuracy % (`0..100`) from hit slots vs required slots and extra rest hits. */
export function computeStrumBarAccuracy(
  pattern: StrummingPattern,
  hitSlots: ReadonlySet<number>,
  extraSlots: ReadonlySet<number>,
): number {
  const required = getRequiredStrumSlots(pattern);
  if (required.length === 0) return 100;
  let hits = 0;
  for (const idx of required) {
    if (hitSlots.has(idx)) hits += 1;
  }
  const penalty = Math.min(hits, extraSlots.size * 0.5);
  return Math.max(0, Math.min(100, Math.round(((hits - penalty) / required.length) * 100)));
}

/**
 * Resolves the outgoing slot index just completed when entering `slotIdx`, including the
 * bar-wrap transition from the final slot (`4&` / index `7`) back to downbeat slot `0`.
 */
export function getCompletedStrumSlotIndex(
  slotIdx: number,
  slotCount: number,
  hasStartedFirstBar: boolean,
): number | null {
  if (slotIdx === 0) {
    return hasStartedFirstBar && slotCount > 0 ? slotCount - 1 : null;
  }
  return slotIdx > 0 ? slotIdx - 1 : null;
}

/**
 * Checks whether `prevSlot` was a required strum slot that went unhit, returning its slot
 * index and telemetry label (`"Strum <slot>"`) or `null` when satisfied or resting.
 */
export function evaluateMissedStrumSlot(
  slots: readonly StrumAction[],
  hitSlots: ReadonlySet<number>,
  prevSlot: number | null,
): { readonly slotIndex: number; readonly slotLabel: string } | null {
  if (prevSlot === null || prevSlot < 0 || prevSlot >= slots.length) return null;
  if (slots[prevSlot] === '-' || hitSlots.has(prevSlot)) return null;
  return {
    slotIndex: prevSlot,
    slotLabel: `Strum ${formatEighthSlotLabel(prevSlot)}`,
  };
}
