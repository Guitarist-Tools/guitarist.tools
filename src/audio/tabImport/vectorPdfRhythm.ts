/**
 * Measure header (TAB clef / time signature), in-staff rest, and spacing-grid rhythm
 * inference helpers for Tier 1 Vector PDF tab extraction.
 */
import {
  assignMonotonicSteps,
  type PositionedToken,
  type VectorLine,
} from './vectorPdfArticulations';

export interface Meter {
  readonly beats: number;
  readonly beatType: 4 | 8;
}

export interface MeasureHeaderResult {
  readonly left: number;
  readonly hasHeader: boolean;
  readonly meter: Meter;
  readonly headerTokens: ReadonlySet<PositionedToken>;
}

const CLEF_COLUMN_X_RATIO = 0.6;
const HEADER_EPSILON_RATIO = 0.25;

function clusterTokensByCenterX(tokens: readonly PositionedToken[], tolerance: number): PositionedToken[][] {
  const sorted = [...tokens].sort((a, b) => (a.x + a.w * 0.5) - (b.x + b.w * 0.5));
  const columns: PositionedToken[][] = [];
  for (const tok of sorted) {
    const cx = tok.x + tok.w * 0.5;
    const current = columns.at(-1);
    const anchor = current ? current[0]!.x + current[0]!.w * 0.5 : -Infinity;
    if (current && cx - anchor <= tolerance) {
      current.push(tok);
    } else {
      columns.push([tok]);
    }
  }
  return columns;
}

function findTabClefRight(
  head: readonly PositionedToken[],
  gap: number,
  headerTokens: Set<PositionedToken>,
): number | null {
  const combined = head.find((t) => /^TAB$/i.test(t.str));
  if (combined) {
    headerTokens.add(combined);
    return combined.x + combined.w;
  }

  const letters = head.filter((t) => /^[TAB]$/i.test(t.str));
  for (const column of clusterTokensByCenterX(letters, gap * CLEF_COLUMN_X_RATIO)) {
    const topToBottom = [...column].sort((a, b) => b.y - a.y);
    const tIdx = topToBottom.findIndex((t) => t.str.toUpperCase() === 'T');
    if (tIdx < 0) continue;
    const aIdx = topToBottom.findIndex((t, i) => i > tIdx && t.str.toUpperCase() === 'A' && t.y < topToBottom[tIdx]!.y);
    if (aIdx < 0) continue;
    const bIdx = topToBottom.findIndex((t, i) => i > aIdx && t.str.toUpperCase() === 'B' && t.y < topToBottom[aIdx]!.y);
    if (bIdx < 0) continue;

    const matched = [topToBottom[tIdx]!, topToBottom[aIdx]!, topToBottom[bIdx]!];
    for (const tok of matched) headerTokens.add(tok);
    return Math.max(...matched.map((t) => t.x + t.w));
  }
  return null;
}

function findTimeSignature(
  head: readonly PositionedToken[],
  gap: number,
  modalFretH: number | null,
): { readonly upper: PositionedToken; readonly lower: PositionedToken; readonly meter: Meter } | null {
  const minHeight = modalFretH === null ? gap * 1.2 : Math.max(gap * 1.2, modalFretH * 1.15);
  const digits = head.filter((t) => t.h > minHeight && /^\d{1,2}$/.test(t.str));
  for (const upper of digits) {
    const beats = Number(upper.str);
    if (beats < 2 || beats > 12) continue;
    const upperCenter = upper.x + upper.w * 0.5;
    const lower = digits.find(
      (t) =>
        /^[48]$/.test(t.str) &&
        upper.y - t.y > gap &&
        Math.abs(t.x + t.w * 0.5 - upperCenter) < gap * 0.4,
    );
    if (lower) {
      return { upper, lower, meter: { beats, beatType: Number(lower.str) as 4 | 8 } };
    }
  }
  return null;
}

/**
 * Excludes any leading `TAB` clef and stacked time signature from a measure's note region,
 * returning a tight clamped left boundary and the exact matched header tokens.
 */
export function measureHeader(
  tokens: readonly PositionedToken[],
  staffYs: readonly number[],
  gap: number,
  bx0: number,
  bx1: number,
  previous: Meter,
  modalFretH: number | null = null,
): MeasureHeaderResult {
  const yTop = staffYs[0]!;
  const yBot = staffYs.at(-1)!;
  const searchRight = Math.min(bx1, bx0 + 5 * gap);
  const head = tokens.filter(
    (t) =>
      t.x >= bx0 &&
      t.x < searchRight &&
      t.y >= yBot - gap * 0.45 &&
      t.y <= yTop + gap * 0.45,
  );

  const headerTokens = new Set<PositionedToken>();
  let headerRight = bx0;
  const clefRight = findTabClefRight(head, gap, headerTokens);
  if (clefRight !== null) {
    headerRight = Math.max(headerRight, clefRight);
  }

  let meter = previous;
  const timeSig = findTimeSignature(head, gap, modalFretH);
  if (timeSig) {
    headerTokens.add(timeSig.upper);
    headerTokens.add(timeSig.lower);
    headerRight = Math.max(
      headerRight,
      timeSig.upper.x + timeSig.upper.w,
      timeSig.lower.x + timeSig.lower.w,
    );
    meter = timeSig.meter;
  }

  const candidateLeft = headerRight > bx0 ? headerRight + gap * HEADER_EPSILON_RATIO : bx0;
  const left = candidateLeft < bx1 - gap ? candidateLeft : bx0;
  return { left, hasHeader: headerRight > bx0 && left > bx0, meter, headerTokens };
}

/**
 * Finds the sloping shaft and at least one small flag of an in-staff rest.
 * A gap in the notes alone is not evidence of a rest.
 */
export function flaggedRests(
  lines: readonly VectorLine[],
  top: number,
  bottom: number,
  gap: number,
): number[] {
  const centers: number[] = [];
  for (const l of lines) {
    const dx = Math.abs(l.x1 - l.x0);
    const dy = Math.abs(l.y1 - l.y0);
    if (
      Math.min(l.y0, l.y1) <= bottom ||
      Math.max(l.y0, l.y1) >= top ||
      dx < gap * 0.15 ||
      dy < gap * 1.3 ||
      dy > gap * 3.5 ||
      dy < 3 * dx ||
      (l.x1 - l.x0) * (l.y1 - l.y0) <= 0
    ) {
      continue;
    }
    const tipX = Math.max(l.x0, l.x1);
    const tipY = Math.max(l.y0, l.y1);
    const hasFlag = lines.some((mark) => {
      const width = Math.abs(mark.x0 - mark.x1);
      return (
        Math.abs(mark.y0 - tipY) < gap * 0.35 &&
        Math.abs(mark.y0 - mark.y1) < gap * 0.15 &&
        width > gap * 0.1 &&
        width < gap * 0.6 &&
        Math.max(mark.x0, mark.x1) < tipX &&
        Math.min(mark.x0, mark.x1) > tipX - gap
      );
    });
    if (hasFlag) centers.push((l.x0 + l.x1) / 2);
  }
  return centers;
}

/**
 * Fits evenly spaced event centers, allowing for inner margins at both barlines.
 * Prefers the coarsest subdivision that explains every printed event.
 */
export function fitGrid(
  xs: readonly number[],
  left: number,
  right: number,
  gap: number,
  meter: Meter,
  hasHeader = false,
): { readonly steps: number; readonly assigned: number[]; readonly irregular: boolean } {
  const span = Math.max(1, right - left);
  const eighths = (meter.beats * 8) / meter.beatType;
  const grids = [eighths, eighths * 2, eighths * 4, eighths * 8].filter(
    (n) => n >= Math.max(4, xs.length) && n <= 64,
  );
  const firstX = xs[0] ?? right;
  const leftInsets = hasHeader
    ? [0, gap * 0.375, gap * 0.75, gap].filter(
        (inset) => left + inset <= firstX && left + inset < right - gap,
      )
    : [0];

  for (const steps of grids) {
    for (const inset of leftInsets) {
      const gridLeft = left + inset;
      const gridSpan = Math.max(1, right - gridLeft);
      for (let pad = 0; pad <= Math.min(1.5 * gap, gridSpan / 5); pad += gap / 8) {
        const targets = xs.map((x) => ((x - gridLeft - pad) * steps) / (gridSpan - 2 * pad) - 0.5);
        const assigned = assignMonotonicSteps(targets, steps);
        if (targets.every((t, i) => Math.abs(t - assigned[i]!) <= 0.15)) {
          return { steps, assigned, irregular: xs.length < 3 };
        }
      }
    }
  }

  const steps = grids[0] ?? 64;
  const targets = xs.map((x) => ((x - left) * (steps - 1)) / span);
  return { steps, assigned: assignMonotonicSteps(targets, steps), irregular: true };
}
