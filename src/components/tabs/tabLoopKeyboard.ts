import type { TabLoopRange, TabPos } from '../../audio/guitarSynth';
import { findTabBarByIndex } from '../../domain/tabBars';
import type { TabBar } from '../../domain/tabModel';

export interface LoopSliderMetrics {
  readonly positions: readonly TabPos[];
  readonly startIdx: number;
  readonly endIdx: number;
}

function comparePos(a: TabPos, b: TabPos): number {
  return a.bar !== b.bar ? a.bar - b.bar : a.step - b.step;
}

/** Flattens playable column positions across bars in score order for keyboard loop stepping. */
export function buildLoopHandlePositions(bars: readonly TabBar[]): TabPos[] {
  const positions: TabPos[] = [];
  const first = bars[0];
  if (first && (first.columns[0]?.stepInBar ?? 0) > 0) {
    positions.push({ bar: first.index, step: 0 });
  }
  for (const bar of bars) {
    if (bar.columns.length === 0) {
      positions.push({ bar: bar.index, step: 0 });
      continue;
    }
    for (const col of bar.columns) {
      positions.push({ bar: bar.index, step: col.stepInBar });
    }
  }
  const last = bars.at(-1);
  if (last && (positions.at(-1)?.step ?? 0) < last.stepsPerBar - 1) {
    positions.push({ bar: last.index, step: last.stepsPerBar - 1 });
  }
  return positions;
}

/** Include leading rests and the full final beat, even when the TAB has sparse columns. */
export function createWholeTabLoopRange(bars: readonly TabBar[]): TabLoopRange | null {
  const first = bars[0];
  const last = bars.at(-1);
  if (!first || !last) return null;
  return {
    startBar: first.index,
    startStep: 0,
    endBar: last.index,
    endStep: Math.max(0, last.stepsPerBar - 1),
  };
}

export function isWholeTabLoopRange(bars: readonly TabBar[], range: TabLoopRange | null): boolean {
  if (!range || range.startStep !== 0 || range.startBar !== bars[0]?.index) return false;
  const last = bars.at(-1);
  return last !== undefined && range.endBar === last.index && range.endStep === Math.max(0, last.stepsPerBar - 1);
}

/** Constrain saved A–B bounds to the current score after edits or a track switch. */
export function clampTabLoopRange(
  bars: readonly TabBar[],
  range: TabLoopRange | null,
  wholeBars = false,
): TabLoopRange | null {
  if (!range || bars.length === 0) return null;
  const first = bars[0]!;
  const last = bars[bars.length - 1]!;
  const startBar = Math.max(first.index, Math.min(last.index, range.startBar));
  const endBar = Math.max(startBar, Math.min(last.index, range.endBar));
  const start = findTabBarByIndex(bars, startBar) ?? first;
  const end = findTabBarByIndex(bars, endBar) ?? last;
  const startStep = wholeBars ? 0 : Math.max(0, Math.min(start.stepsPerBar - 1, range.startStep));
  const endStep = Math.max(
    startBar === endBar ? startStep : 0,
    wholeBars ? end.stepsPerBar - 1 : Math.min(end.stepsPerBar - 1, range.endStep),
  );
  return { startBar, startStep, endBar, endStep };
}

function resolveNearestIndex(positions: readonly TabPos[], target: TabPos): number {
  if (positions.length === 0) return 0;
  for (let i = 0; i < positions.length; i += 1) {
    if (comparePos(positions[i]!, target) >= 0) return i;
  }
  return positions.length - 1;
}

function resolveEndIndex(positions: readonly TabPos[], target: TabPos): number {
  const idx = resolveNearestIndex(positions, target);
  if (idx > 0 && positions[idx]!.bar > target.bar && positions[idx - 1]!.bar === target.bar) {
    return idx - 1;
  }
  return idx;
}

function resolveEndBarIndex(positions: readonly TabPos[], endBar: number): number {
  for (let i = positions.length - 1; i >= 0; i -= 1) {
    if (positions[i]!.bar <= endBar) return i;
  }
  return 0;
}

/** Computes flat slider bounds and indices for the current A-B loop range. */
export function getLoopSliderMetrics(
  bars: readonly TabBar[],
  loopRange: TabLoopRange,
  wholeBars = false,
): LoopSliderMetrics {
  if (wholeBars) {
    const positions = bars.map((b) => ({ bar: b.index, step: 0 }));
    const startIdx = resolveNearestIndex(positions, { bar: loopRange.startBar, step: 0 });
    const endIdx = Math.max(startIdx, resolveEndBarIndex(positions, loopRange.endBar));
    return { positions, startIdx, endIdx };
  }
  const positions = buildLoopHandlePositions(bars);
  const startIdx = resolveNearestIndex(positions, {
    bar: loopRange.startBar,
    step: loopRange.startStep,
  });
  const endIdx = Math.max(
    startIdx,
    resolveEndIndex(positions, { bar: loopRange.endBar, step: loopRange.endStep }),
  );
  return { positions, startIdx, endIdx };
}

function findBarBoundaryIndex(
  positions: readonly TabPos[],
  currentIdx: number,
  barDelta: -1 | 1,
): number {
  const curBar = positions[currentIdx]?.bar;
  if (curBar === undefined) return currentIdx;
  const targetBar = curBar + barDelta;
  if (barDelta < 0) {
    for (let i = currentIdx - 1; i >= 0; i -= 1) {
      if (positions[i]!.bar <= targetBar) return i;
    }
    return 0;
  }
  for (let i = currentIdx + 1; i < positions.length; i += 1) {
    if (positions[i]!.bar >= targetBar) return i;
  }
  return positions.length - 1;
}

/**
 * Adjusts loop start or end boundary from a keyboard event (`ArrowLeft`/`ArrowRight`/`Home`/`End`/
 * `PageUp`/`PageDown`), keeping `start <= end`. Returns `null` when the key is unhandled or no-op.
 */
export function adjustTabLoopRangeByKey(
  bars: readonly TabBar[],
  loopRange: TabLoopRange,
  edge: 'start' | 'end',
  key: string,
  wholeBars = false,
): TabLoopRange | null {
  const { positions, startIdx, endIdx } = getLoopSliderMetrics(bars, loopRange, wholeBars);
  if (positions.length === 0) return null;

  const currentIdx = edge === 'start' ? startIdx : endIdx;
  const minIdx = edge === 'start' ? 0 : startIdx;
  const maxIdx = edge === 'start' ? endIdx : positions.length - 1;

  let rawNext: number;
  switch (key) {
    case 'ArrowLeft':
      rawNext = currentIdx - 1;
      break;
    case 'ArrowRight':
      rawNext = currentIdx + 1;
      break;
    case 'PageUp':
      rawNext = findBarBoundaryIndex(positions, currentIdx, -1);
      break;
    case 'PageDown':
      rawNext = findBarBoundaryIndex(positions, currentIdx, 1);
      break;
    case 'Home':
      rawNext = minIdx;
      break;
    case 'End':
      rawNext = maxIdx;
      break;
    default:
      return null;
  }

  const clampedIdx = Math.max(minIdx, Math.min(maxIdx, rawNext));
  const nextPos = positions[clampedIdx];
  if (!nextPos) return null;

  const nextStart = edge === 'start' ? nextPos : positions[startIdx]!;
  const nextEnd = edge === 'end' ? nextPos : positions[endIdx]!;
  const endStep = wholeBars
    ? Math.max(0, (findTabBarByIndex(bars, nextEnd.bar)?.stepsPerBar ?? 1) - 1)
    : nextEnd.step;
  const startStep = wholeBars ? 0 : nextStart.step;

  if (
    nextStart.bar === loopRange.startBar &&
    startStep === loopRange.startStep &&
    nextEnd.bar === loopRange.endBar &&
    endStep === loopRange.endStep
  ) {
    return null;
  }

  return {
    startBar: nextStart.bar,
    startStep,
    endBar: nextEnd.bar,
    endStep,
  };
}
