/** Pixel-level guitar and bass TAB staff detection and visual guides. */
import {
  getDefaultTuningForStringCount,
  getTuningStringLabels,
  type GuitarStringCount,
  type GuitarTuningConfig,
} from '../domain/tuning';
import { groupRasterStaffLines } from './tabImport/rasterTabGeometry';

export interface DetectedTabSystem {
  /** String centers from the top (string 1) to the bottom of the staff. */
  lineYs: number[];
  /** Leftmost & rightmost X coordinates of the horizontal staff lines. */
  staffLeftX: number;
  staffRightX: number;
  /** Inclusive vertical crop bounds [cropTopY, cropBottomY] including section/articulations above and stems/P.M. below. */
  cropTopY: number;
  cropBottomY: number;
  /** Average vertical spacing between adjacent strings (px). */
  lineSpacing: number;
}

const STRING_COLORS = [
  { color: 'Blue', hex: '#2563eb', tint: 'rgba(37, 99, 235, 0.28)' },
  { color: 'Green', hex: '#16a34a', tint: 'rgba(22, 163, 74, 0.28)' },
  { color: 'Gold', hex: '#ca8a04', tint: 'rgba(202, 138, 4, 0.30)' },
  { color: 'Purple', hex: '#9333ea', tint: 'rgba(147, 51, 234, 0.30)' },
  { color: 'Teal', hex: '#0891b2', tint: 'rgba(8, 145, 178, 0.30)' },
  { color: 'Red', hex: '#dc2626', tint: 'rgba(220, 38, 38, 0.30)' },
  { color: 'Orange', hex: '#ea580c', tint: 'rgba(234, 88, 12, 0.30)' },
  { color: 'Pink', hex: '#db2777', tint: 'rgba(219, 39, 119, 0.30)' },
];

export function getStringGuideStyles(tuning: GuitarTuningConfig) {
  return getTuningStringLabels(tuning).map((pitch, i) => ({
    ...STRING_COLORS[i]!,
    num: i + 1,
    label: `${i + 1}:${pitch}`,
  }));
}

/**
 * Scans an RGBA pixel buffer to locate guitar and bass TAB staves on the image.
 * Works on both full PDF pages (containing 4-8 systems) and individual extracted system strips.
 */
export function detectTabSystemsInRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  expectedCount?: GuitarStringCount,
): DetectedTabSystem[] {
  if (width < 120 || height < 40) return [];

  // 1. Measure dark-pixel horizontal coverage per row (staff lines are dark gray/black spans across >= 55% of width)
  const rawRows: Array<{ y: number; minX: number; maxX: number; coverage: number }> = [];
  const darkThreshold = 215; // catches anti-aliased light gray staff lines on white background

  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    let darkCount = 0;
    let minX = width;
    let maxX = 0;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x * 4;
      const lum = (rgba[idx]! * 77 + rgba[idx + 1]! * 150 + rgba[idx + 2]! * 29) >> 8;
      if (lum < darkThreshold) {
        darkCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    const coverage = darkCount / width;
    const spanRatio = (maxX - minX) / width;
    // Accept both full-width 4-bar systems and short final 1-bar coda systems (e.g. bar 259 of a song)
    if (coverage >= 0.08 && spanRatio >= 0.11 && darkCount / Math.max(1, maxX - minX + 1) >= 0.52) {
      rawRows.push({ y, minX, maxX, coverage });
    }
  }

  // 2. Collapse multi-pixel thick lines into single row centers, rejecting thick filled beams (> 5px tall)
  const lines: Array<{ y: number; lx: number; rx: number }> = [];
  let i = 0;
  while (i < rawRows.length) {
    let j = i;
    while (j + 1 < rawRows.length && rawRows[j + 1]!.y <= rawRows[j]!.y + 1) {
      j++;
    }
    const thickness = rawRows[j]!.y - rawRows[i]!.y + 1;
    if (thickness <= 5) {
      let best = rawRows[i]!;
      let weightedY = 0;
      let totalW = 0;
      for (let k = i; k <= j; k++) {
        const r = rawRows[k]!;
        if (r.coverage > best.coverage) best = r;
        weightedY += r.y * r.coverage;
        totalW += r.coverage;
      }
      lines.push({
        y: Math.round(weightedY / Math.max(1e-6, totalW)),
        lx: best.minX,
        rx: best.maxX,
      });
    }
    i = j + 1;
  }

  const groups = groupRasterStaffLines(
    lines, Math.max(5, height * 0.004), Math.min(80, height * 0.16), expectedCount,
  );
  const systems = groups.map(({ staffYs, lx, rx, gap }) => ({
    lineYs: staffYs,
    staffLeftX: lx,
    staffRightX: rx,
    cropTopY: Math.max(0, staffYs[0]! - Math.round(gap * 3.8)),
    cropBottomY: Math.min(height - 1, staffYs.at(-1)! + Math.round(gap * 5.2)),
    lineSpacing: gap,
  }));

  // Refine vertical crop boundaries between consecutive systems so adjacent rows never overlap or clip P.M./section headers
  for (let s = 0; s < systems.length - 1; s++) {
    const cur = systems[s]!;
    const next = systems[s + 1]!;
    if (cur.cropBottomY >= next.cropTopY) {
      // Leave a little more space for rhythm beams below than for section names above.
      const bottom = cur.lineYs.at(-1)!;
      const splitY = bottom + Math.round((next.lineYs[0]! - bottom) * 0.56);
      cur.cropBottomY = splitY;
      next.cropTopY = splitY + 1;
    }
  }

  return systems;
}

/** Label the same string numbers and pitches used in the transcription prompt. */
export function renderAnnotatedSystemsCanvas(
  sourceCanvas: HTMLCanvasElement,
  systems: readonly DetectedTabSystem[],
  tuning?: GuitarTuningConfig,
): HTMLCanvasElement {
  if (!systems.length) return sourceCanvas;
  const count = systems[0]!.lineYs.length as GuitarStringCount;
  const resolved = tuning ?? getDefaultTuningForStringCount(count);
  if (systems.some((sys) => sys.lineYs.length !== resolved.stringCount)) return sourceCanvas;
  const guides = getStringGuideStyles(resolved);
  const srcW = sourceCanvas.width;
  const legendH = 38;
  const marginX = 58;
  const gapBetweenSystems = 14;

  let totalContentH = 0;
  for (const sys of systems) {
    totalContentH += sys.cropBottomY - sys.cropTopY + 1;
  }
  totalContentH += Math.max(0, systems.length - 1) * gapBetweenSystems;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = srcW + marginX * 2;
  outCanvas.height = legendH + totalContentH + 10;

  const ctx = outCanvas.getContext('2d');
  if (!ctx) return sourceCanvas;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);

  // Top legend bar
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, outCanvas.width, legendH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, legendH - 0.5);
  ctx.lineTo(outCanvas.width, legendH - 0.5);
  ctx.stroke();

  ctx.font = 'bold 14px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#0f172a';
  const showTitle = outCanvas.width >= 186 + guides.length * 68;
  if (showTitle) ctx.fillText('STRING LINE GUIDE:', 16, legendH / 2);
  let lx = showTitle ? 186 : 8;
  const stride = Math.min(82, (outCanvas.width - lx) / guides.length);
  for (const st of guides) {
    ctx.fillStyle = st.hex;
    if (stride >= 60) {
      ctx.fillRect(lx, legendH / 2 - 5, 16, 10);
      ctx.fillStyle = '#0f172a';
      ctx.fillText(st.label, lx + 22, legendH / 2);
    } else {
      ctx.fillText(st.label, lx, legendH / 2, stride - 2);
    }
    lx += stride;
  }

  let destY = legendH + 4;
  for (const sys of systems) {
    const sliceH = sys.cropBottomY - sys.cropTopY + 1;
    ctx.drawImage(sourceCanvas, 0, sys.cropTopY, srcW, sliceH, marginX, destY, srcW, sliceH);

    const fontPx = Math.max(11, Math.min(15, Math.round(sys.lineSpacing * 0.58)));
    ctx.font = `bold ${fontPx}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textBaseline = 'middle';

    for (let sIdx = 0; sIdx < guides.length; sIdx++) {
      const style = guides[sIdx]!;
      const y = destY + (sys.lineYs[sIdx]! - sys.cropTopY);

      // Subtle translucent color guide right along the horizontal string line (digits remain 100% legible)
      ctx.fillStyle = style.tint;
      ctx.fillRect(marginX + sys.staffLeftX, y - 2, sys.staffRightX - sys.staffLeftX, 4);

      // Crisp left & right edge string-number callouts
      ctx.fillStyle = style.hex;
      ctx.textAlign = 'right';
      ctx.fillText(style.label, marginX - 6, y);
      ctx.textAlign = 'left';
      ctx.fillText(style.label, marginX + srcW + 6, y);
    }

    ctx.textAlign = 'left';
    destY += sliceH + gapBetweenSystems;
  }

  return outCanvas;
}
