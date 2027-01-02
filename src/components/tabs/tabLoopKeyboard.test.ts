import { describe, expect, it } from 'vitest';
import type { TabBar } from '../../domain/tabModel';
import {
  adjustTabLoopRangeByKey,
  createWholeTabLoopRange,
  isWholeTabLoopRange,
  getLoopSliderMetrics,
} from './tabLoopKeyboard';

function makeBars(): TabBar[] {
  return [
    {
      index: 0,
      beats: 4,
      beatType: 4,
      stepsPerBar: 4,
      columns: [
        { id: 'c0-0', barIndex: 0, stepInBar: 0, notes: [] },
        { id: 'c0-1', barIndex: 0, stepInBar: 1, notes: [] },
        { id: 'c0-2', barIndex: 0, stepInBar: 2, notes: [] },
        { id: 'c0-3', barIndex: 0, stepInBar: 3, notes: [] },
      ],
    },
    {
      index: 1,
      beats: 4,
      beatType: 4,
      stepsPerBar: 4,
      columns: [
        { id: 'c1-0', barIndex: 1, stepInBar: 0, notes: [] },
        { id: 'c1-1', barIndex: 1, stepInBar: 1, notes: [] },
      ],
    },
  ];
}

describe('tabLoopKeyboard', () => {
  it('nudges loop start/end across steps and bars while clamping start <= end', () => {
    const bars = makeBars();
    const initial = { startBar: 0, startStep: 1, endBar: 0, endStep: 3 };

    expect(adjustTabLoopRangeByKey(bars, initial, 'start', 'ArrowLeft')).toEqual({
      startBar: 0,
      startStep: 0,
      endBar: 0,
      endStep: 3,
    });

    expect(adjustTabLoopRangeByKey(bars, initial, 'end', 'ArrowRight')).toEqual({
      startBar: 0,
      startStep: 1,
      endBar: 1,
      endStep: 0,
    });

    // End cannot cross before start; Start cannot cross past end
    const tight = { startBar: 0, startStep: 2, endBar: 0, endStep: 2 };
    expect(adjustTabLoopRangeByKey(bars, tight, 'start', 'ArrowRight')).toBeNull();
    expect(adjustTabLoopRangeByKey(bars, tight, 'end', 'ArrowLeft')).toBeNull();

    // Home / End jump to valid slider bounds
    expect(adjustTabLoopRangeByKey(bars, initial, 'end', 'End')).toEqual({
      startBar: 0,
      startStep: 1,
      endBar: 1,
      endStep: 3,
    });
    expect(adjustTabLoopRangeByKey(bars, initial, 'start', 'Home')).toEqual({
      startBar: 0,
      startStep: 0,
      endBar: 0,
      endStep: 3,
    });

    const metrics = getLoopSliderMetrics(bars, initial);
    expect(metrics.positions).toHaveLength(7);
    expect(metrics.startIdx).toBe(1);
    expect(metrics.endIdx).toBe(3);
  });

  it('covers sparse and empty bars through the final beat, including keyboard edits', () => {
    expect(createWholeTabLoopRange([])).toBeNull();
    expect(isWholeTabLoopRange([], null)).toBe(false);
    const bars = makeBars();
    bars[0]!.columns = bars[0]!.columns.slice(1);
    const whole = { startBar: 0, startStep: 0, endBar: 1, endStep: 3 };
    expect(createWholeTabLoopRange(bars)).toEqual(whole);
    expect(isWholeTabLoopRange(bars, whole)).toBe(true);
    expect(isWholeTabLoopRange(bars, null)).toBe(false);
    expect(isWholeTabLoopRange(bars, { ...whole, startStep: 1 })).toBe(false);
    const shorter = { ...whole, endStep: 1 };
    expect(isWholeTabLoopRange(bars, shorter)).toBe(false);
    expect(adjustTabLoopRangeByKey(bars, whole, 'end', 'ArrowLeft')).toEqual(shorter);
    expect(adjustTabLoopRangeByKey(bars, shorter, 'end', 'End')).toEqual(whole);
    expect(adjustTabLoopRangeByKey(bars, whole, 'start', 'ArrowRight')).toEqual({ ...whole, startStep: 1 });

    const emptyBar: TabBar = { index: 3, beats: 3, beatType: 4, stepsPerBar: 12, columns: [] };
    expect(createWholeTabLoopRange([emptyBar])).toEqual({
      startBar: 3, startStep: 0, endBar: 3, endStep: 11,
    });
  });

  it('steps by whole bars in hybrid mode and keeps sparse intermediate end handles inside their bar', () => {
    const bars: TabBar[] = [
      { index: 0, beats: 4, beatType: 4, stepsPerBar: 8, columns: [{ id: 'a0', barIndex: 0, stepInBar: 0, notes: [] }] },
      { index: 1, beats: 4, beatType: 4, stepsPerBar: 8, columns: [{ id: 'b0', barIndex: 1, stepInBar: 0, notes: [] }] },
      { index: 2, beats: 4, beatType: 4, stepsPerBar: 8, columns: [{ id: 'c0', barIndex: 2, stepInBar: 0, notes: [] }] },
    ];
    const whole = createWholeTabLoopRange(bars)!;
    // Hybrid whole-bar stepping moves start/end strictly by bar boundaries.
    expect(adjustTabLoopRangeByKey(bars, whole, 'end', 'ArrowLeft', true)).toEqual({
      startBar: 0, startStep: 0, endBar: 1, endStep: 7,
    });
    expect(adjustTabLoopRangeByKey(bars, whole, 'start', 'ArrowRight', true)).toEqual({
      startBar: 1, startStep: 0, endBar: 2, endStep: 7,
    });
    const wholeMetrics = getLoopSliderMetrics(bars, whole, true);
    expect(wholeMetrics.positions).toHaveLength(3);
    expect(wholeMetrics.startIdx).toBe(0);
    expect(wholeMetrics.endIdx).toBe(2);

    // Sparse intermediate bar: full-bar range [bar 1, step 0..7] must not overshoot endIdx into bar 2.
    const midBar = { startBar: 1, startStep: 0, endBar: 1, endStep: 7 };
    const midMetrics = getLoopSliderMetrics(bars, midBar);
    expect(midMetrics.startIdx).toBe(1);
    expect(midMetrics.endIdx).toBe(1);
  });
});
