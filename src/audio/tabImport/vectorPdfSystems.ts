/**
 * Vector PDF TAB staff system detection, dual-staff filtering, and modal fret height estimation.
 */
import type { GuitarStringCount } from '../../domain/tuning';
import {
  parseSingleFretToken,
  type PositionedToken,
  type VectorLine,
} from './vectorPdfArticulations';
import { detectBarlinesForSystem, mergeHorizontalStaffLines } from './vectorPdfPaths';

export interface DetectedVectorSystem {
  readonly staffYs: number[];
  readonly xMin: number;
  readonly xMax: number;
  readonly barXs: number[];
  readonly missingBoundary: boolean;
  readonly gap: number;
  readonly frets: number;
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

/** Selects the TAB systems matching `expectedCount`, rejecting pages with conflicting TAB string counts. */
export function selectPageTabSystems(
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

function findBestStaffGroupFromTop(
  mergedHoriz: ReadonlyArray<{ y: number; x0: number; x1: number }>,
  startIdx: number,
  usedLineIdx: ReadonlySet<number>,
): { idxs: number[]; gap: number; err: number } | null {
  const top = mergedHoriz[startIdx]!;
  const width = top.x1 - top.x0;
  const spansStaff = (line: typeof top) =>
    Math.min(line.x1, top.x1) - Math.max(line.x0, top.x0) >=
    Math.max(width, line.x1 - line.x0) * 0.45;
  let bestMatch: { idxs: number[]; gap: number; err: number } | null = null;

  for (let j = startIdx + 1; j < mergedHoriz.length; j++) {
    if (usedLineIdx.has(j)) continue;
    const g = top.y - mergedHoriz[j]!.y;
    if (g < 4.5) continue;
    if (g > 24) break;
    if (!spansStaff(mergedHoriz[j]!)) continue;

    const idxs = [startIdx, j];
    let errSum = 0;
    let runningGap = g;
    for (let k = 2; k < mergedHoriz.length - startIdx; k++) {
      const prevY = mergedHoriz[idxs[idxs.length - 1]!]!.y;
      const targetY = prevY - runningGap;
      const tol = Math.max(1.8, runningGap * 0.22);
      let bestK = -1;
      let bestErr = tol;
      for (let m = idxs[idxs.length - 1]! + 1; m < mergedHoriz.length; m++) {
        if (usedLineIdx.has(m)) continue;
        const d = Math.abs(mergedHoriz[m]!.y - targetY);
        if (d < bestErr && spansStaff(mergedHoriz[m]!)) {
          bestErr = d;
          bestK = m;
        }
        if (mergedHoriz[m]!.y < targetY - tol) break;
      }
      if (bestK < 0) break;
      idxs.push(bestK);
      errSum += bestErr;
      runningGap = (top.y - mergedHoriz[bestK]!.y) / k;
    }
    if (idxs.length < 4) continue;

    // Prefer the longest regular group, never every other string of an extended staff.
    if (
      !bestMatch ||
      idxs.length > bestMatch.idxs.length ||
      (idxs.length === bestMatch.idxs.length && errSum < bestMatch.err)
    ) {
      bestMatch = { idxs, gap: runningGap, err: errSum };
    }
  }
  return bestMatch;
}

/**
 * Matches full TAB staves before considering a string count. Consumes rejected five-line
 * notation staves as a unit so they cannot turn into four-line TAB.
 */
export function detectVectorSystems(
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
    const bestMatch = findBestStaffGroupFromTop(mergedHoriz, i, usedLineIdx);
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
      return (
        cx >= xMin - 4 &&
        cx <= xMax + 4 &&
        tok.h <= gap * 1.55 &&
        group.some((line) => Math.abs(cy - line.y) <= gap * 0.48)
      );
    });
    if (fretTokens.length > 0 && hits.length === 0) continue;
    if (group.length === 5) {
      // A time signature alone is not five-string TAB. Require numeric fret text on distinct X positions.
      const xs = hits
        .filter(
          (tok) =>
            /^\d{1,2}$/.test(tok.str) &&
            group.some((line) => Math.abs(tok.y + tok.h * 0.28 - line.y) <= gap * 0.30),
        )
        .map((tok) => tok.x);
      if (xs.length < 2 || Math.max(...xs) - Math.min(...xs) < gap) continue;
    }
    const boundaries = detectBarlinesForSystem(lines, yTop, yBot, xMin, xMax, gap);
    candidates.push({
      staffYs: group.map((g) => g.y),
      xMin,
      xMax,
      ...boundaries,
      gap,
      frets: hits.length,
    });
  }

  return filterDualStaffCandidates(candidates, expectedCount);
}

/** Finds the modal fret font height across detected systems to filter bar-number and triplet-numeral outliers. */
export function computeModalFretHeight(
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
    if (cnt > bestCount) {
      bestCount = cnt;
      bestH = h;
    }
  }
  return bestCount >= 6 ? bestH : null;
}
