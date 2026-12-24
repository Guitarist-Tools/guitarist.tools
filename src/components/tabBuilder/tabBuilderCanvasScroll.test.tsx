import { describe, expect, it } from 'vitest';
import tabBuilderCss from './TabBuilder.module.css?raw';
import tabPlayerCss from '../tabs/TabPlayer.module.css?raw';
import {
  buildVirtualLayoutCacheKey,
  computeMountedScrollCompensationPx,
  getEditorVirtualRowMetrics,
  resolveStepInBarFromRatio,
  shouldStartCellDragSelection,
} from './tabCanvasGeometry';

describe('TabBuilderCanvas scroll & pointer guards', () => {
  it('blocks touch, right-click, and ctrl-click from initiating cell drag selection', () => {
    expect(shouldStartCellDragSelection({ button: 0, ctrlKey: false, pointerType: 'touch' })).toBe(false);
    expect(shouldStartCellDragSelection({ button: 2, ctrlKey: false, pointerType: 'mouse' })).toBe(false);
    expect(shouldStartCellDragSelection({ button: 0, ctrlKey: true, pointerType: 'mouse' })).toBe(false);
    expect(shouldStartCellDragSelection({ button: 0, ctrlKey: false, pointerType: 'mouse' })).toBe(true);
    expect(shouldStartCellDragSelection({ button: 0, ctrlKey: false, pointerType: 'pen' })).toBe(true);
  });

  it('maps horizontal drag ratios to actual stepInBar values on sparse and empty bars', () => {
    const sparseCols = [
      { stepInBar: 0 },
      { stepInBar: 4 },
      { stepInBar: 8 },
      { stepInBar: 12 },
    ];
    const edges = [0.25, 0.5, 0.75, 1];
    expect(resolveStepInBarFromRatio(sparseCols, 16, edges, 0.1)).toBe(0);
    expect(resolveStepInBarFromRatio(sparseCols, 16, edges, 0.35)).toBe(4);
    expect(resolveStepInBarFromRatio(sparseCols, 16, edges, 0.65)).toBe(8);
    expect(resolveStepInBarFromRatio(sparseCols, 16, edges, 0.9)).toBe(12);

    // Empty bars fall back to uniform stepsPerBar subdivision
    expect(resolveStepInBarFromRatio([], 8, [], 0.0)).toBe(0);
    expect(resolveStepInBarFromRatio([], 8, [], 0.99)).toBe(7);
  });

  it('uses coarse-pointer 44px touch header height and study layout CSS metrics accurately', () => {
    const desktop = getEditorVirtualRowMetrics(false, false);
    expect(desktop.metaRowPx).toBe(16.8);
    expect(desktop.gapPx).toBe(6.4);

    const mobile = getEditorVirtualRowMetrics(false, true);
    expect(mobile.metaRowPx).toBe(44);

    const studyDesktop = getEditorVirtualRowMetrics(true, false);
    expect(studyDesktop.metaRowPx).toBe(24);
    expect(studyDesktop.artBandPx).toBe(48);
    expect(studyDesktop.staffRowPx).toBe(28);
    expect(studyDesktop.footerBasePx).toBe(24);
    expect(studyDesktop.gapPx).toBe(16);

    const studyMobile = getEditorVirtualRowMetrics(true, true);
    expect(studyMobile.metaRowPx).toBe(44);
    expect(studyMobile.gapPx).toBe(16);
  });

  it('keeps layout cache key stable across in-place note edits and invalidates on layout changes', () => {
    const sysA = [{ bars: [{ index: 0 }, { index: 1 }] }, { bars: [{ index: 2 }, { index: 3 }] }];
    const sysAClone = [{ bars: [{ index: 0 }, { index: 1 }] }, { bars: [{ index: 2 }, { index: 3 }] }];
    const sysRepacked = [{ bars: [{ index: 0 }] }, { bars: [{ index: 1 }, { index: 2 }] }];

    const baseKey = buildVirtualLayoutCacheKey(sysA, false, false, 6);
    expect(buildVirtualLayoutCacheKey(sysAClone, false, false, 6)).toBe(baseKey);
    expect(buildVirtualLayoutCacheKey(sysA, true, false, 6)).not.toBe(baseKey);
    expect(buildVirtualLayoutCacheKey(sysA, false, true, 6)).not.toBe(baseKey);
    expect(buildVirtualLayoutCacheKey(sysA, false, false, 7)).not.toBe(baseKey);
    expect(buildVirtualLayoutCacheKey(sysRepacked, false, false, 6)).not.toBe(baseKey);

    // Editing a note that changes one system's staff height must not wipe the global cache key
    const sysStaffShort = [{ bars: [{ index: 0 }], staff: { heightPx: 82 } }];
    const sysStaffTall = [{ bars: [{ index: 0 }], staff: { heightPx: 118 } }];
    expect(buildVirtualLayoutCacheKey(sysStaffShort, false, false, 6)).toBe(
      buildVirtualLayoutCacheKey(sysStaffTall, false, false, 6),
    );

    const zoomedDesktop = getEditorVirtualRowMetrics(false, false, 1.5);
    expect(zoomedDesktop.staffRowPx).toBeCloseTo(13.44 * 1.5, 4);
    expect(zoomedDesktop.artBandPx).toBeCloseTo(29.6 * 1.5, 4);
  });

  it('computes 0px scroll compensation on in-place edits and downward scrolls, and exact delta on upward mounts', () => {
    // 1. In-place edit / measuring already-mounted rows: renderStart and topSpacer unchanged -> 0px
    expect(
      computeMountedScrollCompensationPx({
        prevRenderStart: 10,
        prevTopSpacerPx: 1493.6,
        prevGapPx: 6.4,
        prevLayoutOffsets: Array.from({ length: 20 }, (_, i) => i * 150),
        nextRenderStart: 10,
        nextRenderEnd: 20,
        nextTopSpacerPx: 1493.6,
        nextGapPx: 6.4,
        measuredHeights: new Map([[10, 180], [11, 175]]),
        fallbackHeights: Array.from({ length: 20 }, () => 143.6),
      }),
    ).toBe(0);

    // 2. Downward scroll (nextRenderStart > prevRenderStart): always 0px so momentum never breaks
    expect(
      computeMountedScrollCompensationPx({
        prevRenderStart: 10,
        prevTopSpacerPx: 1493.6,
        prevGapPx: 6.4,
        prevLayoutOffsets: Array.from({ length: 25 }, (_, i) => i * 150),
        nextRenderStart: 14,
        nextRenderEnd: 24,
        nextTopSpacerPx: 2093.6,
        nextGapPx: 6.4,
        measuredHeights: new Map([[14, 120]]),
        fallbackHeights: Array.from({ length: 25 }, () => 143.6),
      }),
    ).toBe(0);

    // 3. Upward scroll into unmeasured rows 8 & 9 (+10px taller each -> +20px compensation)
    expect(
      computeMountedScrollCompensationPx({
        prevRenderStart: 10,
        prevTopSpacerPx: 1493.6,
        prevGapPx: 6.4,
        prevLayoutOffsets: Array.from({ length: 20 }, (_, i) => i * 150),
        nextRenderStart: 8,
        nextRenderEnd: 18,
        nextTopSpacerPx: 1193.6,
        nextGapPx: 6.4,
        measuredHeights: new Map([[8, 153.6], [9, 153.6]]),
        fallbackHeights: Array.from({ length: 20 }, () => 143.6),
      }),
    ).toBeCloseTo(20, 4);

    // 4. Same renderStart with actual topSpacer growth (e.g. gap refined)
    expect(
      computeMountedScrollCompensationPx({
        prevRenderStart: 10,
        prevTopSpacerPx: 1493.6,
        prevGapPx: 6.4,
        prevLayoutOffsets: Array.from({ length: 20 }, (_, i) => i * 150),
        nextRenderStart: 10,
        nextRenderEnd: 20,
        nextTopSpacerPx: 1510.6,
        nextGapPx: 8.4,
        measuredHeights: new Map(),
        fallbackHeights: Array.from({ length: 20 }, () => 143.6),
      }),
    ).toBeCloseTo(17, 4);
  });

  it('uses layout/style containment on .tabSystem without content-visibility: auto scroll snaps', () => {
    const match = /\.tabSystem\s*\{([^}]+)\}/.exec(tabBuilderCss);
    expect(match).toBeTruthy();
    const block = match![1]!;
    expect(block).toContain('contain: layout style');
    expect(block).not.toContain('content-visibility: auto');
    expect(block).not.toContain('contain-intrinsic-block-size');
  });

  it('draws tab playhead indicators via ::after pseudo-elements and avoids WebKit :where(:hover) ghosting', () => {
    expect(tabPlayerCss).not.toContain(':where(:hover)');
    expect(tabPlayerCss).toContain('.colLaneActive::after');
    expect(tabBuilderCss).toContain('.colPlaying::after');
  });
});
