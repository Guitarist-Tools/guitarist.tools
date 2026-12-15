/**
 * Deterministic Staff/Barline/Rhythm-Stem/P.M. Geometry + Zero-Shot CNN OMR engine (Tier 2).
 * Operates on grayscale system bitmaps extracted losslessly from PDF XObjects (or rasterized pages).
 */
import type { StructuredBarInput, StructuredBarNoteInput } from '../../domain/tabModel';
import type { GuitarStringCount } from '../../domain/tuning';
import {
  detectAllStaffSystemsInGray,
  detectPmSpansInBar,
  detectStaffAndBarlines,
  eraseStaffLinesSafe,
  findConnectedComponents,
  isMultiBarRest,
  isSingleStringParen,
  isTallChordParen,
  type BBox,
} from './rasterTabGeometry';
import {
  classifyGlyphTensor,
  cropPatchToGlyphTensor,
  type TabGlyphClass,
} from './tinyGlyphCnn';

export { detectStaffAndBarlines };

export interface SystemOmrResult {
  readonly bars: StructuredBarInput[];
  readonly stringCount?: GuitarStringCount;
  /** Accepted classifier predictions only. Geometry also finds unscored parentheses. */
  readonly glyphCount: number;
  readonly confidenceSum: number;
  readonly lowConfidenceCount: number;
  readonly tempoBpm?: number;
}

interface TallParen {
  cx: number;
  y0: number;
  y1: number;
}

interface ClassifiedGlyph {
  x0: number;
  x1: number;
  ch: TabGlyphClass;
}

function extractSubMask(mask: Uint8Array, w: number, b: BBox): Uint8Array {
  const gw = b.x1 - b.x0;
  const gh = b.y1 - b.y0;
  const sub = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) {
    const srcOff = (b.y0 + y) * w + b.x0;
    const dstOff = y * gw;
    for (let x = 0; x < gw; x++) sub[dstOff + x] = mask[srcOff + x]!;
  }
  return sub;
}

/** Reads `♩ = XXX` printed tempo directly from the top-left header above System 0 using Tiny CNN. */
export function extractSystemTempoBpm(
  gray: Uint8Array,
  w: number,
  h: number,
  staffYs: number[],
  gap: number,
): number | undefined {
  const tH = Math.min(h, Math.round(staffYs[0]! - gap * 0.35));
  const tW = Math.min(w, 340);
  if (tH < 20 || tW < 100) return undefined;

  const mask = new Uint8Array(tW * tH);
  for (let y = 0; y < tH; y++) {
    const srcOff = y * w;
    const dstOff = y * tW;
    for (let x = 0; x < tW; x++) if (gray[srcOff + x]! < 160) mask[dstOff + x] = 1;
  }
  const comps = findConnectedComponents(mask, tW, tH)
    .filter((b) => b.area >= 12)
    .sort((a, b) => a.x0 - b.x0);

  // Locate `=` sign: two stacked thin horizontal bars of matching width & x-alignment
  let eqBox: { x1: number; yMid: number } | null = null;
  for (let i = 0; i < comps.length; i++) {
    const a = comps[i]!;
    const aw = a.x1 - a.x0;
    const ah = a.y1 - a.y0;
    if (aw < 10 || aw > 28 || ah < 2 || ah > 7) continue;
    for (let j = i + 1; j < comps.length; j++) {
      const b = comps[j]!;
      const bw = b.x1 - b.x0;
      const bh = b.y1 - b.y0;
      if (bw < 10 || bw > 28 || bh < 2 || bh > 7) continue;
      const dy = Math.abs((b.y0 + b.y1) / 2 - (a.y0 + a.y1) / 2);
      if (Math.abs(a.x0 - b.x0) <= 3 && Math.abs(aw - bw) <= 4 && dy >= 4 && dy <= 14) {
        eqBox = { x1: Math.max(a.x1, b.x1), yMid: (a.y0 + a.y1 + b.y0 + b.y1) / 4 };
        break;
      }
    }
    if (eqBox) break;
  }
  if (!eqBox) return undefined;

  // Classify the 2–3 bold digits immediately to the right of `=` on the same baseline
  const digitComps = comps.filter((c) => {
    const cw = c.x1 - c.x0;
    const ch = c.y1 - c.y0;
    const cy = (c.y0 + c.y1) / 2;
    return (
      c.x0 > eqBox!.x1 + 2 &&
      c.x0 < eqBox!.x1 + gap * 3.8 &&
      cw >= 7 &&
      cw <= 26 &&
      ch >= 16 &&
      ch <= 34 &&
      Math.abs(cy - eqBox!.yMid) <= 12
    );
  });
  if (digitComps.length < 2 || digitComps.length > 3) return undefined;

  let digits = '';
  for (const b of digitComps) {
    const gw = b.x1 - b.x0;
    const gh = b.y1 - b.y0;
    const patch = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) patch[y * gw + x] = (255 - gray[(b.y0 + y) * w + (b.x0 + x)]!) / 255;
    }
    const pred = classifyGlyphTensor(cropPatchToGlyphTensor(patch, gw, gh));
    if (pred.label < '0' || pred.label > '9' || pred.confidence < 0.6) return undefined;
    digits += pred.label;
  }
  const bpm = Number(digits);
  return bpm >= 40 && bpm <= 260 ? bpm : undefined;
}

/**
 * Advances past TAB clef and bold time-signature digits (e.g. `4/4`, `6/8`) without ever
 * slicing glyphs or swallowing real fret notes (even a 6-string barre chord at the barline!).
 *
 * Key geometric invariant: real fret digits sit centered ON string lines (`staffYs[k]`) and leave
 * inter-string midpoints (`(staffYs[k]+staffYs[k+1])/2`) blank, whereas `T A B` and time signatures
 * bridge straight across the inter-string midpoints (`k=1` and `k=3`) with bold ink (`w >= 0.42g`).
 */
function detectClefAndTallParens(
  cleaned: Float32Array,
  w: number,
  h: number,
  staffYs: number[],
  rawX0: number,
  x1: number,
  gap: number,
): { x0: number; barClean: Float32Array; barW: number; barH: number; yTop: number; tallParens: TallParen[] } {
  const yTop = Math.max(0, Math.round(staffYs[0]! - gap * 0.45));
  const yBot = Math.min(h, Math.round(staffYs.at(-1)! + gap * 0.45));
  const barH = Math.max(1, yBot - yTop);

  // 1D vertical projection of non-staff ink in the left clef zone (`rawX0 .. rawX0 + 4.4g`)
  const scanW = Math.max(1, Math.min(x1 - rawX0, Math.round(gap * 4.4)));
  const midYs = staffYs.slice(1).map((y, k) => Math.round(0.5 * (staffYs[k]! + y)));
  const colHas = new Uint8Array(scanW);
  const colMinY = new Int32Array(scanW).fill(h);
  const colMaxY = new Int32Array(scanW).fill(-1);
  const colMidHits = new Uint8Array(scanW); // bitmask of midpoints 0..4 hit in this column

  for (let y = 0; y < barH; y++) {
    const absY = yTop + y;
    const onStaffLine = staffYs.some((sy) => Math.abs(absY - sy) <= 2.2);
    if (onStaffLine) continue;
    let midBit = 0;
    for (let k = 0; k < 5; k++) {
      if (Math.abs(absY - midYs[k]!) <= 2) midBit |= 1 << k;
    }
    const srcOff = absY * w + rawX0;
    for (let x = 0; x < scanW; x++) {
      if (cleaned[srcOff + x]! > 0.30) {
        colHas[x] = 1;
        if (absY < colMinY[x]!) colMinY[x] = absY;
        if (absY > colMaxY[x]!) colMaxY[x] = absY;
        colMidHits[x]! |= midBit;
      }
    }
  }

  // Group strictly touching horizontal columns (`<= 1px` gap so thin `(` never merges into digits)
  const runs: Array<{ rx0: number; rx1: number }> = [];
  for (let x = 0; x < scanW; x++) {
    if (!colHas[x]) continue;
    const prev = runs[runs.length - 1];
    if (!prev || x > prev.rx1 + 1) runs.push({ rx0: x, rx1: x });
    else prev.rx1 = x;
  }

  let x0 = rawX0;
  for (const run of runs) {
    const rw = run.rx1 - run.rx0 + 1;
    if (run.rx0 >= Math.floor(gap * 3.8)) break;
    let rMinY = h;
    let rMaxY = -1;
    const midCols = [0, 0, 0, 0, 0];
    for (let x = run.rx0; x <= run.rx1; x++) {
      if (colMinY[x]! < rMinY) rMinY = colMinY[x]!;
      if (colMaxY[x]! > rMaxY) rMaxY = colMaxY[x]!;
      const bits = colMidHits[x]!;
      for (let k = 0; k < 5; k++) if (bits & (1 << k)) midCols[k]!++;
    }
    const rh = rMaxY - rMinY + 1;
    // Bold clef (`T A B`) or time-sig (`4/4`, `6/8`) spans >=4px horizontally across >=2 inter-string midpoints;
    // thin curved chord parens `(` are only 1-3px wide at midpoints and are never stripped here!
    const boldMidCount = midCols.filter((c) => c >= 4).length;
    if (rw >= gap * 0.42 && rw <= gap * 2.2 && rh >= gap * 2.0 && boldMidCount >= 2) {
      x0 = Math.max(x0, rawX0 + run.rx1 + 5);
    }
  }
  if (x1 <= x0 + 6) x0 = rawX0;

  const barW = Math.max(1, x1 - x0);
  const barClean = new Float32Array(barW * barH);
  const barMask = new Uint8Array(barW * barH);
  for (let y = 0; y < barH; y++) {
    const srcOff = (yTop + y) * w + x0;
    const dstOff = y * barW;
    for (let x = 0; x < barW; x++) {
      const v = cleaned[srcOff + x]!;
      barClean[dstOff + x] = v;
      if (v > 0.30) barMask[dstOff + x] = 1;
    }
  }

  const tallParens: TallParen[] = [];
  for (const b of findConnectedComponents(barMask, barW, barH)) {
    const gh = b.y1 - b.y0;
    const gw = b.x1 - b.x0;
    if (gh < gap * 1.12) continue;
    if (!isTallChordParen(extractSubMask(barMask, barW, b), gw, gh, gap)) continue;
    tallParens.push({ cx: x0 + (b.x0 + b.x1) / 2, y0: yTop + b.y0, y1: yTop + b.y1 });
    for (let y = b.y0; y < b.y1; y++) {
      for (let x = b.x0; x < b.x1; x++) barClean[y * barW + x] = 0;
    }
  }

  return { x0, barClean, barW, barH, yTop, tallParens };
}

/** Detects double-beam 16th-note bars below the bottom string. */
function detectHas16thBeam(
  gray: Uint8Array,
  w: number,
  h: number,
  staffYs: number[],
  x0: number,
  x1: number,
  gap: number,
): boolean {
  const beamY0 = Math.min(h - 1, Math.round(staffYs.at(-1)! + gap * 1.4));
  const beamY1 = Math.min(h, Math.round(staffYs.at(-1)! + gap * 2.45));
  let hBandCount = 0;
  let inBand = false;
  let bandLen = 0;
  for (let y = beamY0; y < beamY1; y++) {
    let dark = 0;
    const off = y * w;
    for (let x = x0; x < x1; x++) if (gray[off + x]! < 130) dark++;
    if (dark >= 18) {
      if (!inBand) { inBand = true; bandLen = 1; } else bandLen++;
    } else if (inBand) {
      if (bandLen >= 3) hBandCount++;
      inBand = false;
    }
  }
  if (inBand && bandLen >= 3) hBandCount++;
  return hBandCount >= 2;
}

/** Extracts merged/split glyph patches along one string strip and classifies them via Tiny CNN. */
function extractStringGlyphs(
  barClean: Float32Array,
  barW: number,
  barH: number,
  x0: number,
  sy: number,
  yTop: number,
  gap: number,
): { glyphs: ClassifiedGlyph[]; classified: number; confSum: number; lowConf: number } {
  const halfBand = Math.round(gap * 0.47);
  const ycLocal = Math.round(sy) - yTop;
  const ry0 = Math.max(0, ycLocal - halfBand);
  const ry1 = Math.min(barH, ycLocal + halfBand + 1);
  const stripH = Math.max(1, ry1 - ry0);
  const ycRel = ycLocal - ry0;

  const stripMask = new Uint8Array(barW * stripH);
  for (let y = 0; y < stripH; y++) {
    const srcOff = (ry0 + y) * barW;
    const dstOff = y * barW;
    for (let x = 0; x < barW; x++) {
      if (barClean[srcOff + x]! > 0.28) stripMask[dstOff + x] = 1;
    }
  }

  const rawBoxes = findConnectedComponents(stripMask, barW, stripH)
    .filter((b) => {
      const gw = b.x1 - b.x0;
      const cy = (b.y0 + b.y1) / 2;
      return b.area >= 10 && gw >= 2 && gw <= gap * 2.1 && Math.abs(cy - ycRel) <= gap * 0.44;
    })
    .sort((a, b) => a.x0 - b.x0);

  const merged: BBox[] = [];
  for (const b of rawBoxes) {
    let didMerge = false;
    for (let i = merged.length - 1; i >= 0; i--) {
      const m = merged[i]!;
      const ov = Math.min(b.x1, m.x1) - Math.max(b.x0, m.x0);
      const minW = Math.max(1, Math.min(b.x1 - b.x0, m.x1 - m.x0));
      if (ov > 0 && ov / minW >= 0.42 && Math.max(b.x1, m.x1) - Math.min(b.x0, m.x0) <= gap * 0.98) {
        m.x0 = Math.min(m.x0, b.x0);
        m.x1 = Math.max(m.x1, b.x1);
        m.y0 = Math.min(m.y0, b.y0);
        m.y1 = Math.max(m.y1, b.y1);
        m.area += b.area;
        didMerge = true;
        break;
      }
    }
    if (!didMerge) merged.push({ ...b });
  }

  const finalBoxes: Array<{ x0: number; x1: number; y0: number; y1: number }> = [];
  for (const b of merged) {
    const gw = b.x1 - b.x0;
    const gh = b.y1 - b.y0;
    const cy = (b.y0 + b.y1) / 2;
    if (gh < gap * 0.42 || gw < 2 || Math.abs(cy - ycRel) > gap * 0.28 || b.area < 16) continue;
    if (gw > gap * 0.92 && gw <= gap * 1.95) {
      const sLo = Math.max(3, Math.floor(gw * 0.28));
      const sHi = Math.min(gw - 3, Math.floor(gw * 0.72));
      let bestCol = Math.floor(gw / 2);
      let minInk = Infinity;
      for (let x = sLo; x < sHi; x++) {
        let ink = 0;
        for (let y = b.y0; y < b.y1; y++) ink += barClean[(ry0 + y) * barW + (b.x0 + x)]!;
        if (ink < minInk) { minInk = ink; bestCol = x; }
      }
      finalBoxes.push({ x0: b.x0, x1: b.x0 + bestCol, y0: b.y0, y1: b.y1 });
      finalBoxes.push({ x0: b.x0 + bestCol, x1: b.x1, y0: b.y0, y1: b.y1 });
    } else if (gw <= gap * 1.05) {
      finalBoxes.push(b);
    }
  }

  const glyphs: ClassifiedGlyph[] = [];
  let classified = 0;
  let confSum = 0;
  let lowConf = 0;
  for (const b of finalBoxes) {
    const gw = Math.max(1, b.x1 - b.x0);
    const gh = Math.max(1, b.y1 - b.y0);
    const patch = new Float32Array(gw * gh);
    const mask = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y++) {
      const srcOff = (ry0 + b.y0 + y) * barW + b.x0;
      const dstOff = y * gw;
      for (let x = 0; x < gw; x++) {
        const v = barClean[srcOff + x]!;
        patch[dstOff + x] = v;
        if (v > 0.28) mask[dstOff + x] = 1;
      }
    }
    if (isSingleStringParen(mask, gw, gh, gap)) {
      glyphs.push({ x0: x0 + b.x0, x1: x0 + b.x1, ch: '(' });
      continue;
    }
    const pred = classifyGlyphTensor(cropPatchToGlyphTensor(patch, gw, gh));
    if (pred.label === 'noise' || pred.confidence < 0.45) continue;
    classified++;
    confSum += pred.confidence;
    if (pred.confidence < 0.75) lowConf++;
    glyphs.push({ x0: x0 + b.x0, x1: x0 + b.x1, ch: pred.label });
  }
  return { glyphs, classified, confSum, lowConf };
}

/** Runs Tier 2 deterministic geometry + Tiny CNN OMR on one or more stacked staves in a grayscale bitmap. */
export function extractBarsFromGrayscaleSystem(
  gray: Uint8Array,
  w: number,
  h: number,
  startingBarNumber = 1,
  expectedCount?: GuitarStringCount,
): SystemOmrResult {
  const staves = detectAllStaffSystemsInGray(gray, w, h, expectedCount);
  const stringCount = staves[0]?.staffYs.length as GuitarStringCount | undefined;
  if (!stringCount || staves.some((s) => s.staffYs.length !== stringCount)) {
    return { bars: [], glyphCount: 0, confidenceSum: 0, lowConfidenceCount: 0 };
  }

  const allBars: StructuredBarInput[] = [];
  let totalGlyphs = 0;
  let totalConfSum = 0;
  let totalLowConf = 0;
  let tempoBpm: number | undefined;
  let barNo = startingBarNumber;

  for (let stIdx = 0; stIdx < staves.length; stIdx++) {
    const { staffYs, intervals } = staves[stIdx]!;
    const gap = (staffYs.at(-1)! - staffYs[0]!) / (stringCount - 1);
    if (stIdx === 0 && startingBarNumber === 1) {
      tempoBpm = extractSystemTempoBpm(gray, w, h, staffYs, gap);
    }
    const cleaned = eraseStaffLinesSafe(gray, w, h, staffYs);

    for (const [bx0, bx1] of intervals) {
      const rawX0 = Math.min(bx1 - 1, bx0 + 5);
      const x1 = Math.max(rawX0 + 1, bx1 - 4);
      const { x0, barClean, barW, barH, yTop, tallParens } = detectClefAndTallParens(
        cleaned, w, h, staffYs, rawX0, x1, gap,
      );

      // Multi-bar rest (`|======|`): emit clean empty rest bar without misreading vertical endcaps
      if (isMultiBarRest(gray, w, h, staffYs, x0, x1, gap)) {
        allBars.push({ barNumber: barNo++, steps: 8, notes: [] });
        continue;
      }

      const has16th = detectHas16thBeam(gray, w, h, staffYs, x0, x1, gap);
      const pmMask = detectPmSpansInBar(gray, w, h, staffYs, x0, x1, gap);

      const barNotes: Array<{ s: number; cx: number; fret: number; tied: boolean; slide?: boolean }> = [];
      for (let sIdx = 0; sIdx < stringCount; sIdx++) {
        const sy = staffYs[sIdx]!;
        const res = extractStringGlyphs(barClean, barW, barH, x0, sy, yTop, gap);
        totalGlyphs += res.classified;
        totalConfSum += res.confSum;
        totalLowConf += res.lowConf;

        const sorted = res.glyphs.sort((a, b) => a.x0 - b.x0);
        const clusters: ClassifiedGlyph[][] = [];
        for (const g of sorted) {
          const prev = clusters[clusters.length - 1];
          if (!prev || g.x0 - prev[prev.length - 1]!.x1 > gap * 0.36) clusters.push([g]);
          else prev.push(g);
        }

        const stringNotes: Array<{ s: number; cx: number; fret: number; tied: boolean; slide?: boolean }> = [];
        for (const cl of clusters) {
          const chars = cl.map((g) => g.ch);
          if (chars.every((c) => c === '/' || c === '\\')) {
            // Mark the immediately preceding note on this string as a slide!
            const prevNt = stringNotes[stringNotes.length - 1];
            if (prevNt && !prevNt.tied) prevNt.slide = true;
            continue;
          }
          if (chars.every((c) => c === 'X' || c === '(' || c === ')')) continue;
          const cx = (cl[0]!.x0 + cl[cl.length - 1]!.x1) / 2;
          let tied = chars.includes('(') || chars.includes(')');
          if (!tied) {
            for (const tp of tallParens) {
              if (Math.abs(tp.cx - cx) <= gap * 1.15 && sy >= tp.y0 - 4 && sy <= tp.y1 + 4) {
                tied = true;
                break;
              }
            }
          }
          const digits = chars.filter((c) => c >= '0' && c <= '9').join('');
          if (!digits) continue;
          const fret = Number(digits);
          if (fret <= 24) {
            stringNotes.push({ s: sIdx + 1, cx, fret, tied });
          } else if (digits.length === 3 && digits[0] === '1' && digits[2] === '1') {
            stringNotes.push({ s: sIdx + 1, cx, fret: Number(digits[1]), tied: true });
          } else {
            for (const g of cl) {
              if (g.ch >= '0' && g.ch <= '9') {
                stringNotes.push({ s: sIdx + 1, cx: (g.x0 + g.x1) / 2, fret: Number(g.ch), tied });
              }
            }
          }
        }
        barNotes.push(...stringNotes);
      }

      barNotes.sort((a, b) => a.cx - b.cx);
      const cols: Array<Array<{ s: number; cx: number; fret: number; tied: boolean; slide?: boolean }>> = [];
      for (const nt of barNotes) {
        const prev = cols[cols.length - 1];
        if (!prev) {
          cols.push([nt]);
        } else {
          const prevCx = prev.reduce((a, v) => a + v.cx, 0) / prev.length;
          if (Math.abs(nt.cx - prevCx) <= gap * 0.55) prev.push(nt);
          else cols.push([nt]);
        }
      }

      const steps = has16th || cols.length > 8 ? 16 : 8;
      const spanX = Math.max(1, x1 - x0);
      const usedSteps = new Set<number>();
      const outNotes: StructuredBarNoteInput[] = [];

      for (let cIdx = 0; cIdx < cols.length; cIdx++) {
        const col = cols[cIdx]!;
        const cx = col.reduce((a, v) => a + v.cx, 0) / col.length;
        let step = Math.round(Math.max(0, Math.min(0.999, (cx - x0) / spanX)) * (steps - 1));
        while (usedSteps.has(step) && step < steps - 1) step++;
        usedSteps.add(step);

        const nextCol = cols[cIdx + 1];
        const nextStep = nextCol
          ? Math.round(
              Math.max(0, Math.min(0.999, (nextCol.reduce((a, v) => a + v.cx, 0) / nextCol.length - x0) / spanX)) *
                (steps - 1),
            )
          : steps;
        const d = Math.max(1, Math.min(steps - step, nextStep - step));
        const lx = Math.max(0, Math.min(pmMask.length - 1, Math.round(cx - x0)));
        const pm = pmMask[lx] === 1;

        const seenStrings = new Set<number>();
        for (const nt of col) {
          if (seenStrings.has(nt.s)) continue;
          seenStrings.add(nt.s);
          const tech = nt.slide ? 's' : pm && !nt.tied ? 'pm' : undefined;
          outNotes.push({
            s: nt.s,
            f: nt.fret,
            t: step,
            d,
            ...(tech ? { k: tech } : {}),
            ...(nt.tied ? { tie: true } : {}),
          });
        }
      }

      allBars.push({ barNumber: barNo++, steps, notes: outNotes });
    }
  }

  return {
    bars: allBars,
    stringCount,
    glyphCount: totalGlyphs,
    confidenceSum: totalConfSum,
    lowConfidenceCount: totalLowConf,
    tempoBpm,
  };
}
