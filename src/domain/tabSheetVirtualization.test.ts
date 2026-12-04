import { describe, expect, it } from 'vitest';
import type { TabBar } from './tabModel';
import { packBarsIntoFixedSystems } from './tabSheetLayout';
import {
  buildVirtualSystemLayout,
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
});
