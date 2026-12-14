import { memo, startTransition, useCallback, useEffect, useRef, useState } from 'react';
import type { PlaybackTimeListener } from '../../tracks/useMultiTrackAudio';
import { resolveCanvasTokens } from '../../utils/canvasColors';
import { readTimelinePalette, stemWaveformColor } from './timelineCanvasRenderer';
import styles from '../../pages/TrackExtractionPage.module.css';

const CSS_VAR_RE = /^var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)$/;

function resolveStemCanvasColor(el: HTMLElement, color: string, fallback: string): string {
  const match = CSS_VAR_RE.exec(color.trim());
  if (!match) return color;
  const varName = match[1]!;
  const resolvedFallback = match[2]?.trim() || fallback;
  return resolveCanvasTokens(el.parentElement ?? el, {
    stem: [varName, resolvedFallback],
  }).stem;
}

interface WaveformCanvasProps {
  readonly peaks: Float32Array | undefined;
  readonly downbeatRatios?: readonly number[];
  readonly loopRatios?: readonly [number, number] | null;
  readonly duration: number;
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly viewStartRatio?: number;
  readonly viewEndRatio?: number;
  readonly color: string;
  readonly colorFallback?: string;
  readonly isInactive: boolean;
  readonly onSeekRatio: (ratio: number, snapToBar: boolean) => void;
  readonly onWheelNavigate?: (
    deltaX: number,
    deltaY: number,
    isZoomGesture: boolean,
    anchorRatio: number,
  ) => void;
}

function paintStaticStemWaveform(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  dpr: number,
  peaks: Float32Array | undefined,
  downbeatRatios: readonly number[] | undefined,
  loopRatios: readonly [number, number] | null | undefined,
  viewStartRatio: number,
  viewEndRatio: number,
  color: string,
  colorFallback: string,
  isInactive: boolean,
): void {
  const pxW = Math.max(1, Math.round(width * dpr));
  const pxH = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const palette = readTimelinePalette(canvas);
  const viewSpan = Math.max(0.001, viewEndRatio - viewStartRatio);
  const ratioToX = (songRatio: number) => ((songRatio - viewStartRatio) / viewSpan) * width;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  if (loopRatios) {
    const [startRatio, endRatio] = loopRatios;
    const visibleStart = Math.max(startRatio, viewStartRatio);
    const visibleEnd = Math.min(endRatio, viewEndRatio);
    if (visibleEnd > visibleStart) {
      const startX = ratioToX(visibleStart);
      const spanW = Math.max(2, ratioToX(visibleEnd) - startX);
      ctx.fillStyle = palette.accent;
      ctx.globalAlpha = isInactive ? 0.08 : 0.16;
      ctx.fillRect(startX, 0, spanW, height);
      ctx.globalAlpha = isInactive ? 0.25 : 1;
      if (startRatio >= viewStartRatio && startRatio <= viewEndRatio) {
        ctx.fillRect(ratioToX(startRatio), 0, 1.5, height);
      }
      if (endRatio >= viewStartRatio && endRatio <= viewEndRatio) {
        ctx.fillRect(ratioToX(endRatio) - 1.5, 0, 1.5, height);
      }
    }
  }

  if (downbeatRatios && downbeatRatios.length > 0) {
    ctx.fillStyle = palette.textSecondary;
    ctx.globalAlpha = isInactive ? 0.18 : 0.8;
    for (const ratio of downbeatRatios) {
      if (ratio < viewStartRatio || ratio > viewEndRatio) continue;
      ctx.fillRect(ratioToX(ratio), 0, 1, height);
    }
  }

  const sourcePeaks = peaks ?? new Float32Array(120).fill(0.14);
  const totalLen = sourcePeaks.length;
  const barPitchPx = 3;
  const drawBars = Math.max(32, Math.floor(width / barPitchPx));
  const barSlot = width / drawBars;
  const barWidth = Math.max(1.25, barSlot - 1.2);
  const midY = height / 2;

  const resolvedColor = resolveStemCanvasColor(canvas, color, colorFallback);
  ctx.fillStyle = stemWaveformColor(resolvedColor, palette);
  ctx.globalAlpha = isInactive ? 0.2 : 1;

  for (let i = 0; i < drawBars; i++) {
    const r0 = viewStartRatio + (i / drawBars) * viewSpan;
    const r1 = viewStartRatio + ((i + 1) / drawBars) * viewSpan;
    const idx0 = Math.max(0, Math.min(totalLen - 1, Math.floor(r0 * totalLen)));
    const idx1 = Math.max(idx0 + 1, Math.min(totalLen, Math.ceil(r1 * totalLen)));

    let peak = 0;
    for (let k = idx0; k < idx1; k++) {
      const val = sourcePeaks[k] ?? 0;
      if (val > peak) peak = val;
    }

    const x = i * barSlot;
    const barHeight = Math.max(2, peak * (height - 4));
    const y = midY - barHeight / 2;
    ctx.fillRect(x, y, barWidth, barHeight);
  }
  ctx.globalAlpha = 1;
}

/**
 * High-DPI stem waveform canvas synchronized with the master timeline's [viewStartRatio, viewEndRatio].
 * Draws static peaks ONCE onto a single canvas (zero offscreen GPU buffers) and moves the playhead
 * & played tint via compositor-only GPU transforms (`translate3d` / `scaleX`) at 60fps.
 */
export const WaveformCanvas = memo(function WaveformCanvas({
  peaks,
  downbeatRatios,
  loopRatios,
  duration,
  getCurrentTime,
  subscribeTime,
  viewStartRatio = 0,
  viewEndRatio = 1,
  color,
  colorFallback = '#94a3b8',
  isInactive,
  onSeekRatio,
  onWheelNavigate,
}: WaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playheadRef = useRef<HTMLSpanElement>(null);
  const playedTintRef = useRef<HTMLSpanElement>(null);
  const widthRef = useRef<number>(360);
  const lastXHalfPxRef = useRef<number>(-1);
  const lastTintMilliRef = useRef<number>(-1);
  const lastVisibleRef = useRef<boolean>(false);
  const [measuredWidth, setMeasuredWidth] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let settleTimer: number | null = null;
    const sync = (immediate: boolean) => {
      const nextW = Math.round(canvas.clientWidth);
      if (nextW <= 0 || Math.abs(nextW - widthRef.current) < 4) return;
      widthRef.current = nextW;
      if (immediate) {
        setMeasuredWidth(nextW);
        return;
      }
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        startTransition(() => {
          setMeasuredWidth(widthRef.current);
        });
      }, 170);
    };
    sync(true);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => sync(false));
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      if (settleTimer !== null) window.clearTimeout(settleTimer);
    };
  }, []);

  // Release canvas GPU backing store on unmount
  useEffect(() => {
    const canvas = canvasRef.current;
    return () => {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !onWheelNavigate) return;

    const handleWheel = (event: WheelEvent) => {
      const isZoomGesture = event.ctrlKey || event.metaKey;
      const isHorizontalPan = Math.abs(event.deltaX) > Math.abs(event.deltaY) || event.shiftKey;
      if (!isZoomGesture && !isHorizontalPan) return;

      const rect = canvas.getBoundingClientRect();
      const anchorRatio =
        rect.width > 0 ? Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) : 0.5;
      event.preventDefault();
      onWheelNavigate(event.deltaX, event.deltaY, isZoomGesture, anchorRatio);
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [onWheelNavigate]);

  const updatePlayhead = useCallback(
    (timeSec: number) => {
      const progressRatio = duration > 0 ? Math.max(0, Math.min(1, timeSec / duration)) : 0;
      const viewSpan = Math.max(0.001, viewEndRatio - viewStartRatio);
      const localRatio = (progressRatio - viewStartRatio) / viewSpan;
      const clampedLocal = Math.max(0, Math.min(1, localRatio));

      const tintMilli = Math.round(clampedLocal * 500);
      if (tintMilli !== lastTintMilliRef.current) {
        lastTintMilliRef.current = tintMilli;
        const tintEl = playedTintRef.current;
        if (tintEl) {
          tintEl.style.transform = `scaleX(${(tintMilli / 500).toFixed(4)})`;
        }
      }

      const playheadEl = playheadRef.current;
      if (playheadEl) {
        const visible =
          progressRatio >= viewStartRatio &&
          progressRatio <= viewEndRatio &&
          progressRatio > 0 &&
          progressRatio < 1;
        if (visible !== lastVisibleRef.current) {
          lastVisibleRef.current = visible;
          playheadEl.style.opacity = visible ? '0.95' : '0';
        }
        if (visible) {
          const xHalfPx = Math.round(clampedLocal * widthRef.current * 2);
          if (xHalfPx !== lastXHalfPxRef.current) {
            lastXHalfPxRef.current = xHalfPx;
            playheadEl.style.transform = `translate3d(${(xHalfPx / 2).toFixed(1)}px, 0, 0)`;
          }
        }
      }
    },
    [duration, viewStartRatio, viewEndRatio],
  );

  // Paint static waveform ONLY when peaks, zoom window, styling, or canvas width change
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.clientWidth || measuredWidth || 360;
      const height = canvas.clientHeight || 42;
      widthRef.current = width;

      paintStaticStemWaveform(
        canvas,
        width,
        height,
        dpr,
        peaks,
        downbeatRatios,
        loopRatios,
        viewStartRatio,
        viewEndRatio,
        color,
        colorFallback,
        isInactive,
      );
      updatePlayhead(getCurrentTime());
    };
    draw();
    window.addEventListener('gt:theme-changed', draw);
    return () => window.removeEventListener('gt:theme-changed', draw);
  }, [
    peaks,
    downbeatRatios,
    loopRatios,
    viewStartRatio,
    viewEndRatio,
    color,
    colorFallback,
    isInactive,
    measuredWidth,
    getCurrentTime,
    updatePlayhead,
  ]);

  // 60fps compositor-only playhead transform (zero React re-renders, zero 2D canvas blits)
  useEffect(() => {
    updatePlayhead(getCurrentTime());
    return subscribeTime(updatePlayhead);
  }, [subscribeTime, getCurrentTime, updatePlayhead]);

  const handleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const localRatio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const songRatio = viewStartRatio + localRatio * (viewEndRatio - viewStartRatio);
    onSeekRatio(Math.max(0, Math.min(1, songRatio)), event.shiftKey);
  };

  return (
    <div className={styles.waveformWrap}>
      <canvas
        ref={canvasRef}
        className={styles.waveformCanvas}
        aria-hidden="true"
        onClick={handleClick}
      />
      <span ref={playedTintRef} className={styles.waveformPlayedTint} aria-hidden="true" />
      <span ref={playheadRef} className={styles.waveformPlayhead} aria-hidden="true" />
    </div>
  );
});
