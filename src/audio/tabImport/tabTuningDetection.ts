import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { InstrumentFamily } from '../../domain/modes/types';
import { sameTuning, type GuitarStringCount, type GuitarTuningConfig } from '../../domain/tuning';
import { detectTabSystemsInRgba } from '../tabImageAnnotator';
import { createPdfLoadingTask } from './localPdfTabEngine';
import { joinPdfTextItemsByLine, type PdfTextLikeItem } from './pdfXObjectExtractor';
import { printedTabTunings, tuningFromStringLabels } from './printedTabTuning';
import { detectVectorStringCounts } from './vectorPdfTabExtractor';
import { isDarkModeRgba, renderTabImageToCanvas } from './visionContextBuilder';

export interface TabTuningDetection {
  readonly stringCount?: GuitarStringCount;
  readonly tuning?: GuitarTuningConfig;
  /** One consistent printed tuning contradicted by the staff. For display only. */
  readonly candidate?: GuitarTuningConfig;
  readonly source?: 'header' | 'staff' | 'labels';
  /** One-based PDF page containing the evidence. A tuning may precede the first staff. */
  readonly sourcePage?: number;
  readonly conflict?: boolean;
  readonly vector?: boolean;
  readonly staffPage?: number;
}

interface PrintedTunings {
  headers: GuitarTuningConfig[];
  labels: GuitarTuningConfig[];
  sourcePage?: number;
}

/** Keep the observed line count when printed tunings disagree. Never select a conflicting tuning. */
export function resolvePrintedTunings(staff: TabTuningDetection, pages: readonly PrintedTunings[]): TabTuningDetection {
  const page = pages.find(p => p.headers.length) ?? pages.find(p => p.labels.length);
  if (!page || staff.conflict) return staff;
  const tuning = page.headers[0] ?? page.labels[0]!;
  if (pages.some(p => [...p.headers, ...p.labels].some(t => !sameTuning(tuning, t)))) {
    return { ...staff, conflict: true };
  }
  const evidence: TabTuningDetection = {
    ...staff,
    source: page.headers.length ? 'header' : 'labels',
    ...(page.sourcePage ? { sourcePage: page.sourcePage } : {}),
  };
  if (staff.stringCount && staff.stringCount !== tuning.stringCount) {
    return { ...evidence, conflict: true, candidate: tuning };
  }
  return { ...evidence, stringCount: tuning.stringCount, tuning };
}

interface PositionedLabel {
  readonly x: number;
  readonly y: number;
  readonly note: string;
}

const LEFT_MARGIN_RATIO = 0.2;
const LABEL_COLUMN_X_TOLERANCE = 10;
const MIN_LABEL_GAP = 3;
const MAX_LABEL_GAP = 32;
const LABEL_GAP_TOLERANCE_RATIO = 0.25;

function clusterLabelsByColumn(labels: readonly PositionedLabel[]): PositionedLabel[][] {
  const sortedByX = [...labels].sort((a, b) => a.x - b.x);
  const columns: PositionedLabel[][] = [];
  for (const label of sortedByX) {
    const current = columns.at(-1);
    if (current && label.x - current[0]!.x <= LABEL_COLUMN_X_TOLERANCE) {
      current.push(label);
    } else {
      columns.push([label]);
    }
  }
  return columns;
}

function extractLabelTuningsFromColumn(
  column: readonly PositionedLabel[],
  instrument: InstrumentFamily,
): GuitarTuningConfig[] {
  const ordered = [...column].sort((a, b) => b.y - a.y);
  const found: GuitarTuningConfig[] = [];
  for (let start = 0; start < ordered.length;) {
    const first = ordered[start]!;
    const next = ordered[start + 1];
    if (!next) break;
    const gap = first.y - next.y;
    if (gap < MIN_LABEL_GAP || gap > MAX_LABEL_GAP) {
      start += 1;
      continue;
    }
    let end = start + 1;
    while (end < ordered.length) {
      const step = ordered[end - 1]!.y - ordered[end]!.y;
      if (Math.abs(step - gap) > gap * LABEL_GAP_TOLERANCE_RATIO) break;
      end += 1;
    }
    if (end - start < 4) {
      start += 1;
      continue;
    }
    const tuning = tuningFromStringLabels(ordered.slice(start, end).map((label) => label.note), instrument);
    if (tuning) {
      found.push(tuning);
      start = end;
    } else {
      start += 1;
    }
  }
  return found;
}

/** Read a vertical column of open-string labels, including text-based ASCII systems. */
async function readPrintedTuning(page: PDFPageProxy, instrument: InstrumentFamily): Promise<PrintedTunings> {
  const { items } = await page.getTextContent();
  const labels: PositionedLabel[] = [];
  const leftMargin = page.view[0]! + (page.view[2]! - page.view[0]!) * LEFT_MARGIN_RATIO;
  for (const item of items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const value = item.str.trim();
    const note = /^([A-G][#b♯♭]?\d?)(?:\s*[|:].*|)$/i.exec(value)?.[1];
    const x = item.transform[4];
    const y = item.transform[5];
    if (note && x <= leftMargin) labels.push({ x, y, note });
  }
  const labelTunings = clusterLabelsByColumn(labels).flatMap((col) =>
    extractLabelTuningsFromColumn(col, instrument),
  );
  const joinedText = joinPdfTextItemsByLine(items as readonly PdfTextLikeItem[]);
  return {
    sourcePage: page.pageNumber,
    headers: printedTabTunings(joinedText, instrument),
    labels: labelTunings,
  };
}

function scanCanvas(canvas: HTMLCanvasElement, expectedCount?: GuitarStringCount) {
  const { width, height } = canvas;
  const rgba = canvas.getContext('2d')?.getImageData(0, 0, width, height).data;
  if (!rgba) return [];
  // Invert only the pixel copy. A requested header crop must show the original, unlabeled source.
  if (isDarkModeRgba(rgba, width, height)) {
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = 255 - rgba[i]!;
      rgba[i + 1] = 255 - rgba[i + 1]!;
      rgba[i + 2] = 255 - rgba[i + 2]!;
    }
  }
  return detectTabSystemsInRgba(rgba, width, height, expectedCount);
}

async function withPdf<T>(
  file: File,
  signal: AbortSignal | undefined,
  visit: (doc: PDFDocumentProxy, ops: Parameters<typeof detectVectorStringCounts>[1]) => Promise<T>,
): Promise<T> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal?.throwIfAborted();
  const { loadingTask, OPS } = await createPdfLoadingTask(bytes);
  let closing: Promise<void> | undefined;
  const close = () => { closing ??= loadingTask.destroy().catch(() => {}); };
  signal?.addEventListener('abort', close, { once: true });
  try {
    signal?.throwIfAborted();
    return await visit(await loadingTask.promise, OPS);
  } finally {
    signal?.removeEventListener('abort', close);
    close();
    await closing;
    signal?.throwIfAborted();
  }
}

async function withPageCanvas<T>(
  page: PDFPageProxy,
  signal: AbortSignal | undefined,
  visit: (canvas: HTMLCanvasElement) => T,
) {
  if (typeof document === 'undefined') return;
  signal?.throwIfAborted();
  const size = page.getViewport({ scale: 1 });
  if (size.width <= 0 || size.height <= 0) return;

  const canvas = document.createElement('canvas');
  try {
    const viewport = page.getViewport({ scale: Math.min(2, 1800 / size.width, 2600 / size.height) });
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const renderTask = page.render({ canvas, canvasContext: ctx, viewport });
    const cancelRender = () => {
      renderTask.cancel();
    };
    signal?.addEventListener('abort', cancelRender, { once: true });
    try {
      await renderTask.promise;
    } catch (err) {
      if (signal?.aborted) signal.throwIfAborted();
      throw err;
    } finally {
      signal?.removeEventListener('abort', cancelRender);
    }
    signal?.throwIfAborted();
    return visit(canvas);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

async function withImageCanvas<T>(file: File, signal: AbortSignal | undefined, visit: (canvas: HTMLCanvasElement) => T) {
  const canvas = await renderTabImageToCanvas(file);
  try {
    signal?.throwIfAborted();
    return canvas ? visit(canvas) : undefined;
  } finally {
    if (canvas) canvas.width = canvas.height = 0;
  }
}

export function isTabPdf(file: File) {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

/** Local preflight only. Skip cover pages, stop at the first page containing TAB staves. */
export async function detectTabTuning(
  file: File,
  preferredInstrument: InstrumentFamily,
  signal?: AbortSignal,
): Promise<TabTuningDetection> {
  signal?.throwIfAborted();
  let vector = false;
  let staffPage: number | undefined;
  const printed: PrintedTunings[] = [];
  const counts: GuitarStringCount[] = [];
  const scan = (canvas: HTMLCanvasElement, expected?: GuitarStringCount) => {
    for (const sys of scanCanvas(canvas, expected)) {
      counts.push(sys.lineYs.length as GuitarStringCount);
    }
  };
  if (isTabPdf(file)) {
    await withPdf(file, signal, async (doc, ops) => {
      for (let p = 1; p <= Math.min(doc.numPages, 3) && !counts.length; p++) {
        const page = await doc.getPage(p);
        try {
          printed.push(await readPrintedTuning(page, preferredInstrument));
          signal?.throwIfAborted();
          const expected = resolvePrintedTunings({}, printed).stringCount;
          const vectorCounts = await detectVectorStringCounts(page, ops, expected);
          signal?.throwIfAborted();
          if (vectorCounts.length) {
            vector = true;
            counts.push(...vectorCounts);
          } else await withPageCanvas(page, signal, canvas => scan(canvas, expected));
          if (p > 1 && counts.length) staffPage = p;
        } finally {
          page.cleanup();
        }
      }
    });
  } else if (/^image\/(jpeg|png|webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name)) {
    await withImageCanvas(file, signal, scan);
  }
  const staff = { ...(vector ? { vector } : {}), ...(staffPage ? { staffPage } : {}) };
  if (new Set(counts).size > 1) return { ...staff, conflict: true };
  const stringCount = counts[0];
  return resolvePrintedTunings(stringCount ? {
    ...staff, stringCount, source: 'staff', ...(isTabPdf(file) ? { sourcePage: staffPage ?? 1 } : {}),
  } : {}, printed);
}

function cropHeader(canvas: HTMLCanvasElement): string | undefined {
  const first = scanCanvas(canvas)[0];
  const crop = document.createElement('canvas');
  try {
    crop.width = canvas.width;
    crop.height = first ? first.cropBottomY + 1 : Math.ceil(canvas.height * 0.4);
    const ctx = crop.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(canvas, 0, 0);
    return crop.toDataURL('image/png').split(',')[1] || undefined;
  } finally {
    crop.width = crop.height = 0;
  }
}

/** On demand only. Base64 PNG of the unmarked header and first staff, or the top region if uncertain. */
export async function renderTabTuningCrop(file: File, signal?: AbortSignal, staffPage = 1): Promise<string | undefined> {
  signal?.throwIfAborted();
  if (!isTabPdf(file)) return withImageCanvas(file, signal, cropHeader);
  return withPdf(file, signal, async doc => {
    const page = await doc.getPage(staffPage);
    try {
      return await withPageCanvas(page, signal, cropHeader);
    } finally {
      page.cleanup();
    }
  });
}
