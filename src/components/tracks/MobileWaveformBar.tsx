import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import type { TrackLoopRange } from '../../tracks/trackLoopMath';
import type { PlaybackTimeListener } from '../../tracks/useMultiTrackAudio';
import styles from './MobileWaveformBar.module.css';

interface MobileWaveformBarProps {
  readonly peaks: Float32Array | undefined;
  readonly currentTime: number;
  readonly duration: number;
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly loopEnabled: boolean;
  readonly loopRange: TrackLoopRange | null;
  readonly disabled?: boolean;
  readonly onSeek: (timeSeconds: number) => void;
}

const FALLBACK_BAR_COUNT = 72;

function getBarHeight(peaks: Float32Array | undefined, idx: number, count: number): number {
  if (peaks && peaks.length > 0) {
    const start = Math.floor((idx / count) * peaks.length);
    const end = Math.max(start + 1, Math.floor(((idx + 1) / count) * peaks.length));
    let peak = 0;
    for (let i = start; i < end && i < peaks.length; i++) {
      const v = peaks[i] ?? 0;
      if (v > peak) peak = v;
    }
    return Math.max(0.16, Math.min(1, peak));
  }
  const wave = Math.sin(idx * 0.37) * 0.28 + Math.cos(idx * 0.83) * 0.22 + 0.48;
  return Math.max(0.18, Math.min(0.94, wave));
}

/**
 * Compact, touch-first Moises-style interactive master waveform scrubber with
 * 60fps GPU-composited playhead, resolved Canvas2D colors, and A-B loop shading.
 */
export function MobileWaveformBar({
  peaks,
  currentTime,
  duration,
  getCurrentTime,
  subscribeTime,
  loopEnabled,
  loopRange,
  disabled = false,
  onSeek,
}: MobileWaveformBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadRef = useRef<HTMLSpanElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const draggingRef = useRef(false);

  const safeDuration = Math.max(0.01, duration);

  const syncPlayhead = useCallback(
    (timeSec: number) => {
      const ratio = Math.max(0, Math.min(1, timeSec / safeDuration));
      if (playheadRef.current) {
        playheadRef.current.style.insetInlineStart = `calc(2px + (100% - 4px) * ${ratio.toFixed(4)})`;
      }
      if (timeRef.current) {
        timeRef.current.textContent = formatTrackTime(timeSec);
      }
    },
    [safeDuration],
  );

  useEffect(() => {
    syncPlayhead(getCurrentTime());
    return subscribeTime((t) => {
      if (!draggingRef.current) syncPlayhead(t);
    });
  }, [getCurrentTime, subscribeTime, syncPlayhead]);

  useEffect(() => {
    if (!draggingRef.current) syncPlayhead(currentTime);
  }, [currentTime, syncPlayhead]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, rect.width, rect.height);

      const barCount = Math.max(40, Math.min(120, Math.floor(rect.width / 4.5) || FALLBACK_BAR_COUNT));
      const step = rect.width / barCount;
      const barWidth = Math.max(2, step * 0.6);
      const midY = rect.height / 2;
      // Read browser-resolved CSS `color` so `light-dark(...)` tokens resolve to RGB for Canvas2D.
      const resolvedBarColor = getComputedStyle(canvas).color || '#94a3b8';
      ctx.fillStyle = resolvedBarColor;
      ctx.globalAlpha = 0.72;

      for (let i = 0; i < barCount; i++) {
        const amp = getBarHeight(peaks, i, barCount);
        const h = Math.max(5, amp * (rect.height - 8));
        const x = i * step + (step - barWidth) / 2;
        ctx.beginPath();
        ctx.roundRect(x, midY - h / 2, barWidth, h, 2);
        ctx.fill();
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [peaks]);

  const seekFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const nextSec = ratio * safeDuration;
    syncPlayhead(nextSec);
    onSeek(nextSec);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    seekFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const loopStartPct = loopRange ? (loopRange.startTime / safeDuration) * 100 : 0;
  const loopWidthPct = loopRange
    ? Math.max(1, ((loopRange.endTime - loopRange.startTime) / safeDuration) * 100)
    : 0;

  return (
    <div className={styles.wrap}>
      <span ref={timeRef} className={`${styles.time} mono-tabular`}>
        {formatTrackTime(currentTime)}
      </span>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="Song timeline"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(currentTime)}
        className={styles.track}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
        {loopRange && (
          <div
            className={`${styles.loopRegion} ${loopEnabled ? styles.loopRegionActive : ''}`}
            style={{
              insetInlineStart: `${loopStartPct.toFixed(2)}%`,
              inlineSize: `${loopWidthPct.toFixed(2)}%`,
            }}
            aria-hidden="true"
          />
        )}
        <span ref={playheadRef} className={styles.playhead} aria-hidden="true" />
      </div>
      <span className={`${styles.time} mono-tabular`}>{formatTrackTime(duration)}</span>
    </div>
  );
}
