import { describe, expect, it } from 'vitest';
import {
  createEmptyBar,
  findTabBarByIndex,
  formatTabLoopSpan,
  resolveStudyBarCounter,
  resolveTabBarCounter,
  resolveTabBarNumber,
} from './tabBars';
import type { TabBar } from './tabModel';

function makeExcerptBars(startBarNumber: number, count: number): TabBar[] {
  return Array.from({ length: count }, (_, index) => ({
    ...createEmptyBar(index, 4, 16),
    barNumber: startBarNumber + index,
  }));
}

describe('tabBars bar number and counter resolution', () => {
  it('resolves printed bar numbers for offset excerpts, non-contiguous indices, and out-of-bounds indices', () => {
    const excerpt = makeExcerptBars(57, 16);

    expect(resolveTabBarNumber(excerpt, 0)).toBe(57);
    expect(resolveTabBarNumber(excerpt, 15)).toBe(72);
    expect(resolveTabBarNumber(excerpt, -3)).toBe(57);
    expect(resolveTabBarNumber(excerpt, 99)).toBe(72);
    expect(resolveTabBarNumber(excerpt, Number.NaN)).toBe(57);
    expect(resolveTabBarNumber([], 0)).toBe(1);

    // Non-contiguous internal bar.index slot still resolves via findTabBarByIndex
    const sparseSlots: TabBar[] = [
      { ...createEmptyBar(0), index: 10, barNumber: 41 },
      { ...createEmptyBar(1), index: 11, barNumber: 42 },
    ];
    expect(findTabBarByIndex(sparseSlots, 11)?.barNumber).toBe(42);
    expect(resolveTabBarNumber(sparseSlots, 11)).toBe(42);
  });

  it('keeps current <= total for 16-bar offset excerpts (Bars 57-72), 1-based tabs, and skipped PDF bars', () => {
    const excerpt = makeExcerptBars(57, 16);
    expect(resolveTabBarCounter(excerpt, 0)).toEqual({ current: 57, total: 72, barCount: 16 });
    expect(resolveTabBarCounter(excerpt, 15)).toEqual({ current: 72, total: 72, barCount: 16 });

    const standard = Array.from({ length: 16 }, (_, i) => createEmptyBar(i, 4, 16));
    expect(resolveTabBarCounter(standard, 0)).toEqual({ current: 1, total: 16, barCount: 16 });
    expect(resolveTabBarCounter(standard, 15)).toEqual({ current: 16, total: 16, barCount: 16 });

    const singleExcerpt = makeExcerptBars(57, 1);
    expect(resolveTabBarCounter(singleExcerpt, 0)).toEqual({ current: 57, total: 57, barCount: 1 });

    // Pickup / anacrusis bar (barNumber === 0) keeps denominator in printed measure coordinates
    const pickupScore: TabBar[] = [0, 1, 2, 3].map((barNumber, index) => ({
      ...createEmptyBar(index, 4, 16),
      barNumber,
    }));
    expect(resolveTabBarCounter(pickupScore, 0)).toEqual({ current: 0, total: 3, barCount: 4 });
    expect(resolveTabBarCounter(pickupScore, 3)).toEqual({ current: 3, total: 3, barCount: 4 });

    const singlePickup: TabBar[] = [{ ...createEmptyBar(0, 4, 16), barNumber: 0 }];
    expect(resolveTabBarCounter(singlePickup, 0)).toEqual({ current: 0, total: 0, barCount: 1 });

    // Skipped PDF bar numbers [5, 24, 25, 27] never report Bar 27 / 4
    const pdfSkipped: TabBar[] = [5, 24, 25, 27].map((barNumber, index) => ({
      ...createEmptyBar(index, 4, 16),
      barNumber,
    }));
    expect(resolveTabBarCounter(pdfSkipped, 0)).toEqual({ current: 5, total: 27, barCount: 4 });
    expect(resolveTabBarCounter(pdfSkipped, 3)).toEqual({ current: 27, total: 27, barCount: 4 });

    // Partial barNumber metadata still guarantees current <= total
    const partial: TabBar[] = [
      { ...createEmptyBar(0), barNumber: 57 },
      createEmptyBar(1),
      { ...createEmptyBar(2), barNumber: 59 },
    ];
    for (let i = 0; i < partial.length; i += 1) {
      const counter = resolveTabBarCounter(partial, i);
      expect(counter.current).toBeLessThanOrEqual(counter.total);
    }
  });

  it('resolves study counters across tabbed and non-tabbed timelines and formats loop spans', () => {
    const excerpt = makeExcerptBars(57, 16);
    expect(resolveStudyBarCounter(excerpt, [{ index: 0 }], 15)).toEqual({
      current: 72,
      total: 72,
      barCount: 16,
    });
    expect(
      resolveStudyBarCounter(
        undefined,
        [{ index: 0 }, { index: 1 }, { index: 2 }, { index: 3 }],
        2,
      ),
    ).toEqual({
      current: 3,
      total: 4,
      barCount: 4,
    });

    expect(
      formatTabLoopSpan(excerpt, { startBar: 0, startStep: 0, endBar: 15, endStep: 14 }),
    ).toEqual({
      from: '57.1',
      to: '72.15',
    });
  });
});
