import { describe, expect, it } from 'vitest';
import type { TabBar } from '../../domain/tabModel';
import { adjustTabLoopRangeByKey, getLoopSliderMetrics } from './tabLoopKeyboard';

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
      endStep: 1,
    });
    expect(adjustTabLoopRangeByKey(bars, initial, 'start', 'Home')).toEqual({
      startBar: 0,
      startStep: 0,
      endBar: 0,
      endStep: 3,
    });

    const metrics = getLoopSliderMetrics(bars, initial);
    expect(metrics.positions).toHaveLength(6);
    expect(metrics.startIdx).toBe(1);
    expect(metrics.endIdx).toBe(3);
  });
});
