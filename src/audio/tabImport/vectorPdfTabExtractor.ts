/**
 * Tier 1: Native Vector PDF Tab Extractor for digital-born tablature PDFs
 * (Guitar Pro, MuseScore, Songsterr, TuxGuitar, and guitarist.tools PDF exports).
 * Reads exact positioned fret text, vector staff/barline paths, and articulations via `pdfjs-dist`.
 */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { StructuredBarInput, StructuredBarNoteInput } from '../../domain/tabModel';
import {
  getDefaultTuningForStringCount,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import { extractPdfHeaderMeta } from './pdfXObjectExtractor';
import {
  assignMonotonicSteps,
  attachBarArticulations,
  detectBarArticulations,
  expandTextItemToTokens,
  parseSingleFretToken,
  type PositionedToken,
  type RawVectorNote,
  type VectorLine,
} from './vectorPdfArticulations';

export interface VectorPdfTabResult {
  readonly title?: string;
  readonly artist?: string;
  readonly bpm?: number;
  readonly tuning: GuitarTuningConfig;
  readonly bars: StructuredBarInput[];
  readonly diagnostics: VectorPdfDiagnostics;
}

export interface VectorPdfDiagnostics {
  /** Even a regular grid is an inference from glyph positions, not a verified performance. */
  readonly timing: 'spacing';
  /** One-based measure numbers without a clear positional grid. */
  readonly irregularGridBars: number[];
  /** One-based pages missing staves or reliable measure boundaries. */
  readonly uncertainLayoutPages: number[];
}

interface VectorOps {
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
}

interface DetectedVectorSystem {
  readonly staffYs: number[];
  readonly xMin: number;
  readonly xMax: number;
  readonly barXs: number[];
  readonly missingBoundary: boolean;
  readonly gap: number;
  readonly frets: number;
}

function extractVectorLinesFromOps(
  fnArray: number[],
  argsArray: unknown[][],
  ops: VectorOps,
): VectorLine[] {
  const lines: VectorLine[] = [];
  let ctm: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
  let whiteFill = false;
  let dash: number[] = [];
  const stack: Array<{ ctm: typeof ctm; whiteFill: boolean; dash: number[] }> = [];

  const tx = (x: number, y: number): [number, number] => [
    ctm[0] * x + ctm[2] * y + ctm[4],
    ctm[1] * x + ctm[3] * y + ctm[5],
  ];

  // A PDF may encode a P.M. extension as one dashed stroke. Expose its
  // printed dashes to the same span detector used for individually drawn marks.
  const segment = (x0: number, y0: number, x1: number, y1: number) => {
    const [on = 0, off = 0] = dash;
    const length = x1 - x0;
    const dashed = y0 === y1 && length > 0 && on > 0 && off > 0 && length / (on + off) < 256;
    const count = dashed ? Math.ceil(length / (on + off)) : 1;
    for (let i = 0; i < count; i++) {
      const start = dashed ? x0 + i * (on + off) : x0;
      const [ax, ay] = tx(start, y0);
      const [bx, by] = tx(dashed ? Math.min(x1, start + on) : x1, y1);
      lines.push({ x0: ax, y0: ay, x1: bx, y1: by });
    }
  };

  const pushPathOps = (pathOps: number[], coords: number[]) => {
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
        segment(cx, cy, nx, ny);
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
  };

  const pushDrawBuf = (buf: ArrayLike<number>) => {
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
        segment(cx, cy, nx, ny);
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
  };

  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i]!;
    const args = argsArray[i] ?? [];
    if (fn === ops.save) {
      stack.push({ ctm, whiteFill, dash });
    } else if (fn === ops.restore) {
      const previous = stack.pop();
      ctm = previous?.ctm ?? [1, 0, 0, 1, 0, 0];
      whiteFill = previous?.whiteFill ?? false;
      dash = previous?.dash ?? [];
    } else if (fn === ops.setDash) {
      dash = Array.isArray(args[0]) && args[0].length === 2 && !args[1] ? args[0].map(Number) : [];
    } else if (fn === ops.setFillRGBColor) {
      whiteFill = String(args[0]).toLowerCase() === '#ffffff';
    } else if (fn === ops.transform && args.length >= 6) {
      const [a, b, c, d, e, f] = args.map(Number) as [number, number, number, number, number, number];
      ctm = [
        ctm[0] * a + ctm[2] * b,
        ctm[1] * a + ctm[3] * b,
        ctm[0] * c + ctm[2] * d,
        ctm[1] * c + ctm[3] * d,
        ctm[0] * e + ctm[2] * f + ctm[4],
        ctm[1] * e + ctm[3] * f + ctm[5],
      ];
    } else if (fn === ops.constructPath && args.length >= 2) {
      const first = args[0];
      const second = args[1];
      // White masks behind a TAB clef, meter or fret are not printed barlines.
      if (whiteFill && typeof first === 'number' && (first === ops.fill || first === ops.eoFill)) continue;
      if (Array.isArray(first) && Array.isArray(second)) {
        pushPathOps(first as number[], second as number[]);
      } else if (typeof first === 'number' && Array.isArray(second)) {
        const inner = second[0];
        if (inner && typeof inner === 'object' && 'length' in inner) {
          pushDrawBuf(inner as ArrayLike<number>);
        } else {
          pushPathOps([first], second as number[]);
        }
      }
    } else if (fn === ops.rectangle && args.length >= 4) {
      pushPathOps([ops.rectangle], args.slice(0, 4).map(Number));
    }
  }
  return lines;
}

function mergeHorizontalStaffLines(lines: readonly VectorLine[]): Array<{ y: number; x0: number; x1: number }> {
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

function detectBarlinesForSystem(
  lines: readonly VectorLine[],
  yTop: number,
  yBot: number,
  xMin: number,
  xMax: number,
  meanGap: number,
) {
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

function filterDualStaffCandidates(
  candidates: readonly DetectedVectorSystem[],
  expectedCount?: GuitarStringCount,
): DetectedVectorSystem[] {
  if (candidates.length < 2) return [...candidates];

  const anchor = candidates.reduce((best, current) => {
    if (current.frets !== best.frets) return current.frets > best.frets ? current : best;
    if (expectedCount) {
      const currentMatches = current.staffYs.length === expectedCount;
      const bestMatches = best.staffYs.length === expectedCount;
      if (currentMatches !== bestMatches) return currentMatches ? current : best;
    }
    return current.gap > best.gap ? current : best;
  }, candidates[0]!);

  const refGap = anchor.gap;
  const gapConsistent = candidates.filter((c) => c.gap >= refGap * 0.80 && c.gap <= refGap * 1.25);
  const pool = gapConsistent.length > 0 ? gapConsistent : [...candidates];

  if (anchor.staffYs.length !== 5) {
    const nonNotation = pool.filter(
      (c) => c.staffYs.length !== 5 || (c.frets >= anchor.frets * 0.5 && c.gap >= refGap * 0.95),
    );
    if (nonNotation.length > 0) return nonNotation;
  } else {
    const withoutStrayNotation = pool.filter(
      (c) => !(c.gap < refGap * 0.92 && c.frets <= 3 && c.frets < anchor.frets * 0.35),
    );
    if (withoutStrayNotation.length > 0) return withoutStrayNotation;
  }
  return pool;
}

function selectPageTabSystems(
  systems: readonly DetectedVectorSystem[],
  expectedCount: GuitarStringCount,
): DetectedVectorSystem[] | null {
  const matching = systems.filter((sys) => sys.staffYs.length === expectedCount);
  if (matching.length === 0) return null;
  const nonMatching = systems.filter((sys) => sys.staffYs.length !== expectedCount);
  const onlyStrayNotation = nonMatching.every(
    (sys) => sys.staffYs.length === 5 || (sys.staffYs.length === 4 && sys.frets <= 3),
  );
  return onlyStrayNotation ? matching : null;
}

/**
 * Match the full staff before considering a string count. Prevent notation staves
 * from turning into four-line TAB by consuming rejected five-line groups as a unit.
 */
function detectVectorSystems(
  lines: readonly VectorLine[],
  tokens: readonly PositionedToken[],
  expectedCount?: GuitarStringCount,
): DetectedVectorSystem[] {
  const mergedHoriz = mergeHorizontalStaffLines(lines);
  const fretTokens = tokens.filter((t) => parseSingleFretToken(t.str) !== null);
  const usedLineIdx = new Set<number>();
  const candidates: DetectedVectorSystem[] = [];

  for (let i = 0; i < mergedHoriz.length; i++) {
    if (usedLineIdx.has(i)) continue;
    const top = mergedHoriz[i]!;
    const width = top.x1 - top.x0;
    const spansStaff = (line: typeof top) =>
      Math.min(line.x1, top.x1) - Math.max(line.x0, top.x0) >=
      Math.max(width, line.x1 - line.x0) * 0.45;
    let bestMatch: { idxs: number[]; gap: number; err: number } | null = null;

    for (let j = i + 1; j < mergedHoriz.length; j++) {
      if (usedLineIdx.has(j)) continue;
      const g = top.y - mergedHoriz[j]!.y;
      if (g < 4.5) continue;
      if (g > 24) break;
      if (!spansStaff(mergedHoriz[j]!)) continue;

      const idxs = [i, j];
      let errSum = 0;
      let runningGap = g;
      for (let k = 2; k < mergedHoriz.length - i; k++) {
        const prevY = mergedHoriz[idxs[idxs.length - 1]!]!.y;
        const targetY = prevY - runningGap;
        const tol = Math.max(1.8, runningGap * 0.22);
        let bestK = -1;
        let bestErr = tol;
        for (let m = idxs[idxs.length - 1]! + 1; m < mergedHoriz.length; m++) {
          if (usedLineIdx.has(m)) continue;
          const d = Math.abs(mergedHoriz[m]!.y - targetY);
          if (d < bestErr && spansStaff(mergedHoriz[m]!)) { bestErr = d; bestK = m; }
          if (mergedHoriz[m]!.y < targetY - tol) break;
        }
        if (bestK < 0) break;
        idxs.push(bestK);
        errSum += bestErr;
        runningGap = (top.y - mergedHoriz[bestK]!.y) / k;
      }
      if (idxs.length < 4) continue;

      // Prefer the longest regular group, never every other string of an extended staff.
      if (!bestMatch || idxs.length > bestMatch.idxs.length ||
          (idxs.length === bestMatch.idxs.length && errSum < bestMatch.err)) {
        bestMatch = { idxs, gap: runningGap, err: errSum };
      }
    }

    if (!bestMatch) continue;
    for (const idx of bestMatch.idxs) usedLineIdx.add(idx);
    if (bestMatch.idxs.length > 8) continue;
    const { gap } = bestMatch;
    const group = bestMatch.idxs.map((idx) => mergedHoriz[idx]!);
    const yTop = group[0]!.y;
    const yBot = group.at(-1)!.y;
    const xMin = Math.min(...group.map((g) => g.x0));
    const xMax = Math.max(...group.map((g) => g.x1));
    const hits = fretTokens.filter((tok) => {
      const cx = tok.x + tok.w * 0.5;
      const cy = tok.y + tok.h * 0.28;
      return cx >= xMin - 4 && cx <= xMax + 4 && tok.h <= gap * 1.55 &&
        group.some((line) => Math.abs(cy - line.y) <= gap * 0.48);
    });
    if (fretTokens.length > 0 && hits.length === 0) continue;
    if (group.length === 5) {
      // A time signature alone is not five-string TAB. Require numeric fret
      // text centered on the lines at distinct horizontal positions.
      const xs = hits.filter((tok) => /^\d{1,2}$/.test(tok.str) &&
        group.some((line) => Math.abs(tok.y + tok.h * 0.28 - line.y) <= gap * 0.30))
        .map((tok) => tok.x);
      if (xs.length < 2 || Math.max(...xs) - Math.min(...xs) < gap) continue;
    }
    const boundaries = detectBarlinesForSystem(lines, yTop, yBot, xMin, xMax, gap);
    candidates.push({ staffYs: group.map((g) => g.y), xMin, xMax, ...boundaries, gap, frets: hits.length });
  }

  return filterDualStaffCandidates(candidates, expectedCount);
}

/** Finds the modal fret font height across detected systems to filter bar-number and triplet-numeral outliers. */
function computeModalFretHeight(
  systems: readonly DetectedVectorSystem[],
  tokens: readonly PositionedToken[],
): number | null {
  const buckets = new Map<number, number>();
  for (const sys of systems) {
    const yTop = sys.staffYs[0]!;
    const yBot = sys.staffYs.at(-1)!;
    for (const tok of tokens) {
      if (!parseSingleFretToken(tok.str)) continue;
      if (tok.h > sys.gap * 1.55) continue;
      const cx = tok.x + tok.w * 0.5;
      const cy = tok.y + tok.h * 0.28;
      if (cx < sys.xMin - 4 || cx > sys.xMax + 4 || cy < yBot - sys.gap * 0.45 || cy > yTop + sys.gap * 0.45) continue;
      const key = Math.round(tok.h * 4) / 4;
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
  }
  let bestH: number | null = null;
  let bestCount = 0;
  for (const [h, cnt] of buckets) {
    if (cnt > bestCount) { bestCount = cnt; bestH = h; }
  }
  return bestCount >= 6 ? bestH : null;
}

interface Meter {
  beats: number;
  beatType: 4 | 8;
}

/** Exclude the clef and any stacked time signature from the rhythmic span. */
function measureHeader(
  tokens: readonly PositionedToken[], sys: DetectedVectorSystem, x: number, previous: Meter,
) {
  const { gap, staffYs } = sys;
  const head = tokens.filter(t => t.x >= x && t.x < x + 5 * gap &&
    t.y >= staffYs.at(-1)! && t.y < staffYs[0]!);
  const clef = head.filter(t => /^(?:TAB|T|A|B)$/i.test(t.str));
  let left = x;
  if (clef.map(t => t.str).join('').toUpperCase() === 'TAB') {
    left = Math.max(...clef.map(t => t.x + t.w)) + gap;
  }
  const digits = head.filter(t => t.h > gap * 1.2 && /^\d{1,2}$/.test(t.str));
  for (const upper of digits) {
    const beats = Number(upper.str);
    if (beats < 2 || beats > 12) continue;
    const lower = digits.find(t => /^[48]$/.test(t.str) && upper.y - t.y > gap &&
      Math.abs(t.x + t.w / 2 - upper.x - upper.w / 2) < gap * 0.4);
    if (lower) {
      left = Math.max(upper.x + upper.w, lower.x + lower.w) + gap;
      return { left, meter: { beats, beatType: Number(lower.str) as 4 | 8 } };
    }
  }
  return { left, meter: previous };
}

/** Find the sloping shaft and at least one small flag of an in-staff rest.
 * A gap in the notes alone is not evidence of a rest. */
function flaggedRests(lines: readonly VectorLine[], top: number, bottom: number, gap: number) {
  const centers: number[] = [];
  for (const l of lines) {
    const dx = Math.abs(l.x1 - l.x0);
    const dy = Math.abs(l.y1 - l.y0);
    if (Math.min(l.y0, l.y1) <= bottom || Math.max(l.y0, l.y1) >= top ||
        dx < gap * 0.15 || dy < gap * 1.3 || dy > gap * 3.5 || dy < 3 * dx ||
        (l.x1 - l.x0) * (l.y1 - l.y0) <= 0) continue;
    const tipX = Math.max(l.x0, l.x1);
    const tipY = Math.max(l.y0, l.y1);
    const hasFlag = lines.some(mark => {
      const width = Math.abs(mark.x0 - mark.x1);
      return Math.abs(mark.y0 - tipY) < gap * 0.35 && Math.abs(mark.y0 - mark.y1) < gap * 0.15 &&
        width > gap * 0.1 && width < gap * 0.6 &&
        Math.max(mark.x0, mark.x1) < tipX && Math.min(mark.x0, mark.x1) > tipX - gap;
    });
    if (hasFlag) centers.push((l.x0 + l.x1) / 2);
  }
  return centers;
}

/** Fit evenly spaced event centers, allowing for the inner margin at both
 * barlines. Prefer the coarsest subdivision that explains every printed event.
 * Non-proportional engraving still gets a playable draft, flagged for review. */
function fitGrid(xs: readonly number[], left: number, right: number, gap: number, meter: Meter) {
  const span = Math.max(1, right - left);
  const eighths = meter.beats * 8 / meter.beatType;
  const grids = [eighths, eighths * 2, eighths * 4, eighths * 8]
    .filter(n => n >= Math.max(4, xs.length) && n <= 64);
  for (const steps of grids) {
    for (let pad = 0; pad <= Math.min(1.5 * gap, span / 5); pad += gap / 8) {
      const targets = xs.map(x => (x - left - pad) * steps / (span - 2 * pad) - 0.5);
      const assigned = assignMonotonicSteps(targets, steps);
      if (targets.every((t, i) => Math.abs(t - assigned[i]!) <= 0.15)) {
        return { steps, assigned, irregular: xs.length < 3 };
      }
    }
  }
  const steps = grids[0] ?? 64;
  const targets = xs.map(x => (x - left) * (steps - 1) / span);
  return { steps, assigned: assignMonotonicSteps(targets, steps), irregular: true };
}

function buildBarFromVectorWindow(
  tokens: readonly PositionedToken[],
  lines: readonly VectorLine[],
  sys: DetectedVectorSystem,
  bx0: number,
  bx1: number,
  barNumber: number,
  modalFretH: number | null,
  previousMeter: Meter,
) {
  const { gap } = sys;
  const yTop = sys.staffYs[0]!;
  const yBot = sys.staffYs.at(-1)!;
  const { left, meter } = measureHeader(tokens, sys, bx0, previousMeter);
  const localLines = lines.filter(l => l.x0 >= bx0 && l.x0 <= bx1 && l.x1 >= bx0 && l.x1 <= bx1 &&
    l.y0 >= yBot - gap * 4 && l.y0 <= yTop + gap * 4);
  // A score's symbol key can sit just above the first system. Its examples
  // (e.g. a row of ~ characters) do not mark the notes beneath the key.
  const annotations = tokens.filter(t => !/^(?:legend|tuning)\s*:/i.test(t.str));
  const art = detectBarArticulations(annotations, localLines, yTop, yBot, bx0, bx1, gap);
  const rawNotes: RawVectorNote[] = [];

  for (const tok of tokens) {
    const cx = tok.x + tok.w * 0.5;
    if (cx < left || cx >= bx1) continue;
    if (tok.y < yBot - gap * 0.45 || tok.y > yTop + gap * 0.45) continue;
    if (tok.h > gap * 1.55) continue;
    // On short bass staves a time signature can be nearly the size of a fret digit.
    if (cx - sys.xMin < gap * 4.5 && tok.h > gap * 1.2 &&
        tokens.some(t => t !== tok && Math.abs(t.x - tok.x) < 1 &&
          Math.abs(t.h - tok.h) < 0.5 && Math.abs(t.y - tok.y) <= gap * 2)) continue;
    if (modalFretH !== null && Math.abs(tok.h - modalFretH) > Math.max(0.8, modalFretH * 0.20)) continue;

    const hit = parseSingleFretToken(tok.str);
    if (!hit) continue;

    const cy = tok.y + tok.h * 0.28;
    let bestS = 0;
    let bestDist = Infinity;
    for (let s = 0; s < sys.staffYs.length; s++) {
      const d = Math.abs(cy - sys.staffYs[s]!);
      if (d < bestDist) { bestDist = d; bestS = s; }
    }
    if (bestDist <= gap * 0.48) {
      rawNotes.push({ s: bestS + 1, f: hit.fret, x: cx, y: sys.staffYs[bestS]!, tied: hit.tied });
    }
  }

  rawNotes.sort((a, b) => a.x - b.x);
  // H/P labels often sit over the middle of a slur. Its origin is the
  // preceding fret, even if the label is a fraction closer to the next one.
  const hpMarks = art.hpMarks.map(mark => {
    const origin = rawNotes.filter(n => n.x < mark.x).at(-1);
    const next = rawNotes.find(n => n.x > mark.x && n.s === origin?.s);
    if (origin && next && Math.abs(mark.x - (origin.x + next.x) / 2) < gap * 0.2) {
      return { ...mark, x: origin.x };
    }
    return mark;
  });
  attachBarArticulations(rawNotes, { ...art, hpMarks }, gap);

  const cols: RawVectorNote[][] = [];
  for (const nt of rawNotes) {
    const prev = cols[cols.length - 1];
    if (!prev || Math.abs(nt.x - prev[0]!.x) > gap * 0.48 || prev.some((p) => p.s === nt.s)) {
      cols.push([nt]);
    } else {
      prev.push(nt);
    }
  }

  const events = cols.map(notes => ({
    x: notes.reduce((sum, n) => sum + n.x, 0) / notes.length, notes,
  }));
  for (const x of flaggedRests(localLines, yTop, yBot, gap)) {
    if (x >= left && events.every(e => Math.abs(e.x - x) > gap * 0.5)) events.push({ x, notes: [] });
  }
  events.sort((a, b) => a.x - b.x);
  const { steps, assigned, irregular } = fitGrid(events.map(e => e.x), left, bx1, gap, meter);
  const accents = tokens.filter(t => t.str === '>' && t.y > yTop && t.y < yTop + 2 * gap);

  const notesOut: StructuredBarNoteInput[] = [];
  const rests: Array<{ t: number; d: number }> = [];
  for (let ci = 0; ci < events.length; ci++) {
    const { x, notes: col } = events[ci]!;
    const step = assigned[ci]!;
    const nextStep = assigned[ci + 1] ?? steps;
    const d = Math.max(1, Math.min(steps - step, nextStep - step));
    if (!col.length) rests.push({ t: step, d });
    const accent = accents.some(t => Math.abs(t.x + t.w / 2 - x) < gap * 0.45);

    const seen = new Set<number>();
    for (const nt of col) {
      if (seen.has(nt.s)) continue;
      seen.add(nt.s);
      notesOut.push({
        s: nt.s,
        f: nt.f,
        t: step,
        d,
        ...(accent ? { accent: true } : {}),
        ...(nt.technique && !nt.tied ? { k: nt.technique } : {}),
        ...(nt.tied ? { tie: true } : {}),
      });
    }
  }

  return {
    noteCount: rawNotes.length,
    irregular,
    meter,
    bar: {
      barNumber,
      steps,
      ...meter,
      notes: notesOut,
      ...(rests.length ? { rests } : {}),
      ...(art.section ? { section: art.section } : {}),
      ...(art.barBpm ? { bpm: art.barBpm } : {}),
    },
  };
}

async function readVectorPage(page: PDFPageProxy, ops: VectorOps, expectedCount?: GuitarStringCount) {
  const [textContent, opList] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
  const tokens: PositionedToken[] = [];
  for (const item of textContent.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const tr = item.transform as number[];
    tokens.push(...expandTextItemToTokens(
      item.str, tr[4] ?? 0, tr[5] ?? 0, item.width || 6, Math.abs(tr[3] ?? item.height ?? 8),
    ));
  }
  const lines = extractVectorLinesFromOps(opList.fnArray, opList.argsArray as unknown[][], ops);
  return { lines, tokens, systems: detectVectorSystems(lines, tokens, expectedCount) };
}

/** Preview the same systems used by the local importer. The caller owns page cleanup. */
export async function detectVectorStringCounts(
  page: PDFPageProxy,
  ops: VectorOps,
  expectedCount?: GuitarStringCount,
): Promise<GuitarStringCount[]> {
  const { systems } = await readVectorPage(page, ops, expectedCount);
  return systems.map((sys) => sys.staffYs.length as GuitarStringCount);
}

/**
 * Attempts Tier 1 native vector PDF extraction.
 * Returns `null` if the PDF lacks vector staves / fret text (e.g. raster Ultimate Guitar PDFs).
 */
export async function extractVectorPdfTabs(
  pdf: PDFDocumentProxy,
  ops: VectorOps,
  expectedCount?: GuitarStringCount,
): Promise<VectorPdfTabResult | null> {
  const meta = await extractPdfHeaderMeta(pdf);
  let count = expectedCount ?? meta.tuning?.stringCount;
  const allBars: StructuredBarInput[] = [];
  let barNo = 1;
  let totalFretTokens = 0;
  let meter: Meter = { beats: 4, beatType: 4 };
  const irregularGridBars: number[] = [];
  const uncertainPages = new Set<number>();

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const { tokens, lines, systems } = await readVectorPage(page, ops, count).finally(() => page.cleanup());
    if (systems.length === 0) {
      uncertainPages.add(p);
      continue;
    }

    if (!count) {
      const richest = systems.reduce((best, sys) => (sys.frets > best.frets ? sys : best), systems[0]!);
      count = richest.staffYs.length as GuitarStringCount;
    }
    const pageSystems = selectPageTabSystems(systems, count);
    if (!pageSystems) return null;

    const modalFretH = computeModalFretHeight(pageSystems, tokens);
    for (const sys of pageSystems) {
      if (sys.missingBoundary) uncertainPages.add(p);
      for (let b = 0; b < sys.barXs.length - 1; b++) {
        const bx0 = sys.barXs[b]!;
        const bx1 = sys.barXs[b + 1]!;
        if (bx1 - bx0 < sys.gap * 1.8) {
          uncertainPages.add(p);
          continue;
        }
        const built = buildBarFromVectorWindow(tokens, lines, sys, bx0, bx1, barNo++, modalFretH, meter);
        meter = built.meter;
        if (built.irregular) irregularGridBars.push(built.bar.barNumber);
        allBars.push(built.bar);
        totalFretTokens += built.noteCount;
      }
    }
  }

  if (!count || allBars.length === 0 || totalFretTokens < 2) return null;
  const tuning = meta.tuning?.stringCount === count ? meta.tuning : getDefaultTuningForStringCount(count);
  return {
    title: meta.title, artist: meta.artist, bpm: meta.bpm, tuning, bars: allBars,
    diagnostics: { timing: 'spacing', irregularGridBars, uncertainLayoutPages: [...uncertainPages] },
  };
}
