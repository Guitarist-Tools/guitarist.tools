/**
 * Lossless PDF XObject system extractor & metadata reader using `pdfjs-dist`.
 * Directly retrieves native embedded RGB/Grayscale system bitmaps (like Ultimate Guitar Official PDFs)
 * with zero canvas blur, falling back to page rasterization for full-page scanned PDFs.
 */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import {
  GUITAR_TUNING_PRESETS,
  matchTuningPresetId,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import { detectTabSystemsInRgba } from '../tabImageAnnotator';

export interface ExtractedSystemImage {
  readonly pageNumber: number;
  readonly width: number;
  readonly height: number;
  readonly gray: Uint8Array;
}

export interface PdfHeaderMeta {
  readonly title?: string;
  readonly artist?: string;
  readonly bpm?: number;
  readonly tuning?: GuitarTuningConfig;
}

const NOTE_PC: Record<string, number> = {
  C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4,
  F: 5, 'F#': 6, GB: 6, G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11,
};

/** Parses `Tuning: C G C F A D` (low-to-high string notes) into a `GuitarTuningConfig`. */
export function parseTuningLineFromText(text: string): GuitarTuningConfig | undefined {
  const m = /tuning[:\s]+([A-G][#b]?(?:\s+[A-G][#b]?){5,7})\b/i.exec(text);
  if (!m) return undefined;
  const tokens = m[1]!.trim().split(/\s+/);
  if (tokens.length < 6 || tokens.length > 8) return undefined;
  const count = tokens.length as GuitarStringCount;
  const pcsLowToHigh = tokens.map((tok) => NOTE_PC[tok.toUpperCase()] ?? -1);
  if (pcsLowToHigh.some((pc) => pc < 0)) return undefined;
  const pcsHighToLow = [...pcsLowToHigh].reverse();

  // First match directly against built-in presets by pitch class (handles Drop C, Eb Standard, etc.)
  const presetMatch = GUITAR_TUNING_PRESETS.find(
    (p) =>
      p.stringCount === count &&
      p.midiNotes.every((midi, idx) => ((midi % 12) + 12) % 12 === pcsHighToLow[idx]),
  );
  if (presetMatch) {
    return {
      stringCount: presetMatch.stringCount,
      presetId: presetMatch.id,
      midiNotes: [...presetMatch.midiNotes],
    };
  }

  // Otherwise anchor each string to the closest MIDI pitch near Standard E tuning
  const stdRef = count === 8 ? [64, 59, 55, 50, 45, 40, 35, 30] : count === 7 ? [64, 59, 55, 50, 45, 40, 35] : [64, 59, 55, 50, 45, 40];
  const midiNotes = pcsHighToLow.map((pc, idx) => {
    const ref = stdRef[idx]!;
    let diff = pc - (ref % 12);
    if (diff > 5) diff -= 12;
    if (diff < -6) diff += 12;
    return ref + diff;
  });
  return {
    stringCount: count,
    presetId: matchTuningPresetId(count, midiNotes),
    midiNotes,
  };
}

const MIN_SYSTEM_WIDTH = 400;
const MIN_SYSTEM_HEIGHT = 80;
const MIN_SYSTEM_ASPECT = 0.35;

function rgbLikeToGray(data: Uint8ClampedArray | Uint8Array, width: number, height: number, kind: number): Uint8Array {
  const n = width * height;
  const gray = new Uint8Array(n);
  if (kind === 1) {
    // 1bpp monochrome bitmap
    for (let i = 0; i < n; i++) {
      const bit = (data[i >> 3]! >> (7 - (i & 7))) & 1;
      gray[i] = bit ? 255 : 0;
    }
    return gray;
  }
  const channels = kind === 2 ? 3 : 4;
  for (let i = 0; i < n; i++) {
    const p = i * channels;
    gray[i] = Math.round((data[p]! + data[p + 1]! + data[p + 2]!) / 3);
  }
  return gray;
}

async function resolvePdfObj(page: PDFPageProxy, objName: string): Promise<unknown> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const finish = (val: unknown) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      resolve(val);
    };
    try {
      if (page.objs.has(objName)) {
        finish(page.objs.get(objName));
        return;
      }
      timer = setTimeout(() => finish(null), 1500);
      page.objs.get(objName, (val: unknown) => {
        finish(val);
      });
    } catch {
      finish(null);
    }
  });
}

/** Extracts title, artist, and BPM from page 1 PDF text items. */
export async function extractPdfHeaderMeta(pdf: PDFDocumentProxy): Promise<PdfHeaderMeta> {
  try {
    const page = await pdf.getPage(1);
    try {
      const content = await page.getTextContent();
      const lines: string[] = [];
      for (const item of content.items) {
        if ('str' in item && item.str.trim()) lines.push(item.str.trim());
      }
      const joined = lines.join(' ');
      const bpmMatch = /(?:=\s*|tempo[:\s]*|bpm[:\s]*)(\d{2,3})\b/i.exec(joined);
      const bpmRaw = bpmMatch ? Number(bpmMatch[1]) : undefined;
      const bpm = bpmRaw && bpmRaw >= 40 && bpmRaw <= 260 ? bpmRaw : undefined;
      const tuning = parseTuningLineFromText(joined);

      const cleanLines = lines.filter(
        (l) => !/^(page\s+\d|ultimate|official|tuning|tab|standard|copyright|\d+$)/i.test(l) && l.length >= 2,
      );
      return {
        title: cleanLines[0],
        artist: cleanLines[1],
        bpm,
        tuning,
      };
    } finally {
      page.cleanup();
    }
  } catch {
    return {};
  }
}

/** Extracts all lossless embedded tab-system bitmaps across a PDF document. */
export async function extractEmbeddedPdfSystems(
  pdf: PDFDocumentProxy,
  opsPaintImageXObject: number,
  onPage?: (pageNum: number, totalPages: number) => void,
): Promise<ExtractedSystemImage[]> {
  const systems: ExtractedSystemImage[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    onPage?.(p, pdf.numPages);
    const page = await pdf.getPage(p);
    try {
      const opList = await page.getOperatorList();
      const seen = new Set<string>();

      for (let i = 0; i < opList.fnArray.length; i++) {
        if (opList.fnArray[i] !== opsPaintImageXObject) continue;
        const objName = String(opList.argsArray[i]?.[0] ?? '');
        if (!objName || seen.has(objName)) continue;
        seen.add(objName);

        const img = (await resolvePdfObj(page, objName)) as
          | { width?: number; height?: number; data?: Uint8ClampedArray | Uint8Array; kind?: number; bitmap?: ImageBitmap }
          | null;
        if (!img || !img.width || !img.height) continue;
        if (img.width < MIN_SYSTEM_WIDTH || img.height < MIN_SYSTEM_HEIGHT) continue;
        if (img.width / img.height < MIN_SYSTEM_ASPECT) continue;

        if (img.data) {
          const gray = rgbLikeToGray(img.data, img.width, img.height, img.kind ?? 2);
          systems.push({ pageNumber: p, width: img.width, height: img.height, gray });
        } else if (img.bitmap && typeof document !== 'undefined') {
          const canvas = document.createElement('canvas');
          try {
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img.bitmap, 0, 0);
              const rgba = ctx.getImageData(0, 0, img.width, img.height).data;
              systems.push({
                pageNumber: p,
                width: img.width,
                height: img.height,
                gray: rgbLikeToGray(rgba, img.width, img.height, 3),
              });
            }
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
      }
    } finally {
      page.cleanup();
    }
  }

  return systems;
}

/** Fallback page rasterizer when a PDF contains scanned pages rather than per-system XObjects. */
export async function rasterizePdfPagesToSystems(
  pdf: PDFDocumentProxy,
  onPage?: (pageNum: number, totalPages: number) => void,
): Promise<ExtractedSystemImage[]> {
  if (typeof document === 'undefined') return [];
  const systems: ExtractedSystemImage[] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    onPage?.(p, pdf.numPages);
    const page = await pdf.getPage(p);
    try {
      const viewport = page.getViewport({ scale: 2.2 });
      const canvas = document.createElement('canvas');
      try {
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const detected = detectTabSystemsInRgba(rgba, canvas.width, canvas.height);

        for (const sys of detected) {
          const gap = sys.lineSpacing;
          const y0 = Math.max(0, Math.round(sys.lineYs[0] - gap * 1.4));
          const y1 = Math.min(canvas.height, Math.round(sys.lineYs[5] + gap * 4.5));
          const cropH = Math.max(1, y1 - y0);
          const gray = new Uint8Array(canvas.width * cropH);
          for (let y = 0; y < cropH; y++) {
            const srcRow = (y0 + y) * canvas.width * 4;
            const dstRow = y * canvas.width;
            for (let x = 0; x < canvas.width; x++) {
              const idx = srcRow + x * 4;
              gray[dstRow + x] = Math.round((rgba[idx]! + rgba[idx + 1]! + rgba[idx + 2]!) / 3);
            }
          }
          systems.push({ pageNumber: p, width: canvas.width, height: cropH, gray });
        }
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    } finally {
      page.cleanup();
    }
  }
  return systems;
}
