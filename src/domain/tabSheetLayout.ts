import type { TabBar, TabColumn } from './tabModel';
import {
  barHasHeadroomArticulations,
  barHasScoreBadges,
  barHasTabArticulations,
} from './tabArticulationGeometry';
import {
  barStaffLeadPaddingPx,
  layoutStaff,
  staffClefWidth,
  staffKey,
  type TabStaffLayout,
  type TabStaffOptions,
} from './tabStaffLayout';
export type { TabStaffLayout } from './tabStaffLayout';

export const COMPACT_CLEF_WIDTH_PX = 46;
export const DEFAULT_SHEET_WIDTH_PX = 1040;
export const UNIFORM_MEASURE_MIN_WIDTH_PX = 165;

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
  readonly startOffset: number;
  readonly hasArticulations: boolean;
  readonly hasTabArticulations?: boolean;
  readonly gridTemplateColumns: string;
}

export interface TabTieNeighbors {
  readonly tieSourceBar?: TabBar;
  readonly tieSourceWidthPx?: number;
  readonly tieTargetBar?: TabBar;
  readonly tieTargetWidthPx?: number;
}

/** Spread these props across memo boundaries. Repacking a row must not
 * invalidate every measure when just one fret changes. */
export function tabTieNeighbors({ bars, barWidths }: PackedTabSystem, index: number): TabTieNeighbors {
  const source = bars[index - 1] && bars[index]?.columns[0]?.notes.some(n => n.tied);
  const target = bars[index + 1]?.columns[0]?.notes.some(n => n.tied);
  return {
    tieSourceBar: source ? bars[index - 1] : undefined,
    tieSourceWidthPx: source ? barWidths[index - 1] : undefined,
    tieTargetBar: target ? bars[index + 1] : undefined,
    tieTargetWidthPx: target ? barWidths[index + 1] : undefined,
  };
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
    if (lastEventIdx >= 0 && i > lastEventIdx && !columns[i]!.chordName) {
      weights[i] = trailingEmptyWeight;
    } else {
      const col = columns[i]!;
      const weight = getColumnWeight(col, columns[i + 1]);
      // The chord label is centered over the same column as its fret numbers.
      weights[i] = col.chordName
        ? Math.max(weight, (col.chordName.length * 9 + 10) / BASE_COLUMN_UNIT_PX)
        : weight;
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
    gridTemplateColumns: weights.map((w) => `minmax(0, ${Number(w.toFixed(2))}fr)`).join(' '),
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

/** Reserve enough space for adjacent altered and slash symbols, including at barlines. */
export function minimumChordMeasureWidth(bars: readonly TabBar[]): number {
  let widest = 0;
  for (const bar of bars) {
    if (!bar.columns.some(col => col.chordName)) continue;
    const weight = computeBarColumnWeights(bar.columns).reduce((a, b) => a + b, 0);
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

function notationWidth(bar: TabBar, zoom: number, leadPadPx = 0) {
  const weight = computeBarColumnWeights(bar.columns).reduce((sum, w) => sum + w, 0);
  return Math.ceil(Math.max(bar.anacrusis ? 62 : UNIFORM_MEASURE_MIN_WIDTH_PX, weight * 20 + 8) * zoom) + leadPadPx;
}

/** Uniform barlines across TAB rows. Notation also allows short pickups and meter changes. */
export function packBarsIntoFixedSystems(
  bars: readonly TabBar[],
  containerWidthPx: number,
  zoom = 1,
  gutterWidthPx?: number,
  view?: TabStaffOptions,
): PackedTabSystem[] {
  if (bars.length === 0) return [];

  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const staff = view && view.scoreView !== 'tab' ? view : undefined;
  const clefWidth = staff ? staffClefWidth(bars, safeZoom) : gutterWidthPx ?? Math.round(COMPACT_CLEF_WIDTH_PX * safeZoom);
  const safeContainer =
    Number.isFinite(containerWidthPx) && containerWidthPx > 0
      ? containerWidthPx
      : DEFAULT_SHEET_WIDTH_PX;
  const availableMeasuresWidth = Math.max(120, safeContainer - clefWidth);
  const standard = computeUniformSystemMeasureWidth(availableMeasuresWidth, safeZoom);
  const minimum = staff ? 0 : minimumChordMeasureWidth(bars);
  const systems: PackedTabSystem[] = [];
  let key = staffKey(bars[0]!);
  let previousMeter: TabBar | undefined;
  for (let startOffset = 0; startOffset < bars.length;) {
    const initial = bars[startOffset]!;
    const following = bars[startOffset + 1];
    const meter = initial.anacrusis ? following ?? initial : initial;
    let end = Math.min(bars.length, startOffset + standard.barsPerSystem);
    let measureWidth = standard.measureWidthPx;
    let pickupWidth = 0;
    if (staff) {
      key = staffKey(initial, key);
      const staffConfig = { key, capo: staff.capo, instrument: staff.instrument, zoom: safeZoom };
      // Keep a shortened pickup with its full measure. A dense passage can
      // reduce this row's capacity without widening every measure in the song.
      if (initial.anacrusis) {
        pickupWidth = Math.max(
          notationWidth(initial, safeZoom, barStaffLeadPaddingPx(initial, staffConfig)),
          staff.pickupMinWidthPx ?? 0,
        );
      }
      end = startOffset;
      let minWidth = 0;
      while (end < bars.length) {
        const bar = bars[end]!;
        const count = end - startOffset + 1 - (pickupWidth ? 1 : 0);
        if (end !== startOffset && (staffKey(bar, key) !== key ||
          (bar.beats ?? 4) !== (meter.beats ?? 4) || (bar.beatType ?? 4) !== (meter.beatType ?? 4))) break;
        const leadPad = barStaffLeadPaddingPx(bar, staffConfig);
        const nextWidth = count ? Math.max(minWidth, notationWidth(bar, safeZoom, leadPad)) : 0;
        if (end > startOffset && pickupWidth + nextWidth * count > availableMeasuresWidth) break;
        minWidth = nextWidth;
        end++;
      }
      const available = availableMeasuresWidth - pickupWidth;
      const capacity = end < bars.length
        ? Math.max(1, end - startOffset - (pickupWidth ? 1 : 0))
        : Math.max(1, Math.floor(available / Math.max(minWidth, 1)));
      measureWidth = Math.max(minWidth, Math.floor(available / capacity));
    } else if (minimum > measureWidth) {
      const capacity = Math.max(1, Math.floor(availableMeasuresWidth / minimum));
      end = Math.min(bars.length, startOffset + capacity);
      measureWidth = Math.max(minimum, Math.floor(availableMeasuresWidth / capacity));
    }
    const rowBars = bars.slice(startOffset, end);
    const barWidths = rowBars.map((_, i) => !i && pickupWidth ? pickupWidth : measureWidth);
    const rowStaff = staff
      ? layoutStaff(rowBars, key, staff, clefWidth, safeZoom, meter, previousMeter)
      : undefined;
    const barLeadPads = rowStaff
      ? rowBars.map(bar => barStaffLeadPaddingPx(bar, rowStaff))
      : undefined;
    const hasTabArticulations =
      rowStaff?.scoreView === 'both' ? rowBars.some(barHasTabArticulations) : undefined;
    systems.push({
      ...(rowStaff && { staff: rowStaff }),
      bars: rowBars,
      barWidths,
      ...(barLeadPads && { barLeadPads }),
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
