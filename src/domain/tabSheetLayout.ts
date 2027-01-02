import type { TabBar, TabColumn } from './tabModel';
import {
  barHasHeadroomArticulations,
  barHasScoreBadges,
  barHasTabArticulations,
} from './tabArticulationGeometry';
import {
  barStaffLeadPaddingPx,
  layoutStaff,
  STAFF_STEP,
  staffClefWidth,
  staffKey,
  type TabStaffLayout,
  type TabStaffOptions,
} from './tabStaffLayout';
import { tabStaffEvents } from './tabStaffEvents';
export type { TabStaffLayout } from './tabStaffLayout';

export const COMPACT_CLEF_WIDTH_PX = 46;
export const DEFAULT_SHEET_WIDTH_PX = 1040;
export const UNIFORM_MEASURE_MIN_WIDTH_PX = 165;

const COMPACT_BAR_PADDING_PX = 8;
const BASE_COLUMN_UNIT_PX = 13.5;
const LEGIBLE_COLUMN_UNIT_PX = 17;
const ADAPTIVE_MIN_BAR_WIDTH_PX = 122;
const ADAPTIVE_EQUAL_WIDTH_RATIO = 1.25;
const LAST_ROW_JUSTIFY_THRESHOLD = 0.65;
// A bar's time budget is independent of the number of editable grid subdivisions.
const BASE_SPACING_UNITS = 16;
const TIME_WEIGHT = 0.36;
const FINAL_TIME_WEIGHT = 0.14;
const SINGLE_DIGIT_COLUMN_WEIGHT = 1.0;
const DOUBLE_DIGIT_COLUMN_WEIGHT = 1.28;
const WIDE_GLYPH_COLUMN_WEIGHT = 1.58;
const ADJACENT_BEND_EXTRA_WEIGHT = 0.68;
const OPEN_BEND_EXTRA_WEIGHT = 0.34;
const ADJACENT_BEND_RELEASE_EXTRA_WEIGHT = 1.2;
const OPEN_BEND_RELEASE_EXTRA_WEIGHT = 0.82;
const PRE_BEND_EXTRA_WEIGHT = 0.34;
const ADJACENT_LEGATO_EXTRA_WEIGHT = 0.24;
const MIN_BAR_WIDTH_4_4_PX = 96;
const MIN_BAR_WIDTH_PX = 76;
const MIN_SYSTEM_FIT_SCALE = 0.78;
const MIN_UNSPLIT_FIT_SCALE = 0.52;
const SLICE_TARGET_FILL = 0.9;

export const REPEAT_BARLINE_PX = 12;
const REPEAT_CLEARANCE_PX = REPEAT_BARLINE_PX + 4;
export const ENDING_ROW_PX = 18;
export const TAB_STAFF_PADDING_PX = 4;

export function needsEndingRow(bars: readonly Pick<TabBar, 'volta' | 'repeatEnd'>[]): boolean {
  return bars.some(bar => bar.volta || (bar.repeatEnd ?? 0) > 2);
}

/** Keep the same note area for TAB, staff, rhythm and pointer coordinates. */
export function measureInsets(bar: TabBar, zoom: number, staffLead = 0) {
  const repeatWidth = REPEAT_CLEARANCE_PX * zoom;
  return {
    leadPadPx: bar.repeatStart ? Math.max(staffLead, repeatWidth) : staffLead,
    trailPadPx: bar.repeatEnd ? repeatWidth : 0,
  };
}

export function measureNoteBounds(
  rect: { left: number; width: number },
  leadPadPx: number,
  trailPadPx: number,
) {
  const left = rect.left + TAB_STAFF_PADDING_PX + leadPadPx;
  const width = Math.max(1, rect.width - 2 * TAB_STAFF_PADDING_PX - leadPadPx - trailPadPx);
  return { left, width, right: left + width };
}

export interface TabBarSliceMeta {
  /** Zero-based slice index within the split measure (`0`, `1`, ...). */
  readonly sliceIndex: number;
  /** Total continuation slices for this measure (`>= 2`). */
  readonly sliceCount: number;
  /** True when the measure continues onto the next system line. */
  readonly continuesAfter: boolean;
  /** True when this slice continues from the previous system line. */
  readonly continuesBefore: boolean;
  /** Index of the first column inside the original measure (for beat-aligned rhythm beaming). */
  readonly startColIndex: number;
  /** Total step span of the original unsplit measure. */
  readonly originalStepsPerBar: number;
}

export interface TabPackLayoutOptions {
  /**
   * When true, guarantees no packed system exceeds `containerWidthPx` by proportionally
   * fit-scaling oversized single-bar systems (and wrapping when `allowBarWrapping` is also set).
   */
  readonly fitToContainer?: boolean;
  /**
   * When true (read/practice sheets), an extreme single measure that exceeds the viewport
   * past the comfortable scaling floor splits cleanly at musical beat boundaries across
   * continuation lines instead of introducing a horizontal scrollbar.
   */
  readonly allowBarWrapping?: boolean;
}

export interface BarColumnGeometry {
  readonly weights: readonly number[];
  readonly centers: readonly number[];
  readonly widths: readonly number[];
  /** Cumulative normalized right edges in `(0, 1]` for proportional pointer hit-testing. */
  readonly normalizedEdges: readonly number[];
  readonly gridTemplateColumns: string;
}

export interface PackedTabSystem {
  readonly staff?: TabStaffLayout;
  readonly bars: readonly TabBar[];
  readonly barWidths: readonly number[];
  readonly barLeadPads?: readonly number[];
  readonly barSlices?: readonly (TabBarSliceMeta | undefined)[];
  readonly systemZoom?: number;
  readonly startOffset: number;
  readonly hasArticulations: boolean;
  readonly hasTabArticulations?: boolean;
  readonly gridTemplateColumns: string;
}

export interface TabTieNeighbors {
  readonly tieSourceBar?: TabBar;
  readonly tieSourceWidthPx?: number;
  readonly tieSourceLeadPadPx?: number;
  readonly tieTargetBar?: TabBar;
  readonly tieTargetWidthPx?: number;
  readonly tieTargetLeadPadPx?: number;
}

/** Spread these props across memo boundaries. Repacking a row must not
 * invalidate every measure when just one fret changes. */
export function tabTieNeighbors(
  { bars, barWidths, barLeadPads }: PackedTabSystem,
  index: number,
): TabTieNeighbors {
  const source = bars[index - 1] && bars[index]?.columns[0]?.notes.some(n => n.tied);
  const target = bars[index + 1]?.columns[0]?.notes.some(n => n.tied);
  return {
    tieSourceBar: source ? bars[index - 1] : undefined,
    tieSourceWidthPx: source ? barWidths[index - 1] : undefined,
    tieSourceLeadPadPx: source ? barLeadPads?.[index - 1] : undefined,
    tieTargetBar: target ? bars[index + 1] : undefined,
    tieTargetWidthPx: target ? barWidths[index + 1] : undefined,
    tieTargetLeadPadPx: target ? barLeadPads?.[index + 1] : undefined,
  };
}

function getColumnWeight(col: TabColumn, nextCol?: TabColumn): number {
  let weight = SINGLE_DIGIT_COLUMN_WEIGHT;
  let hasBend = false;
  let hasBendRelease = false;
  let hasPreBend = false;
  let hasAdjacentConnector = false;
  const nextHasNotes = Boolean(nextCol && nextCol.notes.length > 0);

  for (let i = 0; i < col.notes.length; i += 1) {
    const note = col.notes[i]!;
    if (note.technique === 'b') {
      hasBend = true;
      const style = note.bendStyle ?? 'bend';
      if (style === 'bend-release' || style === 'pre-bend-release') hasBendRelease = true;
      if (style === 'pre-bend' || style === 'pre-bend-release') hasPreBend = true;
    } else if (
      nextHasNotes &&
      (note.technique === 'h' || note.technique === 'p' || note.technique === 's') &&
      nextCol!.notes.some((n) => n.stringIndex === note.stringIndex)
    ) {
      hasAdjacentConnector = true;
    }

    const isWide =
      (note.tied && note.fret >= 10) || (note.harmonic === 'natural' && note.fret >= 10);
    if (isWide) {
      weight = Math.max(weight, WIDE_GLYPH_COLUMN_WEIGHT);
    } else if (note.fret >= 10 || note.tied || note.harmonic === 'natural') {
      weight = Math.max(weight, DOUBLE_DIGIT_COLUMN_WEIGHT);
    }
  }

  if (hasBendRelease) {
    weight += nextHasNotes ? ADJACENT_BEND_RELEASE_EXTRA_WEIGHT : OPEN_BEND_RELEASE_EXTRA_WEIGHT;
  } else if (hasBend) {
    weight += nextHasNotes ? ADJACENT_BEND_EXTRA_WEIGHT : OPEN_BEND_EXTRA_WEIGHT;
  }
  if (hasPreBend) {
    weight += PRE_BEND_EXTRA_WEIGHT;
  }
  if (hasAdjacentConnector) {
    weight += ADJACENT_LEGATO_EXTRA_WEIGHT;
  }

  return weight;
}

/**
 * Reserve space for printed events, then distribute time across every selectable step.
 * A finer grid divides the same gaps. Dense passages still get a full unit per attack.
 */
export function computeBarColumnWeights(columns: readonly TabColumn[]): number[] {
  if (columns.length === 0) return [1];

  const weights = new Array<number>(columns.length).fill(0);
  let events = 0;
  let lastEvent = -1;
  let next: TabColumn | undefined;
  for (let i = columns.length - 1; i >= 0; i--) {
    const col = columns[i]!;
    if (!col.notes.length && !col.restDurationSteps && !col.chordName && !col.annotation &&
        !col.dynamic && !col.hairpin && !col.lyric && !col.pickStroke) continue;
    const glyph = getColumnWeight(col, next);
    weights[i] = col.chordName
      ? Math.max(glyph, (col.chordName.length * 9 + 10) / BASE_COLUMN_UNIT_PX)
      : glyph;
    if (lastEvent < 0) lastEvent = i;
    next = col;
    events++;
  }

  const unitsPerStep = Math.max(BASE_SPACING_UNITS, events) / columns.length;
  // Keep a regular last pulse evenly spaced. Only condense a long final sustain.
  const longTail = lastEvent >= 0 && (columns.length - lastEvent) * 8 > columns.length;
  for (let i = 0; i < columns.length; i++) {
    const time = longTail && i >= lastEvent ? FINAL_TIME_WEIGHT : TIME_WEIGHT;
    const ink = weights[i]!;
    weights[i] = (ink ? ink - time : 0) + unitsPerStep * time;
  }
  return weights;
}

// Keep fractional subdivisions from tipping an otherwise identical bar over a pixel boundary.
function barWeight(bar: TabBar) {
  const total = computeBarColumnWeights(bar.columns).reduce((sum, w) => sum + w, 0);
  return Number(total.toFixed(6));
}

/**
 * Computes deterministic proportional column geometry (pixel centers, pixel widths,
 * normalized hit-test boundaries, and CSS Grid `fr` template) for one measure.
 */
export function computeBarColumnGeometry(
  columns: readonly TabColumn[],
  staffInnerWidthPx: number,
): BarColumnGeometry {
  const weights = computeBarColumnWeights(columns);
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
  const safeWidth = Math.max(1, staffInnerWidthPx);

  const widths = new Array<number>(weights.length);
  const centers = new Array<number>(weights.length);
  const normalizedEdges = new Array<number>(weights.length);

  let cursorWeight = 0;
  for (let i = 0; i < weights.length; i += 1) {
    const w = weights[i]!;
    const colWidth = (w / totalWeight) * safeWidth;
    const leftPx = (cursorWeight / totalWeight) * safeWidth;
    widths[i] = colWidth;
    centers[i] = leftPx + colWidth * 0.5;
    cursorWeight += w;
    normalizedEdges[i] = i === weights.length - 1 ? 1 : cursorWeight / totalWeight;
  }

  return {
    weights,
    centers,
    widths,
    normalizedEdges,
    gridTemplateColumns: weights.map((w) => `minmax(0, ${Number(w.toFixed(6))}fr)`).join(' '),
  };
}

/** Resolves a normalized horizontal ratio `[0, 1]` to its exact proportional step index. */
export function resolveColumnIndexFromRatio(
  normalizedEdges: readonly number[],
  ratio: number,
): number {
  if (normalizedEdges.length === 0) return 0;
  const clamped = Math.max(0, Math.min(0.999999, ratio));
  for (let i = 0; i < normalizedEdges.length; i += 1) {
    if (clamped < normalizedEdges[i]!) return i;
  }
  return normalizedEdges.length - 1;
}

/**
 * Computes a compact natural pixel width for a single measure based strictly on its own
 * columns and fret glyph density — never bloated by unrelated dense bars elsewhere in the song.
 */
export function computeCompactMeasureWidthPx(bar: TabBar, zoom = 1): number {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const beats = bar.beats ?? 4;
  const totalWeight = barWeight(bar);

  const minWidth = Math.max(MIN_BAR_WIDTH_PX, Math.round((beats / 4) * MIN_BAR_WIDTH_4_4_PX));
  let baseWidth = Math.max(minWidth, Math.round(totalWeight * BASE_COLUMN_UNIT_PX + COMPACT_BAR_PADDING_PX));

  if (bar.section && bar.section.trim().length > 0) {
    const labelMin = Math.min(168, 44 + Math.round(bar.section.trim().length * 6.5));
    baseWidth = Math.max(baseWidth, labelMin);
  }

  return Math.round(baseWidth * safeZoom);
}

/** Reserve enough space for adjacent altered and slash symbols, including at barlines. */
export function minimumChordMeasureWidth(bars: readonly TabBar[]): number {
  let widest = 0;
  for (const bar of bars) {
    if (!bar.columns.some(col => col.chordName)) continue;
    const weight = barWeight(bar);
    widest = Math.max(widest, Math.ceil(weight * BASE_COLUMN_UNIT_PX) + COMPACT_BAR_PADDING_PX);
  }
  return widest;
}

function systemHasArticulations(bars: readonly TabBar[], withStaff: boolean): boolean {
  if (withStaff) {
    return bars.some(barHasScoreBadges);
  }
  return bars.some(barHasHeadroomArticulations);
}

/**
 * Computes a uniform measure width and fixed bar count per system row so every measure
 * across the entire score shares the exact same pixel width regardless of note density.
 */
export function computeUniformSystemMeasureWidth(
  availableMeasuresWidth: number,
  zoom = 1,
): { barsPerSystem: number; measureWidthPx: number } {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const safeAvailable = Math.max(120, Math.floor(availableMeasuresWidth));
  const minMeasureWidth = Math.max(96, Math.round(UNIFORM_MEASURE_MIN_WIDTH_PX * safeZoom));
  const barsPerSystem = Math.max(1, Math.floor(safeAvailable / minMeasureWidth));
  const measureWidthPx =
    barsPerSystem === 1 && safeZoom <= 1
      ? safeAvailable
      : Math.max(minMeasureWidth, Math.floor(safeAvailable / barsPerSystem));
  return { barsPerSystem, measureWidthPx };
}

/**
 * Computes the minimum pixel width needed to engrave every fret digit, bend curve,
 * release arrow, and legato slur in a TAB measure without horizontal overlap.
 */
export function computeMinLegibleBarWidthPx(bar: TabBar, zoom = 1, unitPx = LEGIBLE_COLUMN_UNIT_PX): number {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const totalWeight = barWeight(bar);
  const { leadPadPx, trailPadPx } = measureInsets(bar, safeZoom);
  return Math.ceil((totalWeight * unitPx + COMPACT_BAR_PADDING_PX) * safeZoom + leadPadPx + trailPadPx);
}

function distributeAdaptiveRowWidths(
  reqWidths: readonly number[],
  availableWidth: number,
  standardWidth: number,
  isLastRow: boolean,
): number[] {
  const count = reqWidths.length;
  if (count === 0) return [];
  const sumReq = reqWidths.reduce((acc, w) => acc + w, 0);
  if (sumReq >= availableWidth) {
    return [...reqWidths];
  }
  if (isLastRow && sumReq < availableWidth * LAST_ROW_JUSTIFY_THRESHOLD) {
    const relaxed = reqWidths.map((w) => Math.max(standardWidth, w));
    const relaxedSum = relaxed.reduce((acc, w) => acc + w, 0);
    return relaxedSum <= availableWidth ? relaxed : [...reqWidths];
  }

  const maxReq = Math.max(...reqWidths);
  const minReq = Math.min(...reqWidths);
  if (maxReq <= minReq * ADAPTIVE_EQUAL_WIDTH_RATIO && maxReq * count <= availableWidth) {
    const equalW = Math.floor(availableWidth / count);
    return reqWidths.map(() => equalW);
  }

  const extra = availableWidth - sumReq;
  const scaled = reqWidths.map((w) => w + Math.floor((extra * w) / sumReq));
  let remainder = availableWidth - scaled.reduce((acc, w) => acc + w, 0);
  const order = reqWidths.map((w, idx) => ({ w, idx })).sort((a, b) => b.w - a.w);
  for (let i = 0; i < order.length && remainder > 0; i += 1) {
    scaled[order[i]!.idx] = scaled[order[i]!.idx]! + 1;
    remainder -= 1;
  }
  return scaled;
}

function packAdaptiveTabRow(
  bars: readonly TabBar[],
  legibleWidths: readonly number[],
  startOffset: number,
  maxBarsPerRow: number,
  standardWidth: number,
  availableWidth: number,
  zoom: number,
  globalBarCount = bars.length,
): { end: number; barWidths: number[] } {
  const compactFloor = Math.min(standardWidth, Math.round(ADAPTIVE_MIN_BAR_WIDTH_PX * zoom));
  const reqWidths: number[] = [];
  let sumReq = 0;
  let end = startOffset;

  while (end < bars.length && reqWidths.length < maxBarsPerRow) {
    const req = Math.max(compactFloor, legibleWidths[end]!);
    if (reqWidths.length > 0 && sumReq + req > availableWidth) break;
    reqWidths.push(req);
    sumReq += req;
    end += 1;
  }

  const barWidths = distributeAdaptiveRowWidths(
    reqWidths,
    availableWidth,
    standardWidth,
    end >= globalBarCount,
  );
  return { end, barWidths };
}

function buildSliceBar(
  bar: TabBar,
  columns: readonly TabColumn[],
  sliceIndex: number,
  sliceCount: number,
): TabBar {
  return {
    ...bar,
    columns: [...columns],
    section: sliceIndex === 0 ? bar.section : undefined,
    bpm: sliceIndex === 0 ? bar.bpm : undefined,
    repeatStart: sliceIndex === 0 ? bar.repeatStart : undefined,
    repeatEnd: sliceIndex === sliceCount - 1 ? bar.repeatEnd : undefined,
  };
}

interface ColumnChunk {
  readonly startIdx: number;
  readonly endIdx: number;
  readonly weight: number;
}

function partitionBarIntoBeatChunks(
  bar: TabBar,
  colWeights: readonly number[],
  maxChunkWeight: number,
): ColumnChunk[] {
  const n = bar.columns.length;
  if (n === 0) return [];
  const beats = Math.max(1, bar.beats ?? 4);
  const stepsPerBar = Math.max(n, bar.stepsPerBar || n);
  const beatSteps = stepsPerBar / beats;

  const beatGroups: Array<{ startIdx: number; endIdx: number }> = [];
  let curStart = 0;
  let curBucket = Math.floor((bar.columns[0]?.stepInBar ?? 0) / beatSteps);
  for (let i = 1; i < n; i += 1) {
    const bucket = Math.floor((bar.columns[i]?.stepInBar ?? i) / beatSteps);
    if (bucket !== curBucket) {
      beatGroups.push({ startIdx: curStart, endIdx: i });
      curStart = i;
      curBucket = bucket;
    }
  }
  beatGroups.push({ startIdx: curStart, endIdx: n });

  const chunks: ColumnChunk[] = [];
  for (const grp of beatGroups) {
    let grpWeight = 0;
    for (let i = grp.startIdx; i < grp.endIdx; i += 1) {
      grpWeight += colWeights[i]!;
    }
    const len = grp.endIdx - grp.startIdx;
    if (grpWeight <= maxChunkWeight || len <= 1) {
      chunks.push({ startIdx: grp.startIdx, endIdx: grp.endIdx, weight: grpWeight });
      continue;
    }
    // Single beat itself exceeds maxChunkWeight (e.g. dense 64th-note beat on a narrow phone):
    // subdivide evenly at sub-beat column boundaries so every slice stays within viewport width.
    const parts = Math.min(len, Math.max(2, Math.ceil(grpWeight / maxChunkWeight)));
    let pos = grp.startIdx;
    for (let p = 0; p < parts && pos < grp.endIdx; p += 1) {
      const remainingCols = grp.endIdx - pos;
      const remainingParts = parts - p;
      const take = Math.max(1, Math.round(remainingCols / remainingParts));
      const nextPos = Math.min(grp.endIdx, pos + take);
      let w = 0;
      for (let i = pos; i < nextPos; i += 1) w += colWeights[i]!;
      chunks.push({ startIdx: pos, endIdx: nextPos, weight: w });
      pos = nextPos;
    }
  }
  return chunks;
}

function partitionChunksIntoBalancedSlices(
  chunks: readonly ColumnChunk[],
  targetSlices: number,
  maxSliceWeight: number,
): Array<{ startIdx: number; endIdx: number }> {
  const m = chunks.length;
  if (m === 0) return [];
  const k = Math.max(2, Math.min(m, targetSlices));

  // Binary search the minimum max-slice-weight that partitions `chunks` into <= k slices,
  // capped by `maxSliceWeight` so we add a slice if needed rather than overflowing.
  const maxSingle = chunks.reduce((acc, c) => Math.max(acc, c.weight), 0);
  const totalWeight = chunks.reduce((acc, c) => acc + c.weight, 0);

  const countNeeded = (limit: number): number => {
    let slices = 1;
    let cur = 0;
    for (let i = 0; i < m; i += 1) {
      const w = chunks[i]!.weight;
      if (cur > 0 && cur + w > limit) {
        slices += 1;
        cur = w;
      } else {
        cur += w;
      }
    }
    return slices;
  };

  let lo = maxSingle;
  let hi = totalWeight;
  for (let iter = 0; iter < 18; iter += 1) {
    const mid = (lo + hi) * 0.5;
    if (countNeeded(mid) <= k) hi = mid;
    else lo = mid;
  }
  const limit = Math.max(maxSingle, Math.min(hi, maxSliceWeight));

  const slices: Array<{ startIdx: number; endIdx: number }> = [];
  let sliceStart = chunks[0]!.startIdx;
  let sliceEnd = chunks[0]!.endIdx;
  let curWeight = chunks[0]!.weight;
  for (let i = 1; i < m; i += 1) {
    const c = chunks[i]!;
    if (curWeight + c.weight > limit + 1e-6) {
      slices.push({ startIdx: sliceStart, endIdx: sliceEnd });
      sliceStart = c.startIdx;
      sliceEnd = c.endIdx;
      curWeight = c.weight;
    } else {
      sliceEnd = c.endIdx;
      curWeight += c.weight;
    }
  }
  slices.push({ startIdx: sliceStart, endIdx: sliceEnd });
  return slices;
}

function resolveFittedSingleBarSystem(
  bar: TabBar,
  neededWidth: number,
  startOffset: number,
  safeContainer: number,
  clefBaseRatio: number,
  safeZoom: number,
  minScale: number,
  sliceMeta?: TabBarSliceMeta,
): PackedTabSystem {
  const baseClef = Math.round(clefBaseRatio * safeZoom);
  const baseAvailable = Math.max(120, Math.floor(safeContainer - baseClef));
  let systemZoom: number | undefined;
  let rowWidth = baseAvailable;
  if (neededWidth > baseAvailable) {
    const fitScale = Math.max(minScale, Math.min(1, baseAvailable / neededWidth));
    const effectiveZoom = Number((safeZoom * fitScale).toFixed(3));
    if (effectiveZoom < safeZoom - 0.002) {
      const scaledClef = Math.round(clefBaseRatio * effectiveZoom);
      rowWidth = Math.max(120, Math.floor(safeContainer - scaledClef));
      systemZoom = effectiveZoom;
    }
  }
  return {
    bars: [bar],
    barWidths: [rowWidth],
    ...(sliceMeta && { barSlices: [sliceMeta] }),
    ...(systemZoom !== undefined && { systemZoom }),
    startOffset,
    hasArticulations: systemHasArticulations([bar], false),
    gridTemplateColumns: `${rowWidth}px`,
  };
}

function packOversizedTabBar(
  bar: TabBar,
  neededWidth: number,
  startOffset: number,
  safeContainer: number,
  clefBaseRatio: number,
  availableMeasuresWidth: number,
  safeZoom: number,
  allowBarWrapping: boolean,
): PackedTabSystem[] {
  const maxFitWithoutSplit = availableMeasuresWidth / MIN_SYSTEM_FIT_SCALE;
  if (!allowBarWrapping || bar.columns.length < 2 || neededWidth <= maxFitWithoutSplit) {
    return [
      resolveFittedSingleBarSystem(
        bar,
        neededWidth,
        startOffset,
        safeContainer,
        clefBaseRatio,
        safeZoom,
        allowBarWrapping ? MIN_SYSTEM_FIT_SCALE : MIN_UNSPLIT_FIT_SCALE,
      ),
    ];
  }

  const colWeights = computeBarColumnWeights(bar.columns);
  const { leadPadPx, trailPadPx } = measureInsets(bar, 1);
  const maxWeightPerSlice = Math.max(
    4,
    (availableMeasuresWidth / MIN_SYSTEM_FIT_SCALE / safeZoom - COMPACT_BAR_PADDING_PX - leadPadPx - trailPadPx) /
      LEGIBLE_COLUMN_UNIT_PX,
  );
  const chunks = partitionBarIntoBeatChunks(bar, colWeights, maxWeightPerSlice);
  if (chunks.length < 2) {
    return [
      resolveFittedSingleBarSystem(
        bar,
        neededWidth,
        startOffset,
        safeContainer,
        clefBaseRatio,
        safeZoom,
        MIN_UNSPLIT_FIT_SCALE,
      ),
    ];
  }

  const targetSlices = Math.max(
    2,
    Math.ceil(neededWidth / Math.max(80, availableMeasuresWidth / SLICE_TARGET_FILL)),
  );
  const sliceBounds = partitionChunksIntoBalancedSlices(chunks, targetSlices, maxWeightPerSlice);
  const sliceCount = sliceBounds.length;
  const originalStepsPerBar = Math.max(bar.columns.length, bar.stepsPerBar || bar.columns.length);

  return sliceBounds.map((bounds, sliceIndex) => {
    const sliceCols = bar.columns.slice(bounds.startIdx, bounds.endIdx);
    const sliceBar = buildSliceBar(bar, sliceCols, sliceIndex, sliceCount);
    const sliceNeeded = computeMinLegibleBarWidthPx(sliceBar, safeZoom);
    const sliceMeta: TabBarSliceMeta = {
      sliceIndex,
      sliceCount,
      continuesBefore: sliceIndex > 0,
      continuesAfter: sliceIndex < sliceCount - 1,
      startColIndex: bounds.startIdx,
      originalStepsPerBar,
    };
    return resolveFittedSingleBarSystem(
      sliceBar,
      sliceNeeded,
      startOffset,
      safeContainer,
      clefBaseRatio,
      safeZoom,
      MIN_UNSPLIT_FIT_SCALE,
      sliceMeta,
    );
  });
}

/**
 * Computes minimum legible pixel width for a staff/both measure using TAB column density
 * plus interior (`step > 0`) staff-specific accidental lanes, displaced seconds, and dots.
 * Step-0 accidentals and repeat-start dots are reserved separately via `leadPadPx`.
 */
function computeMinStaffBarWidthPx(
  bar: TabBar,
  staffConfig: Pick<TabStaffLayout, 'key' | 'capo' | 'instrument' | 'zoom'>,
  zoom: number,
  prevBar?: TabBar | null,
): number {
  const leadPad = barStaffLeadPaddingPx(bar, staffConfig, prevBar);
  const insets = measureInsets(bar, zoom, leadPad);
  const colWeights = computeBarColumnWeights(bar.columns);
  const totalWeight = Number(colWeights.reduce((acc, w) => acc + w, 0).toFixed(6));

  if (bar.anacrusis) {
    const content = Math.max(62, Math.ceil(totalWeight * LEGIBLE_COLUMN_UNIT_PX + COMPACT_BAR_PADDING_PX));
    return Math.ceil(content * zoom + insets.leadPadPx + insets.trailPadPx);
  }

  let extraStaffPx = 0;
  const colIndexByStep = new Map(bar.columns.map((c, i) => [c.stepInBar, i]));
  const events = tabStaffEvents(bar, { ...staffConfig, zoom: 1 }, undefined, prevBar);
  const interiorByStep = new Map<number, typeof events>();
  for (const ev of events) {
    if (ev.step <= 0 || ev.heads.length === 0) continue;
    const list = interiorByStep.get(ev.step);
    if (list) list.push(ev);
    else interiorByStep.set(ev.step, [ev]);
  }
  for (const [step, stepEvents] of interiorByStep) {
    const orderedHeads = stepEvents.flatMap(ev => {
      const ordered = ev.stemUp ? ev.heads : [...ev.heads].reverse();
      return ordered.map(h => ({ y: h.y, accidental: h.accidental }));
    });
    const laneCandidates =
      stepEvents.length > 1 ? [...orderedHeads].sort((a, b) => a.y - b.y) : orderedHeads;
    const signRows: number[] = [];
    let maxLane = -1;
    for (const h of laneCandidates) {
      if (!h.accidental) continue;
      let lane = 0;
      while (lane < signRows.length && Math.abs(h.y - signRows[lane]!) < 6 * STAFF_STEP) lane++;
      signRows[lane] = h.y;
      maxLane = Math.max(maxLane, lane);
    }
    const hasDisplacedOrOffset = stepEvents.some(ev => {
      if (ev.xOffset) return true;
      const ordered = ev.stemUp ? ev.heads : [...ev.heads].reverse();
      return ordered.some((h, i) => i > 0 && Math.abs(h.y - ordered[i - 1]!.y) <= STAFF_STEP);
    });
    const maxDots = stepEvents.reduce((m, ev) => Math.max(m, ev.dots), 0);
    const accLanes = maxLane + 1;
    const reqColPx =
      11 + (accLanes > 0 ? 5 + accLanes * 7 : 0) + (hasDisplacedOrOffset ? 9.4 : 0) + maxDots * 4;
    const colIdx = colIndexByStep.get(Math.floor(step));
    const existingColPx = (colIdx !== undefined ? (colWeights[colIdx] ?? 1) : 1) * LEGIBLE_COLUMN_UNIT_PX;
    if (reqColPx > existingColPx) {
      extraStaffPx += reqColPx - existingColPx;
    }
  }

  const beats = bar.beats ?? 4;
  const minWidth = Math.max(MIN_BAR_WIDTH_PX, Math.round((beats / 4) * MIN_BAR_WIDTH_4_4_PX));
  let unzoomed = Math.max(
    minWidth,
    Math.ceil(totalWeight * LEGIBLE_COLUMN_UNIT_PX + COMPACT_BAR_PADDING_PX + extraStaffPx),
  );
  if (bar.section && bar.section.trim().length > 0) {
    const labelMin = Math.min(168, 44 + Math.round(bar.section.trim().length * 6.5));
    unzoomed = Math.max(unzoomed, labelMin);
  }
  return Math.ceil(unzoomed * zoom + insets.leadPadPx + insets.trailPadPx);
}

/**
 * Packs measures into system rows fitting `containerWidthPx`.
 * Normal passages keep uniform aligned bar widths across rows, dense measures expand and
 * reduce row bar count, moderately oversized bars proportionally fit-scale on their row,
 * and extreme shred bars wrap cleanly at beat boundaries when `layoutOptions.allowBarWrapping`
 * is enabled so no system overflows the viewport horizontally.
 */
export function packBarsIntoFixedSystems(
  bars: readonly TabBar[],
  containerWidthPx: number,
  zoom = 1,
  gutterWidthPx?: number,
  view?: TabStaffOptions,
  layoutOptions?: TabPackLayoutOptions,
): PackedTabSystem[] {
  if (bars.length === 0) return [];

  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const allowBarWrapping = Boolean(layoutOptions?.allowBarWrapping);
  const fitToContainer = Boolean(layoutOptions?.fitToContainer || allowBarWrapping);
  const staff = view && view.scoreView !== 'tab' ? view : undefined;
  const clefBaseRatio = gutterWidthPx !== undefined ? gutterWidthPx / safeZoom : COMPACT_CLEF_WIDTH_PX;
  const clefWidth = staff ? staffClefWidth(bars, safeZoom) : gutterWidthPx ?? Math.round(COMPACT_CLEF_WIDTH_PX * safeZoom);
  const safeContainer =
    Number.isFinite(containerWidthPx) && containerWidthPx > 0
      ? containerWidthPx
      : DEFAULT_SHEET_WIDTH_PX;
  const availableMeasuresWidth = Math.max(120, Math.floor(safeContainer - clefWidth));
  const standard = computeUniformSystemMeasureWidth(availableMeasuresWidth, safeZoom);
  const rawMinimum = staff ? 0 : minimumChordMeasureWidth(bars);
  const minimum = fitToContainer ? Math.min(availableMeasuresWidth, rawMinimum) : rawMinimum;
  const tabLegibleWidths = staff
    ? undefined
    : bars.map((bar) => computeMinLegibleBarWidthPx(bar, safeZoom));
  const systems: PackedTabSystem[] = [];
  let key = staffKey(bars[0]!);
  let previousMeter: TabBar | undefined;
  for (let startOffset = 0; startOffset < bars.length;) {
    const initial = bars[startOffset]!;
    const following = bars[startOffset + 1];
    const meter = initial.anacrusis ? following ?? initial : initial;
    let end = startOffset + 1;
    let measureWidth = standard.measureWidthPx;
    let pickupWidth = 0;
    let customBarWidths: number[] | undefined;
    let systemZoom: number | undefined;
    if (staff) {
      key = staffKey(initial, key);
      const staffConfig = { key, capo: staff.capo, instrument: staff.instrument, zoom: safeZoom };
      // Stop at the next key-signature or meter change so every staff system shares one signature.
      let maxEnd = startOffset + 1;
      while (maxEnd < bars.length) {
        const bar = bars[maxEnd]!;
        if (
          staffKey(bar, key) !== key ||
          (bar.beats ?? 4) !== (meter.beats ?? 4) ||
          (bar.beatType ?? 4) !== (meter.beatType ?? 4)
        ) {
          break;
        }
        maxEnd += 1;
      }

      const maxLookahead = Math.min(maxEnd, startOffset + standard.barsPerSystem + (initial.anacrusis ? 1 : 0));
      const segmentWidths: number[] = [];
      for (let idx = startOffset; idx < maxLookahead; idx += 1) {
        segmentWidths.push(
          computeMinStaffBarWidthPx(bars[idx]!, staffConfig, safeZoom, idx > 0 ? bars[idx - 1] : null),
        );
      }

      let bodyStart = startOffset;
      let bodyWidths = segmentWidths;
      let available = availableMeasuresWidth;
      if (initial.anacrusis) {
        pickupWidth = Math.max(segmentWidths[0]!, staff.pickupMinWidthPx ?? 0);
        const nextMinReq =
          maxLookahead > startOffset + 1
            ? Math.min(
                standard.measureWidthPx,
                Math.max(Math.round(ADAPTIVE_MIN_BAR_WIDTH_PX * safeZoom), segmentWidths[1]!),
              )
            : Infinity;
        if (maxLookahead === startOffset + 1 || pickupWidth + Math.max(120, nextMinReq) > availableMeasuresWidth) {
          end = startOffset + 1;
          if (fitToContainer && pickupWidth > availableMeasuresWidth) {
            const fitScale = Math.max(MIN_UNSPLIT_FIT_SCALE, availableMeasuresWidth / pickupWidth);
            const effectiveZoom = Number((safeZoom * fitScale).toFixed(3));
            if (effectiveZoom < safeZoom - 0.002) systemZoom = effectiveZoom;
            customBarWidths = [availableMeasuresWidth];
          } else {
            customBarWidths = [fitToContainer ? Math.min(availableMeasuresWidth, pickupWidth) : pickupWidth];
          }
          bodyStart = maxEnd;
        } else {
          bodyStart = startOffset + 1;
          bodyWidths = segmentWidths.slice(1);
          available = Math.max(120, availableMeasuresWidth - pickupWidth);
        }
      }

      if (bodyStart < maxEnd) {
        const bodyStandard = computeUniformSystemMeasureWidth(available, safeZoom);
        const maxRowBars = bodyStandard.barsPerSystem;
        const uniformWidth = fitToContainer
          ? Math.min(available, bodyStandard.measureWidthPx)
          : bodyStandard.measureWidthPx;
        const firstLegible = bodyWidths[0]!;
        let packedBodyWidths: number[];
        if (firstLegible > available) {
          end = bodyStart + 1;
          if (fitToContainer) {
            const fitScale = Math.max(MIN_UNSPLIT_FIT_SCALE, available / firstLegible);
            const effectiveZoom = Number((safeZoom * fitScale).toFixed(3));
            if (effectiveZoom < safeZoom - 0.002) systemZoom = effectiveZoom;
            packedBodyWidths = [available];
          } else {
            packedBodyWidths = [firstLegible];
          }
        } else {
          const candidateEnd = Math.min(maxEnd, bodyStart + maxRowBars);
          const hasDenseBar = bodyWidths
            .slice(0, candidateEnd - bodyStart)
            .some(w => w > uniformWidth);
          if (hasDenseBar) {
            const packed = packAdaptiveTabRow(
              bars.slice(bodyStart, maxLookahead),
              bodyWidths,
              0,
              maxRowBars,
              uniformWidth,
              available,
              safeZoom,
              bars.length - bodyStart,
            );
            end = bodyStart + packed.end;
            packedBodyWidths = packed.barWidths;
          } else {
            end = candidateEnd;
            const count = end - bodyStart;
            const justifyBreakRow = end < bars.length && count < maxRowBars;
            const rowWidth = justifyBreakRow ? Math.floor(available / count) : uniformWidth;
            packedBodyWidths = new Array<number>(count).fill(rowWidth);
            if (justifyBreakRow) {
              const rem = available - rowWidth * count;
              for (let i = 0; i < rem; i += 1) packedBodyWidths[i] = packedBodyWidths[i]! + 1;
            }
          }
        }
        customBarWidths = pickupWidth ? [pickupWidth, ...packedBodyWidths] : packedBodyWidths;
      }
    } else {
      const firstLegible = tabLegibleWidths![startOffset]!;
      if (fitToContainer && firstLegible > availableMeasuresWidth) {
        const oversizedSystems = packOversizedTabBar(
          initial,
          firstLegible,
          startOffset,
          safeContainer,
          clefBaseRatio,
          availableMeasuresWidth,
          safeZoom,
          allowBarWrapping,
        );
        systems.push(...oversizedSystems);
        previousMeter = meter;
        startOffset += 1;
        continue;
      }

      const baseMeasureWidth = minimum > measureWidth ? minimum : measureWidth;
      const maxRowBars =
        minimum > measureWidth
          ? Math.max(1, Math.floor(availableMeasuresWidth / minimum))
          : standard.barsPerSystem;
      const rawUniformWidth =
        minimum > measureWidth
          ? Math.max(minimum, Math.floor(availableMeasuresWidth / maxRowBars))
          : measureWidth;
      const uniformWidth = fitToContainer
        ? Math.min(availableMeasuresWidth, rawUniformWidth)
        : rawUniformWidth;
      const candidateEnd = Math.min(bars.length, startOffset + maxRowBars);
      const hasDenseBar = tabLegibleWidths!
        .slice(startOffset, candidateEnd)
        .some((w) => w > uniformWidth);
      if (hasDenseBar) {
        const packed = packAdaptiveTabRow(
          bars,
          tabLegibleWidths!,
          startOffset,
          maxRowBars,
          Math.max(baseMeasureWidth, uniformWidth),
          availableMeasuresWidth,
          safeZoom,
        );
        end = packed.end;
        customBarWidths = packed.barWidths;
      } else {
        end = candidateEnd;
        measureWidth = uniformWidth;
      }
    }
    const rowBars = bars.slice(startOffset, end);
    const barWidths =
      customBarWidths ?? rowBars.map((_, i) => (!i && pickupWidth ? pickupWidth : measureWidth));
    const effectiveRowZoom = systemZoom ?? safeZoom;
    const rowStaff = staff
      ? layoutStaff(rowBars, key, staff, clefWidth, effectiveRowZoom, meter, previousMeter)
      : undefined;
    const barLeadPads = rowStaff
      ? rowBars.map((bar, i) =>
          barStaffLeadPaddingPx(bar, rowStaff, startOffset + i > 0 ? bars[startOffset + i - 1] : null),
        )
      : undefined;
    const hasTabArticulations =
      rowStaff?.scoreView === 'both' ? rowBars.some(barHasTabArticulations) : undefined;
    systems.push({
      ...(rowStaff && { staff: rowStaff }),
      bars: rowBars,
      barWidths,
      ...(barLeadPads && { barLeadPads }),
      ...(systemZoom !== undefined && { systemZoom }),
      startOffset,
      hasArticulations: systemHasArticulations(rowBars, Boolean(rowStaff)),
      ...(hasTabArticulations !== undefined && { hasTabArticulations }),
      gridTemplateColumns: barWidths.map((w) => `${w}px`).join(' '),
    });
    previousMeter = meter;
    startOffset = end;
  }

  return systems;
}
