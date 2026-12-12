import type { TabBar, TabColumn } from './tabModel';

export const COMPACT_CLEF_WIDTH_PX = 36;
export const DEFAULT_SHEET_WIDTH_PX = 1040;

const COMPACT_BAR_PADDING_PX = 8;
const BASE_COLUMN_UNIT_PX = 13.5;
const EMPTY_COLUMN_WEIGHT = 0.48;
const TRAILING_EMPTY_COLUMN_WEIGHT = 0.24;
const TRAILING_EMPTY_FULL_BAR_WEIGHT = 0.14;
const SINGLE_DIGIT_COLUMN_WEIGHT = 1.0;
const DOUBLE_DIGIT_COLUMN_WEIGHT = 1.18;
const WIDE_GLYPH_COLUMN_WEIGHT = 1.48;
const ADJACENT_BEND_EXTRA_WEIGHT = 0.22;
const MIN_BAR_WIDTH_4_4_PX = 96;
const MIN_BAR_WIDTH_PX = 76;
const LAST_ROW_JUSTIFY_THRESHOLD = 0.68;
const MAX_JUSTIFY_STRETCH = 1.38;

export interface BarColumnGeometry {
  readonly weights: readonly number[];
  readonly centers: readonly number[];
  readonly widths: readonly number[];
  /** Cumulative normalized right edges in `(0, 1]` for proportional pointer hit-testing. */
  readonly normalizedEdges: readonly number[];
  readonly gridTemplateColumns: string;
}

export interface PackedTabSystem {
  readonly bars: readonly TabBar[];
  readonly barWidths: readonly number[];
  readonly startOffset: number;
  readonly hasArticulations: boolean;
  readonly gridTemplateColumns: string;
}

function getColumnWeight(col: TabColumn, nextCol?: TabColumn): number {
  if (col.notes.length === 0) {
    return (col.restDurationSteps ?? 0) > 0 ? 0.85 : EMPTY_COLUMN_WEIGHT;
  }

  let weight = SINGLE_DIGIT_COLUMN_WEIGHT;
  let hasBend = false;

  for (let i = 0; i < col.notes.length; i += 1) {
    const note = col.notes[i]!;
    if (note.technique === 'b') hasBend = true;
    const isWide =
      (note.tied && note.fret >= 10) || (note.harmonic === 'natural' && note.fret >= 10);
    if (isWide) {
      weight = Math.max(weight, WIDE_GLYPH_COLUMN_WEIGHT);
    } else if (note.fret >= 10 || note.tied || note.harmonic === 'natural') {
      weight = Math.max(weight, DOUBLE_DIGIT_COLUMN_WEIGHT);
    }
  }

  if (hasBend && nextCol && nextCol.notes.length > 0) {
    weight += ADJACENT_BEND_EXTRA_WEIGHT;
  }

  return weight;
}

/** Computes proportional width weights for every step column in a measure. */
export function computeBarColumnWeights(columns: readonly TabColumn[]): number[] {
  if (columns.length === 0) return [1];

  let lastEventIdx = -1;
  let usedDurSteps = 0;
  for (let i = 0; i < columns.length; i += 1) {
    const col = columns[i]!;
    const notes = col.notes;
    if (notes.length === 0) {
      if ((col.restDurationSteps ?? 0) > 0) {
        lastEventIdx = i;
        usedDurSteps += Math.max(1, col.restDurationSteps ?? 1);
      }
      continue;
    }
    lastEventIdx = i;
    let minDur = Infinity;
    for (let j = 0; j < notes.length; j += 1) {
      const d = Math.max(1, notes[j]!.durationSteps ?? 1);
      if (d < minDur) minDur = d;
    }
    usedDurSteps += Number.isFinite(minDur) ? minDur : 1;
  }

  const trailingEmptyWeight =
    usedDurSteps >= columns.length ? TRAILING_EMPTY_FULL_BAR_WEIGHT : TRAILING_EMPTY_COLUMN_WEIGHT;

  const weights = new Array<number>(columns.length);
  for (let i = 0; i < columns.length; i += 1) {
    if (lastEventIdx >= 0 && i > lastEventIdx) {
      weights[i] = trailingEmptyWeight;
    } else {
      weights[i] = getColumnWeight(columns[i]!, columns[i + 1]);
    }
  }
  return weights;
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
    gridTemplateColumns: weights.map((w) => `${Number(w.toFixed(2))}fr`).join(' '),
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
  const weights = computeBarColumnWeights(bar.columns);
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  const minWidth = Math.max(MIN_BAR_WIDTH_PX, Math.round((beats / 4) * MIN_BAR_WIDTH_4_4_PX));
  let baseWidth = Math.max(minWidth, Math.round(totalWeight * BASE_COLUMN_UNIT_PX + COMPACT_BAR_PADDING_PX));

  if (bar.section && bar.section.trim().length > 0) {
    const labelMin = Math.min(168, 44 + Math.round(bar.section.trim().length * 6.5));
    baseWidth = Math.max(baseWidth, labelMin);
  }

  return Math.round(baseWidth * safeZoom);
}

function systemHasArticulations(bars: readonly TabBar[]): boolean {
  for (let i = 0; i < bars.length; i += 1) {
    const cols = bars[i]!.columns;
    for (let j = 0; j < cols.length; j += 1) {
      const notes = cols[j]!.notes;
      for (let k = 0; k < notes.length; k += 1) {
        const note = notes[k]!;
        const tech = note.technique;
        if (
          tech === 'b' ||
          tech === 'v' ||
          tech === 'h' ||
          tech === 'p' ||
          note.harmonic === 'pinch'
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

function justifySystemBarWidths(
  naturalWidths: readonly number[],
  availableWidthPx: number,
  isLastRow: boolean,
): number[] {
  const used = naturalWidths.reduce((acc, w) => acc + w, 0);
  if (used <= 0 || availableWidthPx <= used) return [...naturalWidths];
  if (isLastRow && used < availableWidthPx * LAST_ROW_JUSTIFY_THRESHOLD) {
    return [...naturalWidths];
  }

  const scale = Math.min(MAX_JUSTIFY_STRETCH, availableWidthPx / used);
  const targetTotal = Math.min(availableWidthPx, Math.round(used * scale));
  const scaled = naturalWidths.map((w) => Math.floor(w * scale));
  let remainder = targetTotal - scaled.reduce((acc, w) => acc + w, 0);

  for (let i = 0; i < scaled.length && remainder > 0; i += 1) {
    scaled[i] = scaled[i]! + 1;
    remainder -= 1;
  }

  return scaled;
}

/**
 * Greedily packs compact measures into system rows fitting `containerWidthPx` and justifies
 * full rows cleanly across the available width so widening the window expands the tab naturally.
 */
export function packBarsIntoFixedSystems(
  bars: readonly TabBar[],
  containerWidthPx: number,
  zoom = 1,
  gutterWidthPx?: number,
): PackedTabSystem[] {
  if (bars.length === 0) return [];

  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const clefWidth = gutterWidthPx ?? Math.round(COMPACT_CLEF_WIDTH_PX * safeZoom);
  const safeContainer =
    Number.isFinite(containerWidthPx) && containerWidthPx > 0
      ? containerWidthPx
      : DEFAULT_SHEET_WIDTH_PX;
  const availableMeasuresWidth = Math.max(120, safeContainer - clefWidth);

  const rawRows: Array<{ bars: TabBar[]; naturalWidths: number[]; startOffset: number }> = [];
  let curBars: TabBar[] = [];
  let curWidths: number[] = [];
  let curStart = 0;
  let usedWidth = 0;

  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i]!;
    const barWidth = computeCompactMeasureWidthPx(bar, safeZoom);
    if (curBars.length > 0 && usedWidth + barWidth > availableMeasuresWidth) {
      rawRows.push({ bars: curBars, naturalWidths: curWidths, startOffset: curStart });
      curBars = [];
      curWidths = [];
      curStart = i;
      usedWidth = 0;
    }
    curBars.push(bar);
    curWidths.push(barWidth);
    usedWidth += barWidth;
  }

  if (curBars.length > 0) {
    rawRows.push({ bars: curBars, naturalWidths: curWidths, startOffset: curStart });
  }

  return rawRows.map((row, rowIdx) => {
    const isLastRow = rowIdx === rawRows.length - 1;
    const barWidths = justifySystemBarWidths(row.naturalWidths, availableMeasuresWidth, isLastRow);
    return {
      bars: row.bars,
      barWidths,
      startOffset: row.startOffset,
      hasArticulations: systemHasArticulations(row.bars),
      gridTemplateColumns: barWidths.map((w) => `${w}px`).join(' '),
    };
  });
}
