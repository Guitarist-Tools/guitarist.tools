import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useI18n } from '../../i18n/useI18n';
import {
  formatLiveRecTimer,
  MIN_TRIM_DURATION_SEC,
} from '../../recordings/mobileRecordingMath';
import type { RiffMarker } from '../../recordings/mobileRecordingTypes';
import styles from './TakeWaveformCropper.module.css';

interface TakeWaveformCropperProps {
  readonly peaks: readonly number[];
  readonly durationSec: number;
  readonly playheadSec: number;
  readonly isPlaying?: boolean;
  readonly subscribePlayhead?: (listener: (sec: number) => void) => () => void;
  readonly trimStart: number;
  readonly trimEnd: number;
  readonly markers: readonly RiffMarker[];
  readonly onSeek: (timeSec: number) => void;
  readonly onScrubStateChange?: (scrubbing: boolean) => void;
  readonly onTrimChange: (nextStart: number, nextEnd: number) => void;
}

type DragTarget = 'playhead' | 'start' | 'end';

const KEYBOARD_STEP_SEC = 0.5;
const FALLBACK_BAR_COUNT = 56;

function resamplePeaks(peaks: readonly number[], targetCount: number): number[] {
  if (peaks.length === 0) {
    return Array.from({ length: targetCount }, (_, i) => 0.28 + 0.35 * Math.abs(Math.sin(i * 0.45)));
  }
  if (peaks.length <= targetCount) return [...peaks];
  const out: number[] = [];
  const step = peaks.length / targetCount;
  for (let i = 0; i < targetCount; i += 1) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let maxVal = 0;
    for (let j = start; j < end && j < peaks.length; j += 1) {
      const v = peaks[j] ?? 0;
      if (v > maxVal) maxVal = v;
    }
    out.push(maxVal);
  }
  return out;
}

export function TakeWaveformCropper({
  peaks,
  durationSec,
  playheadSec,
  isPlaying = false,
  subscribePlayhead,
  trimStart,
  trimEnd,
  markers,
  onSeek,
  onScrubStateChange,
  onTrimChange,
}: TakeWaveformCropperProps) {
  const { t } = useI18n();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const barsRowRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const activeDragRef = useRef<DragTarget | null>(null);
  const onScrubStateChangeRef = useRef(onScrubStateChange);
  const [activeDrag, setActiveDrag] = useState<DragTarget | null>(null);

  useEffect(() => {
    onScrubStateChangeRef.current = onScrubStateChange;
  });

  useEffect(
    () => () => {
      if (activeDragRef.current !== null) {
        activeDragRef.current = null;
        onScrubStateChangeRef.current?.(false);
      }
    },
    [],
  );

  const safeDur = Math.max(MIN_TRIM_DURATION_SEC, durationSec);
  const bars = useMemo(() => resamplePeaks(peaks, FALLBACK_BAR_COUNT), [peaks]);
  const startPct = Math.max(0, Math.min(100, (trimStart / safeDur) * 100));
  const endPct = Math.max(startPct, Math.min(100, (trimEnd / safeDur) * 100));
  const playheadPct = Math.max(0, Math.min(100, (playheadSec / safeDur) * 100));

  useLayoutEffect(() => {
    if (isPlaying && subscribePlayhead) return;
    if (playheadRef.current) {
      playheadRef.current.style.left = `${playheadPct}%`;
    }
  }, [isPlaying, playheadPct, subscribePlayhead]);

  useEffect(() => {
    if (!subscribePlayhead) return;
    const barPlayedClass = styles.barPlayed ?? '';
    return subscribePlayhead((sec) => {
      const pct = Math.max(0, Math.min(100, (sec / safeDur) * 100));
      if (playheadRef.current) {
        playheadRef.current.style.left = `${pct.toFixed(3)}%`;
      }
      const row = barsRowRef.current;
      if (row && barPlayedClass) {
        const children = row.children;
        const total = children.length;
        for (let i = 0; i < total; i += 1) {
          const ratio = i / Math.max(1, total - 1);
          const t = ratio * safeDur;
          const shouldPlay = t <= sec && t >= trimStart && t <= trimEnd;
          children[i]?.classList.toggle(barPlayedClass, shouldPlay);
        }
      }
    });
  }, [subscribePlayhead, safeDur, trimStart, trimEnd]);

  const clientXToSec = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Number((ratio * safeDur).toFixed(2));
  };

  const clampStartOnly = (candidate: number): number =>
    Number(
      Math.max(0, Math.min(trimEnd - MIN_TRIM_DURATION_SEC, candidate)).toFixed(2),
    );

  const clampEndOnly = (candidate: number): number =>
    Number(
      Math.max(trimStart + MIN_TRIM_DURATION_SEC, Math.min(safeDur, candidate)).toFixed(2),
    );

  const applyDragAt = (target: DragTarget, clientX: number) => {
    const sec = clientXToSec(clientX);
    if (target === 'playhead') {
      onSeek(sec);
      return;
    }
    if (target === 'start') {
      onTrimChange(clampStartOnly(sec), trimEnd);
      return;
    }
    onTrimChange(trimStart, clampEndOnly(sec));
  };

  const beginDrag = (target: DragTarget, e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events in tests may not support capture.
    }
    activeDragRef.current = target;
    setActiveDrag(target);
    onScrubStateChange?.(true);
    applyDragAt(target, e.clientX);
  };

  const moveDrag = (e: PointerEvent<HTMLElement>) => {
    const target = activeDragRef.current;
    if (!target) return;
    e.stopPropagation();
    e.preventDefault();
    applyDragAt(target, e.clientX);
  };

  const endDrag = (e: PointerEvent<HTMLElement>) => {
    if (!activeDragRef.current) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if pointer capture already released.
    }
    activeDragRef.current = null;
    setActiveDrag(null);
    onScrubStateChange?.(false);
  };

  const handleHandleKeyDown = (side: 'start' | 'end', e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Home') {
      e.preventDefault();
      if (side === 'start') onTrimChange(0, trimEnd);
      else onTrimChange(trimStart, clampEndOnly(trimStart + MIN_TRIM_DURATION_SEC));
      return;
    }
    if (e.key === 'End') {
      e.preventDefault();
      if (side === 'start') onTrimChange(clampStartOnly(trimEnd - MIN_TRIM_DURATION_SEC), trimEnd);
      else onTrimChange(trimStart, Number(safeDur.toFixed(2)));
      return;
    }
    const delta =
      e.key === 'ArrowRight' || e.key === 'ArrowUp'
        ? KEYBOARD_STEP_SEC
        : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
          ? -KEYBOARD_STEP_SEC
          : 0;
    if (delta === 0) return;
    e.preventDefault();
    if (side === 'start') {
      onTrimChange(clampStartOnly(trimStart + delta), trimEnd);
    } else {
      onTrimChange(trimStart, clampEndOnly(trimEnd + delta));
    }
  };

  const handleScrubKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      onSeek(Math.min(safeDur, playheadSec + 2));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      onSeek(Math.max(0, playheadSec - 2));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onSeek(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onSeek(safeDur);
    }
  };

  const activeTimeSec =
    activeDrag === 'start' ? trimStart : activeDrag === 'end' ? trimEnd : playheadSec;
  const activeBadgePct = Math.max(
    12,
    Math.min(88, activeDrag === 'start' ? startPct : activeDrag === 'end' ? endPct : playheadPct),
  );

  return (
    <div className={styles.wrap}>
      {activeDrag && (
        <div
          className={`${styles.dragReadout} mono-tabular`}
          style={{ left: `${activeBadgePct}%` }}
          aria-live="polite"
        >
          {activeDrag === 'start'
            ? t('recordings.dragInPrefix')
            : activeDrag === 'end'
              ? t('recordings.dragOutPrefix')
              : ''}
          {formatLiveRecTimer(activeTimeSec)}
        </div>
      )}

      <div ref={trackRef} className={styles.track}>
        <div ref={barsRowRef} className={styles.barsRow} aria-hidden="true">
          {bars.map((peak, idx) => {
            const ratio = idx / Math.max(1, bars.length - 1);
            const t = ratio * safeDur;
            const inTrim = t >= trimStart && t <= trimEnd;
            const passed = t <= playheadSec;
            return (
              <span
                key={idx}
                className={`${styles.bar} ${passed && inTrim ? styles.barPlayed : ''} ${!inTrim ? styles.barDim : ''}`}
                style={{ height: `${Math.max(14, Math.min(92, Math.round(peak * 96)))}%` }}
              />
            );
          })}
        </div>

        {startPct > 0.2 && (
          <div
            className={`${styles.dimScrim} ${styles.dimLeft}`}
            style={{ width: `${startPct}%` }}
            aria-hidden="true"
          />
        )}
        {endPct < 99.8 && (
          <div
            className={`${styles.dimScrim} ${styles.dimRight}`}
            style={{ width: `${100 - endPct}%` }}
            aria-hidden="true"
          />
        )}

        <div
          className={styles.cropWindow}
          style={{ left: `${startPct}%`, width: `${Math.max(0, endPct - startPct)}%` }}
          aria-hidden="true"
        />

        {/* Sibling interactive timeline scrubber (avoids ARIA nested-interactive violation). */}
        <div
          className={styles.scrubSurface}
          role="slider"
          tabIndex={0}
          aria-label={t('recordings.timelineAria')}
          aria-valuemin={0}
          aria-valuemax={Number(safeDur.toFixed(1))}
          aria-valuenow={Number(playheadSec.toFixed(1))}
          aria-valuetext={formatLiveRecTimer(playheadSec)}
          onPointerDown={(e) => beginDrag('playhead', e)}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          onKeyDown={handleScrubKeyDown}
        />

        {markers.map((marker) => {
          const pct = Math.max(2, Math.min(98, (marker.timeSec / safeDur) * 100));
          return (
            <button
              key={marker.id}
              type="button"
              className={styles.markerPin}
              style={{ left: `${pct}%` }}
              aria-label={t('recordings.jumpToMarker', { label: marker.label })}
              onPointerDown={(e) => {
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
                onSeek(marker.timeSec);
              }}
            >
              <span className={styles.markerTag}>{marker.label}</span>
              <span className={styles.markerLine} aria-hidden="true" />
            </button>
          );
        })}

        <div
          ref={playheadRef}
          className={`${styles.playhead} ${activeDrag === 'playhead' ? styles.playheadActive : ''}`}
          style={subscribePlayhead ? undefined : { left: `${playheadPct}%` }}
          aria-hidden="true"
        />

        <div
          role="slider"
          tabIndex={0}
          aria-label={t('recordings.trimStartAria')}
          aria-valuemin={0}
          aria-valuemax={Number(Math.max(0, trimEnd - MIN_TRIM_DURATION_SEC).toFixed(1))}
          aria-valuenow={Number(trimStart.toFixed(1))}
          aria-valuetext={formatLiveRecTimer(trimStart)}
          data-crop-handle="start"
          className={`${styles.cropHandle} ${styles.cropHandleStart} ${activeDrag === 'start' ? styles.cropHandleActive : ''}`}
          style={{ left: `${startPct}%` }}
          onPointerDown={(e) => beginDrag('start', e)}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          onKeyDown={(e) => handleHandleKeyDown('start', e)}
        >
          <span className={styles.handlePill} aria-hidden="true">
            <span className={styles.handleGrip} />
          </span>
        </div>

        <div
          role="slider"
          tabIndex={0}
          aria-label={t('recordings.trimEndAria')}
          aria-valuemin={Number(Math.min(safeDur, trimStart + MIN_TRIM_DURATION_SEC).toFixed(1))}
          aria-valuemax={Number(safeDur.toFixed(1))}
          aria-valuenow={Number(trimEnd.toFixed(1))}
          aria-valuetext={formatLiveRecTimer(trimEnd)}
          data-crop-handle="end"
          className={`${styles.cropHandle} ${styles.cropHandleEnd} ${activeDrag === 'end' ? styles.cropHandleActive : ''}`}
          style={{ left: `${endPct}%` }}
          onPointerDown={(e) => beginDrag('end', e)}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          onKeyDown={(e) => handleHandleKeyDown('end', e)}
        >
          <span className={styles.handlePill} aria-hidden="true">
            <span className={styles.handleGrip} />
          </span>
        </div>
      </div>
    </div>
  );
}
