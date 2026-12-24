import type { TabBar, TabColumn } from './tabModel';

export interface TabBarCounter {
  readonly current: number;
  readonly total: number;
  readonly barCount: number;
}

export interface TabLoopSpanRange {
  readonly startBar: number;
  readonly startStep: number;
  readonly endBar: number;
  readonly endStep: number;
}

/** Looks up the bar matching `barIndex`, checking the fast direct slot before scanning. */
export function findTabBarByIndex(bars: readonly TabBar[], barIndex: number): TabBar | undefined {
  if (bars.length === 0) return undefined;
  if (!Number.isFinite(barIndex)) return bars[0];
  const direct = bars[barIndex];
  if (direct && direct.index === barIndex) return direct;
  const matched = bars.find((b) => b.index === barIndex);
  if (matched) return matched;
  const clamped = Math.max(0, Math.min(bars.length - 1, Math.trunc(barIndex)));
  return bars[clamped];
}

/** Print the first meter of an excerpt and any changes, independent of line breaks. */
export function tabTimeSignatureLabel(bar: TabBar, previous?: TabBar): string | undefined {
  const { beats = 4, beatType = 4 } = bar;
  if (previous && beats === (previous.beats ?? 4) && beatType === (previous.beatType ?? 4)) return;
  return `${beats}/${beatType}`;
}

/** Resolves the printed 1-based measure number for a 0-based `barIndex`. */
export function resolveTabBarNumber(bars: readonly TabBar[], barIndex: number): number {
  const bar = findTabBarByIndex(bars, barIndex);
  if (!bar) {
    return Number.isFinite(barIndex) ? Math.max(1, Math.trunc(barIndex) + 1) : 1;
  }
  return bar.barNumber ?? bar.index + 1;
}

/**
 * Resolves `{ current, total, barCount }` in printed measure-number coordinates so offset
 * excerpts (e.g. Bars 57–72) never mix a printed `barNumber` numerator with an array-length denominator.
 */
export function resolveTabBarCounter(
  bars: readonly TabBar[],
  activeBarIndex: number,
): TabBarCounter {
  const barCount = bars.length;
  if (barCount === 0) return { current: 1, total: 1, barCount: 0 };

  const current = resolveTabBarNumber(bars, activeBarIndex);
  let maxBar = current;
  for (let i = 0; i < barCount; i += 1) {
    const bar = bars[i]!;
    const num = bar.barNumber ?? bar.index + 1;
    if (num > maxBar) maxBar = num;
  }
  return { current, total: maxBar, barCount };
}

/**
 * Resolves the active bar counter for a study session, preferring `tabBars` printed
 * bar numbers when present and falling back to `timelineBars` for non-tab studies.
 */
export function resolveStudyBarCounter(
  tabBars: readonly TabBar[] | undefined,
  timelineBars: readonly { index: number }[],
  activeBarIndex: number,
): TabBarCounter {
  if (tabBars && tabBars.length > 0) {
    return resolveTabBarCounter(tabBars, activeBarIndex);
  }
  const barCount = timelineBars.length;
  if (barCount === 0) return { current: 1, total: 1, barCount: 0 };
  const current = Number.isFinite(activeBarIndex)
    ? Math.max(1, Math.trunc(activeBarIndex) + 1)
    : 1;
  const lastIndex = timelineBars[barCount - 1]?.index ?? barCount - 1;
  return { current, total: Math.max(current, lastIndex + 1, barCount), barCount };
}

/** Formats a loop range as printed 1-based `bar.step` endpoints. */
export function formatTabLoopSpan(
  bars: readonly TabBar[],
  range: TabLoopSpanRange,
): { readonly from: string; readonly to: string } {
  const startNum = resolveTabBarNumber(bars, range.startBar);
  const endNum = resolveTabBarNumber(bars, range.endBar);
  return {
    from: `${startNum}.${range.startStep + 1}`,
    to: `${endNum}.${range.endStep + 1}`,
  };
}

/** Blank imported measures let notes ring across them. Explicit rests end the hold. */
export function isBlankBar(bar: TabBar): boolean {
  return bar.columns.every(column => !column.notes.length && !column.restDurationSteps);
}

export function previousNonBlankBar(bars: readonly TabBar[], before: number): number {
  let index = before - 1;
  while (index >= 0 && bars[index] && isBlankBar(bars[index]!)) index--;
  return index;
}

/** Finds the first non-blank bar strictly after `after`, or `bars.length` if none exists. */
export function nextNonBlankBar(bars: readonly TabBar[], after: number): number {
  let index = after + 1;
  while (index < bars.length && bars[index] && isBlankBar(bars[index]!)) index++;
  return index;
}

/** Creates an empty playable guitar measure with cleanly indexed columns. */
export function createEmptyBar(
  barIndex: number,
  beats = 4,
  stepsPerBar = 16,
  opts?: { section?: string; bpm?: number; beatType?: TabBar['beatType'] },
): TabBar {
  const safeBeats = Math.max(1, Math.min(128, Math.round(beats)));
  const safeSteps = Math.max(1, Math.min(4096, Math.round(stepsPerBar)));
  const columns: TabColumn[] = [];
  for (let s = 0; s < safeSteps; s++) {
    columns.push({
      id: `b${barIndex}-s${s}`,
      barIndex,
      stepInBar: s,
      notes: [],
      isPalmMuted: false,
    });
  }
  return {
    index: barIndex,
    barNumber: barIndex + 1,
    beats: safeBeats,
    ...(opts?.beatType ? { beatType: opts.beatType } : {}),
    stepsPerBar: safeSteps,
    columns,
    ...(opts?.section ? { section: opts.section } : {}),
    ...(opts?.bpm ? { bpm: opts.bpm } : {}),
  };
}

/** Re-indexes bars and column IDs immutably after insertions, deletions, or duplicates. */
export function reindexBars(bars: readonly TabBar[], firstNumber = 1): TabBar[] {
  return bars.map((bar, barIndex) => ({
    ...bar,
    index: barIndex,
    barNumber: barIndex + firstNumber,
    columns: bar.columns.map((col, stepInBar) => ({
      ...col,
      id: `b${barIndex}-s${stepInBar}`,
      barIndex,
      stepInBar,
      isPalmMuted: col.notes.some((n) => n.technique === 'pm') || col.isPalmMuted,
    })),
  }));
}

const VALID_REST_SIXTEENTHS = [24, 16, 12, 8, 6, 4, 3, 2, 1.5, 1, 0.75, 0.5] as const;

function isMusicalRestSteps(stepCount: number, sixteenthsPerStep: number): boolean {
  const sixteenths = stepCount * sixteenthsPerStep;
  return VALID_REST_SIXTEENTHS.some((valid) => Math.abs(valid - sixteenths) < 1e-6);
}

/** Decomposes a gap into standard musical rest durations aligned to beat boundaries. */
export function splitRestSteps(
  startStep: number,
  capacitySteps: number,
  bar: TabBar,
): Array<{ step: number; durationSteps: number }> {
  const beats = Math.max(1, bar.beats ?? 4);
  const beatType = bar.beatType ?? 4;
  const totalSixteenths = (beats * 16) / beatType;
  const sixteenthsPerStep = totalSixteenths / Math.max(1, bar.stepsPerBar);
  const stepsPerBeat = bar.stepsPerBar / beats;

  const chunks: Array<{ step: number; durationSteps: number }> = [];
  let cursor = startStep;

  while (cursor < capacitySteps) {
    const remaining = capacitySteps - cursor;
    // If off a beat boundary, finish the current beat first when that slice is a clean musical rest.
    const beatOffset = Number.isInteger(stepsPerBeat) && stepsPerBeat > 1 ? cursor % stepsPerBeat : 0;
    const toNextBeat = beatOffset > 0 ? stepsPerBeat - beatOffset : 0;
    if (
      toNextBeat > 0 &&
      toNextBeat < remaining &&
      isMusicalRestSteps(toNextBeat, sixteenthsPerStep)
    ) {
      chunks.push({ step: cursor, durationSteps: toNextBeat });
      cursor += toNextBeat;
      continue;
    }

    let chosen = 0;
    for (const validSixteenths of VALID_REST_SIXTEENTHS) {
      const candidateSteps = validSixteenths / sixteenthsPerStep;
      const rounded = Math.round(candidateSteps);
      if (
        rounded >= 1 &&
        rounded <= remaining &&
        Math.abs(candidateSteps - rounded) < 1e-6
      ) {
        chosen = rounded;
        break;
      }
    }
    const dur = chosen > 0 ? chosen : 1;
    chunks.push({ step: cursor, durationSteps: dur });
    cursor += dur;
  }

  return chunks;
}

function writeRestChunksInGap(
  columns: TabColumn[],
  bar: TabBar,
  from: number,
  to: number,
): void {
  let cursor = from;
  while (cursor < to) {
    if (columns[cursor]?.notes.length) {
      cursor += 1;
      continue;
    }
    let segEnd = cursor;
    while (segEnd < to && !columns[segEnd]?.notes.length) {
      segEnd += 1;
    }
    for (const rest of splitRestSteps(cursor, segEnd, bar)) {
      const target = columns[rest.step];
      if (target && !target.notes.length) {
        columns[rest.step] = { ...target, restDurationSteps: rest.durationSteps };
      }
    }
    cursor = segEnd;
  }
}

/**
 * Clears any explicit rests overlapping `[start, end)` and cleanly splits their unplayed
 * leading and trailing remainders without overwriting columns that contain notes.
 */
export function clearOverlappingRests(
  columns: readonly TabColumn[],
  bar: TabBar,
  start: number,
  end: number,
): TabColumn[] {
  const clampedStart = Math.max(0, Math.min(bar.stepsPerBar, start));
  const clampedEnd = Math.max(clampedStart, Math.min(bar.stepsPerBar, end));
  const next = [...columns];
  for (const col of columns) {
    if (!col.restDurationSteps || col.stepInBar >= clampedEnd) continue;
    const restEnd = Math.min(col.stepInBar + col.restDurationSteps, bar.stepsPerBar);
    if (restEnd <= clampedStart) continue;
    next[col.stepInBar] = { ...next[col.stepInBar]!, restDurationSteps: undefined };
    if (col.stepInBar < clampedStart) {
      writeRestChunksInGap(next, bar, col.stepInBar, clampedStart);
    }
    if (clampedEnd < restEnd) {
      writeRestChunksInGap(next, bar, clampedEnd, restEnd);
    }
  }
  return next;
}
