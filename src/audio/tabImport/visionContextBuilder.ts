/**
 * LEGATO 2-inspired Vision OMR context builders & image-chunk normalizers:
 *  - Dark-mode screenshot auto-inversion onto crisp white staves
 *  - OMR-as-Context (§2.5): runs zero-cost local `rasterTabOmr` (95% raw fret+string F1)
 *    and formats a compact per-bar fret/string anchor draft alongside the image
 *  - Prior-strip carry-over (§2.2): formats the last 1–2 transcribed bars so bar numbers,
 *    tempo, meter, section headers, and cross-system ties stay coherent across strips
 */
import type { StructuredBarInput, TabBar } from '../../domain/tabModel';
import type { GuitarStringCount, GuitarTuningConfig } from '../../domain/tuning';
import {
  detectTabSystemsInRgba,
  renderAnnotatedSystemsCanvas,
  type DetectedTabSystem,
} from '../tabImageAnnotator';
import { extractBarsFromGrayscaleSystem } from './rasterTabOmr';

const DARK_MODE_LUMA_THRESHOLD = 115;
const MAX_IMAGE_WIDTH = 2048;
const MAX_PRIOR_CONTEXT_BARS = 2;

export interface VisionStripChunk {
  readonly base64Png: string;
  readonly label: string;
  readonly pageNumber: number;
  readonly omrContext?: string;
  readonly detectedStringCount?: GuitarStringCount;
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** Returns true when a tab screenshot uses a dark background (e.g. Songsterr/UG dark theme). */
export function isDarkModeRgba(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): boolean {
  const totalPixels = width * height;
  if (totalPixels === 0) return false;
  const step = Math.max(1, Math.floor(totalPixels / 2000));
  let lumaSum = 0;
  let sampled = 0;
  for (let p = 0; p < totalPixels; p += step) {
    const idx = p * 4;
    lumaSum += (rgba[idx]! * 77 + rgba[idx + 1]! * 150 + rgba[idx + 2]! * 29) >> 8;
    sampled += 1;
  }
  return sampled > 0 && lumaSum / sampled < DARK_MODE_LUMA_THRESHOLD;
}

/** Inverts a dark-mode canvas onto a light background so staff detection & OMR operate uniformly. */
function invertCanvasToLightMode(source: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d');
  if (!ctx) {
    releaseCanvas(out);
    return source;
  }
  ctx.drawImage(source, 0, 0);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 255 - d[i]!;
    d[i + 1] = 255 - d[i + 1]!;
    d[i + 2] = 255 - d[i + 2]!;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

function rgbaToGrayscaleCrop(
  rgba: Uint8ClampedArray,
  width: number,
  topY: number,
  bottomY: number,
): { gray: Uint8Array; height: number } {
  const height = Math.max(1, bottomY - topY + 1);
  const gray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const srcRow = (topY + y) * width * 4;
    const dstRow = y * width;
    for (let x = 0; x < width; x++) {
      const idx = srcRow + x * 4;
      gray[dstRow + x] = (rgba[idx]! * 77 + rgba[idx + 1]! * 150 + rgba[idx + 2]! * 29) >> 8;
    }
  }
  return { gray, height };
}

/** Formats local deterministic `rasterTabOmr` bars into a compact fret/string anchor draft for Gemini. */
export function formatLocalOmrDraft(
  bars: readonly StructuredBarInput[],
  lowConfidenceCount = 0,
): string | undefined {
  if (bars.length === 0) return undefined;
  const lines: string[] = [];
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i]!;
    const notes = bar.notes ?? [];
    if (notes.length === 0) {
      lines.push(`Bar ${i + 1}: (rest/empty)`);
      continue;
    }
    // Group notes by step so stacked chords appear as `4:7+5:7+6:5`
    const byStep = new Map<number, string[]>();
    for (const n of notes) {
      const tag = `${n.s}:${n.dead ? 'X' : n.f}${n.tie ? '~' : ''}${n.k === 'pm' ? '(pm)' : ''}`;
      const list = byStep.get(n.t) ?? [];
      list.push(tag);
      byStep.set(n.t, list);
    }
    const events = Array.from(byStep.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, list]) => list.join('+'))
      .join(' ');
    lines.push(`Bar ${i + 1}: ${events}`);
  }
  if (lowConfidenceCount > 0) {
    lines.push(`(Note: ${lowConfidenceCount} glyph(s) had low local CNN confidence — verify closely against image.)`);
  }
  return lines.join('\n');
}

/** Runs local `rasterTabOmr` on a slice of detected systems to produce OMR-as-Context anchor text. */
function extractOmrContextForSlice(
  rgba: Uint8ClampedArray,
  width: number,
  systems: readonly DetectedTabSystem[],
): string | undefined {
  const allBars: StructuredBarInput[] = [];
  let lowConf = 0;
  let nextBarNo = 1;
  for (const sys of systems) {
    const { gray, height } = rgbaToGrayscaleCrop(rgba, width, sys.cropTopY, sys.cropBottomY);
    const count = sys.lineYs.length as GuitarStringCount;
    const omr = extractBarsFromGrayscaleSystem(gray, width, height, nextBarNo, count);
    if (omr.stringCount !== count) return undefined;
    allBars.push(...omr.bars);
    nextBarNo += omr.bars.length;
    lowConf += omr.lowConfidenceCount;
  }
  return formatLocalOmrDraft(allBars, lowConf);
}

/**
 * Formats compact left-truncated prior-strip context (LEGATO 2 §2.2) from the last 1–2 bars
 * transcribed in earlier chunks so bar numbers, BPM, meter, section, and cross-system ties carry over.
 */
export function formatPriorStripContext(
  priorBars: readonly TabBar[],
  activeBpm?: number,
): string | undefined {
  if (priorBars.length === 0) return undefined;

  const tail = priorBars.slice(-MAX_PRIOR_CONTEXT_BARS);
  let lastSection: string | undefined;
  let lastBpm = activeBpm;
  for (let i = priorBars.length - 1; i >= 0; i--) {
    const b = priorBars[i]!;
    if (!lastSection && b.section) lastSection = b.section;
    if (!lastBpm && b.bpm) lastBpm = b.bpm;
    if (lastSection && lastBpm) break;
  }

  const lastBar = tail[tail.length - 1]!;
  const headerParts: string[] = [
    `Last bar transcribed: #${lastBar.barNumber ?? priorBars.length}`,
    `meter=${lastBar.beats ?? 4}/${lastBar.beatType ?? 4}`,
    `steps=${lastBar.stepsPerBar}`,
  ];
  if (lastBpm) headerParts.push(`active_bpm=${lastBpm}`);
  if (lastSection) headerParts.push(`active_section="${lastSection}"`);

  const lines = [headerParts.join(', ')];
  const lastActiveCol = [...lastBar.columns].reverse().find((c) => c.notes.length > 0);
  if (lastActiveCol) {
    const trailingNotes = lastActiveCol.notes
      .map((n) => `s${n.stringIndex + 1}:f${n.fret}`)
      .join(', ');
    lines.push(`Trailing notes at end of last bar (step ${lastActiveCol.stepInBar}/${lastBar.stepsPerBar}): ${trailingNotes}`);
  }
  return lines.join('\n');
}

/**
 * Detects TAB systems on a rendered canvas (inverting dark-mode screenshots automatically),
 * builds color-annotated PNG strips, and attaches zero-cost local `rasterTabOmr` drafts.
 */
export function buildAnnotatedChunksFromCanvas(
  rawCanvas: HTMLCanvasElement,
  pageNumber: number,
  systemsPerChunk: number,
  labelPrefix: string,
  tuning?: GuitarTuningConfig,
): VisionStripChunk[] {
  const rawCtx = rawCanvas.getContext('2d');
  if (!rawCtx) return [];

  const rawData = rawCtx.getImageData(0, 0, rawCanvas.width, rawCanvas.height);
  const isDark = isDarkModeRgba(rawData.data, rawCanvas.width, rawCanvas.height);
  const workCanvas = isDark ? invertCanvasToLightMode(rawCanvas) : rawCanvas;

  try {
    const imgData =
      workCanvas === rawCanvas
        ? rawData
        : workCanvas.getContext('2d')?.getImageData(0, 0, workCanvas.width, workCanvas.height);
    if (!imgData) return [];

    const systems = detectTabSystemsInRgba(
      imgData.data, workCanvas.width, workCanvas.height, tuning?.stringCount,
    );
    const count = (tuning?.stringCount ?? systems[0]?.lineYs.length) as GuitarStringCount | undefined;
    const mismatch = systems.some((s) => s.lineYs.length !== count);

    if (systems.length === 0 || mismatch) {
      const dataUrl = workCanvas.toDataURL('image/png');
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx < 0) return [];
      // Keep the whole page intact if the detected systems disagree with the selected tuning.
      const omr = mismatch ? undefined : extractBarsFromGrayscaleSystem(
        rgbaToGrayscaleCrop(imgData.data, workCanvas.width, 0, workCanvas.height - 1).gray,
        workCanvas.width,
        workCanvas.height,
        1,
        tuning?.stringCount,
      );
      return [
        {
          base64Png: dataUrl.slice(commaIdx + 1),
          label: labelPrefix,
          pageNumber,
          omrContext: omr && (!tuning || tuning.stringCount === omr.stringCount)
            ? formatLocalOmrDraft(omr.bars, omr.lowConfidenceCount) : undefined,
          ...(!mismatch && omr?.stringCount ? { detectedStringCount: omr.stringCount } : {}),
        },
      ];
    }

    const chunks: VisionStripChunk[] = [];
    for (let s = 0; s < systems.length; s += systemsPerChunk) {
      const slice = systems.slice(s, s + systemsPerChunk);
      const annotated = renderAnnotatedSystemsCanvas(workCanvas, slice, tuning);
      try {
        const dataUrl = annotated.toDataURL('image/png');
        const commaIdx = dataUrl.indexOf(',');
        if (commaIdx < 0) continue;
        chunks.push({
          base64Png: dataUrl.slice(commaIdx + 1),
          label: `${labelPrefix} sys ${s + 1}–${s + slice.length}`,
          pageNumber,
          omrContext: extractOmrContextForSlice(imgData.data, workCanvas.width, slice),
          ...(count ? { detectedStringCount: count } : {}),
        });
      } finally {
        if (annotated !== workCanvas) releaseCanvas(annotated);
      }
    }
    return chunks;
  } finally {
    if (workCanvas !== rawCanvas) releaseCanvas(workCanvas);
  }
}

/** Decode once per pass at the same resolution for tuning inspection and transcription. */
export async function renderTabImageToCanvas(file: File): Promise<HTMLCanvasElement | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode tab image.'));
      el.src = url;
    });
    const scale = Math.min(2.0, MAX_IMAGE_WIDTH / Math.max(1, img.naturalWidth));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      releaseCanvas(canvas);
      return null;
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function renderAnnotatedImageChunks(
  file: File,
  systemsPerChunk = 2,
  tuning?: GuitarTuningConfig,
): Promise<VisionStripChunk[] | null> {
  const canvas = await renderTabImageToCanvas(file);
  if (!canvas) return null;
  try {
    return buildAnnotatedChunksFromCanvas(canvas, 1, systemsPerChunk, 'img', tuning);
  } finally {
    releaseCanvas(canvas);
  }
}
