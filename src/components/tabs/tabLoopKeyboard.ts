import type { TabLoopRange, TabPos } from '../../audio/guitarSynth';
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
  for (const bar of bars) {
    if (bar.columns.length === 0) {
      positions.push({ bar: bar.index, step: 0 });
      continue;
    }
    for (const col of bar.columns) {
      positions.push({ bar: bar.index, step: col.stepInBar });
    }
  }
  return positions;
}

/** Creates a default 1-bar loop range anchored at `preferredBarIndex` (clamped to available bars). */
export function createDefaultTabLoopRange(
  bars: readonly TabBar[],
  preferredBarIndex: number,
): TabLoopRange | null {
  if (bars.length === 0) return null;
  const clampedIdx = Math.max(0, Math.min(bars.length - 1, preferredBarIndex));
  const bar = bars.find((b) => b.index === preferredBarIndex) ?? bars[clampedIdx];
  if (!bar) return null;
  const firstStep = bar.columns[0]?.stepInBar ?? 0;
  const lastStep =
    bar.columns.length > 0
      ? bar.columns[bar.columns.length - 1]!.stepInBar
      : Math.max(0, bar.stepsPerBar - 1);
  return {
    startBar: bar.index,
    startStep: firstStep,
    endBar: bar.index,
    endStep: Math.max(firstStep, lastStep),
  };
}

function resolveNearestIndex(positions: readonly TabPos[], target: TabPos): number {
  if (positions.length === 0) return 0;
  for (let i = 0; i < positions.length; i += 1) {
    if (comparePos(positions[i]!, target) >= 0) return i;
  }
  return positions.length - 1;
}

/** Computes flat slider bounds and indices for the current A-B loop range. */
export function getLoopSliderMetrics(
  bars: readonly TabBar[],
  loopRange: TabLoopRange,
): LoopSliderMetrics {
  const positions = buildLoopHandlePositions(bars);
  const startIdx = resolveNearestIndex(positions, {
    bar: loopRange.startBar,
    step: loopRange.startStep,
  });
  const endIdx = Math.max(
    startIdx,
    resolveNearestIndex(positions, { bar: loopRange.endBar, step: loopRange.endStep }),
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
): TabLoopRange | null {
  const { positions, startIdx, endIdx } = getLoopSliderMetrics(bars, loopRange);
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

  if (
    nextStart.bar === loopRange.startBar &&
    nextStart.step === loopRange.startStep &&
    nextEnd.bar === loopRange.endBar &&
    nextEnd.step === loopRange.endStep
  ) {
    return null;
  }

  return {
    startBar: nextStart.bar,
    startStep: nextStart.step,
    endBar: nextEnd.bar,
    endStep: nextEnd.step,
  };
}
