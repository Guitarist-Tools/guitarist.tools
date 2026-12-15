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
  attachBarArticulations,
  detectBarArticulations,
  expandTextItemToTokens,
  parseSingleFretToken,
  type PositionedToken,
  type RawVectorNote,
  type VectorLine,
} from './vectorPdfArticulations';
import { extractVectorLinesFromOps, type VectorOps } from './vectorPdfPaths';
import { fitGrid, flaggedRests, measureHeader, type Meter } from './vectorPdfRhythm';
import {
  computeModalFretHeight,
  detectVectorSystems,
  selectPageTabSystems,
  type DetectedVectorSystem,
} from './vectorPdfSystems';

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

function collectRawBarNotes(
  tokens: readonly PositionedToken[],
  sys: DetectedVectorSystem,
  left: number,
  bx1: number,
  modalFretH: number | null,
  headerTokens: ReadonlySet<PositionedToken>,
): RawVectorNote[] {
  const { gap, staffYs } = sys;
  const yTop = staffYs[0]!;
  const yBot = staffYs.at(-1)!;
  const rawNotes: RawVectorNote[] = [];

  for (const tok of tokens) {
    if (headerTokens.has(tok)) continue;
    const cx = tok.x + tok.w * 0.5;
    if (cx < left || cx >= bx1) continue;
    if (tok.y < yBot - gap * 0.45 || tok.y > yTop + gap * 0.45) continue;
    if (tok.h > gap * 1.55) continue;
    if (modalFretH !== null && Math.abs(tok.h - modalFretH) > Math.max(0.8, modalFretH * 0.20)) continue;

    const hit = parseSingleFretToken(tok.str);
    if (!hit) continue;

    const cy = tok.y + tok.h * 0.28;
    let bestS = 0;
    let bestDist = Infinity;
    for (let s = 0; s < staffYs.length; s++) {
      const d = Math.abs(cy - staffYs[s]!);
      if (d < bestDist) {
        bestDist = d;
        bestS = s;
      }
    }
    if (bestDist <= gap * 0.48) {
      rawNotes.push({ s: bestS + 1, f: hit.fret, x: cx, y: staffYs[bestS]!, tied: hit.tied });
    }
  }
  return rawNotes.sort((a, b) => a.x - b.x);
}

function groupRawNotesIntoColumns(rawNotes: readonly RawVectorNote[], gap: number): RawVectorNote[][] {
  const cols: RawVectorNote[][] = [];
  for (const nt of rawNotes) {
    const prev = cols[cols.length - 1];
    if (!prev || Math.abs(nt.x - prev[0]!.x) > gap * 0.48 || prev.some((p) => p.s === nt.s)) {
      cols.push([nt]);
    } else {
      prev.push(nt);
    }
  }
  return cols;
}

function resolveSlurOriginHpMarks(
  rawNotes: readonly RawVectorNote[],
  hpMarks: ReadonlyArray<{ readonly x: number; readonly kind: 'h' | 'p' }>,
  gap: number,
) {
  return hpMarks.map((mark) => {
    const origin = rawNotes.filter((n) => n.x < mark.x).at(-1);
    const next = rawNotes.find((n) => n.x > mark.x && n.s === origin?.s);
    if (origin && next && Math.abs(mark.x - (origin.x + next.x) / 2) < gap * 0.2) {
      return { ...mark, x: origin.x };
    }
    return mark;
  });
}

function buildStructuredBarEvents(
  events: ReadonlyArray<{ readonly x: number; readonly notes: readonly RawVectorNote[] }>,
  assigned: readonly number[],
  steps: number,
  accents: readonly PositionedToken[],
  gap: number,
) {
  const notesOut: StructuredBarNoteInput[] = [];
  const rests: Array<{ t: number; d: number }> = [];
  for (let ci = 0; ci < events.length; ci++) {
    const { x, notes: col } = events[ci]!;
    const step = assigned[ci]!;
    const nextStep = assigned[ci + 1] ?? steps;
    const d = Math.max(1, Math.min(steps - step, nextStep - step));
    if (!col.length) rests.push({ t: step, d });
    const accent = accents.some((t) => Math.abs(t.x + t.w / 2 - x) < gap * 0.45);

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
  return { notesOut, rests };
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
  const { left, hasHeader, meter, headerTokens } = measureHeader(
    tokens, sys.staffYs, gap, bx0, bx1, previousMeter, modalFretH,
  );
  // Allow a `gap` horizontal margin for articulations (e.g. P.M. dashes crossing a barline),
  // while keeping in-staff rest detection strictly within `[left, bx1]`.
  const articulationLines = lines.filter(
    (l) =>
      Math.min(l.x0, l.x1) >= bx0 - gap &&
      Math.max(l.x0, l.x1) <= bx1 + gap &&
      Math.min(l.y0, l.y1) >= yBot - gap * 4 &&
      Math.max(l.y0, l.y1) <= yTop + gap * 4,
  );
  const restLines = lines.filter(
    (l) =>
      Math.min(l.x0, l.x1) >= left &&
      Math.max(l.x0, l.x1) <= bx1 &&
      Math.min(l.y0, l.y1) >= yBot - gap &&
      Math.max(l.y0, l.y1) <= yTop + gap,
  );
  const annotations = tokens.filter((t) => !/^(?:legend|tuning)\s*:/i.test(t.str));
  const art = detectBarArticulations(annotations, articulationLines, yTop, yBot, bx0, bx1, gap);
  const rawNotes = collectRawBarNotes(tokens, sys, left, bx1, modalFretH, headerTokens);
  attachBarArticulations(rawNotes, { ...art, hpMarks: resolveSlurOriginHpMarks(rawNotes, art.hpMarks, gap) }, gap);

  const events = groupRawNotesIntoColumns(rawNotes, gap).map((notes) => ({
    x: notes.reduce((sum, n) => sum + n.x, 0) / notes.length,
    notes,
  }));
  for (const x of flaggedRests(restLines, yTop, yBot, gap)) {
    if (x >= left && events.every((e) => Math.abs(e.x - x) > gap * 0.5)) events.push({ x, notes: [] });
  }
  events.sort((a, b) => a.x - b.x);
  const { steps, assigned, irregular } = fitGrid(events.map((e) => e.x), left, bx1, gap, meter, hasHeader);
  const accents = tokens.filter((t) => t.str === '>' && t.y > yTop && t.y < yTop + 2 * gap);
  const { notesOut, rests } = buildStructuredBarEvents(events, assigned, steps, accents, gap);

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
    tokens.push(
      ...expandTextItemToTokens(
        item.str,
        tr[4] ?? 0,
        tr[5] ?? 0,
        item.width || 6,
        Math.abs(tr[3] ?? item.height ?? 8),
      ),
    );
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
    title: meta.title,
    artist: meta.artist,
    bpm: meta.bpm,
    tuning,
    bars: allBars,
    diagnostics: { timing: 'spacing', irregularGridBars, uncertainLayoutPages: [...uncertainPages] },
  };
}
