import { formatTrackTime } from '../../tracks/audioWaveforms';
import type { EffectiveBeat } from '../../tracks/beatMapMath';
import {
  chooseRulerTickIntervalSec,
  type TimelineViewportWindow,
} from '../../tracks/timelineViewportMath';

const RULER_HEIGHT_PX = 22;

export interface MasterWaveformCache {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly unplayed: HTMLCanvasElement;
  readonly played: HTMLCanvasElement;
}

export interface MinimapCache {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly base: HTMLCanvasElement;
}

export interface TimelinePalette {
  readonly isLight: boolean;
  readonly accent: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
}

const DARK_TIMELINE_PALETTE: TimelinePalette = {
  isLight: false,
  accent: '#7a85ff',
  textPrimary: '#f4f4f5',
  textSecondary: 'rgba(212, 212, 216, 0.72)',
};

function resolveCssColorForCanvas(el: HTMLElement, varName: string, fallback: string): string {
  const host = el.parentElement ?? document.body;
  if (!host) return fallback;
  const probe = document.createElement('span');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.style.color = `var(${varName})`;
  host.appendChild(probe);
  try {
    const computed = getComputedStyle(probe).color;
    return computed && !computed.includes('light-dark(') ? computed : fallback;
  } finally {
    probe.remove();
  }
}

export function readTimelinePalette(el: HTMLElement | null): TimelinePalette {
  if (!el || typeof window === 'undefined') return DARK_TIMELINE_PALETTE;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content ?? 'light dark';
  const isLight =
    meta === 'light' ||
    (meta === 'light dark' && !window.matchMedia('(prefers-color-scheme: dark)').matches);
  return {
    isLight,
    accent: resolveCssColorForCanvas(el, '--accent-primary', isLight ? '#4f5ae8' : '#7a85ff'),
    textPrimary: resolveCssColorForCanvas(el, '--text-primary', isLight ? '#18181b' : '#f4f4f5'),
    textSecondary: resolveCssColorForCanvas(
      el,
      '--text-secondary',
      isLight ? '#52525b' : 'rgba(212, 212, 216, 0.72)',
    ),
  };
}

/** Pre-renders the static full-song overview minimap (peaks, loop/chapter shades, chapter dividers, zoom frame). */
export function buildMinimapStaticLayer(
  width: number,
  height: number,
  dpr: number,
  peaks: Float32Array | undefined,
  highlightRatios: readonly (readonly [number, number])[],
  viewWindow: TimelineViewportWindow,
  chapterDividerRatios?: readonly number[],
  palette: TimelinePalette = DARK_TIMELINE_PALETTE,
): MinimapCache | null {
  const pxW = Math.max(1, Math.round(width * dpr));
  const pxH = Math.max(1, Math.round(height * dpr));
  const base = document.createElement('canvas');
  base.width = pxW;
  base.height = pxH;
  const ctx = base.getContext('2d');
  if (!ctx) return null;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const source = peaks ?? new Float32Array(180).fill(0.16);
  const bars = Math.max(60, Math.floor(width / 2.5));
  const slot = width / bars;
  const midY = height / 2;

  for (let i = 0; i < bars; i++) {
    const idx0 = Math.floor((i / bars) * source.length);
    const idx1 = Math.max(idx0 + 1, Math.ceil(((i + 1) / bars) * source.length));
    let peak = 0;
    for (let k = idx0; k < idx1; k++) {
      const v = source[k] ?? 0;
      if (v > peak) peak = v;
    }
    const barH = Math.max(2, peak * (height - 6));
    const ratio = i / bars;
    const inView = ratio >= viewWindow.startRatio && ratio <= viewWindow.endRatio;
    ctx.fillStyle = inView ? palette.accent : '#71717a';
    ctx.globalAlpha = inView ? 0.85 : 0.35;
    ctx.fillRect(i * slot, midY - barH / 2, Math.max(1, slot - 0.8), barH);
  }

  for (const [s, e] of highlightRatios) {
    ctx.fillStyle = palette.accent;
    ctx.globalAlpha = 0.28;
    ctx.fillRect(s * width, 0, Math.max(2, (e - s) * width), height);
  }

  if (chapterDividerRatios && chapterDividerRatios.length > 0) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = palette.isLight ? 'rgba(24, 24, 27, 0.2)' : 'rgba(255, 255, 255, 0.22)';
    for (const ratio of chapterDividerRatios) {
      if (ratio <= 0.002 || ratio >= 0.998) continue;
      ctx.fillRect(Math.round(ratio * width), 0, 1, height);
    }
  }

  const vx = viewWindow.startRatio * width;
  const vw = Math.max(14, (viewWindow.endRatio - viewWindow.startRatio) * width);
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(122, 133, 255, 0.14)';
  ctx.fillRect(vx, 0, vw, height);
  ctx.strokeStyle = 'rgba(147, 156, 255, 0.85)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(vx + 0.75, 0.75, Math.max(1, vw - 1.5), height - 1.5);

  return { width, height, dpr, base };
}

/** Blits the cached overview minimap plus the 1.5px playhead needle without reallocating GPU storage. */
export function compositeMinimapFrame(
  canvas: HTMLCanvasElement,
  cache: MinimapCache,
  progressRatio: number,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { width, height, dpr, base } = cache;
  if (base.width <= 0 || base.height <= 0) return;
  if (canvas.width !== base.width || canvas.height !== base.height) {
    canvas.width = base.width;
    canvas.height = base.height;
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, base.width, base.height);
  ctx.drawImage(base, 0, 0);

  if (progressRatio > 0 && progressRatio < 1) {
    const playheadColor = resolveCssColorForCanvas(canvas, '--text-primary', '#f4f4f5');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = playheadColor;
    ctx.fillRect(progressRatio * width, 0, 1.5, height);
  }
}

function paintMasterBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  duration: number,
  viewWindow: TimelineViewportWindow,
  effectiveBeats: readonly EffectiveBeat[],
  downbeatRatios?: readonly number[],
  palette: TimelinePalette = DARK_TIMELINE_PALETTE,
): { readonly viewSpan: number; readonly waveTop: number; readonly waveHeight: number; readonly midY: number } {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const viewSpan = Math.max(0.001, viewWindow.endRatio - viewWindow.startRatio);
  const ratioToX = (r: number) => ((r - viewWindow.startRatio) / viewSpan) * width;
  const waveTop = RULER_HEIGHT_PX;
  const waveHeight = Math.max(24, height - waveTop);
  const midY = waveTop + waveHeight / 2;

  const hairline = palette.isLight ? 'rgba(24, 24, 27, 0.09)' : 'rgba(255, 255, 255, 0.08)';
  const rulerBg = palette.isLight ? 'rgba(24, 24, 27, 0.035)' : 'rgba(255, 255, 255, 0.025)';
  const tickStrong = palette.isLight ? 'rgba(24, 24, 27, 0.22)' : 'rgba(255, 255, 255, 0.16)';
  const tickFaint = palette.isLight ? 'rgba(24, 24, 27, 0.06)' : 'rgba(255, 255, 255, 0.045)';

  ctx.fillStyle = rulerBg;
  ctx.fillRect(0, 0, width, waveTop);
  ctx.fillStyle = hairline;
  ctx.fillRect(0, waveTop - 1, width, 1);

  if (duration > 0) {
    const visibleStartSec = viewWindow.startRatio * duration;
    const visibleEndSec = viewWindow.endRatio * duration;
    const visibleDuration = visibleEndSec - visibleStartSec;
    const tickStep = chooseRulerTickIntervalSec(visibleDuration, width, 84);
    const firstTick = Math.ceil(visibleStartSec / tickStep) * tickStep;

    ctx.font = '500 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    for (let t = firstTick; t <= visibleEndSec + 0.001; t += tickStep) {
      const x = ratioToX(t / duration);
      if (x < -10 || x > width + 10) continue;
      ctx.fillStyle = tickStrong;
      ctx.fillRect(x, waveTop - 6, 1, 6);
      ctx.fillStyle = tickFaint;
      ctx.fillRect(x, waveTop, 1, waveHeight);
      if (x < width - 34) {
        ctx.fillStyle = palette.textSecondary;
        ctx.fillText(formatTrackTime(t), x + 4, RULER_HEIGHT_PX / 2);
      }
    }
  }

  if (downbeatRatios && downbeatRatios.length > 0) {
    ctx.save();
    ctx.fillStyle = palette.accent;
    ctx.globalAlpha = palette.isLight ? 0.22 : 0.18;
    for (const ratio of downbeatRatios) {
      if (ratio < viewWindow.startRatio || ratio > viewWindow.endRatio) continue;
      ctx.fillRect(ratioToX(ratio), waveTop, 1, waveHeight);
    }
    ctx.restore();

    if (duration > 0 && effectiveBeats.length > 0) {
      const visibleDownbeats = effectiveBeats.filter(
        (b) =>
          b.isDownbeat &&
          b.time / duration >= viewWindow.startRatio &&
          b.time / duration <= viewWindow.endRatio,
      );
      const barPxAvg = visibleDownbeats.length > 1 ? width / visibleDownbeats.length : width;
      if (barPxAvg >= 36) {
        const barStep = barPxAvg >= 60 ? 1 : 2;
        ctx.save();
        ctx.font = '500 9.5px "JetBrains Mono", ui-monospace, monospace';
        ctx.fillStyle = palette.accent;
        ctx.globalAlpha = palette.isLight ? 0.85 : 0.72;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        for (const beat of visibleDownbeats) {
          if (beat.barIndex % barStep !== 0) continue;
          const x = ratioToX(beat.time / duration);
          if (x >= 2 && x <= width - 36) {
            ctx.fillText(`B${beat.barIndex + 1}`, x + 3, waveTop + 4);
          }
        }
        ctx.restore();
      }
    }
  }

  ctx.fillStyle = hairline;
  ctx.fillRect(0, midY, width, 1);

  return { viewSpan, waveTop, waveHeight, midY };
}

/** Pre-renders unplayed and played master waveform layers once per peak/zoom/resize change. */
export function buildMasterWaveformLayers(
  width: number,
  height: number,
  dpr: number,
  peaks: Float32Array | undefined,
  duration: number,
  viewWindow: TimelineViewportWindow,
  effectiveBeats: readonly EffectiveBeat[],
  downbeatRatios?: readonly number[],
  palette: TimelinePalette = DARK_TIMELINE_PALETTE,
): MasterWaveformCache | null {
  const pxW = Math.max(1, Math.round(width * dpr));
  const pxH = Math.max(1, Math.round(height * dpr));
  const unplayed = document.createElement('canvas');
  const played = document.createElement('canvas');
  unplayed.width = pxW;
  unplayed.height = pxH;
  played.width = pxW;
  played.height = pxH;

  const uCtx = unplayed.getContext('2d');
  const pCtx = played.getContext('2d');
  if (!uCtx || !pCtx) return null;

  const { viewSpan, waveHeight, midY } = paintMasterBackdrop(
    uCtx,
    width,
    height,
    dpr,
    duration,
    viewWindow,
    effectiveBeats,
    downbeatRatios,
    palette,
  );
  paintMasterBackdrop(
    pCtx,
    width,
    height,
    dpr,
    duration,
    viewWindow,
    effectiveBeats,
    downbeatRatios,
    palette,
  );

  const source = peaks ?? new Float32Array(200).fill(0.14);
  const totalLen = source.length;
  const barPitchPx = 2.6;
  const drawBars = Math.max(48, Math.floor(width / barPitchPx));
  const barSlot = width / drawBars;
  const barWidth = Math.max(1.2, barSlot - 0.9);
  const maxAmpHeight = Math.max(12, waveHeight - 16);

  for (let i = 0; i < drawBars; i++) {
    const r0 = viewWindow.startRatio + (i / drawBars) * viewSpan;
    const r1 = viewWindow.startRatio + ((i + 1) / drawBars) * viewSpan;
    const idx0 = Math.max(0, Math.min(totalLen - 1, Math.floor(r0 * totalLen)));
    const idx1 = Math.max(idx0 + 1, Math.min(totalLen, Math.ceil(r1 * totalLen)));

    let peak = 0;
    for (let k = idx0; k < idx1; k++) {
      const val = source[k] ?? 0;
      if (val > peak) peak = val;
    }

    const x = i * barSlot;
    const barHeight = Math.max(2.5, peak * maxAmpHeight);
    const y = midY - barHeight / 2;

    uCtx.fillStyle = palette.isLight ? '#71717a' : '#a1a1aa';
    uCtx.globalAlpha = palette.isLight ? 0.42 : 0.36;
    uCtx.fillRect(x, y, barWidth, barHeight);

    pCtx.fillStyle = palette.accent;
    pCtx.globalAlpha = 0.9;
    pCtx.fillRect(x, y, barWidth, barHeight);

    if (barHeight > 8) {
      const coreH = barHeight * 0.42;
      const coreY = midY - coreH / 2;
      uCtx.fillStyle = palette.isLight ? '#52525b' : '#e4e4e7';
      uCtx.globalAlpha = 0.22;
      uCtx.fillRect(x, coreY, barWidth, coreH);

      pCtx.fillStyle = palette.isLight ? '#ffffff' : '#c7ccff';
      pCtx.globalAlpha = 0.45;
      pCtx.fillRect(x, coreY, barWidth, coreH);
    }
  }

  uCtx.globalAlpha = 1;
  pCtx.globalAlpha = 1;
  return { width, height, dpr, unplayed, played };
}

/** Blits cached master waveform layers at the current playback ratio using 2 GPU `drawImage` calls. */
export function compositeMasterWaveformFrame(
  canvas: HTMLCanvasElement,
  cache: MasterWaveformCache,
  progressRatio: number,
  viewWindow: TimelineViewportWindow,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { unplayed, played } = cache;
  const targetW = unplayed.width;
  const targetH = unplayed.height;
  if (targetW <= 0 || targetH <= 0 || played.width <= 0 || played.height <= 0) return;
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(unplayed, 0, 0);

  const viewSpan = Math.max(0.001, viewWindow.endRatio - viewWindow.startRatio);
  const localRatio = (progressRatio - viewWindow.startRatio) / viewSpan;
  const playedPx = Math.max(0, Math.min(targetW, Math.round(localRatio * targetW)));

  if (playedPx > 0) {
    ctx.drawImage(played, 0, 0, playedPx, targetH, 0, 0, playedPx, targetH);
  }
}
