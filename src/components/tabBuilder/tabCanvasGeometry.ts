import { needsEndingRow, resolveColumnIndexFromRatio } from '../../domain/tabSheetLayout';
import type { TabBar } from '../../domain/tabModel';
import type { VirtualSystemRowMetrics } from '../../domain/tabSheetVirtualization';

export const EDITOR_STUDY_ROW_PX = 28;
export const EDITOR_VIRTUAL_OVERSCAN_ABOVE = 2;
export const EDITOR_VIRTUAL_OVERSCAN_BELOW = 2;
export const EDITOR_VIRTUAL_MIN_MARGIN_SYSTEMS = 1;

/**
 * Only primary mouse/pen presses initiate cell range-drag selection; touch gestures are left
 * untouched so native vertical momentum scrolling never creates accidental playback loops.
 */
export function shouldStartCellDragSelection(event: {
  readonly button: number;
  readonly ctrlKey: boolean;
  readonly pointerType?: string;
}): boolean {
  return event.button === 0 && !event.ctrlKey && event.pointerType !== 'touch';
}

/**
 * Maps a normalized horizontal ratio `[0, 1)` within a measure staff to the actual
 * column `stepInBar`, preserving real step indices on sparse bars.
 */
export function resolveStepInBarFromRatio(
  columns: readonly { readonly stepInBar: number }[],
  stepsPerBar: number,
  normalizedEdges: readonly number[],
  ratio: number,
): number {
  const clampedRatio = Math.max(0, Math.min(0.9999, ratio));
  if (columns.length > 0) {
    const colIdx =
      normalizedEdges.length > 0
        ? resolveColumnIndexFromRatio(normalizedEdges, clampedRatio)
        : Math.min(columns.length - 1, Math.floor(clampedRatio * columns.length));
    return columns[colIdx]?.stepInBar ?? columns[columns.length - 1]?.stepInBar ?? 0;
  }
  return Math.floor(clampedRatio * Math.max(1, stepsPerBar));
}

/**
 * Returns TabBuilder-specific CSS row height metrics so virtualized scroll spacers match
 * actual rendered DOM heights on both desktop and coarse-pointer mobile viewports from frame 0.
 */
export function getEditorVirtualRowMetrics(
  studyLayout: boolean,
  isCoarsePointer: boolean,
  zoom = 1,
): VirtualSystemRowMetrics {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  if (studyLayout) {
    return {
      metaRowPx: isCoarsePointer ? Math.max(44, 24 * safeZoom) : 24 * safeZoom,
      artBandPx: 48 * safeZoom,
      staffRowPx: EDITOR_STUDY_ROW_PX * safeZoom,
      footerBasePx: 24 * safeZoom,
      footerRailExtraPx: 11.8,
      lyricExtraPx: 14,
      gapPx: 16,
    };
  }
  return {
    metaRowPx: isCoarsePointer ? Math.max(44, 16.8 * safeZoom) : 16.8 * safeZoom,
    artBandPx: 37.6 * safeZoom,
    staffRowPx: 15.2 * safeZoom,
    footerBasePx: 22 * safeZoom,
    footerRailExtraPx: 11.8,
    lyricExtraPx: 14,
    gapPx: 6.4 * safeZoom,
  };
}

/**
 * Structural cache key for virtualized system height measurements.
 * Stable across in-place note/bar content edits (preserving measured heights across keystrokes),
 * while invalidating whenever layout mode, pointer density, string count, or system bar packing changes.
 */
export function buildVirtualLayoutCacheKey(
  systems: readonly {
    readonly bars: readonly Pick<TabBar, 'index' | 'volta' | 'repeatEnd'>[];
    readonly staff?: { readonly heightPx: number };
  }[],
  studyLayout: boolean,
  isCoarsePointer: boolean,
  stringCount: number,
  zoom = 1,
): string {
  const safeZoom = Math.round(zoom * 100);
  let key = `${studyLayout ? 1 : 0}:${isCoarsePointer ? 1 : 0}:${stringCount}:${safeZoom}:${systems.length}`;
  for (let i = 0; i < systems.length; i += 1) {
    const rowBars = systems[i]!.bars;
    key += `|${rowBars[0]?.index ?? -1}:${rowBars.length}`;
    if (needsEndingRow(rowBars)) key += 'v';
  }
  return key;
}

export interface ScrollCompensationInput {
  readonly prevRenderStart: number;
  readonly prevTopSpacerPx: number;
  readonly prevGapPx: number;
  readonly prevLayoutOffsets: readonly number[];
  readonly nextRenderStart: number;
  readonly nextRenderEnd: number;
  readonly nextTopSpacerPx: number;
  readonly nextGapPx: number;
  readonly measuredHeights: ReadonlyMap<number, number>;
  readonly fallbackHeights: readonly number[];
}

/**
 * Computes the exact pre-paint scroll adjustment needed to keep visible content stationary
 * when virtualized DOM height above the viewport changes:
 * - Same `renderStart`: only compensates actual `virtualTopSpacerPx` shifts (0 px on note edits
 *   or measuring already-mounted rows).
 * - Downward scroll (`nextRenderStart > prevRenderStart`): returns 0 so downward flings and
 *   iOS WKWebView momentum scrolling are never interrupted.
 * - Upward scroll (`nextRenderStart < prevRenderStart <= nextRenderEnd`): compensates the exact
 *   difference between newly mounted rows' real DOM heights and their prior top-spacer estimates.
 */
export function computeMountedScrollCompensationPx(input: ScrollCompensationInput): number {
  const {
    prevRenderStart,
    prevTopSpacerPx,
    prevGapPx,
    prevLayoutOffsets,
    nextRenderStart,
    nextRenderEnd,
    nextTopSpacerPx,
    nextGapPx,
    measuredHeights,
    fallbackHeights,
  } = input;

  if (nextRenderStart === prevRenderStart) {
    return nextTopSpacerPx - prevTopSpacerPx;
  }

  if (nextRenderStart < prevRenderStart && prevRenderStart <= nextRenderEnd) {
    const prevAbovePrevStart =
      prevLayoutOffsets[prevRenderStart] ?? (prevTopSpacerPx + (prevRenderStart > 0 ? prevGapPx : 0));
    let nowAbovePrevStart = nextRenderStart > 0 ? nextTopSpacerPx + nextGapPx : 0;
    for (let i = nextRenderStart; i < prevRenderStart; i += 1) {
      const h = measuredHeights.get(i) ?? fallbackHeights[i] ?? 0;
      nowAbovePrevStart += h + nextGapPx;
    }
    return nowAbovePrevStart - prevAbovePrevStart;
  }

  return 0;
}
