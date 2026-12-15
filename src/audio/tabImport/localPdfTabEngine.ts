/**
 * Zero-Python Local PDF Tab Engine:
 *   Tier 1 — Native Vector PDF extraction (Guitar Pro, MuseScore, Songsterr, guitarist.tools exports)
 *   Tier 2 — Lossless XObject / Page Rasterization + Deterministic Staff/Barline/Stem OMR + Bundled 10 KB INT8 CNN
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  barsToAsciiTab,
  structuredBarsToTabBars,
  type StructuredBarInput,
  type TabBar,
} from '../../domain/tabModel';
import { getDefaultTuningForStringCount, type GuitarTuningConfig } from '../../domain/tuning';
import {
  extractEmbeddedPdfSystems,
  extractPdfHeaderMeta,
  rasterizePdfPagesToSystems,
} from './pdfXObjectExtractor';
import { extractBarsFromGrayscaleSystem } from './rasterTabOmr';
import { extractVectorPdfTabs, type VectorPdfDiagnostics } from './vectorPdfTabExtractor';

export interface LocalPdfOmrResult {
  readonly title?: string;
  readonly artist?: string;
  readonly bpm?: number;
  readonly tuning?: GuitarTuningConfig;
  readonly ascii: string;
  readonly bars: TabBar[];
  readonly method: 'local-vector-pdf' | 'local-omr-cnn';
  readonly vectorDiagnostics?: VectorPdfDiagnostics;
  /** Measures individual glyph predictions, never correctness of the score. */
  readonly glyphConfidence?: { readonly count: number; readonly mean: number; readonly lowCount: number };
}

export interface LocalPdfProgressCallback {
  (stage: string, detail: string, barsDetected?: number): void;
}

/** Both preflight and import own the PDF worker until completion or cancellation. */
export async function withTabPdf<T>(
  source: File | Uint8Array,
  signal: AbortSignal | undefined,
  visit: (doc: PDFDocumentProxy, ops: typeof import('pdfjs-dist').OPS) => Promise<T>,
): Promise<T> {
  signal?.throwIfAborted();
  const data = source instanceof Uint8Array ? new Uint8Array(source) : new Uint8Array(await source.arrayBuffer());
  signal?.throwIfAborted();
  const isTestNode = import.meta.env.MODE === 'test' && typeof window === 'undefined';
  const pdfjs = isTestNode
    ? await import('pdfjs-dist/legacy/build/pdf.mjs')
    : await import('pdfjs-dist');
  if (!isTestNode && pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
  const loadingTask = pdfjs.getDocument({ data, useSystemFonts: true });
  let closing: Promise<void> | undefined;
  const close = () => { closing ??= loadingTask.destroy().catch(() => {}); };
  signal?.addEventListener('abort', close, { once: true });
  try {
    signal?.throwIfAborted();
    return await visit(await loadingTask.promise, pdfjs.OPS);
  } finally {
    signal?.removeEventListener('abort', close);
    close();
    await closing;
    signal?.throwIfAborted();
  }
}

async function extractTier2OmrTab(
  doc: PDFDocumentProxy,
  paintImageXObject: number,
  fallbackTitle: string | undefined,
  onProgress?: LocalPdfProgressCallback,
  selectedTuning?: GuitarTuningConfig,
): Promise<LocalPdfOmrResult | null> {
  onProgress?.('extracting', `Extracting lossless tab systems across ${doc.numPages} pages…`);
  const meta = await extractPdfHeaderMeta(doc);
  let tuning = selectedTuning ?? meta.tuning;
  let systems = await extractEmbeddedPdfSystems(doc, paintImageXObject, (p, total) => {
    onProgress?.('extracting', `Reading page ${p} of ${total}…`);
  });
  if (systems.length === 0) {
    onProgress?.('extracting', 'No embedded system XObjects — rasterizing scanned pages…');
    systems = await rasterizePdfPagesToSystems(doc, (p, total) => {
      onProgress?.('extracting', `Rasterizing page ${p} of ${total}…`);
    }, tuning?.stringCount);
  }
  if (systems.length === 0) return null;

  const allStructured: StructuredBarInput[] = [];
  let totalGlyphs = 0;
  let totalConfSum = 0;
  let totalLowConf = 0;
  let nextBarNo = 1;
  let detectedTempoBpm: number | undefined;

  for (let i = 0; i < systems.length; i++) {
    const sys = systems[i]!;
    if (i % 6 === 0) {
      onProgress?.(
        'omr',
        `Recognizing frets & stems (${i + 1}/${systems.length} systems)…`,
        allStructured.length,
      );
    }
    const omr = extractBarsFromGrayscaleSystem(sys.gray, sys.width, sys.height, nextBarNo, tuning?.stringCount);
    if (omr.stringCount) {
      tuning ??= getDefaultTuningForStringCount(omr.stringCount);
      if (tuning.stringCount !== omr.stringCount) return null;
    }
    if (i === 0 && omr.tempoBpm) detectedTempoBpm = omr.tempoBpm;
    for (const b of omr.bars) {
      allStructured.push(b);
      nextBarNo++;
    }
    totalGlyphs += omr.glyphCount;
    totalConfSum += omr.confidenceSum;
    totalLowConf += omr.lowConfidenceCount;
  }

  if (allStructured.length === 0) return null;

  const bars = structuredBarsToTabBars(allStructured, tuning);
  const glyphConfidence = totalGlyphs
    ? { count: totalGlyphs, mean: totalConfSum / totalGlyphs, lowCount: totalLowConf }
    : undefined;
  const detail = glyphConfidence ? ' (' + Math.round(glyphConfidence.mean * 100) + '% glyph confidence)' : '';
  onProgress?.(
    'done',
    `Imported ${bars.length} bars offline${detail}`,
    bars.length,
  );

  return {
    title: meta.title || fallbackTitle,
    artist: meta.artist,
    bpm: meta.bpm ?? detectedTempoBpm,
    tuning,
    ascii: barsToAsciiTab(bars, tuning),
    bars,
    method: 'local-omr-cnn',
    ...(glyphConfidence && { glyphConfidence }),
  };
}

/**
 * Parses a guitar tab PDF 100% locally with zero Python and zero cloud API calls.
 * Tries Tier 1 (Native Vector PDF) first, then Tier 2 (Deterministic OMR + Tiny Bundled CNN).
 */
export async function parsePdfTabLocally(
  source: File | Uint8Array,
  fallbackTitle?: string,
  onProgress?: LocalPdfProgressCallback,
  options: { readonly vectorOnly?: boolean; readonly tuning?: GuitarTuningConfig; readonly signal?: AbortSignal } = {},
): Promise<LocalPdfOmrResult | null> {
  options.signal?.throwIfAborted();
  onProgress?.('inspecting', 'Inspecting PDF structure locally…');
  return withTabPdf(source, options.signal, async (doc, OPS) => {
    // Tier 1: Native Vector PDF (Guitar Pro / MuseScore / Songsterr / guitarist.tools exports)
    const vectorResult = await extractVectorPdfTabs(doc, OPS, options.tuning?.stringCount);

    if (vectorResult && vectorResult.bars.length > 0) {
      const tuning = options.tuning ?? vectorResult.tuning;
      const bars = structuredBarsToTabBars(vectorResult.bars, tuning);
      onProgress?.('done', `Parsed ${bars.length} bars from PDF notation. Timing estimated from spacing.`, bars.length);
      return {
        title: vectorResult.title || fallbackTitle,
        artist: vectorResult.artist,
        bpm: vectorResult.bpm,
        tuning,
        ascii: barsToAsciiTab(bars, tuning),
        bars,
        method: 'local-vector-pdf',
        vectorDiagnostics: vectorResult.diagnostics,
      };
    }

    if (options.vectorOnly) {
      return null;
    }

    // Tier 2: Direct Lossless XObject Extraction (Ultimate Guitar Official PDFs) -> Raster fallback
    return await extractTier2OmrTab(doc, OPS.paintImageXObject, fallbackTitle, onProgress, options.tuning);
  });
}
