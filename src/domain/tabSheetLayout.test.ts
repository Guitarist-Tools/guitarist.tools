import { describe, expect, it } from 'vitest';
import type { TabBar, TabNote } from './tabModel';
import {
  COMPACT_CLEF_WIDTH_PX,
  computeBarColumnGeometry,
  computeCompactMeasureWidthPx,
  computeMinLegibleBarWidthPx,
  packBarsIntoFixedSystems,
  resolveColumnIndexFromRatio,
  tabTieNeighbors,
} from './tabSheetLayout';

function makeBar(
  index: number,
  stepsPerBar: number,
  noteSteps: readonly number[],
  fret = 5,
  extra?: Partial<TabNote>,
): TabBar {
  return {
    index,
    stepsPerBar,
    beats: 4,
    columns: Array.from({ length: stepsPerBar }, (_, stepInBar) => ({
      id: `b${index}-s${stepInBar}`,
      barIndex: index,
      stepInBar,
      notes: noteSteps.includes(stepInBar)
        ? [{ stringIndex: 4, fret, midiNote: 45 + fret, durationSteps: 1, ...extra }]
        : [],
    })),
  };
}

describe('tabSheetLayout', () => {
  it('keeps memoized tie inputs stable when an unrelated fret changes', () => {
    const bars = [makeBar(0, 8, [7]), makeBar(1, 8, [0], 5, { tied: true }), makeBar(2, 8, [1])];
    const before = packBarsIntoFixedSystems(bars, 900)[0]!;
    const after = packBarsIntoFixedSystems([bars[0]!, bars[1]!, makeBar(2, 8, [1], 9)], 900)[0]!;
    expect(tabTieNeighbors(after, 0).tieTargetBar).toBe(bars[1]);
    expect(tabTieNeighbors(after, 1).tieSourceBar).toBe(bars[0]);
    expect(tabTieNeighbors(after, 1).tieTargetBar).toBeUndefined();
    for (const i of [0, 1]) {
      const prev = Object.values(tabTieNeighbors(before, i));
      const next = Object.values(tabTieNeighbors(after, i));
      expect(next.every((value, key) => Object.is(value, prev[key]))).toBe(true);
    }
  });

  it('keeps sparse measures compact instead of inflating every bar to a distant dense bar', () => {
    const sparseSixteenth = makeBar(0, 16, [0, 2, 3, 4, 5], 12);
    const emptyBar = makeBar(1, 16, []);
    const denseThirtySecond = makeBar(
      2,
      32,
      Array.from({ length: 32 }, (_, i) => i),
      15,
    );

    const wSparse = computeCompactMeasureWidthPx(sparseSixteenth);
    const wEmpty = computeCompactMeasureWidthPx(emptyBar);
    const wDense = computeCompactMeasureWidthPx(denseThirtySecond);

    expect(wEmpty).toBeLessThan(wSparse);
    expect(wSparse).toBeLessThan(200);
    expect(wSparse).toBeLessThan(wDense * 0.6);
  });

  it('allocates wider proportional columns to double-digit and tied frets than empty sustain steps', () => {
    const bar = makeBar(0, 16, [0, 2, 3], 12);
    bar.columns[3]!.notes[0]!.tied = true;

    const geom = computeBarColumnGeometry(bar.columns, 200);

    expect(geom.widths[3]!).toBeGreaterThan(geom.widths[0]!);
    expect(geom.widths[0]!).toBeGreaterThan(geom.widths[1]! * 2);
    expect(resolveColumnIndexFromRatio(geom.normalizedEdges, 0)).toBe(0);
    expect(resolveColumnIndexFromRatio(geom.normalizedEdges, 0.999)).toBe(15);
  });

  it('keeps widths and system breaks stable when only the editing grid gets finer', () => {
    const pattern = (scale: number, index = 0) => {
      const attacks = [0, 1, 2, 3, 6, 7, 8, 9, 10, 11].map(step => step * scale);
      const bar = makeBar(index, 16 * scale, attacks, 12, { durationSteps: scale });
      bar.columns[4 * scale]!.restDurationSteps = 2 * scale;
      bar.columns[12 * scale]!.restDurationSteps = 4 * scale;
      return bar;
    };
    const rows = (scale: number, width: number) => {
      const bars = Array.from({ length: 9 }, (_, i) => pattern(scale, i));
      return packBarsIntoFixedSystems(bars, width).map(({ startOffset, barWidths }) => ({ startOffset, barWidths }));
    };
    const original = pattern(1);
    const dense = makeBar(0, 16, Array.from({ length: 16 }, (_, i) => i), 12);
    for (const measureWidth of [computeMinLegibleBarWidthPx, computeCompactMeasureWidthPx]) {
      expect(measureWidth(dense)).toBeGreaterThan(measureWidth(original));
      expect(measureWidth(pattern(2))).toBe(measureWidth(original));
      expect(measureWidth(pattern(3))).toBe(measureWidth(original));
    }
    for (const scale of [2, 3]) {
      for (const width of [360, 700, 1040]) expect(rows(scale, width)).toEqual(rows(1, width));

      const bar = pattern(scale);
      const width = computeMinLegibleBarWidthPx(bar);
      const { widths, centers, normalizedEdges } = computeBarColumnGeometry(bar.columns, width);
      expect(widths).toHaveLength(bar.stepsPerBar);
      expect(Math.min(...widths)).toBeGreaterThan(0);
      expect(centers.map(x => resolveColumnIndexFromRatio(normalizedEdges, x / width)))
        .toEqual(bar.columns.map(col => col.stepInBar));
    }
  });

  it('keeps uniform aligned widths across normal passages while expanding dense bars for legibility', () => {
    const normalBars = [
      makeBar(0, 8, [0, 4], 7),
      makeBar(1, 16, [], 0),
      makeBar(2, 8, [0, 2, 4, 6], 9),
      makeBar(3, 8, [0], 5),
      makeBar(4, 8, [0, 2, 4, 6], 7),
    ];

    for (const containerWidth of [360, 700, 1040, 1400]) {
      const systems = packBarsIntoFixedSystems(normalBars, containerWidth);
      const allWidths = systems.flatMap((s) => s.barWidths);
      expect(allWidths).toHaveLength(normalBars.length);
      expect(new Set(allWidths).size).toBe(1);
    }

    const denseSolo = [
      makeBar(0, 8, [0], 5), // sparse
      makeBar(1, 24, Array.from({ length: 24 }, (_, i) => i), 9, { technique: 'h' }), // dense 32nd legato
      makeBar(2, 24, Array.from({ length: 24 }, (_, i) => i), 9, { technique: 'b', bendSemitones: 2 }), // dense bends
      makeBar(3, 8, [0, 4], 7), // sparse
    ];
    const systems = packBarsIntoFixedSystems(denseSolo, 1040);
    const barByIdx = new Map<number, number>();
    for (const sys of systems) {
      sys.bars.forEach((b, idx) => barByIdx.set(b.index, sys.barWidths[idx]!));
    }
    expect(barByIdx.get(1)!).toBeGreaterThanOrEqual(computeMinLegibleBarWidthPx(denseSolo[1]!));
    expect(barByIdx.get(2)!).toBeGreaterThanOrEqual(computeMinLegibleBarWidthPx(denseSolo[2]!));
    expect(barByIdx.get(2)!).toBeGreaterThan(barByIdx.get(0)! * 1.5);
  });

  it('allocates extra horizontal space to bends, bend-releases, and adjacent legato pairs', () => {
    const bar = makeBar(0, 8, [0, 1, 2, 3, 4, 5], 9);
    bar.columns[0]!.notes[0]!.technique = 'b';
    bar.columns[2]!.notes[0]!.technique = 'b';
    bar.columns[2]!.notes[0]!.bendStyle = 'bend-release';
    bar.columns[4]!.notes[0]!.technique = 'h';

    const geom = computeBarColumnGeometry(bar.columns, 320);
    expect(geom.widths[0]!).toBeGreaterThan(geom.widths[1]! * 1.4);
    expect(geom.widths[2]!).toBeGreaterThan(geom.widths[0]!);
    expect(geom.widths[4]!).toBeGreaterThan(geom.widths[5]!);
  });

  it('packs more equal-width measures per line as the container widens without overflowing', () => {
    const bars = Array.from({ length: 14 }, (_, i) => makeBar(i, 16, [0, 2, 3, 4, 5], 12));

    const phone = packBarsIntoFixedSystems(bars, 360);
    const narrow = packBarsIntoFixedSystems(bars, 700);
    const wide = packBarsIntoFixedSystems(bars, 1400);

    expect(phone[0]!.bars.length).toBe(1);
    expect(narrow[0]!.bars.length).toBeGreaterThan(phone[0]!.bars.length);
    expect(wide[0]!.bars.length).toBeGreaterThan(narrow[0]!.bars.length);
    expect(wide[0]!.bars.length).toBeGreaterThanOrEqual(6);

    const wideRowSum = wide[0]!.barWidths.reduce((acc, w) => acc + w, 0);
    expect(wideRowSum + COMPACT_CLEF_WIDTH_PX).toBeLessThanOrEqual(1400);
    expect(wideRowSum + COMPACT_CLEF_WIDTH_PX).toBeGreaterThanOrEqual(1400 - wide[0]!.bars.length);
    expect(wide[0]!.gridTemplateColumns).not.toContain('fr');
  });

  it('does not over-stretch a short final row across a wide viewport', () => {
    const bars = [makeBar(0, 8, [0, 2, 4, 6]), makeBar(1, 8, [0, 4])];
    const systems = packBarsIntoFixedSystems(bars, 1400);

    expect(systems).toHaveLength(1);
    expect(systems[0]!.barWidths[0]).toBe(systems[0]!.barWidths[1]);
    const totalUsed = systems[0]!.barWidths.reduce((acc, w) => acc + w, 0);
    expect(totalUsed).toBeLessThan(500);
  });

  it('keeps trailing empty space compact after the last note when a bar is already filled in duration', () => {
    const fullEighthsInLeftHalf = makeBar(0, 16, [0, 1, 2, 3, 4, 5, 6, 7], 3, {
      durationSteps: 2,
    });
    const geom = computeBarColumnGeometry(fullEighthsInLeftHalf.columns, 200);
    const notesWidth = geom.widths.slice(0, 8).reduce((acc, w) => acc + w, 0);
    const trailingWidth = geom.widths.slice(8).reduce((acc, w) => acc + w, 0);

    // 8 full eighth notes should occupy the clear majority of the bar (>80%), not leave a huge trailing void.
    expect(notesWidth / (notesWidth + trailingWidth)).toBeGreaterThan(0.8);
    expect(trailingWidth).toBeLessThan(35);
  });

  it('allocates visible width to explicit trailing rest columns instead of collapsing them', () => {
    const bar = makeBar(0, 8, [0], 5, { durationSteps: 2 });
    bar.columns[2]!.restDurationSteps = 2;
    bar.columns[4]!.restDurationSteps = 4;

    const geom = computeBarColumnGeometry(bar.columns, 200);
    expect(geom.widths[2]!).toBeGreaterThan(geom.widths[1]! * 1.5);
    expect(geom.widths[4]!).toBeGreaterThan(geom.widths[3]! * 1.5);
  });

  it('never exceeds containerWidthPx across narrow mobile and zoomed desktop viewports', () => {
    const shredBar = makeBar(
      0,
      32,
      Array.from({ length: 32 }, (_, i) => i),
      9,
      { technique: 'b', bendSemitones: 2, bendStyle: 'bend-release' },
    );
    const moderateBar = makeBar(
      1,
      16,
      Array.from({ length: 16 }, (_, i) => i),
      7,
      { technique: 'h' },
    );

    for (const width of [320, 367, 393, 740, 1040]) {
      for (const zoom of [1, 1.3]) {
        for (const allowBarWrapping of [false, true]) {
          const systems = packBarsIntoFixedSystems(
            [shredBar, moderateBar],
            width,
            zoom,
            undefined,
            undefined,
            { fitToContainer: true, allowBarWrapping },
          );
          for (const sys of systems) {
            const effZoom = sys.systemZoom ?? zoom;
            const clef = Math.round(COMPACT_CLEF_WIDTH_PX * effZoom);
            const rowSum = sys.barWidths.reduce((acc, w) => acc + w, 0);
            expect(clef + rowSum).toBeLessThanOrEqual(width);
          }
        }
      }
    }
  });

  it('splits an extreme shred bar into balanced beat-aligned slices when allowBarWrapping is enabled', () => {
    const shredBar = makeBar(
      3,
      32,
      Array.from({ length: 32 }, (_, i) => i),
      9,
      { technique: 'b', bendSemitones: 2, bendStyle: 'bend-release' },
    );

    const systems = packBarsIntoFixedSystems([shredBar], 367, 1, undefined, undefined, {
      allowBarWrapping: true,
    });

    expect(systems.length).toBeGreaterThanOrEqual(2);
    expect(systems[0]!.barSlices?.[0]).toMatchObject({
      sliceIndex: 0,
      continuesBefore: false,
      continuesAfter: true,
      startColIndex: 0,
      originalStepsPerBar: 32,
    });
    const last = systems[systems.length - 1]!;
    expect(last.barSlices?.[0]).toMatchObject({
      sliceIndex: systems.length - 1,
      continuesBefore: true,
      continuesAfter: false,
      originalStepsPerBar: 32,
    });

    // Every original column and stepInBar is preserved in order across slices with zero data loss
    const allSteps = systems.flatMap((s) => s.bars[0]!.columns.map((c) => c.stepInBar));
    expect(allSteps).toEqual(Array.from({ length: 32 }, (_, i) => i));
  });

  it('continues an ending across wrapped slices with repeat signs only at the outer edges', () => {
    const bar = makeBar(0, 64, Array.from({ length: 64 }, (_, i) => i), 12);
    bar.volta = 1;
    bar.repeatStart = true;
    bar.repeatEnd = 2;
    const slices = packBarsIntoFixedSystems([bar], 367, 1, undefined, undefined, {
      allowBarWrapping: true,
    }).flatMap(system => system.bars);
    expect(slices.length).toBeGreaterThan(2);
    slices.forEach((slice, i) => {
      expect(slice.volta).toBe(1);
      expect(Boolean(slice.repeatStart)).toBe(i === 0);
      expect(slice.repeatEnd).toBe(i === slices.length - 1 ? 2 : undefined);
    });
  });

  it('fit-scales a moderately dense bar onto one row without splitting when within comfortable scale floor', () => {
    const moderateBar = makeBar(
      0,
      16,
      Array.from({ length: 16 }, (_, i) => i),
      7,
      { technique: 'h' },
    );
    const needed = computeMinLegibleBarWidthPx(moderateBar, 1);
    const targetContainer = Math.round(needed * 0.88 + COMPACT_CLEF_WIDTH_PX);

    const systems = packBarsIntoFixedSystems([moderateBar], targetContainer, 1, undefined, undefined, {
      allowBarWrapping: true,
    });

    expect(systems).toHaveLength(1);
    expect(systems[0]!.barSlices).toBeUndefined();
    expect(systems[0]!.systemZoom).toBeDefined();
    expect(systems[0]!.systemZoom!).toBeGreaterThanOrEqual(0.78);
    expect(systems[0]!.systemZoom!).toBeLessThan(1);
  });
});
