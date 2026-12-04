import type { PackedTabSystem } from './tabSheetLayout';

const ROOT_REM_PX = 16;
const META_ROW_REM = 1.0;
const ART_BAND_REM = 1.85;
const STAFF_ROW_REM = 0.82;
const FOOTER_BASE_REM = 1.1;
const FOOTER_RAIL_EXTRA_REM = 0.78;
const SYSTEM_GAP_REM = 0.38;

export interface VirtualSystemLayout {
  readonly heights: readonly number[];
  readonly offsets: readonly number[];
  readonly totalHeight: number;
  readonly gapPx: number;
}

export interface VirtualSystemWindow {
  readonly startIdx: number;
  readonly endIdx: number;
  readonly topSpacerPx: number;
  readonly bottomSpacerPx: number;
}

function systemHasFooterRail(sys: PackedTabSystem): boolean {
  for (let b = 0; b < sys.bars.length; b += 1) {
    const cols = sys.bars[b]!.columns;
    for (let c = 0; c < cols.length; c += 1) {
      const col = cols[c]!;
      if (col.notes.length === 0) continue;
      if (col.isPalmMuted || col.notes.some((n) => n.technique === 'pm' || n.letRing)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Estimates the rendered pixel height of a single packed TAB system row so virtualized
 * scroll viewports maintain accurate scrollbar geometry before off-screen rows mount.
 */
export function estimateSystemRowHeightPx(
  sys: PackedTabSystem,
  stringCount: number,
  zoom: number,
): number {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const safeStrings = Math.max(4, Math.min(8, stringCount || 6));
  const artRem = sys.hasArticulations ? ART_BAND_REM : 0;
  const railRem = systemHasFooterRail(sys) ? FOOTER_RAIL_EXTRA_REM : 0;
  const contentRem =
    (META_ROW_REM + artRem + safeStrings * STAFF_ROW_REM + FOOTER_BASE_REM) * safeZoom + railRem;
  return Math.round(contentRem * ROOT_REM_PX);
}

/** Builds prefix-sum vertical offsets for all packed systems using measured overrides when known. */
export function buildVirtualSystemLayout(
  systems: readonly PackedTabSystem[],
  stringCount: number,
  zoom: number,
  measuredHeights?: ReadonlyMap<number, number>,
): VirtualSystemLayout {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const gapPx = Math.round(SYSTEM_GAP_REM * safeZoom * ROOT_REM_PX);
  const heights = new Array<number>(systems.length);
  const offsets = new Array<number>(systems.length);

  let cursor = 0;
  for (let i = 0; i < systems.length; i += 1) {
    offsets[i] = cursor;
    const measured = measuredHeights?.get(i);
    const h =
      typeof measured === 'number' && Number.isFinite(measured) && measured > 24
        ? measured
        : estimateSystemRowHeightPx(systems[i]!, stringCount, safeZoom);
    heights[i] = h;
    cursor += h + (i < systems.length - 1 ? gapPx : 0);
  }

  return { heights, offsets, totalHeight: cursor, gapPx };
}

function findSystemIndexAtOffset(layout: VirtualSystemLayout, yPx: number): number {
  const count = layout.offsets.length;
  if (count === 0) return 0;
  if (yPx <= 0) return 0;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layout.offsets[mid]! <= yPx) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

/**
 * Computes the inclusive `[startIdx, endIdx]` system slice to mount inside a scroll viewport,
 * plus exact top/bottom spacer heights. Keeps an optional pinned system (e.g. active playhead)
 * inside the mounted range so imperative cursor highlighting never misses.
 */
export function computeVirtualSystemWindow(params: {
  readonly layout: VirtualSystemLayout;
  readonly scrollTop: number;
  readonly viewportHeight: number;
  readonly overscanAbove?: number;
  readonly overscanBelow?: number;
  readonly pinnedSystemIdx?: number;
}): VirtualSystemWindow {
  const {
    layout,
    scrollTop,
    viewportHeight,
    overscanAbove = 3,
    overscanBelow = 5,
    pinnedSystemIdx = -1,
  } = params;
  const count = layout.offsets.length;
  if (count === 0) {
    return { startIdx: 0, endIdx: -1, topSpacerPx: 0, bottomSpacerPx: 0 };
  }

  const safeScrollTop = Math.max(0, scrollTop);
  const safeViewport = Math.max(200, viewportHeight);
  const firstVisible = findSystemIndexAtOffset(layout, safeScrollTop);
  const lastVisible = findSystemIndexAtOffset(layout, safeScrollTop + safeViewport);

  let startIdx = Math.max(0, firstVisible - overscanAbove);
  let endIdx = Math.min(count - 1, lastVisible + overscanBelow);

  if (pinnedSystemIdx >= 0 && pinnedSystemIdx < count) {
    if (pinnedSystemIdx < startIdx) {
      startIdx = Math.max(0, pinnedSystemIdx - 1);
      endIdx = Math.min(count - 1, Math.max(endIdx, startIdx + overscanAbove + overscanBelow + 2));
    } else if (pinnedSystemIdx > endIdx) {
      endIdx = Math.min(count - 1, pinnedSystemIdx + 2);
      startIdx = Math.max(0, Math.min(startIdx, endIdx - overscanAbove - overscanBelow - 2));
    }
  }

  const topSpacerPx = startIdx > 0 ? Math.max(0, layout.offsets[startIdx]! - layout.gapPx) : 0;
  const lastBottom = layout.offsets[endIdx]! + layout.heights[endIdx]!;
  const bottomSpacerPx =
    endIdx < count - 1 ? Math.max(0, layout.totalHeight - lastBottom - layout.gapPx) : 0;

  return { startIdx, endIdx, topSpacerPx, bottomSpacerPx };
}

/**
 * Returns true when the current mounted window already covers the visible viewport with
 * comfortable hysteresis margin, avoiding unnecessary React re-renders during smooth scroll.
 */
export function shouldKeepVirtualWindow(params: {
  readonly current: VirtualSystemWindow;
  readonly layout: VirtualSystemLayout;
  readonly scrollTop: number;
  readonly viewportHeight: number;
  readonly minMarginSystems?: number;
}): boolean {
  const { current, layout, scrollTop, viewportHeight, minMarginSystems = 1 } = params;
  const count = layout.offsets.length;
  if (count === 0 || current.endIdx < current.startIdx || current.endIdx >= count) return false;

  const firstVisible = findSystemIndexAtOffset(layout, Math.max(0, scrollTop));
  const lastVisible = findSystemIndexAtOffset(
    layout,
    Math.max(0, scrollTop) + Math.max(200, viewportHeight),
  );

  const aboveOk = current.startIdx === 0 || firstVisible - current.startIdx >= minMarginSystems;
  const belowOk = current.endIdx === count - 1 || current.endIdx - lastVisible >= minMarginSystems;
  return aboveOk && belowOk;
}
