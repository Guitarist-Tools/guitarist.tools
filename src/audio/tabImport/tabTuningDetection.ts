import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { InstrumentFamily } from '../../domain/modes/types';
import { sameTuning, type GuitarStringCount, type GuitarTuningConfig } from '../../domain/tuning';
import { detectTabSystemsInRgba } from '../tabImageAnnotator';
import { createPdfLoadingTask } from './localPdfTabEngine';
import { printedTabTunings, tuningFromStringLabels } from './printedTabTuning';
import { detectVectorStringCounts } from './vectorPdfTabExtractor';
import { isDarkModeRgba, renderTabImageToCanvas } from './visionContextBuilder';

export interface TabTuningDetection {
  readonly stringCount?: GuitarStringCount;
  readonly tuning?: GuitarTuningConfig;
  readonly source?: 'header' | 'staff' | 'labels';
  readonly conflict?: boolean;
  readonly vector?: boolean;
  readonly staffPage?: number;
}

interface Evidence {
  headers: GuitarTuningConfig[];
  labels: GuitarTuningConfig[];
  counts: GuitarStringCount[];
}

function resolveEvidence({ headers, labels, counts }: Evidence): TabTuningDetection {
  const tunings = [...headers, ...labels];
  const tuning = tunings[0];
  const staff = new Set(counts);
  if (staff.size > 1) return { conflict: true };
  const count = counts[0];
  if (tuning) {
    if ((count && count !== tuning.stringCount) || tunings.some(t => !sameTuning(tuning, t))) {
      return { conflict: true, stringCount: count };
    }
    return { stringCount: tuning.stringCount, tuning, source: headers.length ? 'header' : 'labels' };
  }
  return count ? { stringCount: count, source: 'staff' } : {};
}

/** Read a vertical column of open-string labels, including text-based ASCII systems. */
async function readPrintedTuning(page: PDFPageProxy, instrument: InstrumentFamily, evidence: Evidence) {
  const { items } = await page.getTextContent();
  const text: string[] = [];
  const labels: { x: number; y: number; note: string }[] = [];
  const leftMargin = page.view[0]! + (page.view[2]! - page.view[0]!) * 0.2;
  for (const item of items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const value = item.str.trim();
    text.push(value);
    const note = /^([A-G][#b♯♭]?\d?)(?:\s*[|:].*|)$/i.exec(value)?.[1];
    const x = item.transform[4];
    if (note && x <= leftMargin) labels.push({ x, y: item.transform[5], note });
  }
  evidence.headers.push(...printedTabTunings(text.join(' '), instrument));

  labels.sort((a, b) => b.y - a.y);
  for (let start = 0; start < labels.length;) {
    const first = labels[start]!;
    const gap = first.y - (labels[start + 1]?.y ?? first.y);
    let end = start + 1;
    while (gap >= 3 && gap <= 32 && end < labels.length) {
      const current = labels[end]!;
      const step = labels[end - 1]!.y - current.y;
      if (Math.abs(current.x - first.x) > 6 || Math.abs(step - gap) > gap * 0.25) break;
      end++;
    }
    const tuning = tuningFromStringLabels(labels.slice(start, end).map(l => l.note), instrument);
    if (tuning) evidence.labels.push(tuning);
    start = end;
  }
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

async function withPageCanvas<T>(page: PDFPageProxy, visit: (canvas: HTMLCanvasElement) => T) {
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  try {
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(2, 1800 / size.width, 2600 / size.height) });
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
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

function isPdf(file: File) {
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
  const evidence: Evidence = { headers: [], labels: [], counts: [] };
  const scan = (canvas: HTMLCanvasElement, expected?: GuitarStringCount) => {
    for (const sys of scanCanvas(canvas, expected)) {
      evidence.counts.push(sys.lineYs.length as GuitarStringCount);
    }
  };
  if (isPdf(file)) {
    await withPdf(file, signal, async (doc, ops) => {
      for (let p = 1; p <= Math.min(doc.numPages, 3) && !evidence.counts.length; p++) {
        const page = await doc.getPage(p);
        try {
          await readPrintedTuning(page, preferredInstrument, evidence);
          signal?.throwIfAborted();
          const expected = (evidence.headers[0] ?? evidence.labels[0])?.stringCount;
          const counts = await detectVectorStringCounts(page, ops, expected);
          signal?.throwIfAborted();
          if (counts.length) {
            vector = true;
            evidence.counts.push(...counts);
          } else await withPageCanvas(page, canvas => scan(canvas, expected));
          if (p > 1 && evidence.counts.length) staffPage = p;
        } finally {
          page.cleanup();
        }
      }
    });
  } else if (/^image\/(jpeg|png|webp)$/.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name)) {
    await withImageCanvas(file, signal, scan);
  }
  return { ...resolveEvidence(evidence), ...(vector ? { vector } : {}), ...(staffPage ? { staffPage } : {}) };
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
  if (!isPdf(file)) return withImageCanvas(file, signal, cropHeader);
  return withPdf(file, signal, async doc => {
    const page = await doc.getPage(staffPage);
    try {
      return await withPageCanvas(page, cropHeader);
    } finally {
      page.cleanup();
    }
  });
}
