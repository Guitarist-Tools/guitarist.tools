/**
 * Pure geometry helpers for Tier 2 raster tablature OMR:
 * connected components, variable-count staff + short-coda barline detection,
 * non-destructive staff-line erasure, curved parenthesis discrimination,
 * multi-bar rest detection, and surgical P.M. baseline-signature tracing.
 */
import type { GuitarStringCount } from '../../domain/tuning';

export interface BBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  area: number;
}

export function findConnectedComponents(mask: Uint8Array, w: number, h: number): BBox[] {
  const visited = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const boxes: BBox[] = [];

  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const start = rowOff + x;
      if (!mask[start] || visited[start]) continue;

      let top = 0;
      stack[top++] = start;
      visited[start] = 1;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;

      while (top > 0) {
        const idx = stack[--top]!;
        const cy = Math.floor(idx / w);
        const cx = idx - cy * w;
        area++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx > 0 && mask[idx - 1] && !visited[idx - 1]) { visited[idx - 1] = 1; stack[top++] = idx - 1; }
        if (cx + 1 < w && mask[idx + 1] && !visited[idx + 1]) { visited[idx + 1] = 1; stack[top++] = idx + 1; }
        if (cy > 0 && mask[idx - w] && !visited[idx - w]) { visited[idx - w] = 1; stack[top++] = idx - w; }
        if (cy + 1 < h && mask[idx + w] && !visited[idx + w]) { visited[idx + w] = 1; stack[top++] = idx + w; }
      }
      boxes.push({ x0: minX, x1: maxX + 1, y0: minY, y1: maxY + 1, area });
    }
  }
  return boxes;
}

export interface DetectedRasterStaff {
  readonly staffYs: number[];
  readonly intervals: Array<[number, number]>;
}

interface HorizontalLine {
  y: number;
  lx: number;
  rx: number;
}

/**
 * Match a whole run before accepting it. A five-line notation staff must never
 * yield a four-string suffix, nor an eight-string staff a six-string prefix.
 */
export function groupRasterStaffLines(
  lines: readonly HorizontalLine[],
  minGap: number,
  maxGap: number,
  expectedCount?: GuitarStringCount,
) {
  const groups: Array<{ staffYs: number[]; gap: number; lx: number; rx: number }> = [];
  let i = 0;
  while (i + 3 < lines.length) {
    const first = lines[i]!;
    const gaps = [0, 1, 2].map((n) => lines[i + n + 1]!.y - lines[i + n]!.y);
    const gap = gaps.sort((a, b) => a - b)[1]!;
    const tol = Math.max(2.5, gap * 0.22);
    if (gap < minGap || gap > maxGap || gaps.some((d) => Math.abs(d - gap) > tol)) {
      i++;
      continue;
    }

    const alignTol = Math.max(14, (first.rx - first.lx) * 0.08);
    let end = i + 1;
    while (end < lines.length) {
      const line = lines[end]!;
      if (Math.abs(line.y - lines[end - 1]!.y - gap) > tol ||
          Math.abs(line.lx - first.lx) > alignTol || Math.abs(line.rx - first.rx) > alignTol) break;
      end++;
    }

    const count = end - i;
    if (count < 4) {
      i++;
      continue;
    }
    if (count <= 8 && (count !== 5 || expectedCount === 5)) {
      const group = lines.slice(i, end);
      groups.push({
        staffYs: group.map((l) => l.y),
        gap: (group[count - 1]!.y - first.y) / (count - 1),
        lx: Math.min(...group.map((l) => l.lx)),
        rx: Math.max(...group.map((l) => l.rx)),
      });
    }
    i = end;
  }

  // On dual-staff pages (e.g. 5-line bass notation above 5-line bass TAB), standard notation staves
  // have noticeably tighter line spacing than TAB staves; keep the wider TAB staves.
  if (groups.length >= 2) {
    const maxObservedGap = Math.max(...groups.map((g) => g.gap));
    const minTabGap = maxObservedGap * 0.80;
    const hasNarrowFiveLine = groups.some((g) => g.staffYs.length === 5 && g.gap < minTabGap);
    if (hasNarrowFiveLine) {
      const filtered = groups.filter((g) => g.staffYs.length !== 5 || g.gap >= minTabGap);
      if (filtered.length > 0) return filtered;
    }
  }
  return groups;
}

/**
 * Detects evenly-spaced horizontal TAB staves (supporting both single-system XObjects
 * and full-page multi-system scanned PDFs, as well as short final coda bars down to 6% width)
 * along with vertical measure barline intervals for each detected staff.
 */
export function detectAllStaffSystemsInGray(
  gray: Uint8Array,
  w: number,
  h: number,
  expectedCount?: GuitarStringCount,
): DetectedRasterStaff[] {
  const minDark = Math.max(45, Math.floor(w * 0.055));
  const minSpan = Math.max(55, Math.floor(w * 0.06));
  const candRows: Array<[number, number, number]> = [];

  for (let y = 0; y < h; y++) {
    const off = y * w;
    let firstX = -1;
    let lastX = -1;
    let cnt = 0;
    for (let x = 0; x < w; x++) {
      if (gray[off + x]! < 200) {
        if (firstX < 0) firstX = x;
        lastX = x;
        cnt++;
      }
    }
    if (cnt < minDark) continue;
    const span = lastX - firstX + 1;
    if (span >= minSpan && cnt / span >= 0.45) {
      candRows.push([y, firstX, lastX]);
    }
  }

  const groups: Array<Array<[number, number, number]>> = [];
  for (const item of candRows) {
    const prev = groups[groups.length - 1];
    if (!prev || item[0] > prev[prev.length - 1]![0] + 1) groups.push([item]);
    else prev.push(item);
  }

  const lines: HorizontalLine[] = [];
  for (const g of groups) {
    if (g.length <= 5) {
      const y = g.reduce((a, v) => a + v[0], 0) / g.length;
      const lx = Math.min(...g.map((v) => v[1]));
      const rx = Math.max(...g.map((v) => v[2]));
      lines.push({ y, lx, rx });
    }
  }

  const results: DetectedRasterStaff[] = [];
  for (const { staffYs, lx, rx } of groupRasterStaffLines(lines, 8, 65, expectedCount)) {
    const y0 = Math.max(0, Math.round(staffYs[0]!));
    const bottom = Math.min(h - 1, Math.round(staffYs.at(-1)!));
    const staffH = Math.max(1, bottom - y0 + 1);
    const barCols: number[] = [];
    for (let x = lx; x <= rx; x++) {
      let dark = 0;
      for (let y = y0; y <= bottom; y++) {
        if (gray[y * w + x]! < 185) dark++;
      }
      if (dark / staffH >= 0.85) barCols.push(x);
    }

    const barGroups: number[][] = [];
    for (const x of barCols) {
      const prev = barGroups[barGroups.length - 1];
      if (!prev || x > prev[prev.length - 1]! + 22) barGroups.push([x]);
      else prev.push(x);
    }
    const barXs = barGroups.map((g) => Math.round(g.reduce((a, v) => a + v, 0) / g.length));
    if (barXs.length === 0 || barXs[0]! - lx > 25) barXs.unshift(lx);
    if (rx - barXs[barXs.length - 1]! > 25) barXs.push(rx);

    const intervals: Array<[number, number]> = [];
    for (let b = 0; b < barXs.length - 1; b++) {
      if (barXs[b + 1]! - barXs[b]! >= 45) intervals.push([barXs[b]!, barXs[b + 1]!]);
    }
    if (intervals.length > 0) results.push({ staffYs, intervals });
  }
  return results;
}

/** Detects the first TAB staff and its barlines inside a single-system grayscale bitmap. */
export function detectStaffAndBarlines(
  gray: Uint8Array,
  w: number,
  h: number,
  expectedCount?: GuitarStringCount,
): { staffYs: number[]; intervals: Array<[number, number]> } {
  const all = detectAllStaffSystemsInGray(gray, w, h, expectedCount);
  return all[0] ?? { staffYs: [], intervals: [] };
}

/** Non-destructive staff-line removal preserving dark digit strokes (never slices '5' or '3'). */
export function eraseStaffLinesSafe(
  gray: Uint8Array,
  w: number,
  h: number,
  staffYs: number[],
): Float32Array {
  const cleaned = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) cleaned[i] = (255 - gray[i]!) / 255;

  const nearDigit = new Uint8Array(w);
  for (const sy of staffYs) {
    const yc = Math.round(sy);
    if (yc < 0 || yc >= h) continue;

    const samples: number[] = [];
    const stride = Math.max(1, Math.floor(w / 128));
    for (let x = 0; x < w; x += stride) samples.push(cleaned[yc * w + x]!);
    samples.sort((a, b) => a - b);
    const lineInk = samples[samples.length >> 1] ?? 0.5;
    const darkDigitThresh = lineInk < 0.72 ? Math.min(0.92, lineInk + 0.22) : 1.05;

    nearDigit.fill(0);
    const yTop0 = Math.max(0, yc - 7);
    const yTop1 = Math.max(0, yc - 2);
    const yBot0 = Math.min(h, yc + 3);
    const yBot1 = Math.min(h, yc + 8);
    for (let x = 0; x < w; x++) {
      let has = false;
      for (let y = yTop0; y < yTop1 && !has; y++) if (cleaned[y * w + x]! > 0.25) has = true;
      for (let y = yBot0; y < yBot1 && !has; y++) if (cleaned[y * w + x]! > 0.25) has = true;
      if (has) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          if (nx >= 0 && nx < w) nearDigit[nx] = 1;
        }
      }
    }

    for (let dy = -2; dy <= 2; dy++) {
      const ry = yc + dy;
      if (ry < 0 || ry >= h) continue;
      const off = ry * w;
      for (let x = 0; x < w; x++) {
        if (!nearDigit[x] && cleaned[off + x]! < darkDigitThresh) cleaned[off + x] = 0;
      }
    }
  }
  return cleaned;
}

/** Distinguishes a tall curved chord parenthesis wrapping 2-3 strings from a bold time-sig digit. */
export function isTallChordParen(mask: Uint8Array, w: number, h: number, gap: number): boolean {
  if (w <= 0 || h < gap * 1.1) return false;
  let on = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) on++;
  const aspect = w / h;
  const fill = on / Math.max(1, mask.length);
  return aspect <= 0.38 && fill <= 0.55;
}

/** Distinguishes a curved single-string parenthesis `(` or `)` from a straight `'1'` or slanted `'7'`. */
export function isSingleStringParen(mask: Uint8Array, w: number, h: number, gap: number): boolean {
  if (w > gap * 0.34 || h < gap * 0.55 || h < 9 || w < 3) return false;
  const rowCx = (r0: number, r1: number): number => {
    let sx = 0;
    let cnt = 0;
    for (let y = r0; y < r1; y++) {
      const off = y * w;
      for (let x = 0; x < w; x++) {
        if (mask[off + x]) { sx += x; cnt++; }
      }
    }
    return cnt > 0 ? sx / cnt : w / 2;
  };
  const topCx = rowCx(0, Math.max(1, Math.floor(h / 4)));
  const midCx = rowCx(Math.floor(h / 3), Math.max(Math.floor(h / 3) + 1, Math.floor((2 * h) / 3)));
  const botCx = rowCx(Math.max(0, h - Math.max(1, Math.floor(h / 4))), h);
  const bowLeft = topCx - midCx > 0.7 && botCx - midCx > 0.7;
  const bowRight = midCx - topCx > 0.7 && midCx - botCx > 0.7;
  return bowLeft || bowRight;
}

/** Detects a thick horizontal multi-bar rest symbol centered on the staff. */
export function isMultiBarRest(
  gray: Uint8Array,
  w: number,
  h: number,
  staffYs: number[],
  x0: number,
  x1: number,
  gap: number,
): boolean {
  const center = (staffYs[0]! + staffYs.at(-1)!) / 2;
  const midY0 = Math.max(0, Math.round(center - gap / 2 + 3));
  const midY1 = Math.min(h, Math.round(center + gap / 2 - 3));
  const barW = x1 - x0;
  if (midY1 - midY0 < 6 || barW < gap * 2.4) return false;

  // Count consecutive rows in the center gap that have a solid horizontal run >= gap * 2.0
  let thickRows = 0;
  const minRun = Math.max(48, Math.round(gap * 2.0));
  for (let y = midY0; y < midY1; y++) {
    const off = y * w;
    let run = 0;
    let maxRun = 0;
    for (let x = x0; x < x1; x++) {
      if (gray[off + x]! < 80) {
        run++;
        if (run > maxRun) maxRun = run;
      } else {
        run = 0;
      }
    }
    if (maxRun >= minRun) thickRows++;
  }
  return thickRows >= Math.max(6, Math.round(gap * 0.25));
}

/**
 * Surgical P.M. detector below the rhythm beam (+2.95g .. +5.2g):
 * locates verified `P.M.` anchor markers (capital + baseline dot + wide M + baseline dot)
 * and traces their horizontal dashes (`- - -|`) across the same baseline, completely rejecting
 * lyrics, `let ring`, triplet `- 3 -` brackets, and eighth-note flags.
 */
export function detectPmSpansInBar(
  gray: Uint8Array,
  w: number,
  h: number,
  staffYs: number[],
  x0: number,
  x1: number,
  gap: number,
): Uint8Array {
  const barW = Math.max(1, x1 - x0);
  const pmMask = new Uint8Array(barW);
  const y0 = Math.min(h - 1, Math.round(staffYs.at(-1)! + gap * 2.95));
  const y1 = Math.min(h, Math.round(staffYs.at(-1)! + gap * 5.2));
  const bandH = y1 - y0;
  if (bandH < 12) return pmMask;

  const mask = new Uint8Array(barW * bandH);
  for (let y = 0; y < bandH; y++) {
    const srcOff = (y0 + y) * w + x0;
    const dstOff = y * barW;
    for (let x = 0; x < barW; x++) {
      if (gray[srcOff + x]! < 165) mask[dstOff + x] = 1;
    }
  }

  const comps = findConnectedComponents(mask, barW, bandH).sort((a, b) => a.x0 - b.x0);
  const isCap = (c: BBox) => {
    const cw = c.x1 - c.x0;
    const ch = c.y1 - c.y0;
    return ch >= gap * 0.42 && ch <= gap * 0.95 && cw >= gap * 0.28 && cw <= gap * 1.15;
  };
  const isDot = (c: BBox, refY1: number) => {
    const cw = c.x1 - c.x0;
    const ch = c.y1 - c.y0;
    return cw >= 2 && cw <= gap * 0.24 && ch >= 2 && ch <= gap * 0.24 && Math.abs(c.y1 - refY1) <= 4;
  };

  // Find verified `P . M .` anchor tuples on the same baseline
  const anchors: Array<{ ax0: number; ax1: number; baseY1: number; topY0: number }> = [];
  for (let i = 0; i < comps.length; i++) {
    const p = comps[i]!;
    if (!isCap(p)) continue;
    const dot1 = comps.find(
      (c) => c.x0 >= p.x1 - 2 && c.x0 <= p.x1 + gap * 0.35 && isDot(c, p.y1),
    );
    if (!dot1) continue;
    const m = comps.find(
      (c) =>
        c.x0 >= dot1.x1 - 2 &&
        c.x0 <= dot1.x1 + gap * 0.45 &&
        isCap(c) &&
        c.x1 - c.x0 >= gap * 0.45 &&
        Math.abs(c.y1 - p.y1) <= 4,
    );
    if (!m) continue;
    const dot2 = comps.find(
      (c) => c.x0 >= m.x1 - 2 && c.x0 <= m.x1 + gap * 0.35 && isDot(c, m.y1),
    );
    if (!dot2) continue;
    anchors.push({
      ax0: p.x0,
      ax1: dot2.x1,
      baseY1: Math.max(p.y1, m.y1),
      topY0: Math.min(p.y0, m.y0),
    });
  }

  for (let ai = 0; ai < anchors.length; ai++) {
    const anc = anchors[ai]!;
    const nextAncX = anchors[ai + 1]?.ax0 ?? barW;
    let spanEnd = anc.ax1;

    // Trace horizontal dashes `- - -` and closing vertical end-tick `|` along the same row
    for (const c of comps) {
      if (c.x0 <= anc.ax1) continue;
      if (c.x0 >= nextAncX - 4) break;
      if (c.y1 < anc.topY0 - 2 || c.y0 > anc.baseY1 + 3) continue;
      const cw = c.x1 - c.x0;
      const ch = c.y1 - c.y0;
      const isDash = ch <= 5 && cw >= 4 && cw <= gap * 0.9;
      const isEndTick = ch >= gap * 0.35 && ch <= gap * 0.95 && cw <= gap * 0.65;
      if ((isDash || isEndTick) && c.x0 - spanEnd <= gap * 1.45) {
        spanEnd = Math.max(spanEnd, c.x1);
        if (isEndTick) break;
      }
    }

    const pad = Math.round(gap * 0.45);
    const lo = Math.max(0, anc.ax0 - pad);
    const hi = Math.min(barW - 1, spanEnd + pad);
    for (let x = lo; x <= hi; x++) pmMask[x] = 1;
  }

  return pmMask;
}
