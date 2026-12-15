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
import { extractVectorPdfTabs } from './vectorPdfTabExtractor';

export interface LocalPdfOmrResult {
  readonly title?: string;
  readonly artist?: string;
  readonly bpm?: number;
  readonly tuning?: GuitarTuningConfig;
  readonly ascii: string;
  readonly bars: TabBar[];
  readonly method: 'local-vector-pdf' | 'local-omr-cnn';
  readonly meanConfidence: number;
  readonly lowConfidenceCount: number;
}

export interface LocalPdfProgressCallback {
  (stage: string, detail: string, barsDetected?: number): void;
}

export async function createPdfLoadingTask(bytes: Uint8Array) {
  const isTestNode = import.meta.env.MODE === 'test' && typeof window === 'undefined';
  const pdfjs = isTestNode
    ? await import('pdfjs-dist/legacy/build/pdf.mjs')
    : await import('pdfjs-dist');
  if (!isTestNode && pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
  return { loadingTask, OPS: pdfjs.OPS };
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
  const meanConfidence = totalGlyphs > 0 ? totalConfSum / totalGlyphs : 0.0;
  onProgress?.(
    'done',
    `Imported ${bars.length} bars offline (${Math.round(meanConfidence * 100)}% glyph confidence)`,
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
    meanConfidence,
    lowConfidenceCount: totalLowConf,
  };
}

/**
 * Parses a guitar tab PDF 100% locally with zero Python and zero cloud API calls.
 * Tries Tier 1 (Native Vector PDF) first, then Tier 2 (Deterministic OMR + Tiny Bundled CNN).
 */
export async function parsePdfTabLocally(
  pdfBytes: Uint8Array,
  fallbackTitle?: string,
  onProgress?: LocalPdfProgressCallback,
  options: { readonly vectorOnly?: boolean; readonly tuning?: GuitarTuningConfig } = {},
): Promise<LocalPdfOmrResult | null> {
  onProgress?.('inspecting', 'Inspecting PDF structure locally…');
  const { loadingTask, OPS } = await createPdfLoadingTask(pdfBytes);

  try {
    const doc = await loadingTask.promise;

    // Tier 1: Native Vector PDF (Guitar Pro / MuseScore / Songsterr / guitarist.tools exports)
    const vectorResult = await extractVectorPdfTabs(doc, OPS, options.tuning?.stringCount);

    if (vectorResult && vectorResult.bars.length > 0) {
      const tuning = options.tuning ?? vectorResult.tuning;
      const bars = structuredBarsToTabBars(vectorResult.bars, tuning);
      onProgress?.('done', `Parsed ${bars.length} bars via native Vector PDF (<200 ms)`, bars.length);
      return {
        title: vectorResult.title || fallbackTitle,
        artist: vectorResult.artist,
        bpm: vectorResult.bpm,
        tuning,
        ascii: barsToAsciiTab(bars, tuning),
        bars,
        method: 'local-vector-pdf',
        meanConfidence: 0.99,
        lowConfidenceCount: 0,
      };
    }

    if (options.vectorOnly) {
      return null;
    }

    // Tier 2: Direct Lossless XObject Extraction (Ultimate Guitar Official PDFs) -> Raster fallback
    return await extractTier2OmrTab(doc, OPS.paintImageXObject, fallbackTitle, onProgress, options.tuning);
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}
