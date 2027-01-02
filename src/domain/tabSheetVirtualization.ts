import { ENDING_ROW_PX, needsEndingRow, type PackedTabSystem } from './tabSheetLayout';

const ROOT_REM_PX = 16;
const META_ROW_REM = 1.0;
const ART_BAND_REM = 2.35;
const STAFF_ROW_REM = 0.95;
const FOOTER_BASE_REM = 1.375;
const FOOTER_RAIL_EXTRA_REM = 0.78;
const LYRIC_RAIL_EXTRA_REM = 0.85;
const SYSTEM_GAP_REM = 0.38;

export interface VirtualSystemRowMetrics {
  readonly metaRowPx?: number;
  readonly artBandPx?: number;
  readonly staffRowPx?: number;
  readonly footerBasePx?: number;
  readonly footerRailExtraPx?: number;
  readonly lyricExtraPx?: number;
  readonly gapPx?: number;
}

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

function inspectSystemFooterExtras(sys: PackedTabSystem): {
  hasPm: boolean;
  hasLetRing: boolean;
  hasLyrics: boolean;
} {
  let hasPm = false;
  let hasLetRing = false;
  let hasLyrics = false;
  for (let b = 0; b < sys.bars.length; b += 1) {
    const cols = sys.bars[b]!.columns;
    for (let c = 0; c < cols.length; c += 1) {
      const col = cols[c]!;
      if (col.lyric) hasLyrics = true;
      if (col.notes.length === 0) continue;
      if (!hasPm && (col.isPalmMuted || col.notes.some((n) => n.technique === 'pm'))) {
        hasPm = true;
      }
      if (!hasLetRing && col.notes.some((n) => n.letRing)) {
        hasLetRing = true;
      }
      if (hasPm && hasLetRing && hasLyrics) {
        return { hasPm, hasLetRing, hasLyrics };
      }
    }
  }
  return { hasPm, hasLetRing, hasLyrics };
}

/**
 * Estimates the rendered pixel height of a single packed TAB system row so virtualized
 * scroll viewports maintain accurate scrollbar geometry before off-screen rows mount.
 */
export function estimateSystemRowHeightPx(
  sys: PackedTabSystem,
  stringCount: number,
  zoom: number,
  metrics?: VirtualSystemRowMetrics,
): number {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const safeStrings = Math.max(4, Math.min(8, stringCount || 6));
  const { hasPm, hasLetRing, hasLyrics } = inspectSystemFooterExtras(sys);
  const railCount = (hasPm ? 1 : 0) + (hasLetRing ? 1 : 0);

  const metaPx = metrics?.metaRowPx ?? META_ROW_REM * safeZoom * ROOT_REM_PX;
  const endingPx = needsEndingRow(sys.bars) ? ENDING_ROW_PX * (sys.systemZoom ?? safeZoom) : 0;
  const artBandPx = metrics?.artBandPx ?? ART_BAND_REM * safeZoom * ROOT_REM_PX;
  const artPx = sys.hasArticulations ? artBandPx : 0;
  const tabArtGapPx =
    sys.staff?.scoreView === 'both' && sys.hasTabArticulations ? artBandPx : 0;
  const stringsPx = sys.staff?.scoreView === 'staff' ? 0
    : safeStrings * (metrics?.staffRowPx ?? STAFF_ROW_REM * safeZoom * ROOT_REM_PX);
  const staffPx = stringsPx + (sys.staff?.heightPx ?? 0) + tabArtGapPx;
  const footerBasePx = metrics?.footerBasePx ?? FOOTER_BASE_REM * safeZoom * ROOT_REM_PX;
  const railPx = railCount * (metrics?.footerRailExtraPx ?? FOOTER_RAIL_EXTRA_REM * ROOT_REM_PX);
  const lyricPx = hasLyrics ? (metrics?.lyricExtraPx ?? LYRIC_RAIL_EXTRA_REM * ROOT_REM_PX) : 0;

  return Math.round(metaPx + endingPx + artPx + staffPx + footerBasePx + railPx + lyricPx);
}

/** Builds prefix-sum vertical offsets for all packed systems using measured overrides when known. */
export function buildVirtualSystemLayout(
  systems: readonly PackedTabSystem[],
  stringCount: number,
  zoom: number,
  measuredHeights?: ReadonlyMap<number, number>,
  metrics?: VirtualSystemRowMetrics,
): VirtualSystemLayout {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const gapPx =
    metrics?.gapPx !== undefined && Number.isFinite(metrics.gapPx) && metrics.gapPx >= 0
      ? metrics.gapPx
      : Math.round(SYSTEM_GAP_REM * safeZoom * ROOT_REM_PX);
  const heights = new Array<number>(systems.length);
  const offsets = new Array<number>(systems.length);

  let cursor = 0;
  for (let i = 0; i < systems.length; i += 1) {
    offsets[i] = cursor;
    const measured = measuredHeights?.get(i);
    const h =
      typeof measured === 'number' && Number.isFinite(measured) && measured > 24
        ? measured
        : estimateSystemRowHeightPx(systems[i]!, stringCount, safeZoom, metrics);
    heights[i] = h;
    cursor += h + (i < systems.length - 1 ? gapPx : 0);
  }

  return { heights, offsets, totalHeight: cursor, gapPx };
}

/**
 * Computes the vertical scroll adjustment needed to keep `anchorSysIdx` visually stationary
 * when newly measured system heights above it change its cumulative vertical offset.
 */
export function computeVirtualScrollDeltaPx(
  prevLayout: VirtualSystemLayout | null,
  nextLayout: VirtualSystemLayout | null,
  anchorSysIdx: number,
): number {
  if (!prevLayout || !nextLayout || anchorSysIdx <= 0) return 0;
  const prevOffset = prevLayout.offsets[anchorSysIdx];
  const nextOffset = nextLayout.offsets[anchorSysIdx];
  if (prevOffset === undefined || nextOffset === undefined) return 0;
  return nextOffset - prevOffset;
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
  // Never keep a collapsed full-score mount once the viewport only spans a few systems.
  const maxReasonableSpan = lastVisible - firstVisible + 14;
  const notOversized = current.endIdx - current.startIdx <= maxReasonableSpan;
  return aboveOk && belowOk && notOversized;
}
