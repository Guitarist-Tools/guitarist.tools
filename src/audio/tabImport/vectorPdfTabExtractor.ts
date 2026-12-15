/**
 * Tier 1: Native Vector PDF Tab Extractor for digital-born tablature PDFs
 * (Guitar Pro, MuseScore, Songsterr, TuxGuitar, and guitarist.tools PDF exports).
 * Reads exact positioned fret text, vector staff/barline paths, and articulations directly via `pdfjs-dist` (<50 ms).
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
}

interface VectorOps {
  constructPath: number;
  moveTo: number;
  lineTo: number;
  rectangle: number;
  transform: number;
  save: number;
  restore: number;
}

interface DetectedVectorSystem {
  readonly staffYs: number[];
  readonly xMin: number;
  readonly xMax: number;
  readonly barXs: number[];
  readonly gap: number;
  readonly frets: number;
}

function extractVectorLinesFromOps(
  fnArray: number[],
  argsArray: unknown[][],
  ops: VectorOps,
): VectorLine[] {
  const lines: VectorLine[] = [];
  const stack: Array<[number, number, number, number, number, number]> = [];
  let ctm: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];

  const tx = (x: number, y: number): [number, number] => [
    ctm[0] * x + ctm[2] * y + ctm[4],
    ctm[1] * x + ctm[3] * y + ctm[5],
  ];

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
        const [ax, ay] = tx(cx, cy);
        const [bx, by] = tx(nx, ny);
        lines.push({ x0: ax, y0: ay, x1: bx, y1: by });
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
        const [ax, ay] = tx(cx, cy);
        const [bx, by] = tx(nx, ny);
        lines.push({ x0: ax, y0: ay, x1: bx, y1: by });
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
      stack.push([...ctm]);
    } else if (fn === ops.restore) {
      ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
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
): number[] {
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
  if (barXs.length === 0 || barXs[0]! - xMin > meanGap * 2.5) barXs.unshift(xMin);
  if (xMax - barXs[barXs.length - 1]! > meanGap * 2.5) barXs.push(xMax);
  return barXs;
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
    const barXs = detectBarlinesForSystem(lines, yTop, yBot, xMin, xMax, gap);
    candidates.push({ staffYs: group.map((g) => g.y), xMin, xMax, barXs, gap, frets: hits.length });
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

function buildBarFromVectorWindow(
  tokens: readonly PositionedToken[],
  lines: readonly VectorLine[],
  sys: DetectedVectorSystem,
  bx0: number,
  bx1: number,
  barNumber: number,
  modalFretH: number | null,
): { bar: StructuredBarInput; noteCount: number } {
  const { gap } = sys;
  const yTop = sys.staffYs[0]!;
  const yBot = sys.staffYs.at(-1)!;
  const art = detectBarArticulations(tokens, lines, yTop, yBot, bx0, bx1, gap);
  const rawNotes: RawVectorNote[] = [];

  for (const tok of tokens) {
    const cx = tok.x + tok.w * 0.5;
    if (cx < bx0 - 2 || cx > bx1 + 2) continue;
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

  attachBarArticulations(rawNotes, art, gap);
  rawNotes.sort((a, b) => a.x - b.x);

  const cols: RawVectorNote[][] = [];
  for (const nt of rawNotes) {
    const prev = cols[cols.length - 1];
    if (!prev || Math.abs(nt.x - prev[0]!.x) > gap * 0.48 || prev.some((p) => p.s === nt.s)) {
      cols.push([nt]);
    } else {
      prev.push(nt);
    }
  }

  const steps = cols.length > 32 ? Math.min(64, cols.length) : cols.length > 16 ? 32 : cols.length > 8 ? 16 : 8;
  const span = Math.max(1, bx1 - bx0);
  const rawTargets = cols.map((col) => {
    const cx = col.reduce((a, v) => a + v.x, 0) / col.length;
    return Math.max(0, Math.min(0.999, (cx - bx0) / span)) * (steps - 1);
  });
  const assignedSteps = assignMonotonicSteps(rawTargets, steps);

  const notesOut: StructuredBarNoteInput[] = [];
  for (let ci = 0; ci < cols.length; ci++) {
    const col = cols[ci]!;
    const step = assignedSteps[ci]!;
    const nextStep = ci + 1 < assignedSteps.length ? assignedSteps[ci + 1]! : steps;
    const d = Math.max(1, Math.min(steps - step, nextStep - step));

    const seen = new Set<number>();
    for (const nt of col) {
      if (seen.has(nt.s)) continue;
      seen.add(nt.s);
      notesOut.push({
        s: nt.s,
        f: nt.f,
        t: step,
        d,
        ...(nt.technique && !nt.tied ? { k: nt.technique } : {}),
        ...(nt.tied ? { tie: true } : {}),
      });
    }
  }

  return {
    noteCount: rawNotes.length,
    bar: {
      barNumber,
      steps,
      notes: notesOut,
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

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const { tokens, lines, systems } = await readVectorPage(page, ops, count).finally(() => page.cleanup());
    if (systems.length === 0) continue;

    if (!count) {
      const richest = systems.reduce((best, sys) => (sys.frets > best.frets ? sys : best), systems[0]!);
      count = richest.staffYs.length as GuitarStringCount;
    }
    const pageSystems = selectPageTabSystems(systems, count);
    if (!pageSystems) return null;

    const modalFretH = computeModalFretHeight(pageSystems, tokens);
    for (const sys of pageSystems) {
      for (let b = 0; b < sys.barXs.length - 1; b++) {
        const bx0 = sys.barXs[b]!;
        const bx1 = sys.barXs[b + 1]!;
        if (bx1 - bx0 < sys.gap * 1.8) continue;
        const built = buildBarFromVectorWindow(tokens, lines, sys, bx0, bx1, barNo++, modalFretH);
        allBars.push(built.bar);
        totalFretTokens += built.noteCount;
      }
    }
  }

  if (!count || allBars.length === 0 || totalFretTokens < 2) return null;
  const tuning = meta.tuning?.stringCount === count ? meta.tuning : getDefaultTuningForStringCount(count);
  return { title: meta.title, artist: meta.artist, bpm: meta.bpm, tuning, bars: allBars };
}
