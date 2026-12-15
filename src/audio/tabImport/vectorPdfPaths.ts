/**
 * PDF operator-stream path extraction and geometric line clustering for Tier 1 Vector PDF tabs.
 * Converts PDF graphics operators (paths, transforms, dashes, rectangles) into page-space segments,
 * merges horizontal staff lines, and detects vertical measure barlines.
 */
import type { VectorLine } from './vectorPdfArticulations';

export interface VectorOps {
  constructPath: number;
  moveTo: number;
  lineTo: number;
  rectangle: number;
  transform: number;
  save: number;
  restore: number;
  setFillRGBColor?: number;
  setDash?: number;
  fill?: number;
  eoFill?: number;
  stroke?: number;
  closeStroke?: number;
  fillStroke?: number;
  eoFillStroke?: number;
}

type Matrix6 = [number, number, number, number, number, number];
type TransformPoint = (x: number, y: number) => [number, number];

const IDENTITY_CTM: Matrix6 = [1, 0, 0, 1, 0, 0];
const MAX_DASH_SEGMENTS = 256;

function parseDashArgs(args: readonly unknown[]): number[] {
  if (!Array.isArray(args[0]) || args[1]) return [];
  if (args[0].length === 1) {
    const length = Number(args[0][0]);
    return Number.isFinite(length) && length > 0 ? [length, length] : [];
  }
  if (args[0].length === 2) {
    const on = Number(args[0][0]);
    const off = Number(args[0][1]);
    return Number.isFinite(on) && Number.isFinite(off) && on > 0 && off > 0 ? [on, off] : [];
  }
  return [];
}

function isWhiteRgbArgs(args: readonly unknown[]): boolean {
  if (String(args[0]).toLowerCase() === '#ffffff') return true;
  return (
    args.length >= 3 &&
    Number(args[0]) === 255 &&
    Number(args[1]) === 255 &&
    Number(args[2]) === 255
  );
}

function isWhiteFilledPath(fnArray: readonly number[], startIndex: number, ops: VectorOps): boolean {
  for (let i = startIndex + 1; i < fnArray.length; i++) {
    const next = fnArray[i]!;
    if (next === ops.rectangle || next === ops.moveTo || next === ops.lineTo) continue;
    if (
      (ops.stroke !== undefined && next === ops.stroke) ||
      (ops.closeStroke !== undefined && next === ops.closeStroke) ||
      (ops.fillStroke !== undefined && next === ops.fillStroke) ||
      (ops.eoFillStroke !== undefined && next === ops.eoFillStroke)
    ) {
      return false;
    }
    if (
      (ops.fill !== undefined && next === ops.fill) ||
      (ops.eoFill !== undefined && next === ops.eoFill)
    ) {
      return true;
    }
    return false;
  }
  return true;
}

function appendSegmentLines(
  lines: VectorLine[],
  tx: TransformPoint,
  dash: readonly number[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): void {
  const [on = 0, off = 0] = dash;
  const minX = Math.min(x0, x1);
  const maxX = Math.max(x0, x1);
  const length = maxX - minX;
  const period = on + off;
  const isDashed =
    Math.abs(y1 - y0) <= 1e-3 &&
    length > 0 &&
    on > 0 &&
    off > 0 &&
    length / period < MAX_DASH_SEGMENTS;

  if (!isDashed) {
    const [ax, ay] = tx(x0, y0);
    const [bx, by] = tx(x1, y1);
    lines.push({ x0: ax, y0: ay, x1: bx, y1: by });
    return;
  }

  // Expose printed dashes of a dashed P.M. extension to the same span detector used for individual dashes.
  const count = Math.ceil(length / period);
  for (let i = 0; i < count; i++) {
    const start = minX + i * period;
    const [ax, ay] = tx(start, y0);
    const [bx, by] = tx(Math.min(maxX, start + on), y1);
    lines.push({ x0: ax, y0: ay, x1: bx, y1: by });
  }
}

function appendPathOps(
  lines: VectorLine[],
  tx: TransformPoint,
  dash: readonly number[],
  ops: VectorOps,
  pathOps: readonly number[],
  coords: readonly number[],
): void {
  let ci = 0;
  let cx = 0;
  let cy = 0;
  for (const op of pathOps) {
    if (op === ops.moveTo) {
      cx = coords[ci++] ?? 0;
      cy = coords[ci++] ?? 0;
    } else if (op === ops.lineTo) {
      const nx = coords[ci++] ?? cx;
      const ny = coords[ci++] ?? cy;
      appendSegmentLines(lines, tx, dash, cx, cy, nx, ny);
      cx = nx;
      cy = ny;
    } else if (op === ops.rectangle) {
      const rx = coords[ci++] ?? 0;
      const ry = coords[ci++] ?? 0;
      const rw = coords[ci++] ?? 0;
      const rh = coords[ci++] ?? 0;
      if (Math.abs(rh) <= 2.2 && Math.abs(rw) >= 80) {
        const [ax, ay] = tx(rx, ry + rh / 2);
        const [bx, by] = tx(rx + rw, ry + rh / 2);
        lines.push({ x0: ax, y0: ay, x1: bx, y1: by });
      } else if (Math.abs(rw) <= 2.2 && Math.abs(rh) >= 24) {
        const [ax, ay] = tx(rx + rw / 2, ry);
        const [bx, by] = tx(rx + rw / 2, ry + rh);
        lines.push({ x0: ax, y0: ay, x1: bx, y1: by });
      }
    }
  }
}

function appendDrawBuf(
  lines: VectorLine[],
  tx: TransformPoint,
  dash: readonly number[],
  buf: ArrayLike<number>,
): void {
  let i = 0;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  while (i < buf.length) {
    const cmd = buf[i++]!;
    if (cmd === 0) {
      cx = buf[i++] ?? 0;
      cy = buf[i++] ?? 0;
      sx = cx;
      sy = cy;
    } else if (cmd === 1) {
      const nx = buf[i++] ?? cx;
      const ny = buf[i++] ?? cy;
      appendSegmentLines(lines, tx, dash, cx, cy, nx, ny);
      cx = nx;
      cy = ny;
    } else if (cmd === 2) {
      cx = buf[i + 4] ?? cx;
      cy = buf[i + 5] ?? cy;
      i += 6;
    } else if (cmd === 3) {
      cx = buf[i + 2] ?? cx;
      cy = buf[i + 3] ?? cy;
      i += 4;
    } else if (cmd === 4) {
      cx = sx;
      cy = sy;
    } else {
      break;
    }
  }
}

function multiplyCtm(ctm: Matrix6, args: readonly unknown[]): Matrix6 {
  const [a, b, c, d, e, f] = args.map(Number) as Matrix6;
  return [
    ctm[0] * a + ctm[2] * b,
    ctm[1] * a + ctm[3] * b,
    ctm[0] * c + ctm[2] * d,
    ctm[1] * c + ctm[3] * d,
    ctm[0] * e + ctm[2] * f + ctm[4],
    ctm[1] * e + ctm[3] * f + ctm[5],
  ];
}

/** Extracts page-space vector line segments from a `pdfjs-dist` operator list. */
export function extractVectorLinesFromOps(
  fnArray: readonly number[],
  argsArray: readonly unknown[][],
  ops: VectorOps,
): VectorLine[] {
  const lines: VectorLine[] = [];
  let ctm: Matrix6 = IDENTITY_CTM;
  let whiteFill = false;
  let dash: number[] = [];
  const stack: Array<{ ctm: Matrix6; whiteFill: boolean; dash: number[] }> = [];

  const tx: TransformPoint = (x, y) => [
    ctm[0] * x + ctm[2] * y + ctm[4],
    ctm[1] * x + ctm[3] * y + ctm[5],
  ];

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]!;
    const args = argsArray[i] ?? [];
    if (fn === ops.save) {
      stack.push({ ctm, whiteFill, dash });
    } else if (fn === ops.restore) {
      const previous = stack.pop();
      ctm = previous?.ctm ?? IDENTITY_CTM;
      whiteFill = previous?.whiteFill ?? false;
      dash = previous?.dash ?? [];
    } else if (fn === ops.setDash) {
      dash = parseDashArgs(args);
    } else if (fn === ops.setFillRGBColor) {
      whiteFill = isWhiteRgbArgs(args);
    } else if (fn === ops.transform && args.length >= 6) {
      ctm = multiplyCtm(ctm, args);
    } else if (fn === ops.constructPath && args.length >= 2) {
      const first = args[0];
      const second = args[1];
      // White masks behind a TAB clef, meter or fret are not printed barlines.
      if (whiteFill && typeof first === 'number' && (first === ops.fill || first === ops.eoFill)) continue;
      if (whiteFill && Array.isArray(first) && isWhiteFilledPath(fnArray, i, ops)) continue;
      if (Array.isArray(first) && Array.isArray(second)) {
        appendPathOps(lines, tx, dash, ops, first as number[], second as number[]);
      } else if (typeof first === 'number' && Array.isArray(second)) {
        const inner = second[0];
        if (inner && typeof inner === 'object' && 'length' in inner) {
          appendDrawBuf(lines, tx, dash, inner as ArrayLike<number>);
        } else {
          appendPathOps(lines, tx, dash, ops, [first], second as number[]);
        }
      }
    } else if (fn === ops.rectangle && args.length >= 4) {
      if (whiteFill && isWhiteFilledPath(fnArray, i, ops)) continue;
      appendPathOps(lines, tx, dash, ops, [ops.rectangle], args.slice(0, 4).map(Number));
    }
  }
  return lines;
}

/** Merges collinear horizontal fragments into candidate staff lines ordered top-to-bottom. */
export function mergeHorizontalStaffLines(
  lines: readonly VectorLine[],
): Array<{ y: number; x0: number; x1: number }> {
  const rawHoriz = lines
    .filter((l) => Math.abs(l.y1 - l.y0) <= 1.2 && Math.abs(l.x1 - l.x0) >= 4)
    .map((l) => ({
      y: 0.5 * (l.y0 + l.y1),
      x0: Math.min(l.x0, l.x1),
      x1: Math.max(l.x0, l.x1),
      len: Math.abs(l.x1 - l.x0),
    }))
    .sort((a, b) => b.y - a.y);

  const clusters: Array<{ ySum: number; count: number; y: number; x0: number; x1: number; ink: number }> = [];
  for (const seg of rawHoriz) {
    const prev = clusters[clusters.length - 1];
    if (prev && Math.abs(prev.y - seg.y) <= 1.1) {
      prev.ySum += seg.y;
      prev.count++;
      prev.y = prev.ySum / prev.count;
      prev.x0 = Math.min(prev.x0, seg.x0);
      prev.x1 = Math.max(prev.x1, seg.x1);
      prev.ink += seg.len;
    } else {
      clusters.push({ ySum: seg.y, count: 1, y: seg.y, x0: seg.x0, x1: seg.x1, ink: seg.len });
    }
  }

  return clusters
    .filter((c) => {
      const span = c.x1 - c.x0;
      return span >= 80 && c.ink >= span * 0.11;
    })
    .map((c) => ({ y: c.y, x0: c.x0, x1: c.x1 }));
}

/** Finds vertical barline X positions spanning a detected TAB staff system. */
export function detectBarlinesForSystem(
  lines: readonly VectorLine[],
  yTop: number,
  yBot: number,
  xMin: number,
  xMax: number,
  meanGap: number,
): { readonly barXs: number[]; readonly missingBoundary: boolean } {
  const staffH = yTop - yBot;
  const barXsRaw = lines
    .filter((l) => {
      if (Math.abs(l.x1 - l.x0) > 1.8) return false;
      const x = 0.5 * (l.x0 + l.x1);
      if (x < xMin - 4 || x > xMax + 4) return false;
      const ly0 = Math.min(l.y0, l.y1);
      const ly1 = Math.max(l.y0, l.y1);
      return ly1 >= yTop - 3 && ly0 <= yBot + 3 && ly1 - ly0 >= staffH * 0.82;
    })
    .map((l) => 0.5 * (l.x0 + l.x1))
    .sort((a, b) => a - b);

  const barXs: number[] = [];
  for (const bx of barXsRaw) {
    if (barXs.length === 0 || bx - barXs[barXs.length - 1]! > meanGap * 1.4) barXs.push(bx);
  }
  const missingStart = !barXs.length || barXs[0]! - xMin > meanGap * 2.5;
  const missingEnd = !barXs.length || xMax - barXs.at(-1)! > meanGap * 2.5;
  if (missingStart) barXs.unshift(xMin);
  if (missingEnd) barXs.push(xMax);
  else if (xMax - barXs.at(-1)! < meanGap * 0.6) barXs[barXs.length - 1] = xMax;
  return { barXs, missingBoundary: missingStart || missingEnd };
}
