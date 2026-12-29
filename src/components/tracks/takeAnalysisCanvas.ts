/**
 * High-DPI Canvas renderer for Recorded Take Analysis (DI waveform vs. beat grid & rest stops).
 * Uses non-color shape/pattern encodings (arrows, dashed caps, diagonal cross-hatch) for WCAG 1.4.1.
 */

import type { EffectiveBeat } from '../../tracks/beatMapMath';
import type { CapturedDiEnvelope } from '../../tracks/diEnvelopeRecorder';
import {
  shiftBinSongTime,
  type TakeTimingAnalysisResult,
} from '../../tracks/takeTimingAnalysis';
import { resolveCanvasTokens } from '../../utils/canvasColors';

export interface TakeAnalysisPalette {
  readonly bg: string;
  readonly panel: string;
  readonly border: string;
  readonly text: string;
  readonly muted: string;
  readonly accent: string;
  readonly success: string;
  readonly warning: string;
  readonly danger: string;
  readonly info: string;
}

export function readTakeAnalysisPalette(el: HTMLElement): TakeAnalysisPalette {
  return resolveCanvasTokens(el, {
    bg: ['--surface-sunken', '#0a0b0e'],
    panel: ['--surface-panel', '#14161c'],
    border: ['--border-subtle', '#262b38'],
    text: ['--text-primary', '#ededf0'],
    muted: ['--text-secondary', '#a1a1aa'],
    accent: ['--accent-primary', '#818cf8'],
    success: ['--status-success', '#34d399'],
    warning: ['--status-warning', '#fbbf24'],
    danger: ['--status-danger', '#f87171'],
    info: ['--status-info', '#38bdf8'],
  });
}

export function drawTakeAnalysisCanvas(
  canvas: HTMLCanvasElement,
  palette: TakeAnalysisPalette,
  envelope: CapturedDiEnvelope,
  effectiveBeats: readonly EffectiveBeat[],
  analysis: TakeTimingAnalysisResult,
  viewStartSec: number,
  viewEndSec: number,
): void {
  const width = Math.max(280, Math.round(canvas.clientWidth || 720));
  const height = Math.max(180, Math.round(canvas.clientHeight || 220));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const spanSec = Math.max(0.5, viewEndSec - viewStartSec);
  const timeToX = (sec: number) => ((sec - viewStartSec) / spanSec) * width;
  const padTop = 26;
  const padBottom = 26;
  const plotTop = padTop;
  const plotBottom = height - padBottom;
  const plotHeight = plotBottom - plotTop;
  const midY = plotTop + plotHeight * 0.54;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  // 1. Flagged bar shading (with subtle top strip)
  for (const bar of analysis.bars) {
    if (bar.endSec < viewStartSec || bar.startSec > viewEndSec) continue;
    if (bar.issues.length === 0) continue;
    const x0 = Math.max(0, timeToX(bar.startSec));
    const x1 = Math.min(width, timeToX(bar.endSec));
    const hasBleed = bar.issues.includes('mute-bleed');
    const color = hasBleed ? palette.danger : palette.warning;
    ctx.save();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.1;
    ctx.fillRect(x0, plotTop, Math.max(1, x1 - x0), plotHeight);
    ctx.globalAlpha = 0.85;
    ctx.fillRect(x0, plotTop, Math.max(1, x1 - x0), 3);
    ctx.restore();
  }

  // 2. Rest-stop windows with diagonal cross-hatch pattern (non-color encoding for WCAG 1.4.1)
  for (const rest of analysis.restWindows) {
    if (rest.endSec < viewStartSec || rest.startSec > viewEndSec) continue;
    const x0 = Math.max(0, timeToX(rest.startSec));
    const x1 = Math.min(width, timeToX(rest.endSec));
    const rw = Math.max(2, x1 - x0);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, plotTop, rw, plotHeight);
    ctx.clip();
    ctx.fillStyle = palette.info;
    ctx.globalAlpha = 0.08;
    ctx.fillRect(x0, plotTop, rw, plotHeight);
    ctx.strokeStyle = palette.info;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = 1;
    for (let sx = x0 - plotHeight; sx < x1 + plotHeight; sx += 8) {
      ctx.beginPath();
      ctx.moveTo(sx, plotBottom);
      ctx.lineTo(sx + plotHeight, plotTop);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Beat & bar gridlines
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  for (const beat of effectiveBeats) {
    if (beat.time < viewStartSec || beat.time > viewEndSec) continue;
    const x = Math.round(timeToX(beat.time)) + 0.5;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, plotTop);
    ctx.lineTo(x, plotBottom);
    ctx.strokeStyle = beat.isDownbeat ? palette.accent : palette.border;
    ctx.globalAlpha = beat.isDownbeat ? 0.72 : 0.45;
    ctx.lineWidth = beat.isDownbeat ? 1.5 : 1;
    ctx.stroke();
    if (beat.isDownbeat) {
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = palette.muted;
      ctx.fillText(`B${beat.barIndex + 1}`, Math.min(width - 28, x + 3), 16);
    }
    ctx.restore();
  }

  // Center baseline
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, midY);
  ctx.lineTo(width, midY);
  ctx.stroke();

  // 4. Shifted DI waveform envelope (downsampled cleanly to pixel columns)
  const colPeaks = new Float32Array(width);
  const colRms = new Float32Array(width);
  for (const bin of envelope.bins) {
    const t = shiftBinSongTime(bin, analysis.delayOffsetMs);
    if (t < viewStartSec || t > viewEndSec) continue;
    const px = Math.min(width - 1, Math.max(0, Math.floor(timeToX(t))));
    if (bin.peak > colPeaks[px]!) colPeaks[px] = bin.peak;
    if (bin.rms > colRms[px]!) colRms[px] = bin.rms;
  }

  const maxAmpPx = plotHeight * 0.44;
  ctx.fillStyle = palette.accent;
  for (let x = 0; x < width; x += 1) {
    const p = colPeaks[x]!;
    if (p <= 0.004) continue;
    const h = Math.max(1.5, Math.min(maxAmpPx, p * maxAmpPx * 1.15));
    ctx.globalAlpha = 0.42;
    ctx.fillRect(x, midY - h, 1, h * 2);
    const r = colRms[x]!;
    if (r > 0.004) {
      const rh = Math.max(1, Math.min(h, r * maxAmpPx * 1.15));
      ctx.globalAlpha = 0.82;
      ctx.fillRect(x, midY - rh, 1, rh * 2);
    }
  }
  ctx.globalAlpha = 1;

  // 5. Onset markers with non-color directional arrows & dashed hollow caps for weak strokes
  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  for (const onset of analysis.onsets) {
    if (onset.songTimeSec < viewStartSec || onset.songTimeSec > viewEndSec) continue;
    const x = timeToX(onset.songTimeSec);
    const markerY = plotBottom + 14;
    if (onset.status === 'locked') {
      ctx.fillStyle = palette.success;
      ctx.beginPath();
      ctx.arc(x, markerY - 3, 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (onset.status === 'early') {
      ctx.fillStyle = palette.info;
      ctx.fillText('←', x, markerY);
    } else {
      ctx.fillStyle = palette.warning;
      ctx.fillText('→', x, markerY);
    }

    if (onset.isWeakAttack) {
      ctx.save();
      ctx.strokeStyle = palette.danger;
      ctx.setLineDash([2, 2]);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(x, midY - Math.min(maxAmpPx, onset.peak * maxAmpPx * 1.15), 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore();
}
