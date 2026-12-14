import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useI18n } from '../../i18n/useI18n';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import { formatLoopFineTime } from '../../tracks/mobileLoopHelpers';
import {
  MIN_TRACK_LOOP_SEC,
  resizeTrackLoopBoundary,
  type TrackLoopRange,
} from '../../tracks/trackLoopMath';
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
  readonly onChangeLoopRange?: (next: TrackLoopRange) => void;
}

type DragTarget = 'seek' | 'loop-start' | 'loop-end';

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

function clientXToTime(el: HTMLDivElement, clientX: number, duration: number): number {
  const rect = el.getBoundingClientRect();
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  return ratio * duration;
}

/**
 * Touch-first Moises-style interactive master waveform scrubber with 60fps playhead,
 * resolved Canvas2D colors, and direct draggable A & B loop handles.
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
  onChangeLoopRange,
}: MobileWaveformBarProps) {
  const { t } = useI18n();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playheadRef = useRef<HTMLSpanElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const trackWidthRef = useRef<number>(0);
  const lastWholeSecRef = useRef<number>(-1);
  const dragModeRef = useRef<DragTarget | null>(null);
  const anchorTimeRef = useRef<number>(0);
  const [draggingHandle, setDraggingHandle] = useState<'start' | 'end' | null>(null);

  const safeDuration = Math.max(0.01, duration);

  const syncPlayhead = useCallback(
    (timeSec: number) => {
      const ratio = Math.max(0, Math.min(1, timeSec / safeDuration));
      if (playheadRef.current) {
        const w = trackWidthRef.current;
        if (w > 4) {
          const px = 2 + (w - 4) * ratio - 1;
          playheadRef.current.style.transform = `translate3d(${px.toFixed(2)}px, 0, 0)`;
        }
      }
      if (timeRef.current && !dragModeRef.current?.startsWith('loop-')) {
        const wholeSec = Math.floor(Math.max(0, timeSec));
        if (wholeSec !== lastWholeSecRef.current) {
          lastWholeSecRef.current = wholeSec;
          timeRef.current.textContent = formatTrackTime(timeSec);
        }
      }
    },
    [safeDuration],
  );

  const syncPlayheadRef = useRef(syncPlayhead);
  const getCurrentTimeRef = useRef(getCurrentTime);
  useEffect(() => {
    syncPlayheadRef.current = syncPlayhead;
    getCurrentTimeRef.current = getCurrentTime;
  }, [syncPlayhead, getCurrentTime]);

  useEffect(() => {
    syncPlayhead(getCurrentTime());
    return subscribeTime((t) => {
      if (dragModeRef.current !== 'seek') syncPlayhead(t);
    });
  }, [getCurrentTime, subscribeTime, syncPlayhead]);

  useEffect(() => {
    if (dragModeRef.current !== 'seek') syncPlayhead(currentTime);
  }, [currentTime, syncPlayhead]);

  // After releasing a loop-handle drag, React reconciles `{leftReadout}` from the prop
  // `currentTime` (which stays coarse during active playback). Reset `lastWholeSecRef` and
  // immediately re-apply the live imperative playhead readout so the label never flashes stale.
  useLayoutEffect(() => {
    if (draggingHandle === null) {
      lastWholeSecRef.current = -1;
      syncPlayheadRef.current(getCurrentTimeRef.current());
    }
  }, [draggingHandle]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      trackWidthRef.current = trackRef.current?.clientWidth ?? rect.width;
      syncPlayheadRef.current(getCurrentTimeRef.current());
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
      const resolvedBarColor = getComputedStyle(canvas).color || '#94a3b8';
      ctx.fillStyle = resolvedBarColor;
      ctx.globalAlpha = 0.9;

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
    window.addEventListener('gt:theme-changed', draw);
    return () => {
      ro.disconnect();
      window.removeEventListener('gt:theme-changed', draw);
    };
  }, [peaks]);

  const applySeekFromX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled) return;
    const nextSec = clientXToTime(el, clientX, safeDuration);
    syncPlayhead(nextSec);
    onSeek(nextSec);
  };

  const applyLoopDragFromX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || !onChangeLoopRange) return;
    const targetSec = clientXToTime(el, clientX, safeDuration);
    const next = resizeTrackLoopBoundary(anchorTimeRef.current, targetSec, safeDuration);
    if (next) onChangeLoopRange(next);
  };

  const handleTrackPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    dragModeRef.current = 'seek';
    e.currentTarget.setPointerCapture(e.pointerId);
    applySeekFromX(e.clientX);
  };

  const handleTrackPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragModeRef.current === 'seek') applySeekFromX(e.clientX);
  };

  const handleLoopHandleDown = (edge: 'start' | 'end', e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || !loopRange || !onChangeLoopRange) return;
    e.stopPropagation();
    dragModeRef.current = edge === 'start' ? 'loop-start' : 'loop-end';
    anchorTimeRef.current = edge === 'start' ? loopRange.endTime : loopRange.startTime;
    setDraggingHandle(edge);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleLoopHandleMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragModeRef.current === 'loop-start' || dragModeRef.current === 'loop-end') {
      e.stopPropagation();
      applyLoopDragFromX(e.clientX);
    }
  };

  const endDrag = () => {
    dragModeRef.current = null;
    setDraggingHandle(null);
    syncPlayhead(getCurrentTime());
  };

  const handleScrubKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const baseStep = safeDuration <= 20 ? 1 : 5;
    const step = e.shiftKey ? 0.5 : baseStep;
    let nextSec: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      nextSec = Math.min(safeDuration, getCurrentTime() + step);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      nextSec = Math.max(0, getCurrentTime() - step);
    } else if (e.key === 'PageUp') {
      nextSec = Math.min(safeDuration, getCurrentTime() + 15);
    } else if (e.key === 'PageDown') {
      nextSec = Math.max(0, getCurrentTime() - 15);
    } else if (e.key === 'Home') {
      nextSec = 0;
    } else if (e.key === 'End') {
      nextSec = safeDuration;
    }
    if (nextSec === null) return;
    e.preventDefault();
    syncPlayhead(nextSec);
    onSeek(nextSec);
  };

  const handleLoopHandleKeyDown = (
    edge: 'start' | 'end',
    e: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    if (disabled || !loopRange || !onChangeLoopRange) return;
    const step = e.shiftKey ? 0.1 : 0.5;
    const clampStart = (val: number) =>
      Math.max(0, Math.min(loopRange.endTime - MIN_TRACK_LOOP_SEC, val));
    const clampEnd = (val: number) =>
      Math.max(loopRange.startTime + MIN_TRACK_LOOP_SEC, Math.min(safeDuration, val));

    let nextRange: TrackLoopRange;
    if (e.key === 'Home') {
      nextRange =
        edge === 'start'
          ? { startTime: 0, endTime: loopRange.endTime }
          : { startTime: loopRange.startTime, endTime: clampEnd(loopRange.startTime + MIN_TRACK_LOOP_SEC) };
    } else if (e.key === 'End') {
      nextRange =
        edge === 'start'
          ? { startTime: clampStart(loopRange.endTime - MIN_TRACK_LOOP_SEC), endTime: loopRange.endTime }
          : { startTime: loopRange.startTime, endTime: safeDuration };
    } else {
      const delta =
        e.key === 'ArrowRight' || e.key === 'ArrowUp'
          ? step
          : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
            ? -step
            : e.key === 'PageUp'
              ? 2
              : e.key === 'PageDown'
                ? -2
                : 0;
      if (delta === 0) return;
      nextRange =
        edge === 'start'
          ? { startTime: clampStart(loopRange.startTime + delta), endTime: loopRange.endTime }
          : { startTime: loopRange.startTime, endTime: clampEnd(loopRange.endTime + delta) };
    }
    e.preventDefault();
    onChangeLoopRange(nextRange);
  };

  const loopStartPct = loopRange ? (loopRange.startTime / safeDuration) * 100 : 0;
  const loopEndPct = loopRange ? (loopRange.endTime / safeDuration) * 100 : 0;
  const loopWidthPct = loopRange ? Math.max(1, loopEndPct - loopStartPct) : 0;

  const leftReadout =
    draggingHandle && loopRange ? formatLoopFineTime(loopRange.startTime) : formatTrackTime(currentTime);
  const rightReadout =
    draggingHandle && loopRange ? formatLoopFineTime(loopRange.endTime) : formatTrackTime(duration);

  return (
    <div className={styles.wrap}>
      <span
        ref={timeRef}
        className={`${styles.time} ${draggingHandle === 'start' ? styles.timeActive : ''} mono-tabular`}
      >
        {leftReadout}
      </span>
      <div
        ref={trackRef}
        className={`${styles.track} ${loopRange ? styles.trackWithLoop : ''}`}
      >
        <div className={styles.trackSurface}>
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

        {/* Sibling interactive timeline scrubber (avoids nested-interactive ARIA violation). */}
        <div
          className={styles.scrubSurface}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label={t('songs.songTimelineAria')}
          aria-disabled={disabled || undefined}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
          aria-valuetext={t('timeline.timeOfTotal', {
            current: formatTrackTime(currentTime),
            total: formatTrackTime(duration),
          })}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={handleScrubKeyDown}
        />

        {loopRange && onChangeLoopRange && (
          <>
            <div
              role="slider"
              tabIndex={disabled ? -1 : 0}
              aria-label={t('songs.loopStartAAria')}
              aria-disabled={disabled || undefined}
              aria-valuemin={0}
              aria-valuemax={Math.round(loopRange.endTime)}
              aria-valuenow={Math.round(loopRange.startTime)}
              aria-valuetext={formatLoopFineTime(loopRange.startTime)}
              className={`${styles.loopHandle} ${styles.loopHandleStart} ${
                draggingHandle === 'start' ? styles.loopHandleDragging : ''
              }`}
              style={{ insetInlineStart: `${loopStartPct.toFixed(2)}%` }}
              onPointerDown={(e) => handleLoopHandleDown('start', e)}
              onPointerMove={handleLoopHandleMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onKeyDown={(e) => handleLoopHandleKeyDown('start', e)}
            >
              <span className={styles.loopHandlePill} aria-hidden="true">A</span>
            </div>
            <div
              role="slider"
              tabIndex={disabled ? -1 : 0}
              aria-label={t('songs.loopEndBAria')}
              aria-disabled={disabled || undefined}
              aria-valuemin={Math.round(loopRange.startTime)}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(loopRange.endTime)}
              aria-valuetext={formatLoopFineTime(loopRange.endTime)}
              className={`${styles.loopHandle} ${styles.loopHandleEnd} ${
                draggingHandle === 'end' ? styles.loopHandleDragging : ''
              }`}
              style={{ insetInlineStart: `${loopEndPct.toFixed(2)}%` }}
              onPointerDown={(e) => handleLoopHandleDown('end', e)}
              onPointerMove={handleLoopHandleMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onKeyDown={(e) => handleLoopHandleKeyDown('end', e)}
            >
              <span className={styles.loopHandlePill} aria-hidden="true">B</span>
            </div>
          </>
        )}
      </div>
      <span className={`${styles.time} ${draggingHandle === 'end' ? styles.timeActive : ''} mono-tabular`}>
        {rightReadout}
      </span>
    </div>
  );
}
