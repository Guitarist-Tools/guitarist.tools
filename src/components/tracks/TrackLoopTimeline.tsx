import { memo, startTransition, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { barRangeLabel } from '../../i18n/songSectionLabels';
import { useI18n } from '../../i18n/useI18n';
import { formatTrackTime } from '../../tracks/audioWaveforms';
import type { EffectiveBeat } from '../../tracks/beatMapMath';
import {
  formatNumberedMarkerLabel,
  type NumberedSongMarker,
} from '../../tracks/songMarkersMath';
import {
  findActiveChapterIdAtTime,
  type SongChapter,
} from '../../tracks/songSectionMath';
import {
  TIMELINE_ZOOM_PRESETS,
  type TimelineViewportWindow,
} from '../../tracks/timelineViewportMath';
import type { CountInLiveState } from '../../tracks/trackCountInMath';
import {
  formatLoopBarRange,
  MIN_TRACK_LOOP_SEC,
  normalizeTrackLoopRange,
  resizeTrackLoopBoundary,
  translateTrackLoopRange,
  type TrackLoopRange,
} from '../../tracks/trackLoopMath';
import type { PlaybackTimeListener } from '../../tracks/useMultiTrackAudio';
import { useTheme } from '../../state/useTheme';
import { Badge, Button } from '../ui/Primitives';
import {
  buildMasterWaveformLayers,
  buildMinimapStaticLayer,
  compositeMasterWaveformFrame,
  compositeMinimapFrame,
  readTimelinePalette,
  type MasterWaveformCache,
  type MinimapCache,
} from './timelineCanvasRenderer';
import styles from './TrackLoopTimeline.module.css';

const MULTI_SELECT_KEY_HINT =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
    ? '⌘+Click'
    : 'Ctrl+Click';

export interface TrackLoopTimelineProps {
  readonly currentTime: number;
  readonly duration: number;
  readonly getCurrentTime: () => number;
  readonly subscribeTime: (listener: PlaybackTimeListener) => () => void;
  readonly disabled: boolean;
  readonly countInState: CountInLiveState | null;
  readonly masterPeaks: Float32Array | undefined;
  readonly loopEnabled: boolean;
  readonly loopRange: TrackLoopRange | null;
  readonly snapToBars: boolean;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly downbeatRatios?: readonly number[];
  readonly chapters?: readonly SongChapter[];
  readonly selectedChapterIds?: readonly string[];
  readonly selectedChapterSegments?: readonly TrackLoopRange[];
  readonly onChapterClick?: (
    chapterId: string,
    modifiers: { readonly multi: boolean; readonly range: boolean },
  ) => void;
  readonly zoom: number;
  readonly viewWindow: TimelineViewportWindow;
  readonly followPlayhead: boolean;
  readonly scrollViewportRef: React.RefObject<HTMLDivElement | null>;
  readonly onZoomChange: (nextZoom: number, anchorPx?: number) => void;
  readonly onStepZoom: (direction: 'in' | 'out') => void;
  readonly onZoomToLoop: () => void;
  readonly onToggleFollowPlayhead: () => void;
  readonly onJumpToRatio: (centerRatio: number) => void;
  readonly onViewportScroll: () => void;
  readonly onViewportResize: () => void;
  readonly onSeek: (timeSeconds: number) => void;
  readonly onDraftLoopChange: (draft: TrackLoopRange | null) => void;
  readonly onCommitLoopRange: (range: TrackLoopRange) => void;
  readonly markers?: readonly NumberedSongMarker[];
  readonly markersLocked?: boolean;
  readonly showMarkerMilliseconds?: boolean;
  readonly onMarkerJump?: (markerId: string) => void;
  readonly onMarkerMove?: (markerId: string, nextTimeSec: number) => void;
  readonly onMarkerNudge?: (markerId: string, deltaBars: number) => void;
}

export interface SongLoopBarProps {
  readonly loopRange: TrackLoopRange | null;
  readonly effectiveBeats: readonly EffectiveBeat[];
  readonly isPlaying: boolean;
  readonly loopPass: number;
  readonly snapToBars: boolean;
  readonly selectedChaptersSummary?: string;
  readonly selectedSegmentCount?: number;
  readonly onToggleSnapToBars: () => void;
  readonly onSetLoopStart: () => void;
  readonly onSetLoopEnd: () => void;
  readonly onZoomToLoop: () => void;
  readonly onClearLoopRange: () => void;
}

type DragMode = 'sweep' | 'start' | 'end' | 'move';

const DRAG_THRESHOLD_PX = 6;

/**
 * Full-width, zoomable & horizontally scrollable Pro-DAW Master Song Waveform Timeline.
 * Uses offscreen cached waveform layers and GPU-composited playhead transforms driven by
 * `subscribeTime` for 60fps playback without React re-renders or canvas reallocations.
 */
export const TrackLoopTimeline = memo(function TrackLoopTimeline({
  currentTime,
  duration,
  getCurrentTime,
  subscribeTime,
  disabled,
  countInState,
  masterPeaks,
  loopEnabled,
  loopRange,
  snapToBars,
  effectiveBeats,
  downbeatRatios,
  chapters = [],
  selectedChapterIds = [],
  selectedChapterSegments = [],
  onChapterClick,
  zoom,
  viewWindow,
  followPlayhead,
  scrollViewportRef,
  onZoomChange,
  onStepZoom,
  onZoomToLoop,
  onToggleFollowPlayhead,
  onJumpToRatio,
  onViewportScroll,
  onViewportResize,
  onSeek,
  onDraftLoopChange,
  onCommitLoopRange,
  markers = [],
  markersLocked = false,
  showMarkerMilliseconds = false,
  onMarkerJump,
  onMarkerMove,
  onMarkerNudge,
}: TrackLoopTimelineProps) {
  const { t } = useI18n();
  const scrubberId = useId();
  const { resolvedScheme, preference, accent } = useTheme();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const chapterStripRef = useRef<HTMLDivElement | null>(null);
  const lastPlayingChapterIdRef = useRef<string | null>(null);
  const playheadRef = useRef<HTMLSpanElement | null>(null);
  const lastPlayheadHalfPxRef = useRef<number>(-1);
  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const scrubberInputRef = useRef<HTMLInputElement | null>(null);
  const lastTimecodeSecRef = useRef<number>(-1);
  const masterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const masterCacheRef = useRef<MasterWaveformCache | null>(null);
  const minimapCacheRef = useRef<MinimapCache | null>(null);
  const lastMasterPxRef = useRef<number>(-2);
  const lastMinimapPxRef = useRef<number>(-2);
  const lastCanvasBlitAtRef = useRef<number>(0);

  const dragModeRef = useRef<DragMode | null>(null);
  const anchorTimeRef = useRef(0);
  const moveInitialRangeRef = useRef<TrackLoopRange | null>(null);
  const originClientXRef = useRef(0);
  const hasDraggedRef = useRef(false);
  const latestDraftRef = useRef<TrackLoopRange | null>(null);
  const isMinimapDraggingRef = useRef(false);

  const [isTracking, setIsTracking] = useState(false);
  const [isMovingLoop, setIsMovingLoop] = useState(false);
  const [draftLoop, setDraftLoop] = useState<TrackLoopRange | null>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [focusedChapterIndex, setFocusedChapterIndex] = useState(0);

  const snapBeats = snapToBars ? effectiveBeats : undefined;
  const visibleLoop = loopEnabled ? (draftLoop ?? loopRange) : draftLoop;
  const hasDisjointSegments = !draftLoop && loopEnabled && selectedChapterSegments.length > 1;
  const selectedChapterIdSet = useMemo(() => new Set(selectedChapterIds), [selectedChapterIds]);

  const highlightRatios = useMemo<readonly (readonly [number, number])[]>(() => {
    if (duration <= 0) return [];
    if (hasDisjointSegments) {
      return selectedChapterSegments.map((seg) => [seg.startTime / duration, seg.endTime / duration]);
    }
    if (!visibleLoop) return [];
    return [[visibleLoop.startTime / duration, visibleLoop.endTime / duration]];
  }, [duration, hasDisjointSegments, selectedChapterSegments, visibleLoop]);

  const chapterDividerRatios = useMemo<readonly number[] | undefined>(() => {
    if (chapters.length === 0 || duration <= 0) return undefined;
    const ratios: number[] = [];
    for (const ch of chapters) {
      ratios.push(ch.startTime / duration);
    }
    return ratios;
  }, [chapters, duration]);

  // Re-measure & redraw cleanly after layout settles so opening the video panel or dragging the splitter stays 60fps
  useEffect(() => {
    const viewport = scrollViewportRef.current;
    if (!viewport) return;
    let settleTimer: number | null = null;
    const syncSize = (immediate: boolean) => {
      const nextW = Math.round(viewport.clientWidth);
      if (nextW <= 0) return;
      if (immediate) {
        setViewportWidth(nextW);
        onViewportResize();
        return;
      }
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        startTransition(() => {
          setViewportWidth((prev) => (Math.abs(prev - nextW) >= 4 ? nextW : prev));
          onViewportResize();
        });
      }, 120);
    };
    syncSize(true);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => syncSize(false));
    observer.observe(viewport);
    return () => {
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      observer.disconnect();
    };
  }, [scrollViewportRef, onViewportResize]);

  // Ctrl/Cmd + Wheel zooms around cursor; Shift + Wheel scrolls horizontally
  useEffect(() => {
    const viewport = scrollViewportRef.current;
    if (!viewport) return;

    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const rect = viewport.getBoundingClientRect();
        const anchorPx = event.clientX - rect.left;
        const factor = event.deltaY < 0 ? 1.32 : 1 / 1.32;
        onZoomChange(zoom * factor, anchorPx);
        return;
      }
      if (event.shiftKey && Math.abs(event.deltaY) > 0 && zoom > 1) {
        event.preventDefault();
        viewport.scrollLeft += event.deltaY;
      }
    };

    viewport.addEventListener('wheel', handleWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', handleWheel);
  }, [scrollViewportRef, zoom, onZoomChange]);

  const paintLivePosition = useCallback(
    (timeSec: number, forceCanvas = false) => {
      const progressRatio = duration > 0 ? Math.max(0, Math.min(1, timeSec / duration)) : 0;

      // Update live timecode & sr-only range value directly on DOM (zero React re-renders)
      const wholeSec = Math.floor(Math.max(0, timeSec));
      if (forceCanvas || wholeSec !== lastTimecodeSecRef.current) {
        lastTimecodeSecRef.current = wholeSec;
        const formattedTime = formatTrackTime(timeSec);
        if (timecodeRef.current) {
          timecodeRef.current.textContent = formattedTime;
        }
        if (scrubberInputRef.current) {
          scrubberInputRef.current.value = String(wholeSec);
          scrubberInputRef.current.setAttribute(
            'aria-valuetext',
            t('timeline.timeOfTotal', { current: formattedTime, total: formatTrackTime(duration) }),
          );
        }
      }

      // Compositor-only transform keeps playhead needle at 60-120fps with zero layout/paint
      const playheadEl = playheadRef.current;
      if (playheadEl && viewportWidth > 0) {
        const trackPx = viewportWidth * zoom;
        const halfPx = Math.round(progressRatio * trackPx * 2);
        if (forceCanvas || halfPx !== lastPlayheadHalfPxRef.current) {
          lastPlayheadHalfPxRef.current = halfPx;
          playheadEl.style.transform = `translate3d(${(halfPx / 2).toFixed(1)}px, 0, 0)`;
        }
      }

      // Throttle 2D canvas played-region shading to ~12Hz while playhead stays 60fps
      const nowMs = performance.now();
      if (!forceCanvas && nowMs - lastCanvasBlitAtRef.current < 80) {
        return;
      }

      let didBlit = false;
      const masterCanvas = masterCanvasRef.current;
      const masterCache = masterCacheRef.current;
      if (masterCanvas && masterCache) {
        const viewSpan = Math.max(0.001, viewWindow.endRatio - viewWindow.startRatio);
        const localRatio = (progressRatio - viewWindow.startRatio) / viewSpan;
        const px = Math.max(-1, Math.min(masterCache.unplayed.width + 1, Math.round(localRatio * masterCache.unplayed.width)));
        if (forceCanvas || px !== lastMasterPxRef.current) {
          lastMasterPxRef.current = px;
          compositeMasterWaveformFrame(masterCanvas, masterCache, progressRatio, viewWindow);
          didBlit = true;
        }
      }

      const minimapCanvas = minimapCanvasRef.current;
      const minimapCache = minimapCacheRef.current;
      if (minimapCanvas && minimapCache) {
        const px =
          progressRatio > 0 && progressRatio < 1
            ? Math.round(progressRatio * minimapCache.base.width)
            : -1;
        if (forceCanvas || px !== lastMinimapPxRef.current) {
          lastMinimapPxRef.current = px;
          compositeMinimapFrame(minimapCanvas, minimapCache, progressRatio);
          didBlit = true;
        }
      }
      if (didBlit || forceCanvas) {
        lastCanvasBlitAtRef.current = nowMs;
      }

      if (chapters.length > 0 && chapterStripRef.current) {
        const activeId = findActiveChapterIdAtTime(chapters, timeSec);
        if (activeId !== lastPlayingChapterIdRef.current) {
          lastPlayingChapterIdRef.current = activeId;
          const buttons = chapterStripRef.current.querySelectorAll<HTMLButtonElement>('[data-chapter-id]');
          for (const btn of buttons) {
            if (btn.dataset.chapterId === activeId) {
              btn.dataset.playing = 'true';
            } else {
              delete btn.dataset.playing;
            }
          }
        }
      }
    },
    [duration, viewWindow, viewportWidth, zoom, chapters, t],
  );

  // Rebuild the cached layers when track data, viewport or appearance changes.
  useEffect(() => {
    const canvas = masterCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || viewportWidth || 720;
    const height = canvas.clientHeight || 110;
    const nextCache = buildMasterWaveformLayers(
      width,
      height,
      dpr,
      masterPeaks,
      duration,
      viewWindow,
      effectiveBeats,
      downbeatRatios,
      readTimelinePalette(canvas),
      duration > 0 ? markers.map(marker => marker.time / duration) : [],
    );
    masterCacheRef.current = nextCache;
    paintLivePosition(getCurrentTime(), true);
    return () => {
      if (masterCacheRef.current === nextCache) {
        masterCacheRef.current = null;
      }
      if (nextCache) {
        nextCache.unplayed.width = 0;
        nextCache.unplayed.height = 0;
        nextCache.played.width = 0;
        nextCache.played.height = 0;
      }
    };
  }, [masterPeaks, duration, viewWindow, effectiveBeats, downbeatRatios, markers, viewportWidth, getCurrentTime, paintLivePosition, resolvedScheme, preference, accent]);

  useEffect(() => {
    const canvas = minimapCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || viewportWidth || 600;
    const height = canvas.clientHeight || 26;
    const nextCache = buildMinimapStaticLayer(
      width,
      height,
      dpr,
      masterPeaks,
      highlightRatios,
      viewWindow,
      chapterDividerRatios,
      readTimelinePalette(canvas),
    );
    minimapCacheRef.current = nextCache;
    paintLivePosition(getCurrentTime(), true);
    return () => {
      if (minimapCacheRef.current === nextCache) {
        minimapCacheRef.current = null;
      }
      if (nextCache) {
        nextCache.base.width = 0;
        nextCache.base.height = 0;
      }
    };
  }, [masterPeaks, highlightRatios, chapterDividerRatios, viewWindow, viewportWidth, getCurrentTime, paintLivePosition, resolvedScheme, preference, accent]);

  // Subscribe to 60fps audio clock directly for zero-React-render playhead & canvas updates
  useEffect(() => {
    paintLivePosition(getCurrentTime(), true);
    return subscribeTime((timeSec) => paintLivePosition(timeSec, false));
  }, [subscribeTime, getCurrentTime, paintLivePosition, currentTime]);

  const clientXToTime = useCallback(
    (clientX: number): number => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || duration <= 0) return 0;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return ratio * duration;
    },
    [duration],
  );

  const dragCtxRef = useRef({
    clientXToTime,
    duration,
    snapBeats,
    onDraftLoopChange,
    onCommitLoopRange,
    onSeek,
  });
  useEffect(() => {
    dragCtxRef.current = {
      clientXToTime,
      duration,
      snapBeats,
      onDraftLoopChange,
      onCommitLoopRange,
      onSeek,
    };
  });

  useEffect(() => {
    if (!isTracking) return;

    const handleMove = (event: PointerEvent) => {
      const mode = dragModeRef.current;
      if (!mode) return;
      if (!hasDraggedRef.current && Math.abs(event.clientX - originClientXRef.current) < DRAG_THRESHOLD_PX) {
        return;
      }
      hasDraggedRef.current = true;
      const { clientXToTime: toTime, duration: dur, snapBeats: beats, onDraftLoopChange: emitDraft } =
        dragCtxRef.current;
      const hoveredTime = toTime(event.clientX);

      const next: TrackLoopRange | null =
        mode === 'move' && moveInitialRangeRef.current
          ? translateTrackLoopRange(
              moveInitialRangeRef.current,
              hoveredTime - anchorTimeRef.current,
              dur,
              beats,
            )
          : mode === 'start' || mode === 'end'
            ? resizeTrackLoopBoundary(anchorTimeRef.current, hoveredTime, dur, beats)
            : normalizeTrackLoopRange(anchorTimeRef.current, hoveredTime, dur, beats);
      if (!next) return;
      latestDraftRef.current = next;
      setDraftLoop(next);
      emitDraft(next);
    };

    const handleEnd = (event: PointerEvent) => {
      const wasDrag = hasDraggedRef.current;
      const mode = dragModeRef.current;
      const committed = latestDraftRef.current;
      const clickedTime = anchorTimeRef.current;
      const { onDraftLoopChange: emitDraft, onCommitLoopRange: commitRange, onSeek: seek } =
        dragCtxRef.current;

      dragModeRef.current = null;
      moveInitialRangeRef.current = null;
      hasDraggedRef.current = false;
      latestDraftRef.current = null;
      setIsTracking(false);
      setIsMovingLoop(false);
      setDraftLoop(null);
      emitDraft(null);

      if (wasDrag && committed) {
        commitRange(committed);
        return;
      }
      if (event.type === 'pointerup' && (mode === 'sweep' || mode === 'move')) {
        seek(clickedTime);
      }
    };

    window.addEventListener('pointermove', handleMove, { passive: true });
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
    };
  }, [isTracking]);

  const beginDrag = (
    mode: DragMode,
    anchorTime: number,
    clientX: number,
    initialRange: TrackLoopRange | null = null,
  ) => {
    if (disabled || duration <= 0) return;
    dragModeRef.current = mode;
    anchorTimeRef.current = anchorTime;
    moveInitialRangeRef.current = initialRange;
    originClientXRef.current = clientX;
    hasDraggedRef.current = false;
    latestDraftRef.current = mode === 'sweep' ? null : (initialRange ?? visibleLoop);
    setIsMovingLoop(mode === 'move');
    setIsTracking(true);
  };

  const [draggingMarkerPos, setDraggingMarkerPos] = useState<{
    readonly markerId: string;
    readonly time: number;
  } | null>(null);
  const markerDragRef = useRef<{
    markerId: string;
    startX: number;
    moved: boolean;
    latestTime: number;
  } | null>(null);

  const handleTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || disabled || duration <= 0) return;
    const targetTime = clientXToTime(event.clientX);
    // Allow sweeping a loop section whenever Loop mode is active, or anytime via Alt+Drag
    if (!loopEnabled && !event.altKey) {
      onSeek(targetTime);
      return;
    }
    beginDrag('sweep', targetTime, event.clientX);
  };

  const handleNudgeBoundary = (which: 'start' | 'end', direction: -1 | 1) => {
    if (!loopRange || duration <= 0) return;
    const step = zoom >= 8 ? 0.25 : zoom >= 4 ? 0.5 : 1;
    const nextStart =
      which === 'start'
        ? Math.max(0, Math.min(loopRange.endTime - MIN_TRACK_LOOP_SEC, loopRange.startTime + direction * step))
        : loopRange.startTime;
    const nextEnd =
      which === 'end'
        ? Math.max(loopRange.startTime + MIN_TRACK_LOOP_SEC, Math.min(duration, loopRange.endTime + direction * step))
        : loopRange.endTime;
    const normalized = normalizeTrackLoopRange(nextStart, nextEnd, duration, snapBeats);
    if (normalized) onCommitLoopRange(normalized);
  };

  const handleMinimapPointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    if (zoom > 1.01) {
      onJumpToRatio(ratio);
    } else if (duration > 0) {
      onSeek(ratio * duration);
    }
  };

  const loopStartPct = visibleLoop && duration > 0 ? (visibleLoop.startTime / duration) * 100 : 0;
  const loopWidthPct =
    visibleLoop && duration > 0
      ? ((visibleLoop.endTime - visibleLoop.startTime) / duration) * 100
      : 0;
  const loopEndPct = loopStartPct + loopWidthPct;
  const visibleStartSec = viewWindow.startRatio * duration;
  const visibleEndSec = viewWindow.endRatio * duration;

  const hasNativeFocusGroup =
    typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;

  const handleChapterKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (hasNativeFocusGroup || chapters.length <= 1) return;
      const isRtl =
        chapterStripRef.current &&
        typeof window !== 'undefined' &&
        window.getComputedStyle(chapterStripRef.current).direction === 'rtl';
      let nextIndex: number | null = null;
      if (event.key === 'ArrowRight') {
        nextIndex = (index + (isRtl ? -1 : 1) + chapters.length) % chapters.length;
      } else if (event.key === 'ArrowLeft') {
        nextIndex = (index + (isRtl ? 1 : -1) + chapters.length) % chapters.length;
      } else if (event.key === 'Home') {
        nextIndex = 0;
      } else if (event.key === 'End') {
        nextIndex = chapters.length - 1;
      }
      if (nextIndex === null) return;
      event.preventDefault();
      setFocusedChapterIndex(nextIndex);
      const buttons = chapterStripRef.current?.querySelectorAll<HTMLButtonElement>('[data-chapter-id]');
      buttons?.[nextIndex]?.focus();
    },
    [chapters.length, hasNativeFocusGroup],
  );

  const hasVisibleChapters = chapters.length > 0 && duration > 0;
  const clampedFocusIdx = Math.min(focusedChapterIndex, Math.max(0, chapters.length - 1));

  return (
    <div className={styles.masterTimelineSection}>
      <div className={styles.timelineMetaBar}>
        <div className={styles.timeReadoutGroup}>
          <span className={`${styles.primaryTimecode} mono-tabular`}>
            <span ref={timecodeRef} />
            <span className={styles.timeDivider}> / </span>
            {formatTrackTime(duration)}
          </span>
          <span className={`${styles.viewWindowBadge} mono-tabular`}>
            {zoom > 1.01 && duration > 0
              ? t('timeline.viewingRange', {
                  start: formatTrackTime(visibleStartSec),
                  end: formatTrackTime(visibleEndSec),
                  zoom: zoom.toFixed(zoom % 1 === 0 ? 0 : 1),
                })
              : t('timeline.fullSong')}
          </span>
        </div>

        <div className={styles.zoomControls} role="group" aria-label={t('timeline.zoomControlsAria')}>
          <button
            type="button"
            className={styles.zoomIconBtn}
            disabled={disabled || zoom <= 1}
            aria-label={t('timeline.zoomOutAria')}
            title={t('timeline.zoomOutTitle')}
            onClick={() => onStepZoom('out')}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              zoom_out
            </span>
          </button>

          <div className={styles.zoomPresets}>
            {TIMELINE_ZOOM_PRESETS.map((preset) => {
              const isActive = Math.abs(zoom - preset) < 0.08;
              return (
                <button
                  key={preset}
                  type="button"
                  className={`${styles.zoomPresetBtn} ${isActive ? styles.zoomPresetActive : ''}`}
                  disabled={disabled}
                  aria-pressed={isActive}
                  onClick={() => onZoomChange(preset)}
                >
                  {preset === 1 ? t('timeline.fit') : `${preset}×`}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className={styles.zoomIconBtn}
            disabled={disabled || zoom >= 16}
            aria-label={t('timeline.zoomInAria')}
            title={t('timeline.zoomInTitle')}
            onClick={() => onStepZoom('in')}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              zoom_in
            </span>
          </button>

          <button
            type="button"
            className={styles.loopBtn}
            disabled={disabled || !loopRange}
            title={
              loopRange
                ? t('timeline.zoomSectionTitle')
                : t('timeline.zoomSectionDisabledTitle')
            }
            onClick={onZoomToLoop}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              fit_screen
            </span>
            <span>{t('timeline.zoomSection')}</span>
          </button>

          <button
            type="button"
            className={`${styles.loopBtn} ${followPlayhead && zoom > 1.01 ? styles.loopBtnActive : ''}`}
            disabled={disabled || zoom <= 1.01}
            aria-pressed={followPlayhead}
            title={t('timeline.followTitle')}
            onClick={onToggleFollowPlayhead}
          >
            {t('timeline.follow')}
          </button>
        </div>
      </div>

      <div className={styles.overviewStack}>
        {hasVisibleChapters && (
          <div
            ref={chapterStripRef}
            role="toolbar"
            aria-label={t('timeline.songSectionsAria')}
            className={styles.chapterStrip}
            {...(hasNativeFocusGroup ? { focusgroup: 'toolbar wrap' } : {})}
          >
            {chapters.map((chapter, idx) => {
              const leftPct = (chapter.startTime / duration) * 100;
              const widthPct = ((chapter.endTime - chapter.startTime) / duration) * 100;
              const isSelected = selectedChapterIdSet.has(chapter.id);
              const barRangeText =
                chapter.endBarNumber > chapter.startBarNumber
                  ? t('tabs.barScopeRange', {
                      start: chapter.startBarNumber,
                      end: chapter.endBarNumber,
                    })
                  : t('tabs.barScopeSingle', { bar: chapter.startBarNumber });
              const timeRangeText = `${formatTrackTime(chapter.startTime)}–${formatTrackTime(chapter.endTime)}`;
              const tooltip = t('timeline.chapterTooltip', {
                label: chapter.label,
                bars: barRangeText,
                time: timeRangeText,
                multiKey: MULTI_SELECT_KEY_HINT,
              });
              return (
                <button
                  key={chapter.id}
                  type="button"
                  data-chapter-id={chapter.id}
                  className={styles.chapterChip}
                  style={{
                    insetInlineStart: `${leftPct}%`,
                    inlineSize: `${widthPct}%`,
                  }}
                  aria-pressed={isSelected}
                  aria-label={`${chapter.label}, ${barRangeText}, ${timeRangeText}`}
                  title={tooltip}
                  tabIndex={hasNativeFocusGroup ? undefined : idx === clampedFocusIdx ? 0 : -1}
                  disabled={disabled}
                  onFocus={() => setFocusedChapterIndex(idx)}
                  onKeyDown={(event) => handleChapterKeyDown(event, idx)}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (disabled || !onChapterClick) return;
                    onChapterClick(chapter.id, {
                      multi: event.metaKey || event.ctrlKey,
                      range: event.shiftKey,
                    });
                  }}
                >
                  <span className={styles.chapterLabelText}>{chapter.label}</span>
                </button>
              );
            })}
          </div>
        )}

        <div
          className={`${styles.minimapWrap} ${hasVisibleChapters ? styles.minimapWithChapters : ''} ${zoom <= 1.01 ? styles.minimapFull : ''}`}
          title={zoom > 1.01 ? t('timeline.minimapPanTitle') : t('timeline.minimapFullTitle')}
        >
          <canvas
            ref={minimapCanvasRef}
            className={styles.minimapCanvas}
            onPointerDown={(event) => {
              if (event.button !== 0 || disabled) return;
              isMinimapDraggingRef.current = true;
              event.currentTarget.setPointerCapture(event.pointerId);
              handleMinimapPointer(event);
            }}
            onPointerMove={(event) => {
              if (!isMinimapDraggingRef.current) return;
              handleMinimapPointer(event);
            }}
            onPointerUp={(event) => {
              isMinimapDraggingRef.current = false;
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
            }}
            onPointerCancel={() => {
              isMinimapDraggingRef.current = false;
            }}
          />
        </div>
      </div>

      <label htmlFor={scrubberId} className="sr-only">
        {t('timeline.playbackPositionLabel')}
      </label>
      <input
        ref={scrubberInputRef}
        id={scrubberId}
        type="range"
        className={`sr-only ${styles.scrubberInput}`}
        min={0}
        max={duration > 0 ? duration : 100}
        step={0.5}
        defaultValue={currentTime}
        disabled={disabled}
        aria-valuetext={t('timeline.timeOfTotal', {
          current: formatTrackTime(currentTime),
          total: formatTrackTime(duration),
        })}
        onChange={(event) => onSeek(Number(event.target.value))}
      />

      <div className={styles.waveformViewportFrame}>
        <div
          ref={scrollViewportRef}
          className={`${styles.waveformScroller} ${disabled ? styles.railDisabled : ''}`}
          onScroll={onViewportScroll}
        >
          <div
            ref={trackRef}
            className={`${styles.waveformTrack} ${loopEnabled ? styles.railLoopMode : ''}`}
            style={{ inlineSize: `${zoom * 100}%` }}
            onPointerDown={handleTrackPointerDown}
          >
            <canvas
              ref={masterCanvasRef}
              className={styles.masterCanvas}
              style={viewportWidth > 0 ? { inlineSize: `${viewportWidth}px` } : undefined}
              aria-hidden="true"
            />

            {hasDisjointSegments && duration > 0 ? (
              selectedChapterSegments.map((seg, idx) => {
                const startPct = (seg.startTime / duration) * 100;
                const widthPct = ((seg.endTime - seg.startTime) / duration) * 100;
                return (
                  <div
                    key={`chapter-seg-${idx}-${seg.startTime.toFixed(2)}`}
                    className={styles.loopRegion}
                    style={{ insetInlineStart: `${startPct}%`, inlineSize: `${widthPct}%` }}
                    aria-hidden="true"
                  />
                );
              })
            ) : visibleLoop ? (
              <>
                <div
                  className={`${styles.loopRegion} ${styles.loopRegionInteractive} ${isMovingLoop ? styles.loopRegionDragging : ''}`}
                  style={{ insetInlineStart: `${loopStartPct}%`, inlineSize: `${loopWidthPct}%` }}
                  title={t('timeline.dragMoveLoopTitle')}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (event.button !== 0 || disabled) return;
                    const clickedTime = clientXToTime(event.clientX);
                    beginDrag('move', clickedTime, event.clientX, visibleLoop);
                  }}
                />
                <button
                  type="button"
                  className={styles.handle}
                  style={{ insetInlineStart: `${loopStartPct}%` }}
                  aria-label={t('timeline.adjustLoopStartAria', { time: formatTrackTime(visibleLoop.startTime) })}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (event.button !== 0) return;
                    beginDrag('start', visibleLoop.endTime, event.clientX, visibleLoop);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                      event.preventDefault();
                      handleNudgeBoundary('start', event.key === 'ArrowLeft' ? -1 : 1);
                    }
                  }}
                />
                <button
                  type="button"
                  className={styles.handle}
                  style={{ insetInlineStart: `${loopEndPct}%` }}
                  aria-label={t('timeline.adjustLoopEndAria', { time: formatTrackTime(visibleLoop.endTime) })}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (event.button !== 0) return;
                    beginDrag('end', visibleLoop.startTime, event.clientX, visibleLoop);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                      event.preventDefault();
                      handleNudgeBoundary('end', event.key === 'ArrowLeft' ? -1 : 1);
                    }
                  }}
                />
              </>
            ) : null}

            {duration > 0 &&
              markers.map((marker) => {
                const isDraggingThis = draggingMarkerPos?.markerId === marker.id;
                const displayTime = isDraggingThis ? draggingMarkerPos.time : marker.time;
                const leftPct = Math.max(0, Math.min(100, (displayTime / duration) * 100));
                const flipLeft = leftPct > 50;
                const fullLabel = marker.number <= 9
                  ? formatNumberedMarkerLabel(marker, t('markers.marker'))
                  : marker.label.trim() || t('markers.marker');
                const formattedTime = formatTrackTime(displayTime, {
                  showMilliseconds: showMarkerMilliseconds,
                });
                return (
                  <div
                    key={marker.id}
                    className={`${styles.markerAnchor} ${styles[`markerColor_${marker.color}`]} ${isDraggingThis ? styles.markerAnchorDragging : ''}`}
                    style={{ insetInlineStart: `${leftPct}%` }}
                  >
                    <span className={styles.markerLine} aria-hidden="true" />
                    <button
                      type="button"
                      className={`${styles.markerPin} ${flipLeft ? styles.markerPinFlipLeft : ''}`}
                      disabled={disabled}
                      aria-keyshortcuts={marker.number <= 9 ? String(marker.number) : undefined}
                      aria-label={t('timeline.markerAtTimeAria', { label: fullLabel, time: formattedTime })}
                      title={
                        markersLocked
                          ? t('timeline.markerLockedTitle', { label: fullLabel, time: formattedTime })
                          : t('timeline.markerMoveTitle', { label: fullLabel, time: formattedTime })
                      }
                      onClick={(event) => {
                        event.stopPropagation();
                        // Handle synthetic keyboard/screen-reader clicks (pointer clicks already handled on pointerup)
                        if (event.detail === 0) {
                          onMarkerJump?.(marker.id);
                        }
                      }}
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        if (event.button !== 0 || disabled) return;
                        markerDragRef.current = {
                          markerId: marker.id,
                          startX: event.clientX,
                          moved: false,
                          latestTime: marker.time,
                        };
                        event.currentTarget.setPointerCapture(event.pointerId);
                      }}
                      onPointerMove={(event) => {
                        const drag = markerDragRef.current;
                        if (!drag || drag.markerId !== marker.id || markersLocked || !onMarkerMove) {
                          return;
                        }
                        if (!drag.moved && Math.abs(event.clientX - drag.startX) < DRAG_THRESHOLD_PX) {
                          return;
                        }
                        drag.moved = true;
                        const nextTime = clientXToTime(event.clientX);
                        drag.latestTime = nextTime;
                        setDraggingMarkerPos({ markerId: marker.id, time: nextTime });
                      }}
                      onPointerUp={(event) => {
                        event.stopPropagation();
                        const drag = markerDragRef.current;
                        markerDragRef.current = null;
                        setDraggingMarkerPos(null);
                        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                          event.currentTarget.releasePointerCapture(event.pointerId);
                        }
                        if (!drag) return;
                        if (drag.moved) {
                          onMarkerMove?.(marker.id, drag.latestTime);
                        } else {
                          onMarkerJump?.(marker.id);
                        }
                      }}
                      onPointerCancel={() => {
                        markerDragRef.current = null;
                        setDraggingMarkerPos(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          event.stopPropagation();
                          onMarkerJump?.(marker.id);
                        } else if (
                          !event.altKey &&
                          !markersLocked &&
                          onMarkerNudge &&
                          (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
                        ) {
                          event.preventDefault();
                          event.stopPropagation();
                          onMarkerNudge(marker.id, event.key === 'ArrowLeft' ? -1 : 1);
                        }
                      }}
                    >
                      <span className={styles.markerPinBadge} aria-hidden="true" />
                    </button>
                  </div>
                );
              })}

            <span
              ref={playheadRef}
              className={styles.playhead}
              aria-hidden="true"
            />
          </div>
        </div>

        {countInState && (
          <div className={styles.countInOverlay} role="status" aria-live="polite">
            <span className={styles.countInLabel}>{t('timeline.countInLabel')}</span>
            <span className={`${styles.countInBeat} mono-tabular`}>{countInState.currentBeat}</span>
            <div className={styles.countInDots} aria-hidden="true">
              {Array.from({ length: countInState.beatsPerBar }, (_, idx) => {
                const beatNum = idx + 1;
                const isActive = beatNum === countInState.currentBeat;
                const isPassed = beatNum < countInState.currentBeat;
                return (
                  <span
                    key={beatNum}
                    className={`${styles.countInDot} ${
                      isActive ? styles.countInDotActive : isPassed ? styles.countInDotPassed : ''
                    }`}
                  />
                );
              })}
            </div>
            <span className={`${styles.countInMeta} mono-tabular`}>{countInState.bpm} BPM</span>
          </div>
        )}
      </div>
    </div>
  );
});

/** Song-level loop range readout and A/B boundary actions shown when Loop mode is active. */
export const SongLoopBar = memo(function SongLoopBar({
  loopRange,
  effectiveBeats,
  isPlaying,
  loopPass,
  snapToBars,
  selectedChaptersSummary,
  selectedSegmentCount = 0,
  onToggleSnapToBars,
  onSetLoopStart,
  onSetLoopEnd,
  onZoomToLoop,
  onClearLoopRange,
}: SongLoopBarProps) {
  const { t } = useI18n();
  const barLabel =
    loopRange && selectedSegmentCount <= 1
      ? formatLoopBarRange(loopRange, effectiveBeats, (from, to) => barRangeLabel(t, from, to))
      : null;
  const hasBeats = effectiveBeats.length > 0;

  return (
    <div className={styles.loopBar}>
      <div className={styles.loopMeta}>
        {loopRange ? (
          <>
            {selectedChaptersSummary ? (
              <Badge tone="accent">
                {selectedSegmentCount > 1
                  ? t('timeline.sectionsMultiBadge', {
                      count: selectedSegmentCount,
                      summary: selectedChaptersSummary,
                    })
                  : t('songs.sectionBadge', { label: selectedChaptersSummary })}
              </Badge>
            ) : (
              <Badge tone="accent">
                {t('timeline.loopRangeBadge', {
                  start: formatTrackTime(loopRange.startTime),
                  end: formatTrackTime(loopRange.endTime),
                })}
              </Badge>
            )}
            {selectedChaptersSummary && selectedSegmentCount <= 1 && (
              <Badge tone="neutral">
                {formatTrackTime(loopRange.startTime)} – {formatTrackTime(loopRange.endTime)}
              </Badge>
            )}
            {barLabel && (
              <Badge className="mono-tabular" tone="neutral">{t('markers.beatGrid')} · {barLabel}</Badge>
            )}
            <Badge className="mono-tabular" tone={isPlaying ? 'success' : 'neutral'}>
              <span style={{ display: 'inline-block', minInlineSize: '3.6rem', textAlign: 'center' }}>
                {t('timeline.passBadge', { pass: loopPass })}
              </span>
            </Badge>
          </>
        ) : (
          <span>{t('timeline.loopDragHint')}</span>
        )}
      </div>

      <div className={styles.loopActions}>
        <Button variant="secondary" size="sm" onClick={onSetLoopStart}>
          {t('timeline.setA')}
        </Button>
        <Button variant="secondary" size="sm" onClick={onSetLoopEnd}>
          {t('timeline.setB')}
        </Button>
        {hasBeats && (
          <button
            type="button"
            className={`${styles.loopBtn} ${snapToBars ? styles.loopBtnActive : ''}`}
            aria-pressed={snapToBars}
            onClick={onToggleSnapToBars}
          >
            {t('timeline.snapBars')}
          </button>
        )}
        {loopRange && (
          <>
            <Button variant="secondary" size="sm" icon="fit_screen" onClick={onZoomToLoop}>
              {t('timeline.zoomToLoop')}
            </Button>
            <Button variant="secondary" size="sm" icon="close" onClick={onClearLoopRange}>
              {t('common.clear')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
});
