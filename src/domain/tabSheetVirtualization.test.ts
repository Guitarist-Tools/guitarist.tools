import { describe, expect, it } from 'vitest';
import type { TabBar } from './tabModel';
import { packBarsIntoFixedSystems } from './tabSheetLayout';
import {
  buildVirtualSystemLayout,
  computeVirtualScrollDeltaPx,
  computeVirtualSystemWindow,
  estimateSystemRowHeightPx,
  shouldKeepVirtualWindow,
} from './tabSheetVirtualization';

function makeBars(count: number): TabBar[] {
  return Array.from({ length: count }, (_, idx) => ({
    index: idx,
    barNumber: idx + 1,
    beats: 4,
    stepsPerBar: 16,
    columns: Array.from({ length: 16 }, (_, s) => ({
      id: `b${idx}-s${s}`,
      barIndex: idx,
      stepInBar: s,
      isPalmMuted: s < 4,
      notes: [{ stringIndex: 5, fret: (s % 5) + 2, midiNote: 42 + (s % 5), durationSteps: 1, technique: s === 4 ? 'b' : undefined }],
    })),
  }));
}

describe('tabSheetVirtualization', () => {
  it('mounts only a bounded slice of systems with accurate top and bottom spacers for 220-bar songs', () => {
    const systems = packBarsIntoFixedSystems(makeBars(220), 760, 1);
    expect(systems.length).toBeGreaterThan(40);

    const layout = buildVirtualSystemLayout(systems, 6, 1);
    expect(layout.totalHeight).toBeGreaterThan(5000);

    const topWin = computeVirtualSystemWindow({
      layout,
      scrollTop: 0,
      viewportHeight: 472,
    });
    expect(topWin.startIdx).toBe(0);
    expect(topWin.endIdx).toBeLessThan(15);
    expect(topWin.topSpacerPx).toBe(0);
    expect(topWin.bottomSpacerPx).toBeGreaterThan(3000);

    const midScroll = layout.offsets[Math.floor(systems.length / 2)]!;
    const midWin = computeVirtualSystemWindow({
      layout,
      scrollTop: midScroll,
      viewportHeight: 472,
    });
    expect(midWin.startIdx).toBeGreaterThan(10);
    expect(midWin.endIdx - midWin.startIdx).toBeLessThan(16);
    expect(midWin.topSpacerPx).toBeGreaterThan(1000);
    expect(midWin.bottomSpacerPx).toBeGreaterThan(1000);
  });

  it('includes a pinned active cursor system even when it sits outside the current scroll range', () => {
    const systems = packBarsIntoFixedSystems(makeBars(120), 760, 1);
    const layout = buildVirtualSystemLayout(systems, 6, 1);
    const pinned = systems.length - 3;

    const win = computeVirtualSystemWindow({
      layout,
      scrollTop: 0,
      viewportHeight: 472,
      pinnedSystemIdx: pinned,
    });

    expect(pinned).toBeGreaterThanOrEqual(win.startIdx);
    expect(pinned).toBeLessThanOrEqual(win.endIdx);
  });

  it('keeps the existing window during small scroll increments to avoid React churn', () => {
    const systems = packBarsIntoFixedSystems(makeBars(120), 760, 1);
    const layout = buildVirtualSystemLayout(systems, 6, 1);
    const initial = computeVirtualSystemWindow({
      layout,
      scrollTop: layout.offsets[10]!,
      viewportHeight: 472,
      overscanAbove: 3,
      overscanBelow: 5,
    });

    expect(
      shouldKeepVirtualWindow({
        current: initial,
        layout,
        scrollTop: layout.offsets[11]!,
        viewportHeight: 472,
      }),
    ).toBe(true);

    expect(
      shouldKeepVirtualWindow({
        current: initial,
        layout,
        scrollTop: layout.offsets[25]!,
        viewportHeight: 472,
      }),
    ).toBe(false);
  });

  it('scales estimated system height cleanly with zoom and string count', () => {
    const systems = packBarsIntoFixedSystems(makeBars(8), 760, 1);
    const h6 = estimateSystemRowHeightPx(systems[0]!, 6, 1);
    const h8 = estimateSystemRowHeightPx(systems[0]!, 8, 1);
    const hZoomed = estimateSystemRowHeightPx(systems[0]!, 6, 1.3);

    expect(h8).toBeGreaterThan(h6);
    expect(hZoomed).toBeGreaterThan(h6);
  });

  it('supports custom coarse-pointer row metrics and exact measured heights without drift', () => {
    const systems = packBarsIntoFixedSystems(makeBars(80), 390, 1);
    const fineMetrics = { metaRowPx: 16.8, staffRowPx: 13.44, gapPx: 6.4 };
    const coarseMetrics = { metaRowPx: 44, staffRowPx: 13.44, gapPx: 6.4 };

    const fineH = estimateSystemRowHeightPx(systems[0]!, 6, 1, fineMetrics);
    const coarseH = estimateSystemRowHeightPx(systems[0]!, 6, 1, coarseMetrics);
    expect(coarseH - fineH).toBe(27);

    const measured = new Map<number, number>([
      [0, 181.5],
      [1, 152.25],
      [2, 168.75],
    ]);
    const layout = buildVirtualSystemLayout(systems, 6, 1, measured, coarseMetrics);
    expect(layout.gapPx).toBeCloseTo(6.4, 5);
    expect(layout.offsets[0]).toBe(0);
    expect(layout.offsets[1]).toBeCloseTo(181.5 + 6.4, 5);
    expect(layout.offsets[2]).toBeCloseTo(181.5 + 6.4 + 152.25 + 6.4, 5);
    expect(layout.offsets[3]).toBeCloseTo(181.5 + 6.4 + 152.25 + 6.4 + 168.75 + 6.4, 5);
  });

  it('computes exact scroll compensation only when heights above the visible anchor change', () => {
    const systems = packBarsIntoFixedSystems(makeBars(60), 760, 1);
    const before = buildVirtualSystemLayout(systems, 6, 1);
    const prevRow2 = before.heights[2]!;
    const prevRow8 = before.heights[8]!;

    // Updating a row ABOVE anchor (sys 5) produces an exact non-zero delta
    const afterAbove = buildVirtualSystemLayout(systems, 6, 1, new Map([[2, prevRow2 + 24]]));
    expect(computeVirtualScrollDeltaPx(before, afterAbove, 5)).toBeCloseTo(24, 5);

    // Updating a row BELOW anchor (sys 5) produces zero scroll delta
    const afterBelow = buildVirtualSystemLayout(systems, 6, 1, new Map([[8, prevRow8 + 30]]));
    expect(computeVirtualScrollDeltaPx(before, afterBelow, 5)).toBe(0);
  });

  it('re-tightens an oversized collapsed full-score window once scrolled', () => {
    const systems = packBarsIntoFixedSystems(makeBars(160), 760, 1);
    const layout = buildVirtualSystemLayout(systems, 6, 1);
    const total = layout.offsets.length;
    expect(total).toBeGreaterThan(25);

    const collapsed = {
      startIdx: 0,
      endIdx: total - 1,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
    };
    const keep = shouldKeepVirtualWindow({
      current: collapsed,
      layout,
      scrollTop: layout.offsets[Math.floor(total / 2)]!,
      viewportHeight: 600,
      minMarginSystems: 2,
    });
    expect(keep).toBe(false);
  });
});
