import { describe, expect, it } from 'vitest';
import type { EffectiveBeat } from './beatMapMath';
import {
  createDefaultMobileLoop,
  formatLoopFineTime,
  nudgeMobileLoopBoundary,
  scaleMobileLoopWindow,
  shiftMobileLoopWindow,
} from './mobileLoopHelpers';

function makeBeats(barCount: number, barSec = 2): EffectiveBeat[] {
  const beats: EffectiveBeat[] = [];
  for (let bar = 0; bar < barCount; bar++) {
    for (let b = 0; b < 4; b++) {
      beats.push({
        time: bar * barSec + (b * barSec) / 4,
        barIndex: bar,
        beatInBar: b + 1,
        isDownbeat: b === 0,
        localBpm: 120,
        beatsPerBar: 4,
      });
    }
  }
  return beats;
}

describe('mobileLoopHelpers', () => {
  it('creates a 4-bar loop starting near the current playhead when beat-mapped', () => {
    const beats = makeBeats(12, 2);
    const range = createDefaultMobileLoop(4.2, 60, beats);
    expect(range).toEqual({ startTime: 4, endTime: 12 });
  });

  it('creates a bounded fallback loop when no beat map exists', () => {
    const range = createDefaultMobileLoop(2, 8, []);
    expect(range).toEqual({ startTime: 2, endTime: 6 });
  });

  it('nudges A and B loop edges while preserving a minimum 0.5s span', () => {
    const base = { startTime: 4, endTime: 10 };
    expect(nudgeMobileLoopBoundary(base, 'start', -0.5, 30)).toEqual({
      startTime: 3.5,
      endTime: 10,
    });
    expect(nudgeMobileLoopBoundary(base, 'start', 20, 30)).toEqual({
      startTime: 9.5,
      endTime: 10,
    });
    expect(nudgeMobileLoopBoundary(base, 'end', -10, 30)).toEqual({
      startTime: 4,
      endTime: 4.5,
    });
    expect(nudgeMobileLoopBoundary(base, 'end', 25, 30)).toEqual({
      startTime: 4,
      endTime: 30,
    });
  });

  it('shifts the loop window forward and backward by its span without overflowing duration', () => {
    const base = { startTime: 8, endTime: 16 };
    expect(shiftMobileLoopWindow(base, 1, 40)).toEqual({ startTime: 16, endTime: 24 });
    expect(shiftMobileLoopWindow(base, -1, 40)).toEqual({ startTime: 0, endTime: 8 });
    expect(shiftMobileLoopWindow({ startTime: 30, endTime: 38 }, 1, 40)).toEqual({
      startTime: 32,
      endTime: 40,
    });
  });

  it('scales the loop window by half or double while staying inside song bounds', () => {
    const base = { startTime: 4, endTime: 12 };
    expect(scaleMobileLoopWindow(base, 0.5, 40)).toEqual({ startTime: 4, endTime: 8 });
    expect(scaleMobileLoopWindow(base, 2, 40)).toEqual({ startTime: 4, endTime: 20 });
    expect(scaleMobileLoopWindow({ startTime: 30, endTime: 38 }, 2, 40)).toEqual({
      startTime: 24,
      endTime: 40,
    });
  });

  it('formats fine timestamps with tenths of a second', () => {
    expect(formatLoopFineTime(0)).toBe('0:00.0');
    expect(formatLoopFineTime(12.5)).toBe('0:12.5');
    expect(formatLoopFineTime(75.34)).toBe('1:15.3');
  });
});
