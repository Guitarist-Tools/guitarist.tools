import type { ExerciseDefinition } from './exerciseLibrary';
import type { Subdivision } from './types';

export type RhythmPatternId =
  | 'gallop'
  | 'reverse-gallop'
  | 'downpicking'
  | 'sixteenths'
  | 'speed-bursts'
  | 'stop-start'
  | 'triplets';

export type TimingGrade = 'tight' | 'close' | 'off';

export type TimingDirection = 'on' | 'early' | 'late';

export interface RhythmPattern {
  id: RhythmPatternId;
  title: string;
  shortLabel: string;
  subtitle: string;
  linkedExerciseId: string;
  defaultBpm: number;
  graduationBpm: number;
  subdivision: Subdivision;
  /** Active 16th-note (or triplet) slots within each beat (0 = beat, 1 = e/trip, 2 = &/let, 3 = a). */
  activeSlotsPerBeat: readonly number[];
  /** Optional bar-level active slots (0..slotsPerBar-1) when beats differ across the bar. */
  activeSlotsInBar?: readonly number[];
  /** Slots per 4/4 bar: 16 for 8th/16th patterns, 12 for triplet chugs. */
  slotsPerBar?: 12 | 16;
  /** Picking label for each slot in a beat (length 4 for 16-slot, length 3 for 12-slot). */
  slotLabels: readonly string[];
  /** Optional full-bar picking labels when beats differ across the bar. */
  barSlotLabels?: readonly string[];
  coachingTip: string;
}

export interface ScheduledTarget {
  id: number;
  barIndex: number;
  slotInBar: number; // 0..15
  audioTime: number;
}

export interface HitJudgment {
  targetId: number;
  barIndex: number;
  slotInBar: number;
  hitTime: number;
  targetTime: number;
  deltaMs: number;
  grade: TimingGrade;
  direction: TimingDirection;
}

export interface RhythmTimingStats {
  totalHits: number;
  tightCount: number;
  closeCount: number;
  offCount: number;
  earlyCount: number;
  lateCount: number;
  tightPercent: number;
  onGridPercent: number;
  avgOffsetMs: number;
  currentStreak: number;
  bestStreak: number;
}

export interface BarCycleConfig {
  playBars: number;
  restBars: number;
}

export interface BarPhaseInfo {
  mode: 'play' | 'rest';
  barInPhase: number;
  phaseLength: number;
}

export const BAR_CYCLE_PRESETS: readonly { label: string; playBars: number; restBars: number }[] = [
  { label: 'Continuous', playBars: 4, restBars: 0 },
  { label: '2 Play · 1 Rest', playBars: 2, restBars: 1 },
  { label: '2 Play · 2 Rest', playBars: 2, restBars: 2 },
  { label: '4 Play · 1 Rest', playBars: 4, restBars: 1 },
];

/** Determines whether a given 0-based bar index is an active PLAY bar or a REST bar. */
export function getBarPhase(barIndex: number, playBars: number, restBars: number): BarPhaseInfo {
  const safePlay = Math.max(1, Math.round(playBars));
  const safeRest = Math.max(0, Math.round(restBars));
  if (safeRest === 0) {
    return {
      mode: 'play',
      barInPhase: (barIndex % safePlay) + 1,
      phaseLength: safePlay,
    };
  }
  const cycleLen = safePlay + safeRest;
  const pos = ((barIndex % cycleLen) + cycleLen) % cycleLen;
  if (pos < safePlay) {
    return {
      mode: 'play',
      barInPhase: pos + 1,
      phaseLength: safePlay,
    };
  }
  return {
    mode: 'rest',
    barInPhase: pos - safePlay + 1,
    phaseLength: safeRest,
  };
}

export const TIGHT_WINDOW_MS = 25;
export const CLOSE_WINDOW_MS = 55;

export const RHYTHM_PATTERNS: readonly RhythmPattern[] = [
  {
    id: 'gallop',
    title: 'Gallop',
    shortLabel: 'Gallop (1 · & a)',
    subtitle: '',
    linkedExerciseId: 'tech-nwobhm-gallop',
    defaultBpm: 135,
    graduationBpm: 165,
    subdivision: 4,
    activeSlotsPerBeat: [0, 2, 3],
    slotLabels: ['D', '·', 'D', 'U'],
    coachingTip: 'Watch your waveform peaks align on slots 1, &, and a — keep the gap after beat 1 clean and snappy.',
  },
  {
    id: 'reverse-gallop',
    title: 'Reverse Gallop',
    shortLabel: 'Reverse (1 e & ·)',
    subtitle: 'Thrash & Maiden gallop inversion: two 16ths followed by an 8th (D-U-D ·).',
    linkedExerciseId: 'tech-nwobhm-gallop',
    defaultBpm: 125,
    graduationBpm: 160,
    subdivision: 4,
    activeSlotsPerBeat: [0, 1, 2],
    slotLabels: ['D', 'U', 'D', '·'],
    coachingTip: 'Snap the quick D-U pair right on the downbeat, then leave a crisp 16th-note pocket before the next beat.',
  },
  {
    id: 'downpicking',
    title: 'Metallica Downpicking',
    shortLabel: '8ths (1 & 2 &)',
    subtitle: 'Relentless palm-muted 8th-note downstrokes locked tight to the grid.',
    linkedExerciseId: 'tech-metallica-downpicking',
    defaultBpm: 155,
    graduationBpm: 190,
    subdivision: 2,
    activeSlotsPerBeat: [0, 2],
    slotLabels: ['D', '·', 'D', '·'],
    coachingTip: 'Keep every "&" hit dead center between beats — rushing the upbeat is the #1 fast-downpicking trap.',
  },
  {
    id: 'sixteenths',
    title: '16th-Note Alternate Picking',
    shortLabel: '16ths (1 e & a)',
    subtitle: 'Continuous four-notes-per-beat alternate picking synchronization.',
    linkedExerciseId: 'tech-16th-alt-picking',
    defaultBpm: 80,
    graduationBpm: 110,
    subdivision: 4,
    activeSlotsPerBeat: [0, 1, 2, 3],
    slotLabels: ['D', 'U', 'D', 'U'],
    coachingTip: 'Check that all four spikes per beat have equal spacing and height - zero lopsided triplet feel.',
  },
  {
    id: 'speed-bursts',
    title: 'Speed Bursts',
    shortLabel: 'Bursts (8ths -> 16ths)',
    subtitle: 'Two beats of driving 8th-note chugs launching into a two-beat 16th-note burst.',
    linkedExerciseId: 'tech-thrash-speed-bursts',
    defaultBpm: 120,
    graduationBpm: 165,
    subdivision: 4,
    activeSlotsPerBeat: [0, 1, 2, 3],
    activeSlotsInBar: [0, 2, 4, 6, 8, 9, 10, 11, 12, 13, 14, 15],
    slotLabels: ['D', 'U', 'D', 'U'],
    barSlotLabels: ['D', '·', 'D', '·', 'D', '·', 'D', '·', 'D', 'U', 'D', 'U', 'D', 'U', 'D', 'U'],
    coachingTip: 'Stay relaxed during beats 1-2 so the jump into 16ths on beat 3 snaps cleanly without rushing.',
  },
  {
    id: 'stop-start',
    title: 'Stop-Start Muting',
    shortLabel: 'Stop-Start (Mute)',
    subtitle: 'Two-beat thrash gallop into a beat 3 stab and dead-silent palm-muted stop on beat 4.',
    linkedExerciseId: 'tech-thrash-stop-start',
    defaultBpm: 130,
    graduationBpm: 175,
    subdivision: 4,
    activeSlotsPerBeat: [0, 2, 3],
    activeSlotsInBar: [0, 2, 3, 4, 6, 7, 8],
    slotLabels: ['D', '·', 'D', 'U'],
    barSlotLabels: ['D', '·', 'D', 'U', 'D', '·', 'D', 'U', 'D', '·', '·', '·', '·', '·', '·', '·'],
    coachingTip: 'Kill all string ring right after beat 3 so beat 4 stays completely silent with zero stray triggers.',
  },
  {
    id: 'triplets',
    title: 'Triplet Chugs',
    shortLabel: 'Triplets (1 trip let)',
    subtitle: 'Three-notes-per-beat thrash triplet chugging across 4/4 bars.',
    linkedExerciseId: 'tech-thrash-triplets',
    defaultBpm: 125,
    graduationBpm: 170,
    subdivision: 3,
    slotsPerBar: 12,
    activeSlotsPerBeat: [0, 1, 2],
    slotLabels: ['D', 'U', 'D'],
    barSlotLabels: ['D', 'U', 'D', 'U', 'D', 'U', 'D', 'U', 'D', 'U', 'D', 'U'],
    coachingTip: 'Accent each downbeat cleanly while alternating picking direction across every triplet group.',
  },
];

export function getRhythmPattern(id: RhythmPatternId): RhythmPattern {
  return RHYTHM_PATTERNS.find((p) => p.id === id) ?? RHYTHM_PATTERNS[0]!;
}

/** Built-ins retain curriculum BPM history. Copies share one ID with their automatic takes. */
export function getRhythmBpmId(pattern: RhythmPattern, definition?: Pick<ExerciseDefinition, 'id' | 'trainer'>): string {
  return definition?.trainer === 'gallop-sync' && definition.id !== definition.trainer
    ? `exercise:gallop-sync:${definition.id}`
    : pattern.linkedExerciseId;
}

/** Returns the number of bar slots for `pattern` (16 for 8ths/16ths, 12 for triplets). */
export function getPatternSlotsPerBar(pattern: Pick<RhythmPattern, 'slotsPerBar'>): 12 | 16 {
  return pattern.slotsPerBar === 12 ? 12 : 16;
}

/** Returns the picking/rest label for a specific bar slot index. */
export function getPatternSlotLabel(pattern: RhythmPattern, slotInBar: number): string {
  const slotsPerBar = getPatternSlotsPerBar(pattern);
  const normalized = ((Math.floor(slotInBar) % slotsPerBar) + slotsPerBar) % slotsPerBar;
  if (pattern.barSlotLabels && pattern.barSlotLabels.length === slotsPerBar) {
    return pattern.barSlotLabels[normalized] ?? '·';
  }
  const slotsPerBeat = slotsPerBar / 4;
  return pattern.slotLabels[normalized % slotsPerBeat] ?? '·';
}

/** Returns true if a bar slot (`0..slotsPerBar-1`) in a 4/4 bar is an expected hit for `pattern`. */
export function isTargetSlot(pattern: RhythmPattern, slotInBar: number): boolean {
  const slotsPerBar = getPatternSlotsPerBar(pattern);
  const normalized = ((Math.floor(slotInBar) % slotsPerBar) + slotsPerBar) % slotsPerBar;
  if (pattern.activeSlotsInBar) {
    return pattern.activeSlotsInBar.includes(normalized);
  }
  const slotsPerBeat = slotsPerBar / 4;
  const slotInBeat = normalized % slotsPerBeat;
  return pattern.activeSlotsPerBeat.includes(slotInBeat);
}

/** Classifies a millisecond timing error (`hit - target`) into grade and early/late direction. */
export function gradeHitOffset(deltaMs: number): { grade: TimingGrade; direction: TimingDirection } {
  const abs = Math.abs(deltaMs);
  if (abs <= TIGHT_WINDOW_MS) {
    return { grade: 'tight', direction: 'on' };
  }
  const direction: TimingDirection = deltaMs < 0 ? 'early' : 'late';
  return {
    grade: abs <= CLOSE_WINDOW_MS ? 'close' : 'off',
    direction,
  };
}

/** Computes an adaptive attack debounce window (seconds) so fast 16th/triplet chugs never drop notes. */
export function computeDebounceSec(bpm: number, slotsPerBar: 12 | 16 = 16): number {
  const slotsPerBeat = slotsPerBar / 4;
  const slotSec = 60 / Math.max(30, bpm) / slotsPerBeat;
  return Math.max(0.032, Math.min(0.075, slotSec * 0.52));
}

/** Computes asymmetric late/early matching windows (seconds) that prevent late hits from stealing upcoming slots. */
export function computeMatchWindows(
  bpm: number,
  slotsPerBar: 12 | 16 = 16,
): { maxLateSec: number; maxEarlySec: number } {
  const slotsPerBeat = slotsPerBar / 4;
  const slotSec = 60 / Math.max(30, bpm) / slotsPerBeat;
  return {
    maxLateSec: Math.min(0.24, slotSec * 0.72),
    maxEarlySec: Math.min(0.12, slotSec * 0.42),
  };
}

/** Matches a detected pick attack timestamp against the best unmatched scheduled target without stealing far-future slots. */
export function matchAttackToTarget(
  hitTimeSec: number,
  targets: readonly ScheduledTarget[],
  consumedTargetIds: ReadonlySet<number>,
  maxLateSec: number,
  maxEarlySec: number = maxLateSec,
): HitJudgment | null {
  let bestPast: { target: ScheduledTarget; delta: number } | null = null;
  let bestFuture: { target: ScheduledTarget; delta: number } | null = null;

  for (const target of targets) {
    if (consumedTargetIds.has(target.id)) continue;
    const delta = hitTimeSec - target.audioTime;
    if (delta >= 0 && delta <= maxLateSec) {
      if (!bestPast || delta < bestPast.delta) {
        bestPast = { target, delta };
      }
    } else if (delta < 0 && -delta <= maxEarlySec) {
      if (!bestFuture || -delta < -bestFuture.delta) {
        bestFuture = { target, delta };
      }
    }
  }

  // Only allow an early future match to beat an unconsumed past target when it is genuinely close to the upcoming beat.
  const nearEarlyLimit = Math.min(0.08, maxEarlySec * 0.7);
  const chosen =
    bestPast && bestFuture
      ? -bestFuture.delta <= nearEarlyLimit && -bestFuture.delta < bestPast.delta
        ? bestFuture
        : bestPast
      : (bestPast ?? bestFuture);

  if (!chosen) return null;
  const deltaMs = Math.round(chosen.delta * 1000);
  const { grade, direction } = gradeHitOffset(deltaMs);

  return {
    targetId: chosen.target.id,
    barIndex: chosen.target.barIndex,
    slotInBar: chosen.target.slotInBar,
    hitTime: hitTimeSec,
    targetTime: chosen.target.audioTime,
    deltaMs,
    grade,
    direction,
  };
}

/** Returns zeroed cumulative rhythm timing statistics for a fresh take. */
export function createEmptyTimingStats(): RhythmTimingStats {
  return {
    totalHits: 0,
    tightCount: 0,
    closeCount: 0,
    offCount: 0,
    earlyCount: 0,
    lateCount: 0,
    tightPercent: 0,
    onGridPercent: 0,
    avgOffsetMs: 0,
    currentStreak: 0,
    bestStreak: 0,
  };
}

/**
 * Updates cumulative session timing stats with a single graded hit without truncating history.
 * Tight and Close hits advance `currentStreak` and update monotonic `bestStreak`; Off-Grid hits reset `currentStreak` to 0.
 */
export function recordTimingHit(
  prev: RhythmTimingStats,
  judgment: Pick<HitJudgment, 'grade' | 'direction' | 'deltaMs'>,
): RhythmTimingStats {
  const totalHits = prev.totalHits + 1;
  const tightCount = prev.tightCount + (judgment.grade === 'tight' ? 1 : 0);
  const closeCount = prev.closeCount + (judgment.grade === 'close' ? 1 : 0);
  const offCount = prev.offCount + (judgment.grade === 'off' ? 1 : 0);
  const earlyCount = prev.earlyCount + (judgment.direction === 'early' ? 1 : 0);
  const lateCount = prev.lateCount + (judgment.direction === 'late' ? 1 : 0);
  const onGridHit = judgment.grade === 'tight' || judgment.grade === 'close';
  const currentStreak = onGridHit ? prev.currentStreak + 1 : 0;
  const bestStreak = Math.max(prev.bestStreak, currentStreak);
  const prevSum = prev.avgOffsetMs * prev.totalHits;

  return {
    totalHits,
    tightCount,
    closeCount,
    offCount,
    earlyCount,
    lateCount,
    tightPercent: Math.round((tightCount / totalHits) * 100),
    onGridPercent: Math.round(((tightCount + closeCount) / totalHits) * 100),
    avgOffsetMs: Math.round((prevSum + judgment.deltaMs) / totalHits),
    currentStreak,
    bestStreak,
  };
}

/** Breaks the active streak when a scheduled beat slot is missed or an unmatched stray hit occurs on a PLAY bar. */
export function recordTimingMiss(prev: RhythmTimingStats): RhythmTimingStats {
  if (prev.currentStreak === 0) return prev;
  return { ...prev, currentStreak: 0 };
}

/** Aggregates timing accuracy, average early/late drift, and streak metrics from hit history. */
export function computeTimingStats(judgments: readonly HitJudgment[]): RhythmTimingStats {
  if (judgments.length === 0) {
    return createEmptyTimingStats();
  }

  let tightCount = 0;
  let closeCount = 0;
  let offCount = 0;
  let earlyCount = 0;
  let lateCount = 0;
  let deltaSum = 0;
  let runningStreak = 0;
  let bestStreak = 0;

  for (const j of judgments) {
    deltaSum += j.deltaMs;
    if (j.grade === 'tight') {
      tightCount++;
      runningStreak++;
      if (runningStreak > bestStreak) bestStreak = runningStreak;
    } else if (j.grade === 'close') {
      closeCount++;
      runningStreak++;
      if (runningStreak > bestStreak) bestStreak = runningStreak;
    } else {
      offCount++;
      runningStreak = 0;
    }

    if (j.direction === 'early') earlyCount++;
    else if (j.direction === 'late') lateCount++;
  }

  const totalHits = judgments.length;
  return {
    totalHits,
    tightCount,
    closeCount,
    offCount,
    earlyCount,
    lateCount,
    tightPercent: Math.round((tightCount / totalHits) * 100),
    onGridPercent: Math.round(((tightCount + closeCount) / totalHits) * 100),
    avgOffsetMs: Math.round(deltaSum / totalHits),
    currentStreak: runningStreak,
    bestStreak,
  };
}
