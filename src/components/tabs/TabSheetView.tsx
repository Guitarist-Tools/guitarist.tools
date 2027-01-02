import { useSavedTunings, useTabPlaybackCursor } from '../../state/practiceContext';
import { useI18n } from '../../i18n/useI18n';
import { memo, startTransition, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TabBar, TabColumn } from '../../domain/tabModel';
import type { TabScoreView } from '../../domain/tabScoreView';
import { areStaffLayoutsEqual } from '../../domain/tabStaffLayout';
import { TabStaffClef, TabStaffMeasure } from './TabStaff';
import { resolveTabBarNumber, tabTimeSignatureLabel } from '../../domain/tabBars';
import {
  computeBarColumnGeometry,
  measureInsets,
  measureNoteBounds,
  needsEndingRow,
  TAB_STAFF_PADDING_PX,
  DEFAULT_SHEET_WIDTH_PX,
  packBarsIntoFixedSystems,
  resolveColumnIndexFromRatio,
  tabTieNeighbors,
  type PackedTabSystem,
  type TabBarSliceMeta,
  type TabTieNeighbors,
} from '../../domain/tabSheetLayout';
import {
  buildVirtualSystemLayout,
  computeVirtualSystemWindow,
  shouldKeepVirtualWindow,
} from '../../domain/tabSheetVirtualization';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  formatTuningSummary,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import {
  normalizeLoopRange,
  type TabLoopRange,
  type TabPos,
} from '../../audio/guitarSynth';
import { formatNoteFretGlyph, tabTechniqueSpans } from '../../domain/tabArticulationGeometry';
import { getPreferredScrollBehavior } from '../../utils/scrollBehavior';
import {
  computeLookaheadScrollTop,
  findEffectiveVerticalScroller,
  measureWindowTabReadingBand,
  scrollTabSystemWithLookahead,
} from '../../utils/tabScrollFollow';
import { adjustTabLoopRangeByKey, getLoopSliderMetrics, isWholeTabLoopRange } from './tabLoopKeyboard';
import { TabArticulationOverlay } from './TabArticulationOverlay';
import { TabEndingRow, TabRepeatBarlines } from './TabRepeats';
import { TabRhythmSvg } from './TabRhythmSvg';
import styles from './TabPlayer.module.css';

const LOOP_DRAG_THRESHOLD_PX = 6;
const SHEET_BASE_ROW_HEIGHT_PX = 15.2; // matches --staff-row: 0.95rem

function getSheetTopInScroller(root: HTMLElement, scroller: HTMLElement): number {
  return Math.max(0, scroller.scrollTop + root.getBoundingClientRect().top - scroller.getBoundingClientRect().top);
}

function getSheetViewportMetrics(root: HTMLElement | null, scroller: HTMLElement | null) {
  if (scroller && root) {
    const rRect = root.getBoundingClientRect();
    const sRect = scroller.getBoundingClientRect();
    return {
      scrollTop: Math.max(0, sRect.top - rRect.top),
      viewportHeight: scroller.clientHeight || window.innerHeight || 472,
    };
  }
  const rRect = root?.getBoundingClientRect();
  return {
    scrollTop: rRect ? Math.max(0, -rRect.top) : 0,
    viewportHeight: (typeof window !== 'undefined' ? window.innerHeight : 0) || 472,
  };
}

interface TabSheetViewProps {
  scoreView?: TabScoreView;
  instrument?: 'guitar' | 'bass';
  capo?: number;
  revealBarRef?: React.Ref<(barIndex: number) => void>;
  bars: readonly TabBar[];
  bpm: number;
  tuning?: GuitarTuningConfig;
  activeCursor: { bar: number; step: number } | null;
  /**
   * Optional imperative playback cursor subscription for zero-React-render 60fps tracking
   * (used by SyncedTabPreview while live video & stem waveforms are active).
   */
  subscribeCursor?: (listener: (pos: TabPos | null) => void) => () => void;
  matchMap: Record<string, 'hit' | 'miss'>;
  loopEnabled: boolean;
  loopRange: TabLoopRange | null;
  /** A full TAB excerpt can still be a selection within a longer song. */
  highlightWholeTabLoop?: boolean;
  /** When true (hybrid study clock), keyboard loop handles step by whole bars. */
  wholeBarLoop?: boolean;
  isPlaying: boolean;
  /** Optional scale factor (e.g. 0.75–1.8) for crisp non-stretching tab zooming. */
  zoom?: number;
  /** Optional first bar offset when rendering a 2-line slice of a longer song. */
  showTopMeta?: boolean;
  /** Controls auto-scrolling when active system changes (defaults to 'nearest'). */
  autoScrollMode?: 'nearest' | 'container-top' | 'none';
  /** Optional live draft callback while dragging loop boundaries (e.g. to sync with Song Timeline). */
  onDraftLoopRangeChange?: (next: TabLoopRange | null) => void;
  onLoopRangeChange: (next: TabLoopRange) => void;
  onJumpToPos: (pos: TabPos) => void;
}

function resolveStepInMeasureElement(
  measureEl: HTMLElement,
  barObj: TabBar | undefined,
  clientX: number,
  rect: DOMRect,
): number {
  if (barObj && barObj.columns.length === 0) return 0;
  const { left, width } = measureNoteBounds(
    rect, Number(measureEl.dataset.staffLead) || 0, Number(measureEl.dataset.staffTrail) || 0,
  );
  const ratio = Math.max(0, Math.min(0.9999, (clientX - left) / width));
  if (barObj && barObj.columns.length > 0) {
    const { normalizedEdges } = computeBarColumnGeometry(barObj.columns, width);
    const colIdx =
      normalizedEdges.length > 0
        ? resolveColumnIndexFromRatio(normalizedEdges, ratio)
        : Math.min(barObj.columns.length - 1, Math.floor(ratio * barObj.columns.length));
    return barObj.columns[colIdx]?.stepInBar ?? barObj.columns[barObj.columns.length - 1]?.stepInBar ?? 0;
  }
  const stepsPerBar = Number(measureEl.dataset.measureSteps) || 8;
  return Math.floor(ratio * stepsPerBar);
}

/**
 * Live viewport hit-test: checks `document.elementsFromPoint` first for O(1) exact column hits
 * (immune to scroll shifts and `content-visibility: auto`), falling back to the nearest laid-out
 * measure box when the pointer is in row gutters or beyond the viewport edge.
 */
function resolvePosAtClientPoint(
  root: HTMLElement,
  barByIndex: ReadonlyMap<number, TabBar>,
  sliceBarByKey: ReadonlyMap<string, TabBar>,
  clientX: number,
  clientY: number,
): TabPos | null {
  const resolveBarForNode = (node: HTMLElement, barIndex: number): TabBar | undefined => {
    const sliceAttr = node.dataset.barSlice;
    if (sliceAttr !== undefined) {
      const sliced = sliceBarByKey.get(`${barIndex}:${sliceAttr}`);
      if (sliced) return sliced;
    }
    return barByIndex.get(barIndex);
  };
  if (typeof document !== 'undefined' && typeof document.elementsFromPoint === 'function') {
    const stack = document.elementsFromPoint(clientX, clientY);
    for (let i = 0; i < stack.length; i += 1) {
      const node = stack[i];
      if (!(node instanceof HTMLElement) || !root.contains(node)) continue;
      if (node.dataset.colStep !== undefined) {
        const measureEl = node.closest<HTMLElement>('[data-measure-bar]');
        if (measureEl && root.contains(measureEl)) {
          return {
            bar: Number(measureEl.dataset.measureBar),
            step: Number(node.dataset.colStep),
          };
        }
      }
      if (node.dataset.measureBar !== undefined) {
        const barIndex = Number(node.dataset.measureBar);
        const rect = node.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          return {
            bar: barIndex,
            step: resolveStepInMeasureElement(node, resolveBarForNode(node, barIndex), clientX, rect),
          };
        }
      }
    }
  }

  const nodes = root.querySelectorAll<HTMLElement>('[data-measure-bar]');
  let bestEl: HTMLElement | null = null;
  let bestRect: DOMRect | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i]!;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (clientY >= rect.top - 18 && clientY <= rect.bottom + 18 && clientX >= rect.left && clientX <= rect.right) {
      bestEl = el;
      bestRect = rect;
      break;
    }
    const dy = clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
    const dx = clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
    const dist = dy * 4 + dx; // Prioritize matching the current system row vertically
    if (dist < bestDist) {
      bestDist = dist;
      bestEl = el;
      bestRect = rect;
    }
  }

  if (!bestEl || !bestRect) return null;
  const barIndex = Number(bestEl.dataset.measureBar);
  return {
    bar: barIndex,
    step: resolveStepInMeasureElement(bestEl, resolveBarForNode(bestEl, barIndex), clientX, bestRect),
  };
}

/** Computes the inclusive [startStep, endStep] slice of a bar inside a loop range, or [-1, -1]. */
function getBarLoopSlice(
  barIndex: number,
  stepsPerBar: number,
  loop: TabLoopRange | null,
): [number, number] {
  if (!loop || barIndex < loop.startBar || barIndex > loop.endBar) return [-1, -1];
  const s = barIndex === loop.startBar ? loop.startStep : 0;
  const e = barIndex === loop.endBar ? loop.endStep : stepsPerBar - 1;
  return [s, e];
}

interface MemoMeasureProps extends TabTieNeighbors {
  staff?: PackedTabSystem['staff'];
  bar: TabBar;
  prevBar: TabBar | null;
  nextVolta?: number;
  hasEndingRow: boolean;
  timeSignature?: string;
  isOpeningBar: boolean;
  sliceMeta?: TabBarSliceMeta;
  barWidthPx: number;
  leadPadPx: number;
  zoom: number;
  nextBarFirstCol?: TabColumn;
  stringLabels: readonly string[];
  isLastBarOfSong: boolean;
  systemHasArticulations: boolean;
  systemHasTabArticulations: boolean;
  activeStep: number;
  isPlayingBar: boolean;
  loopEnabled: boolean;
  loopStartStep: number;
  loopEndStep: number;
  hasLoopStartHandle: boolean;
  hasLoopEndHandle: boolean;
  loopSliderMax: number;
  loopStartValue: number;
  loopEndValue: number;
  loopStartText: string;
  loopEndText: string;
  barMatchStates: string;
  isPlaying: boolean;
  onStartNewDrag: (pos: TabPos, clientX: number, clientY: number, pointerId: number) => void;
  onStartResizeDrag: (
    edge: 'start' | 'end',
    clientX: number,
    clientY: number,
    pointerId: number,
    pointerType: string,
    handleEl: HTMLElement,
  ) => void;
  onAdjustLoopHandle: (edge: 'start' | 'end', key: string) => void;
  onJumpToPos: (pos: TabPos) => void;
  onTapJumpToPos: (pos: TabPos) => void;
}

interface LoopHandleButtonProps {
  readonly edge: 'start' | 'end';
  readonly valueNow: number;
  readonly valueMin: number;
  readonly valueMax: number;
  readonly valueText: string;
  readonly onStartResizeDrag: (
    edge: 'start' | 'end',
    clientX: number,
    clientY: number,
    pointerId: number,
    pointerType: string,
    handleEl: HTMLElement,
  ) => void;
  readonly onAdjustLoopHandle: (edge: 'start' | 'end', key: string) => void;
}

function LoopHandleButton({
  edge,
  valueNow,
  valueMin,
  valueMax,
  valueText,
  onStartResizeDrag,
  onAdjustLoopHandle,
}: LoopHandleButtonProps) {
  const { t } = useI18n();
  const isStart = edge === 'start';
  const label = t(isStart ? 'tabMeasure.loopStartAria' : 'tabMeasure.loopEndAria');
  const hint = t(isStart ? 'tabMeasure.loopStartTitle' : 'tabMeasure.loopEndTitle');
  return (
    <button
      type="button"
      data-loop-handle={edge}
      role="slider"
      className={`${styles.loopHandle} ${isStart ? styles.loopHandleStart : styles.loopHandleEnd}`}
      aria-label={label}
      aria-valuemin={valueMin}
      aria-valuemax={valueMax}
      aria-valuenow={valueNow}
      aria-valuetext={valueText}
      title={hint}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        onStartResizeDrag(edge, e.clientX, e.clientY, e.pointerId, e.pointerType, e.currentTarget);
      }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        onAdjustLoopHandle(edge, e.key);
      }}
    />
  );
}

/**
 * Memoized single measure: only re-renders when ITS OWN playhead step, loop slice,
 * or live match state changes — skipping all 250+ unaffected measures during drag!
 */
const TabMeasureView = memo(function TabMeasureView({
  staff,
  bar,
  prevBar,
  nextVolta,
  hasEndingRow,
  timeSignature,
  isOpeningBar,
  sliceMeta,
  barWidthPx,
  leadPadPx: staffLead,
  zoom,
  nextBarFirstCol,
  stringLabels,
  isLastBarOfSong,
  systemHasArticulations,
  systemHasTabArticulations,
  activeStep,
  isPlayingBar,
  loopEnabled,
  loopStartStep,
  loopEndStep,
  hasLoopStartHandle,
  hasLoopEndHandle,
  loopSliderMax,
  loopStartValue,
  loopEndValue,
  loopStartText,
  loopEndText,
  barMatchStates,
  isPlaying,
  onStartNewDrag,
  onStartResizeDrag,
  onAdjustLoopHandle,
  onJumpToPos,
  onTapJumpToPos,
  ...tieNeighbors
}: MemoMeasureProps) {
  const showTab = staff?.scoreView !== 'staff';
  const { pmSpans, letRingSpans } = useMemo(() => tabTechniqueSpans(bar.columns), [bar.columns]);
  const { t } = useI18n();
  const { leadPadPx, trailPadPx } = measureInsets(bar, zoom, staffLead);
  const { width: noteWidth } = measureNoteBounds({ left: 0, width: barWidthPx }, leadPadPx, trailPadPx);
  const barGeom = useMemo(
    () => computeBarColumnGeometry(bar.columns, noteWidth),
    [bar.columns, noteWidth],
  );
  const colGridStyle = useMemo(
    () => ({
      gridTemplateColumns: barGeom.gridTemplateColumns,
    }),
    [barGeom.gridTemplateColumns],
  );

  const resolveStepFromClientX = useCallback(
    (clientX: number, targetEl: HTMLElement): number => {
      if (bar.columns.length === 0) return 0;
      const rect = targetEl.getBoundingClientRect();
      const { left, width } = measureNoteBounds(rect, leadPadPx, trailPadPx);
      if (rect.width <= 0) return bar.columns[0]?.stepInBar ?? 0;
      const ratio = Math.max(0, Math.min(0.9999, (clientX - left) / width));
      const colIdx =
        barGeom.normalizedEdges.length > 0
          ? resolveColumnIndexFromRatio(barGeom.normalizedEdges, ratio)
          : Math.min(bar.columns.length - 1, Math.floor(ratio * bar.columns.length));
      return bar.columns[colIdx]?.stepInBar ?? bar.columns[0]?.stepInBar ?? 0;
    },
    [bar.columns, barGeom.normalizedEdges, leadPadPx, trailPadPx],
  );

  const barDisplayNum = bar.barNumber ?? bar.index + 1;
  const barAriaLabel = [
    t('tabSheet.barAria', { bar: barDisplayNum }),
    bar.section,
    bar.bpm ? t('songs.bpmValue', { bpm: bar.bpm }) : undefined,
  ]
    .filter(Boolean)
    .join(' · ');

  const hasInterStaffGap = Boolean(staff?.scoreView === 'both' && systemHasTabArticulations);
  const interStaffGapPx = hasInterStaffGap ? 2.35 * 16 * zoom : 0;

  return (
    <div
      data-bar-index={bar.index}
      data-bar-slice={sliceMeta ? sliceMeta.sliceIndex : undefined}
      style={leadPadPx || trailPadPx ? ({
        '--staff-lead': `${leadPadPx}px`,
        '--staff-trail': `${trailPadPx}px`,
      } as CSSProperties) : undefined}
      className={[
        styles.measure,
        hasLoopStartHandle || hasLoopEndHandle ? styles.measureHasLoopHandle : '',
        isLastBarOfSong && !sliceMeta?.continuesAfter ? styles.measureFinal : '',
        sliceMeta?.continuesBefore ? styles.measureContinuesBefore : '',
        sliceMeta?.continuesAfter ? styles.measureContinuesAfter : '',
        bar.repeatEnd ? styles.measureRepeatEnd : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div
        className={styles.measureMetaRow}
        onClick={() => onJumpToPos({ bar: bar.index, step: bar.columns[0]?.stepInBar ?? 0 })}
        title={t(isPlaying ? 'tabSheet.jumpPlaybackBarTitle' : 'tabSheet.moveCursorBarTitle', {
          bar: barDisplayNum,
        })}
      >
        <button
          type="button"
          className={`${styles.measureNumBtn} mono-tabular`}
          data-measure-jump-btn="true"
          aria-label={barAriaLabel}
          aria-description={timeSignature}
          aria-current={isPlayingBar || activeStep >= 0 ? 'true' : undefined}
          onClick={(e) => {
            e.stopPropagation();
            onJumpToPos({ bar: bar.index, step: bar.columns[0]?.stepInBar ?? 0 });
          }}
          title={t(isPlaying ? 'tabSheet.jumpPlaybackBarTitle' : 'tabSheet.moveCursorBarTitle', {
            bar: barDisplayNum,
          })}
        >
          {sliceMeta?.continuesBefore ? `↳ ${barDisplayNum}` : barDisplayNum}
        </button>
        {/* Staff systems already show changes beside the clef. */}
        {!staff && !isOpeningBar && !sliceMeta?.continuesBefore && timeSignature && (
          <span className={`${styles.measureTimeBadge} mono-tabular`} aria-hidden="true">
            {timeSignature}
          </span>
        )}
        {bar.section && <span className={styles.measureSectionTag} title={bar.section}>{bar.section}</span>}
        {bar.bpm && <span className={styles.measureTempoTag}>{bar.section && '· '}♩={bar.bpm}</span>}
        {sliceMeta?.continuesAfter && (
          <span className={styles.measureContinueTag} aria-hidden="true">
            ↪
          </span>
        )}
      </div>

      {hasEndingRow && (
        <TabEndingRow bar={bar} previous={prevBar?.volta} next={nextVolta} zoom={zoom} />
      )}
      {systemHasArticulations && <div className={styles.measureArtBand} aria-hidden="true" />}

      <div
        className={[
          styles.measureStaff,
          bar.columns.length === 0 && loopStartStep >= 0 ? styles.measureStaffLooped : '',
          activeStep >= 0 && bar.columns.length === 0 ? styles.measureStaffActive : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-measure-bar={bar.index}
        data-playhead={isPlayingBar || undefined}
        data-bar-playhead={isPlayingBar || undefined}
        data-bar-slice={sliceMeta ? sliceMeta.sliceIndex : undefined}
        data-score-view={staff?.scoreView}
        data-staff-lead={leadPadPx || undefined}
        data-staff-trail={trailPadPx || undefined}
        style={
          staff
            ? ({
                '--notation-height': staff.heightPx + 'px',
                ...(hasInterStaffGap ? { '--tab-art-gap': 'calc(2.35rem * var(--tab-zoom, 1))' } : undefined),
              } as CSSProperties)
            : undefined
        }
        data-measure-steps={bar.columns.length}
        onPointerDown={(e) => {
          if (e.pointerType === 'touch' || e.button !== 0 || !loopEnabled || bar.columns.length > 0) return;
          e.preventDefault();
          onStartNewDrag({ bar: bar.index, step: 0 }, e.clientX, e.clientY, e.pointerId);
        }}
        onClick={(e) => {
          const step = resolveStepFromClientX(e.clientX, e.currentTarget);
          if (loopEnabled) {
            onTapJumpToPos({ bar: bar.index, step });
            return;
          }
          onJumpToPos({ bar: bar.index, step });
        }}
      >
        {showTab && (bar.repeatStart || bar.repeatEnd) && (
          <TabRepeatBarlines bar={bar} strings={stringLabels.length} zoom={zoom} />
        )}
        {staff && (
          <TabStaffMeasure
            bar={bar}
            staff={staff}
            geometry={barGeom}
            prevBar={prevBar}
            {...tieNeighbors}
            nextBarFirstCol={nextBarFirstCol}
            isLastBar={isLastBarOfSong}
            leadPadPx={leadPadPx}
          />
        )}
        {hasInterStaffGap && <div className={styles.interStaffArtGap} aria-hidden="true" />}
        <TabArticulationOverlay
          labelsOnly={!showTab}
          labelOffsetPx={showTab && staff ? staff.heightPx + interStaffGapPx : 0}
          bar={bar}
          prevBar={prevBar}
          {...tieNeighbors}
          nextBarFirstCol={nextBarFirstCol}
          measureWidthPx={barWidthPx}
          horizontalPaddingPx={TAB_STAFF_PADDING_PX}
          leadingPaddingPx={leadPadPx}
          trailingPaddingPx={trailPadPx}
          rowHeightPx={SHEET_BASE_ROW_HEIGHT_PX * zoom}
          stringCount={stringLabels.length}
          zoom={zoom}
          className={styles.articulationOverlaySvg}
        />
        {bar.columns.length === 0 && hasLoopStartHandle && (
          <LoopHandleButton
            edge="start"
            valueMin={0}
            valueMax={loopEndValue}
            valueNow={loopStartValue}
            valueText={loopStartText}
            onStartResizeDrag={onStartResizeDrag}
            onAdjustLoopHandle={onAdjustLoopHandle}
          />
        )}
        {bar.columns.length === 0 && hasLoopEndHandle && (
          <LoopHandleButton
            edge="end"
            valueMin={loopStartValue}
            valueMax={loopSliderMax}
            valueNow={loopEndValue}
            valueText={loopEndText}
            onStartResizeDrag={onStartResizeDrag}
            onAdjustLoopHandle={onAdjustLoopHandle}
          />
        )}
        <div className={styles.columnOverlayGrid} style={colGridStyle}>
          {(() => {
            let firstLoopColIdx = -1;
            let lastLoopColIdx = -1;
            if (loopStartStep >= 0) {
              for (let i = 0; i < bar.columns.length; i += 1) {
                const s = bar.columns[i]!.stepInBar;
                if (s >= loopStartStep && s <= loopEndStep) {
                  if (firstLoopColIdx < 0) firstLoopColIdx = i;
                  lastLoopColIdx = i;
                }
              }
            }
            if (bar.columns.length > 0) {
              const lastColStep = bar.columns[bar.columns.length - 1]!.stepInBar;
              const firstColStep = bar.columns[0]!.stepInBar;
              if (hasLoopStartHandle && firstLoopColIdx < 0) {
                firstLoopColIdx = loopStartStep > lastColStep ? bar.columns.length - 1 : 0;
              }
              if (hasLoopEndHandle && lastLoopColIdx < 0) {
                lastLoopColIdx = loopEndStep >= 0 && loopEndStep < firstColStep ? 0 : bar.columns.length - 1;
              }
            }
            return bar.columns.map((col, idx) => {
              const isActiveCol = activeStep === col.stepInBar;
              const matchChar = barMatchStates[idx];
              const inLoop = loopStartStep >= 0 && col.stepInBar >= loopStartStep && col.stepInBar <= loopEndStep;
              const isLoopStart = hasLoopStartHandle && idx === firstLoopColIdx;
              const isLoopEnd = hasLoopEndHandle && idx === lastLoopColIdx;

              return (
                <div
                  key={col.id}
                  data-col-step={col.stepInBar}
                  className={[
                    styles.colLane,
                    loopEnabled ? styles.colLaneLoopMode : '',
                    inLoop ? styles.colLaneLooped : '',
                    isActiveCol ? styles.colLaneActive : '',
                    matchChar === 'h' ? styles.colLaneHit : '',
                    matchChar === 'm' ? styles.colLaneMiss : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  title={t(
                    loopEnabled
                      ? isPlaying
                        ? 'tabSheet.colLoopPlayingTitle'
                        : 'tabSheet.colLoopCursorTitle'
                      : isPlaying
                        ? 'tabSheet.colPlayingTitle'
                        : 'tabSheet.colCursorTitle',
                    { bar: barDisplayNum, step: col.stepInBar + 1 },
                  )}
                  onPointerDown={(e) => {
                    if (e.pointerType === 'touch' || e.button !== 0 || !loopEnabled) return;
                    e.preventDefault();
                    onStartNewDrag({ bar: bar.index, step: col.stepInBar }, e.clientX, e.clientY, e.pointerId);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (loopEnabled) {
                      onTapJumpToPos({ bar: bar.index, step: col.stepInBar });
                    } else {
                      onJumpToPos({ bar: bar.index, step: col.stepInBar });
                    }
                  }}
                >
                  {isLoopStart && (
                    <LoopHandleButton
                      edge="start"
                      valueMin={0}
                      valueMax={loopEndValue}
                      valueNow={loopStartValue}
                      valueText={loopStartText}
                      onStartResizeDrag={onStartResizeDrag}
                      onAdjustLoopHandle={onAdjustLoopHandle}
                    />
                  )}
                  {isLoopEnd && (
                    <LoopHandleButton
                      edge="end"
                      valueMin={loopStartValue}
                      valueMax={loopSliderMax}
                      valueNow={loopEndValue}
                      valueText={loopEndText}
                      onStartResizeDrag={onStartResizeDrag}
                      onAdjustLoopHandle={onAdjustLoopHandle}
                    />
                  )}
                </div>
              );
            });
          })()}
        </div>

        {showTab && stringLabels.map((strLabel, sIdx) => (
          <div key={`${sIdx}-${strLabel}`} data-tab-strings className={styles.continuousStringLine}>
            <div className={styles.stringCells} style={colGridStyle}>
              {bar.columns.map((col, idx) => {
                const note = col.notes.find((n) => n.stringIndex === sIdx);
                if (!note) return null;
                const isActiveCol = activeStep === col.stepInBar;
                const matchChar = barMatchStates[idx];
                return (
                  <div
                    key={col.id}
                    className={styles.noteSlot}
                    style={{ gridColumn: idx + 1 }}
                  >
                    <span
                      data-fret={note.fret}
                      data-fret-step={col.stepInBar}
                      className={[
                        styles.engravedFret,
                        'mono-tabular',
                        note.tied ? styles.fretTied : '',
                        note.ghost ? styles.fretGhost : '',
                        note.accent ? styles.fretAccent : '',
                        isActiveCol ? styles.fretActive : '',
                        matchChar === 'h' ? styles.fretHit : '',
                        matchChar === 'm' ? styles.fretMiss : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      {formatNoteFretGlyph(note)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div
        className={styles.measureFooter}
        onClick={(e) => {
          const step = resolveStepFromClientX(e.clientX, e.currentTarget);
          if (loopEnabled) {
            onTapJumpToPos({ bar: bar.index, step });
            return;
          }
          onJumpToPos({ bar: bar.index, step });
        }}
      >
        {showTab && <TabRhythmSvg
          columns={bar.columns}
          stepsPerBar={sliceMeta?.originalStepsPerBar ?? bar.stepsPerBar}
          beats={bar.beats}
          beatType={bar.beatType}
          measureWidthPx={barWidthPx}
          horizontalPaddingPx={TAB_STAFF_PADDING_PX}
          leadingPaddingPx={leadPadPx}
          trailingPaddingPx={trailPadPx}
          stepOffset={sliceMeta?.startColIndex ?? 0}
          zoom={zoom}
          className={styles.rhythmSvg}
        />}
        {pmSpans.length > 0 && (
          <div className={styles.pmGrid} style={colGridStyle} role="group" aria-label={t('tabSheet.palmMutedSpansAria')}>
            {pmSpans.map((span) => (
              <div
                key={`${span.start}-${span.end}`}
                className={`${styles.pmRail} ${span.start === span.end ? styles.pmRailSingle : ''} mono-tabular`}
                style={{ gridColumn: `${span.start + 1} / ${span.end + 2}` }}
              >
                <span>P.M.</span>
                {span.end > span.start && <span className={styles.pmDashLine} />}
              </div>
            ))}
          </div>
        )}
        {letRingSpans.length > 0 && (
          <div className={styles.pmGrid} style={colGridStyle} role="group" aria-label={t('tabSheet.letRingSpansAria')}>
            {letRingSpans.map((span) => (
              <div
                key={`lr-${span.start}-${span.end}`}
                className={`${styles.letRingRail} ${span.start === span.end ? styles.pmRailSingle : ''} mono-tabular`}
                style={{ gridColumn: `${span.start + 1} / ${span.end + 2}` }}
              >
                <span>let ring</span>
                {span.end > span.start && <span className={styles.pmDashLine} />}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}, (prev, next) => {
  const keys = Object.keys(next) as (keyof MemoMeasureProps)[];
  if (Object.keys(prev).length !== keys.length) return false;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    if (key === 'staff') {
      if (!areStaffLayoutsEqual(prev.staff, next.staff)) return false;
    } else if (!Object.is(prev[key], next[key])) {
      return false;
    }
  }
  return true;
});

interface TabSystemRowProps {
  readonly sys: PackedTabSystem;
  readonly prevSys?: PackedTabSystem;
  readonly nextSys?: PackedTabSystem;
  readonly sysIdx: number;
  readonly zoom: number;
  readonly allBars: readonly TabBar[];
  readonly stringLabels: readonly string[];
  readonly isDeferred: boolean;
  readonly activeBarIdx: number;
  readonly activeStep: number;
  readonly followBars: boolean;
  readonly loopEnabled: boolean;
  readonly systemLoop: TabLoopRange | null;
  readonly highlightLoop: boolean;
  readonly loopSliderMax: number;
  readonly loopStartValue: number;
  readonly loopEndValue: number;
  readonly loopStartText: string;
  readonly loopEndText: string;
  readonly hasMatchEntries: boolean;
  readonly matchMap: Record<string, 'hit' | 'miss'>;
  readonly isPlaying: boolean;
  readonly onStartNewDrag: (pos: TabPos, clientX: number, clientY: number, pointerId: number) => void;
  readonly onStartResizeDrag: (
    edge: 'start' | 'end',
    clientX: number,
    clientY: number,
    pointerId: number,
    pointerType: string,
    handleEl: HTMLElement,
  ) => void;
  readonly onAdjustLoopHandle: (edge: 'start' | 'end', key: string) => void;
  readonly onJumpToPos: (pos: TabPos) => void;
  readonly onTapJumpToPos: (pos: TabPos) => void;
  readonly activeRef?: (el: HTMLDivElement | null) => void;
}

/**
 * Memoized staff system row: skips all ~50 unaffected rows when the playhead advances inside
 * the active bar, cutting per-step React reconciliation work from O(bars) to O(systems).
 */
const TabSystemRow = memo(function TabSystemRow({
  sys,
  prevSys,
  nextSys,
  sysIdx,
  zoom,
  allBars,
  stringLabels,
  isDeferred,
  activeBarIdx,
  activeStep,
  followBars,
  loopEnabled,
  systemLoop,
  highlightLoop,
  loopSliderMax,
  loopStartValue,
  loopEndValue,
  loopStartText,
  loopEndText,
  hasMatchEntries,
  matchMap,
  isPlaying,
  onStartNewDrag,
  onStartResizeDrag,
  onAdjustLoopHandle,
  onJumpToPos,
  onTapJumpToPos,
  activeRef,
}: TabSystemRowProps) {
  // The handles remain draggable even when no individual passage is highlighted.
  const highlightedLoop = highlightLoop ? systemLoop : null;
  const effectiveZoom = sys.systemZoom ?? zoom;
  const hasEndingRow = needsEndingRow(sys.bars);
  const measuresGridStyle = useMemo(
    () => ({ gridTemplateColumns: sys.gridTemplateColumns }),
    [sys.gridTemplateColumns],
  );
  const scaledStyle = useMemo(
    () => (sys.systemZoom !== undefined ? ({ '--tab-zoom': effectiveZoom } as CSSProperties) : undefined),
    [effectiveZoom, sys.systemZoom],
  );

  return (
    <div
      ref={activeRef}
      data-system-idx={sysIdx}
      style={scaledStyle}
      className={[
        styles.tabSystem,
        sys.systemZoom !== undefined ? styles.tabSystemScaled : '',
        isDeferred ? styles.tabSystemDeferred : styles.tabSystemContained,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div
        className={`${styles.systemClef} ${sysIdx === 0 ? styles.systemClefFirst : ''}`}
        style={sys.staff && { inlineSize: sys.staff.clefWidthPx }}
        aria-hidden="true"
      >
        <div className={styles.clefHeaderSpacer} />
        {hasEndingRow && <TabEndingRow zoom={effectiveZoom} />}
        {sys.hasArticulations && <div className={styles.clefArtBand} />}
        {sys.staff && <TabStaffClef staff={sys.staff} />}
        {sys.staff?.scoreView === 'both' && sys.hasTabArticulations && (
          <div className={styles.clefArtBand} />
        )}
        {sys.staff?.scoreView !== 'staff' && <div className={styles.clefStaff}>
          <div className={styles.clefLinesBackdrop}>
            {stringLabels.map((l, sIdx) => (
              <div key={`${sIdx}-${l}`} className={styles.clefLine} />
            ))}
          </div>
          {sysIdx === 0 ? (
            <div className={styles.clefSignatureInner}>
              <div className={styles.tabWordClef}>
                <span>T</span>
                <span>A</span>
                <span>B</span>
              </div>
              <div className={styles.timeSigStack}>
                <span>{sys.staff?.beats ?? sys.bars[0]?.beats ?? 4}</span>
                <span>{sys.staff?.beatType ?? sys.bars[0]?.beatType ?? 4}</span>
              </div>
            </div>
          ) : (
            <div className={styles.clefTuningStack}>
              {stringLabels.map((label, sIdx) => (
                <span key={`${sIdx}-${label}`} className={`${styles.clefStringLabel} mono-tabular`}>
                  {label}
                </span>
              ))}
            </div>
          )}
        </div>}
        <div className={styles.clefFooterSpacer} />
      </div>

      <div className={styles.systemMeasures} style={measuresGridStyle}>
        {sys.bars.map((bar, bPos) => {
          const sliceMeta = sys.barSlices?.[bPos];
          const globalPos = sys.startOffset + bPos;
          const maxStepSpan = Math.max(
            1,
            sliceMeta?.originalStepsPerBar ?? bar.stepsPerBar ?? 0,
            bar.columns.length > 0 ? bar.columns[bar.columns.length - 1]!.stepInBar + 1 : 0,
          );
          const [loopStartStep, loopEndStep] = getBarLoopSlice(bar.index, maxStepSpan, highlightedLoop);
          const barMatchStates = hasMatchEntries
            ? bar.columns
                .map((c) => {
                  const s = matchMap[c.id];
                  return s === 'hit' ? 'h' : s === 'miss' ? 'm' : '.';
                })
                .join('')
            : '';

          const sliceMinStep = bar.columns[0]?.stepInBar ?? 0;
          const sliceMaxStep =
            bar.columns[bar.columns.length - 1]?.stepInBar ?? Math.max(0, maxStepSpan - 1);
          const hasStart =
            systemLoop !== null &&
            systemLoop.startBar === bar.index &&
            (!sliceMeta ||
              (systemLoop.startStep >= sliceMinStep && systemLoop.startStep <= sliceMaxStep) ||
              (!sliceMeta.continuesBefore && systemLoop.startStep < sliceMinStep) ||
              (!sliceMeta.continuesAfter && systemLoop.startStep > sliceMaxStep));
          const hasEnd =
            systemLoop !== null &&
            systemLoop.endBar === bar.index &&
            (!sliceMeta ||
              (systemLoop.endStep >= sliceMinStep && systemLoop.endStep <= sliceMaxStep) ||
              (!sliceMeta.continuesBefore && systemLoop.endStep < sliceMinStep) ||
              (!sliceMeta.continuesAfter && systemLoop.endStep > sliceMaxStep));
          const resolvedPrevBar = sliceMeta?.continuesBefore
            ? (prevSys?.bars[prevSys.bars.length - 1] ?? null)
            : globalPos > 0
              ? allBars[globalPos - 1]!
              : null;
          const resolvedNextFirstCol = sliceMeta?.continuesAfter
            ? nextSys?.bars[0]?.columns[0]
            : allBars[globalPos + 1]?.columns[0];
          const tieNeighbors = tabTieNeighbors(sys, bPos);
          const sliceContainsActive =
            activeBarIdx === bar.index &&
            activeStep >= 0 &&
            (!sliceMeta ||
              (activeStep >= sliceMinStep && activeStep <= sliceMaxStep) ||
              (!sliceMeta.continuesBefore && activeStep < sliceMinStep) ||
              (!sliceMeta.continuesAfter && activeStep > sliceMaxStep));
          return (
            <TabMeasureView
              key={`${bar.index}-${sliceMeta?.sliceIndex ?? 0}`}
              staff={sys.staff}
              bar={bar}
              prevBar={resolvedPrevBar}
              nextVolta={sliceMeta?.continuesAfter ? bar.volta : allBars[globalPos + 1]?.volta}
              hasEndingRow={hasEndingRow}
              {...tieNeighbors}
              isOpeningBar={globalPos === 0 && !sliceMeta?.continuesBefore}
              sliceMeta={sliceMeta}
              timeSignature={sys.staff
                ? (bPos === 0 ? sys.staff.timeSignature : undefined)
                : tabTimeSignatureLabel(bar, allBars[globalPos - 1])}
              barWidthPx={sys.barWidths[bPos] ?? 160}
              leadPadPx={sys.barLeadPads?.[bPos] ?? 0}
              zoom={effectiveZoom}
              nextBarFirstCol={resolvedNextFirstCol}
              stringLabels={stringLabels}
              isLastBarOfSong={globalPos === allBars.length - 1 && !sliceMeta?.continuesAfter}
              systemHasArticulations={sys.hasArticulations}
              systemHasTabArticulations={Boolean(sys.hasTabArticulations)}
              activeStep={sliceContainsActive && !followBars ? activeStep : -1}
              isPlayingBar={sliceContainsActive && followBars}
              loopEnabled={loopEnabled}
              loopStartStep={loopStartStep}
              loopEndStep={loopEndStep}
              hasLoopStartHandle={hasStart}
              hasLoopEndHandle={hasEnd}
              loopSliderMax={hasStart || hasEnd ? loopSliderMax : 0}
              loopStartValue={hasStart || hasEnd ? loopStartValue : 0}
              loopEndValue={hasStart || hasEnd ? loopEndValue : 0}
              loopStartText={hasStart ? loopStartText : ''}
              loopEndText={hasEnd ? loopEndText : ''}
              barMatchStates={barMatchStates}
              isPlaying={isPlaying}
              onStartNewDrag={onStartNewDrag}
              onStartResizeDrag={onStartResizeDrag}
              onAdjustLoopHandle={onAdjustLoopHandle}
              onJumpToPos={onJumpToPos}
              onTapJumpToPos={onTapJumpToPos}
            />
          );
        })}
      </div>
    </div>
  );
});

/**
 * Engraved Ultimate Guitar-style continuous 6-string TAB sheet renderer optimized for
 * 60–120 FPS playback & loop dragging even on 250+ bar songs via per-system & per-measure
 * memoization, cached numeric hitboxes, rAF coalescing, and CSS content-visibility containment.
 */
export const TabSheetView = memo(function TabSheetView({
  bars,
  scoreView = 'tab',
  instrument = 'guitar',
  capo = 0,
  bpm,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  activeCursor,
  subscribeCursor,
  matchMap,
  loopEnabled,
  loopRange,
  highlightWholeTabLoop = false,
  wholeBarLoop = false,
  isPlaying,
  zoom = 1,
  showTopMeta = true,
  autoScrollMode = 'nearest',
  revealBarRef,
  onDraftLoopRangeChange,
  onLoopRangeChange,
  onJumpToPos,
}: TabSheetViewProps) {
  const { t } = useI18n();
  const stringLabels = useMemo(() => getTuningStringLabels(tuning), [tuning]);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const activeSystemRef = useRef<HTMLDivElement | null>(null);

  // Pointer & drag state kept local to TabSheetView so TabPlayer & audio engine never re-render per frame
  const dragModeRef = useRef<'sweep' | 'resize' | null>(null);
  const dragAnchorRef = useRef<TabPos | null>(null);
  const pointerDownOriginRef = useRef<{ x: number; y: number } | null>(null);
  const hasDraggedRef = useRef(false);
  const dragScrollerRef = useRef<HTMLElement | null>(null);
  const lastHoveredRef = useRef<TabPos | null>(null);
  const latestDraftRef = useRef<TabLoopRange | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null);

  const barByIndex = useMemo(() => {
    const map = new Map<number, TabBar>();
    for (let i = 0; i < bars.length; i += 1) {
      map.set(bars[i]!.index, bars[i]!);
    }
    return map;
  }, [bars]);
  const barByIndexRef = useRef(barByIndex);
  const loopRangeRef = useRef(loopRange);
  const onDraftLoopRangeChangeRef = useRef(onDraftLoopRangeChange);
  const onLoopRangeChangeRef = useRef(onLoopRangeChange);
  const onJumpToPosRef = useRef(onJumpToPos);
  useEffect(() => {
    barByIndexRef.current = barByIndex;
    loopRangeRef.current = loopRange;
    onDraftLoopRangeChangeRef.current = onDraftLoopRangeChange;
    onLoopRangeChangeRef.current = onLoopRangeChange;
    onJumpToPosRef.current = onJumpToPos;
  });

  const dragCleanupRef = useRef<(() => void) | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const lastPointerEndAtRef = useRef(0);
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);
  const savedTunings = useSavedTunings();
  const [isDraggingLoop, setIsDraggingLoop] = useState(false);
  const [draftLoop, setDraftLoop] = useState<TabLoopRange | null>(null);
  const [containerWidthPx, setContainerWidthPx] = useState<number>(DEFAULT_SHEET_WIDTH_PX);
  const committedWidthRef = useRef<number>(DEFAULT_SHEET_WIDTH_PX);

  // Measure available container width before paint so narrow viewports never flash a 1040px
  // first frame, and re-pack immediately when shrinking sharply (e.g. phone landscape -> portrait).
  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    let settleTimer: number | null = null;
    const commitWidth = (nextWidth: number, immediate: boolean) => {
      const rounded = Math.floor(nextWidth);
      if (rounded <= 0) return;
      const shouldCommitNow = immediate || rounded < committedWidthRef.current - 40;
      if (shouldCommitNow) {
        if (settleTimer !== null) {
          window.clearTimeout(settleTimer);
          settleTimer = null;
        }
        if (Math.abs(committedWidthRef.current - rounded) >= 4) {
          committedWidthRef.current = rounded;
          setContainerWidthPx(rounded);
        }
        return;
      }
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        if (Math.abs(committedWidthRef.current - rounded) < 12) return;
        committedWidthRef.current = rounded;
        startTransition(() => {
          setContainerWidthPx(rounded);
        });
      }, 240);
    };
    commitWidth(el.clientWidth, true);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) commitWidth(entry.contentRect.width, false);
    });
    observer.observe(el);
    return () => {
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      observer.disconnect();
    };
  }, []);

  const visibleLoop = loopEnabled ? (isDraggingLoop ? draftLoop : loopRange) : null;
  const highlightLoop = highlightWholeTabLoop || !isWholeTabLoopRange(bars, visibleLoop);
  const activeBarIdx = activeCursor?.bar ?? -1;
  const followBars = useTabPlaybackCursor() === 'bar' && isPlaying;

  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  // Hold the opening of a wrapped bar. Never quantize the transport or the seek position.
  const activeStep = followBars && activeCursor ? 0 : activeCursor?.step ?? -1;

  const setActiveSystemNode = useCallback((el: HTMLDivElement | null) => {
    activeSystemRef.current = el;
  }, []);

  const systems = useMemo<readonly PackedTabSystem[]>(
    () =>
      packBarsIntoFixedSystems(
        bars,
        containerWidthPx,
        safeZoom,
        undefined,
        {
          scoreView,
          instrument,
          capo,
        },
        { fitToContainer: true, allowBarWrapping: true },
      ),
    [bars, containerWidthPx, safeZoom, scoreView, instrument, capo],
  );

  const { barToSystemIdx, barSliceSystems, sliceBarByKey } = useMemo(() => {
    const firstMap = new Map<number, number>();
    const slicesMap = new Map<number, Array<{ sysIdx: number; minStep: number; maxStep: number }>>();
    const bySliceKey = new Map<string, TabBar>();
    for (let s = 0; s < systems.length; s += 1) {
      const sys = systems[s]!;
      for (let bPos = 0; bPos < sys.bars.length; bPos += 1) {
        const b = sys.bars[bPos]!;
        if (!firstMap.has(b.index)) firstMap.set(b.index, s);
        const sliceMeta = sys.barSlices?.[bPos];
        if (sliceMeta) {
          bySliceKey.set(`${b.index}:${sliceMeta.sliceIndex}`, b);
          const minStep = b.columns[0]?.stepInBar ?? 0;
          const maxStep = b.columns[b.columns.length - 1]?.stepInBar ?? minStep;
          const list = slicesMap.get(b.index) ?? [];
          list.push({ sysIdx: s, minStep, maxStep });
          slicesMap.set(b.index, list);
        }
      }
    }
    return { barToSystemIdx: firstMap, barSliceSystems: slicesMap, sliceBarByKey: bySliceKey };
  }, [systems]);

  const sliceBarByKeyRef = useRef(sliceBarByKey);
  useEffect(() => {
    sliceBarByKeyRef.current = sliceBarByKey;
  }, [sliceBarByKey]);

  const resolveSystemIdxForPos = useCallback(
    (barIdx: number, step?: number): number => {
      const slices = barSliceSystems.get(barIdx);
      if (slices && slices.length > 0 && step !== undefined && step >= 0) {
        for (let i = 0; i < slices.length; i += 1) {
          const sl = slices[i]!;
          if (step >= sl.minStep && step <= sl.maxStep) return sl.sysIdx;
        }
        if (step > slices[slices.length - 1]!.maxStep) return slices[slices.length - 1]!.sysIdx;
        return slices[0]!.sysIdx;
      }
      return barToSystemIdx.get(barIdx) ?? -1;
    },
    [barSliceSystems, barToSystemIdx],
  );

  const activeSystemIdx = useMemo(
    () => (activeBarIdx >= 0 ? resolveSystemIdxForPos(activeBarIdx, activeStep) : -1),
    [resolveSystemIdxForPos, activeBarIdx, activeStep],
  );

  const isPlayingRef = useRef(isPlaying);
  const prevIsPlayingRef = useRef(isPlaying);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  const shouldVirtualize = autoScrollMode === 'container-top' && systems.length > 14;
  const virtualLayout = useMemo(
    () =>
      shouldVirtualize
        ? buildVirtualSystemLayout(systems, stringLabels.length, safeZoom)
        : null,
    [shouldVirtualize, systems, stringLabels.length, safeZoom],
  );

  const [virtualRange, setVirtualRange] = useState<{ startIdx: number; endIdx: number }>({
    startIdx: 0,
    endIdx: 12,
  });
  const lastCursorPosRef = useRef<TabPos | null>(activeCursor);
  const applyCursorHighlightRef = useRef<((pos: TabPos | null, forceResync?: boolean) => void) | null>(null);

  const renderStart = shouldVirtualize
    ? Math.max(0, Math.min(virtualRange.startIdx, Math.max(0, systems.length - 1)))
    : 0;
  const renderEnd = shouldVirtualize
    ? Math.max(renderStart, Math.min(virtualRange.endIdx, systems.length - 1))
    : systems.length - 1;

  const virtualTopSpacerPx =
    shouldVirtualize && virtualLayout && renderStart > 0
      ? Math.max(0, (virtualLayout.offsets[renderStart] ?? 0) - virtualLayout.gapPx)
      : 0;
  const virtualBottomSpacerPx =
    shouldVirtualize && virtualLayout && renderEnd < systems.length - 1
      ? Math.max(
          0,
          virtualLayout.totalHeight -
            ((virtualLayout.offsets[renderEnd] ?? 0) + (virtualLayout.heights[renderEnd] ?? 0)) -
            virtualLayout.gapPx,
        )
      : 0;

  const virtualRangeRef = useRef({ startIdx: renderStart, endIdx: renderEnd });
  const measureElsByBarRef = useRef<Map<number, HTMLElement[]>>(new Map());
  const systemElByIdxRef = useRef<Map<number, HTMLElement>>(new Map());
  const lastSysIdxRef = useRef(-1);
  // A stopped cursor normally allows free scrolling. An explicit transport command
  // should reveal its destination even when that system is no longer mounted.
  useImperativeHandle(revealBarRef, () => (barIndex) => {
    const root = sheetRef.current;
    const system = barToSystemIdx.get(barIndex);
    if (!root || system === undefined) return;
    const scroller = findEffectiveVerticalScroller(root);
    const row = root.querySelector<HTMLElement>(`[data-system-idx="${system}"]`);
    if (scroller) {
      const top = row
        ? scroller.scrollTop + row.getBoundingClientRect().top - scroller.getBoundingClientRect().top
        : getSheetTopInScroller(root, scroller) + (virtualLayout?.offsets[system] ?? 0);
      scroller.scrollTop = system === 0 ? 0 : Math.max(0, top - 8);
      return;
    }
    const { topClearance } = measureWindowTabReadingBand(root);
    const currentScrollY = window.scrollY ?? 0;
    const targetY =
      system === 0
        ? 0
        : row
          ? Math.max(0, currentScrollY + row.getBoundingClientRect().top - topClearance)
          : Math.max(
              0,
              currentScrollY +
                root.getBoundingClientRect().top +
                (virtualLayout?.offsets[system] ?? 0) -
                topClearance,
            );
    window.scrollTo({ top: targetY, behavior: 'instant' });
  }, [barToSystemIdx, virtualLayout]);

  useEffect(() => {
    virtualRangeRef.current = { startIdx: renderStart, endIdx: renderEnd };
  }, [renderStart, renderEnd]);

  // Keep only visible + overscan system rows mounted across both nested scroll viewports and
  // full-page scroll so 200+ bar scores stay ~3k DOM nodes instead of 30k+ and resize in <15ms.
  useEffect(() => {
    if (!shouldVirtualize || !virtualLayout) return;
    const root = sheetRef.current;
    if (!root) return;

    let scrollTarget: HTMLElement | Window = findEffectiveVerticalScroller(root) ?? window;
    let scrollRaf: number | null = null;
    let pendingForce = false;

    const scheduleCommit = (force: boolean) => {
      pendingForce = pendingForce || force;
      if (scrollRaf !== null) return;
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = null;
        const shouldForce = pendingForce;
        pendingForce = false;
        commitWindow(shouldForce);
      });
    };

    const onScroll = () => scheduleCommit(false);
    const onResize = () => scheduleCommit(true);

    const commitWindow = (force: boolean) => {
      const currentScroller = findEffectiveVerticalScroller(root);
      const nextTarget: HTMLElement | Window = currentScroller ?? window;
      if (nextTarget !== scrollTarget) {
        scrollTarget.removeEventListener('scroll', onScroll);
        scrollTarget = nextTarget;
        scrollTarget.addEventListener('scroll', onScroll, { passive: true });
      }
      const { scrollTop, viewportHeight } = getSheetViewportMetrics(root, currentScroller);
      const cur = virtualRangeRef.current;
      if (
        !force &&
        shouldKeepVirtualWindow({
          current: {
            startIdx: cur.startIdx,
            endIdx: cur.endIdx,
            topSpacerPx: 0,
            bottomSpacerPx: 0,
          },
          layout: virtualLayout,
          scrollTop,
          viewportHeight,
          minMarginSystems: 2,
        })
      ) {
        return;
      }
      const pinnedPos = lastCursorPosRef.current;
      const pinnedSystemIdx =
        pinnedPos !== null ? resolveSystemIdxForPos(pinnedPos.bar, followBars ? undefined : pinnedPos.step) : -1;
      const next = computeVirtualSystemWindow({
        layout: virtualLayout,
        scrollTop,
        viewportHeight,
        overscanAbove: 3,
        overscanBelow: 5,
        pinnedSystemIdx: isPlayingRef.current ? pinnedSystemIdx : -1,
      });
      setVirtualRange((prev) =>
        prev.startIdx === next.startIdx && prev.endIdx === next.endIdx
          ? prev
          : { startIdx: next.startIdx, endIdx: next.endIdx },
      );
    };

    commitWindow(true);

    scrollTarget.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      scrollTarget.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      if (scrollRaf !== null) window.cancelAnimationFrame(scrollRaf);
    };
  }, [shouldVirtualize, virtualLayout, resolveSystemIdxForPos, followBars]);

  // Index mounted DOM rows whenever the virtual window shifts without tearing down `subscribeCursor`.
  useLayoutEffect(() => {
    if (!subscribeCursor) return;
    const root = sheetRef.current;
    if (!root) return;
    const nextMeasures = new Map<number, HTMLElement[]>();
    const measureNodes = root.querySelectorAll<HTMLElement>('[data-measure-bar]');
    for (let i = 0; i < measureNodes.length; i += 1) {
      const node = measureNodes[i]!;
      const barIdx = Number(node.dataset.measureBar);
      const list = nextMeasures.get(barIdx);
      if (list) list.push(node);
      else nextMeasures.set(barIdx, [node]);
    }
    const nextSystems = new Map<number, HTMLElement>();
    const systemNodes = root.querySelectorAll<HTMLElement>('[data-system-idx]');
    for (let i = 0; i < systemNodes.length; i += 1) {
      const node = systemNodes[i]!;
      nextSystems.set(Number(node.dataset.systemIdx), node);
    }
    measureElsByBarRef.current = nextMeasures;
    systemElByIdxRef.current = nextSystems;
    applyCursorHighlightRef.current?.(lastCursorPosRef.current, true);
  }, [subscribeCursor, systems, renderStart, renderEnd]);

  // Imperative zero-React-render cursor highlighting when `subscribeCursor` is provided
  useEffect(() => {
    if (!subscribeCursor) return;
    const root = sheetRef.current;
    if (!root) return;

    const scroller = findEffectiveVerticalScroller(root);
    let activeLanes: HTMLElement[] = [];
    let activeFrets: HTMLElement[] = [];
    let activeStaffs: HTMLElement[] = [];
    let activeMeasureBtn: HTMLElement | null = null;
    let lastHighlightedPos: { bar: number; step: number } | null = null;
    let hasReceivedFirstTick = false;
    const justPaused = prevIsPlayingRef.current && !isPlaying;
    prevIsPlayingRef.current = isPlaying;
    let suppressNextScroll = justPaused;

    const laneActiveClass = styles.colLaneActive ?? '';
    const fretActiveClass = styles.fretActive ?? '';
    const staffActiveClass = styles.measureStaffActive ?? '';

    const clearHighlight = () => {
      const hadTracked =
        activeLanes.length > 0 || activeFrets.length > 0 || activeStaffs.length > 0;
      let hadDetached = false;
      for (const el of activeLanes) {
        if (!el.isConnected) hadDetached = true;
        if (laneActiveClass) el.classList.remove(laneActiveClass);
        el.removeAttribute('data-playhead');
      }
      for (const el of activeFrets) {
        if (!el.isConnected) hadDetached = true;
        if (fretActiveClass) el.classList.remove(fretActiveClass);
        el.removeAttribute('data-playhead');
      }
      for (const el of activeStaffs) {
        if (!el.isConnected) hadDetached = true;
        if (staffActiveClass) el.classList.remove(staffActiveClass);
        el.removeAttribute('data-bar-playhead');
        el.removeAttribute('data-playhead');
      }
      // Sweep residual nodes only when a tracked bar detached/rebuilt mid-loop drag or tracking had no cached nodes.
      if (hadDetached || (!hadTracked && lastHighlightedPos !== null)) {
        const residual = root.querySelectorAll<HTMLElement>('[data-playhead="true"]');
        for (let i = 0; i < residual.length; i += 1) {
          const el = residual[i]!;
          if (laneActiveClass) el.classList.remove(laneActiveClass);
          if (fretActiveClass) el.classList.remove(fretActiveClass);
          if (staffActiveClass) el.classList.remove(staffActiveClass);
          el.removeAttribute('data-bar-playhead');
          el.removeAttribute('data-playhead');
        }
      }
      if (activeMeasureBtn) {
        activeMeasureBtn.removeAttribute('aria-current');
        activeMeasureBtn = null;
      }
      activeLanes = [];
      activeFrets = [];
      activeStaffs = [];
      lastHighlightedPos = null;
    };

    const applyHighlightOnly = (pos: TabPos | null, forceResync = false) => {
      if (
        !forceResync &&
        followBars &&
        pos &&
        pos.bar === lastHighlightedPos?.bar &&
        activeStaffs[0]?.isConnected &&
        activeStaffs[0].hasAttribute('data-bar-playhead') &&
        activeStaffs[0].hasAttribute('data-playhead')
      ) {
        return;
      }
      if (
        !forceResync &&
        pos &&
        lastHighlightedPos &&
        pos.bar === lastHighlightedPos.bar &&
        pos.step === lastHighlightedPos.step &&
        (activeLanes.length > 0 || activeFrets.length > 0 || activeStaffs.length > 0) &&
        activeLanes.every(
          (el) => el.isConnected && (!laneActiveClass || el.classList.contains(laneActiveClass)),
        ) &&
        activeFrets.every(
          (el) => el.isConnected && (!fretActiveClass || el.classList.contains(fretActiveClass)),
        ) &&
        activeStaffs.every(
          (el) => el.isConnected && (!staffActiveClass || el.classList.contains(staffActiveClass)),
        )
      ) {
        return;
      }
      clearHighlight();
      if (!pos) return;
      lastHighlightedPos = { bar: pos.bar, step: pos.step };
      const candidates = measureElsByBarRef.current.get(pos.bar);
      if (!candidates || candidates.length === 0) return;
      let measureEl = candidates[0]!;
      let lane: HTMLElement | null = null;
      let boundedMatch: HTMLElement | null = null;
      for (let i = 0; !followBars && i < candidates.length; i += 1) {
        const candidate = candidates[i]!;
        const found = candidate.querySelector<HTMLElement>(`[data-col-step="${pos.step}"]`);
        if (found) {
          measureEl = candidate;
          lane = found;
          break;
        }
        const sliceIdx = candidate.dataset.barSlice;
        if (sliceIdx !== undefined && boundedMatch === null) {
          const sliceBar = sliceBarByKeyRef.current.get(`${pos.bar}:${sliceIdx}`);
          if (sliceBar && sliceBar.columns.length > 0) {
            const minStep = sliceBar.columns[0]!.stepInBar;
            const maxStep = sliceBar.columns[sliceBar.columns.length - 1]!.stepInBar;
            if (pos.step >= minStep && pos.step <= maxStep) {
              boundedMatch = candidate;
            }
          }
        }
      }
      if (!lane && boundedMatch) {
        measureEl = boundedMatch;
      }
      const jumpBtn = measureEl
        .closest('[data-bar-index]')
        ?.querySelector<HTMLElement>('[data-measure-jump-btn="true"]');
      if (jumpBtn) {
        jumpBtn.setAttribute('aria-current', 'true');
        activeMeasureBtn = jumpBtn;
      }
      if (followBars) {
        measureEl.setAttribute('data-bar-playhead', 'true');
        measureEl.setAttribute('data-playhead', 'true');
        activeStaffs.push(measureEl);
        return;
      }
      if (lane && laneActiveClass) {
        lane.classList.add(laneActiveClass);
        lane.setAttribute('data-playhead', 'true');
        activeLanes.push(lane);
      } else if (staffActiveClass) {
        // Empty/rest bar (or bar without a matching column lane): highlight the measure staff cleanly
        measureEl.classList.add(staffActiveClass);
        measureEl.setAttribute('data-playhead', 'true');
        activeStaffs.push(measureEl);
      }
      if (fretActiveClass) {
        const frets = measureEl.querySelectorAll<HTMLElement>(`[data-fret-step="${pos.step}"]`);
        for (let i = 0; i < frets.length; i += 1) {
          const fret = frets[i]!;
          fret.classList.add(fretActiveClass);
          fret.setAttribute('data-playhead', 'true');
          activeFrets.push(fret);
        }
      }
    };
    applyCursorHighlightRef.current = applyHighlightOnly;
    if (lastCursorPosRef.current) {
      applyHighlightOnly(lastCursorPosRef.current, true);
    }

    const unsub = subscribeCursor((pos) => {
      const prevCursorPos = lastCursorPosRef.current;
      const isInitialTick = !hasReceivedFirstTick;
      hasReceivedFirstTick = true;
      lastCursorPosRef.current = pos;
      if (!pos) {
        clearHighlight();
        lastSysIdxRef.current = -1;
        return;
      }

      const activePlaying = isPlaying || isPlayingRef.current;
      const cursorMoved =
        !isInitialTick &&
        (prevCursorPos?.bar !== pos.bar || prevCursorPos?.step !== pos.step);
      const skipScrollThisTick = suppressNextScroll;
      suppressNextScroll = false;
      const nextSysIdx = resolveSystemIdxForPos(pos.bar, followBars ? undefined : pos.step);
      const curRange = virtualRangeRef.current;
      if (
        !skipScrollThisTick &&
        shouldVirtualize &&
        virtualLayout &&
        nextSysIdx >= 0 &&
        (nextSysIdx < curRange.startIdx || nextSysIdx > curRange.endIdx) &&
        (activePlaying || cursorMoved)
      ) {
        clearHighlight();
        const targetTop = Math.max(0, (virtualLayout.offsets[nextSysIdx] ?? 0) - 8);
        if (autoScrollMode === 'container-top' && activePlaying) {
          if (scroller) {
            const scrollerTargetTop = Math.max(
              0,
              getSheetTopInScroller(root, scroller) + (virtualLayout.offsets[nextSysIdx] ?? 0) - 8,
            );
            if (Math.abs(scroller.scrollTop - scrollerTargetTop) >= 4) {
              scroller.scrollTop = scrollerTargetTop;
            }
          } else {
            const { topClearance } = measureWindowTabReadingBand(root);
            const currentScrollY = window.scrollY ?? 0;
            const sheetDocTop = currentScrollY + root.getBoundingClientRect().top;
            const targetScrollY = Math.max(
              0,
              sheetDocTop + (virtualLayout.offsets[nextSysIdx] ?? 0) - topClearance,
            );
            if (Math.abs(currentScrollY - targetScrollY) >= 4) {
              window.scrollTo({ top: targetScrollY, behavior: 'instant' });
            }
          }
        }
        const metrics = getSheetViewportMetrics(root, scroller);
        const nextWin = computeVirtualSystemWindow({
          layout: virtualLayout,
          scrollTop: !activePlaying ? metrics.scrollTop : targetTop,
          viewportHeight: metrics.viewportHeight,
          overscanAbove: 3,
          overscanBelow: 5,
          pinnedSystemIdx: nextSysIdx,
        });
        setVirtualRange((prev) =>
          prev.startIdx === nextWin.startIdx && prev.endIdx === nextWin.endIdx
            ? prev
            : { startIdx: nextWin.startIdx, endIdx: nextWin.endIdx },
        );
        lastSysIdxRef.current = nextSysIdx;
        return;
      }

      // Measure scroll target BEFORE mutating DOM classes so we never force a synchronous layout reflow.
      let pendingScrollTarget: number | null = null;
      let pendingLookaheadEl: { el: HTMLElement; nextEl: HTMLElement | null; hasNext: boolean } | null = null;
      if (skipScrollThisTick && nextSysIdx >= 0) {
        lastSysIdxRef.current = nextSysIdx;
      } else if (autoScrollMode !== 'none' && nextSysIdx >= 0 && nextSysIdx !== lastSysIdxRef.current) {
        lastSysIdxRef.current = nextSysIdx;
        const sysEl = systemElByIdxRef.current.get(nextSysIdx);
        const nextSysEl = systemElByIdxRef.current.get(nextSysIdx + 1) ?? null;
        const hasNextSystem = nextSysIdx < systems.length - 1;
        if (sysEl) {
          if (
            autoScrollMode === 'container-top' &&
            scroller &&
            scroller.scrollHeight > scroller.clientHeight + 1
          ) {
            const sysRect = sysEl.getBoundingClientRect();
            const scrollerRect = scroller.getBoundingClientRect();
            const nextBottom = nextSysEl ? nextSysEl.getBoundingClientRect().bottom : null;
            const targetTop = computeLookaheadScrollTop({
              viewportTop: scrollerRect.top + 8,
              viewportBottom: scrollerRect.bottom - 12,
              activeTop: sysRect.top,
              activeBottom: sysRect.bottom,
              nextBottom,
              hasNextSystem,
              currentScrollTop: scroller.scrollTop,
              requireLookahead: activePlaying,
            });
            if (targetTop !== null && Math.abs(scroller.scrollTop - targetTop) >= 4) {
              pendingScrollTarget = targetTop;
            }
          } else {
            pendingLookaheadEl = { el: sysEl, nextEl: nextSysEl, hasNext: hasNextSystem };
          }
        }
      }

      applyHighlightOnly(pos);

      if (pendingScrollTarget !== null && scroller) {
        scroller.scrollTop = pendingScrollTarget;
      } else if (pendingLookaheadEl) {
        scrollTabSystemWithLookahead(pendingLookaheadEl.el, sheetRef.current, {
          nextNode: pendingLookaheadEl.nextEl,
          hasNextSystem: pendingLookaheadEl.hasNext,
          requireLookahead: activePlaying,
          behavior: activePlaying ? 'instant' : 'auto',
          scroller: null,
        });
      }
    });

    return () => {
      applyCursorHighlightRef.current = null;
      unsub();
      clearHighlight();
    };
  }, [
    subscribeCursor,
    systems,
    resolveSystemIdxForPos,
    autoScrollMode,
    shouldVirtualize,
    virtualLayout,
    isPlaying,
    followBars,
  ]);

  // Re-sync imperative playhead after React updates loop/match/zoom classNames without scrolling or re-subscribing.
  useLayoutEffect(() => {
    if (!subscribeCursor) return;
    applyCursorHighlightRef.current?.(lastCursorPosRef.current, true);
  }, [subscribeCursor, loopEnabled, visibleLoop, matchMap, zoom]);

  useEffect(() => {
    if (subscribeCursor || autoScrollMode === 'none' || activeSystemIdx < 0 || !activeSystemRef.current) return;
    const behavior: ScrollBehavior = isPlaying ? 'instant' : getPreferredScrollBehavior();
    const el = activeSystemRef.current;
    const nextEl =
      sheetRef.current?.querySelector<HTMLElement>(`[data-system-idx="${activeSystemIdx + 1}"]`) ??
      null;
    const hasNextSystem = activeSystemIdx < systems.length - 1;
    const scroller =
      autoScrollMode === 'container-top'
        ? findEffectiveVerticalScroller(sheetRef.current)
        : null;
    scrollTabSystemWithLookahead(el, sheetRef.current, {
      scroller,
      nextNode: nextEl,
      hasNextSystem,
      requireLookahead: isPlaying,
      behavior,
    });
  }, [subscribeCursor, activeSystemIdx, autoScrollMode, isPlaying, systems.length]);

  const beginPointerTracking = useCallback(
    (pointerId: number, options?: { readonly handleEl?: HTMLElement; readonly isTouch?: boolean }) => {
      dragCleanupRef.current?.();
      activePointerIdRef.current = pointerId;
      const handleEl = options?.handleEl ?? null;
      const isTouch = Boolean(options?.isTouch);

      const root = sheetRef.current;
      const scrollerEl = findEffectiveVerticalScroller(root);
      const scrollEventTarget: HTMLElement | Window = scrollerEl ?? window;
      dragScrollerRef.current = scrollerEl;

      const AUTO_SCROLL_EDGE_PX = 36;
      const AUTO_SCROLL_STEP_PX = 14;
      let finished = false;

      const resetDragRefs = () => {
        activePointerIdRef.current = null;
        dragModeRef.current = null;
        dragAnchorRef.current = null;
        pointerDownOriginRef.current = null;
        hasDraggedRef.current = false;
        lastHoveredRef.current = null;
        latestDraftRef.current = null;
        pendingPointerRef.current = null;
        dragScrollerRef.current = null;
      };

      const flushDragFrame = () => {
        rafIdRef.current = null;
        if (finished) return;
        const activeRoot = sheetRef.current;
        const pt = pendingPointerRef.current;
        const anchor = dragAnchorRef.current;
        if (!activeRoot || !pt || !anchor) return;

        const scroller = dragScrollerRef.current;
        let shouldContinueScroll = false;
        if (hasDraggedRef.current) {
          if (scroller) {
            const sRect = scroller.getBoundingClientRect();
            if (
              pt.y > sRect.bottom - AUTO_SCROLL_EDGE_PX &&
              scroller.scrollTop < scroller.scrollHeight - scroller.clientHeight
            ) {
              scroller.scrollTop += AUTO_SCROLL_STEP_PX;
              shouldContinueScroll = true;
            } else if (pt.y < sRect.top + AUTO_SCROLL_EDGE_PX && scroller.scrollTop > 0) {
              scroller.scrollTop = Math.max(0, scroller.scrollTop - AUTO_SCROLL_STEP_PX);
              shouldContinueScroll = true;
            }
          } else {
            const { topClearance, bottomEdge } = measureWindowTabReadingBand(activeRoot);
            const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
            if (pt.y > bottomEdge - AUTO_SCROLL_EDGE_PX && window.scrollY < maxScrollY) {
              window.scrollBy(0, AUTO_SCROLL_STEP_PX);
              shouldContinueScroll = true;
            } else if (pt.y < topClearance + AUTO_SCROLL_EDGE_PX && window.scrollY > 0) {
              window.scrollBy(0, -AUTO_SCROLL_STEP_PX);
              shouldContinueScroll = true;
            }
          }
        }

        const hovered = resolvePosAtClientPoint(
          activeRoot,
          barByIndexRef.current,
          sliceBarByKeyRef.current,
          pt.x,
          pt.y,
        );
        if (!hovered) return;

        if (!hasDraggedRef.current) {
          const origin = pointerDownOriginRef.current;
          const dist = origin ? Math.hypot(pt.x - origin.x, pt.y - origin.y) : Infinity;
          const compareRef = dragModeRef.current === 'resize' ? lastHoveredRef.current : anchor;
          const movedToOtherStep =
            compareRef !== null && (hovered.bar !== compareRef.bar || hovered.step !== compareRef.step);
          if (dist < LOOP_DRAG_THRESHOLD_PX && !movedToOtherStep) return;
          hasDraggedRef.current = true;
          setIsDraggingLoop(true);
        }

        const prev = lastHoveredRef.current;
        if (prev && prev.bar === hovered.bar && prev.step === hovered.step && latestDraftRef.current) {
          if (shouldContinueScroll && rafIdRef.current === null) {
            rafIdRef.current = window.requestAnimationFrame(flushDragFrame);
          }
          return;
        }
        lastHoveredRef.current = hovered;
        const nextRange = normalizeLoopRange(anchor, hovered);
        latestDraftRef.current = nextRange;
        setDraftLoop(nextRange);
        onDraftLoopRangeChangeRef.current?.(nextRange);

        if (shouldContinueScroll && rafIdRef.current === null) {
          rafIdRef.current = window.requestAnimationFrame(flushDragFrame);
        }
      };

      const scheduleFrame = () => {
        if (rafIdRef.current === null) {
          rafIdRef.current = window.requestAnimationFrame(flushDragFrame);
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;
        pendingPointerRef.current = { x: e.clientX, y: e.clientY };
        scheduleFrame();
      };

      const onScrollerScroll = () => {
        if (pendingPointerRef.current) scheduleFrame();
      };

      // Attach non-passive touchmove to BOTH handleEl and window so iOS Safari / WKWebView keeps
      // preventing scroll even after React unmounts handleEl across bars mid-drag.
      const onTouchMove = (ev: TouchEvent) => {
        if (dragModeRef.current === 'resize') {
          if (ev.cancelable) ev.preventDefault();
          if (isTouch && ev.touches.length > 0) {
            const t = ev.touches[0]!;
            pendingPointerRef.current = { x: t.clientX, y: t.clientY };
            scheduleFrame();
          }
        }
      };

      const cleanup = () => {
        if (finished) return;
        finished = true;
        if (rafIdRef.current !== null) {
          window.cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerEnd);
        window.removeEventListener('pointercancel', onPointerEnd);
        window.removeEventListener('touchmove', onTouchMove);
        handleEl?.removeEventListener('touchmove', onTouchMove);
        handleEl?.removeEventListener('touchend', onHandleTouchEnd);
        handleEl?.removeEventListener('touchcancel', onHandleTouchCancel);
        scrollEventTarget.removeEventListener('scroll', onScrollerScroll);
        dragCleanupRef.current = null;
      };

      const commitAndFinish = (isCommit: boolean, finalPt?: { x: number; y: number }) => {
        if (finished) return;
        if (rafIdRef.current !== null) {
          window.cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
        if (isCommit && finalPt) {
          pendingPointerRef.current = finalPt;
          flushDragFrame();
        }
        const mode = dragModeRef.current;
        const wasDrag = hasDraggedRef.current;
        const anchor = dragAnchorRef.current;
        const committed = latestDraftRef.current;

        cleanup();
        resetDragRefs();
        lastPointerEndAtRef.current = performance.now();
        setIsDraggingLoop(false);
        setDraftLoop(null);
        onDraftLoopRangeChangeRef.current?.(null);

        if (wasDrag) {
          if (committed) {
            onLoopRangeChangeRef.current(committed);
          }
        } else if (mode === 'sweep' && isCommit && anchor) {
          onJumpToPosRef.current(anchor);
        }
      };

      const onPointerEnd = (e: PointerEvent) => {
        if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;
        commitAndFinish(e.type === 'pointerup', { x: e.clientX, y: e.clientY });
      };

      const onHandleTouchEnd = (ev: TouchEvent) => {
        const t = ev.changedTouches[0];
        commitAndFinish(true, t ? { x: t.clientX, y: t.clientY } : undefined);
      };

      const onHandleTouchCancel = () => {
        commitAndFinish(false);
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      window.addEventListener('pointerup', onPointerEnd);
      window.addEventListener('pointercancel', onPointerEnd);
      window.addEventListener('touchmove', onTouchMove, { passive: false });
      handleEl?.addEventListener('touchmove', onTouchMove, { passive: false });
      handleEl?.addEventListener('touchend', onHandleTouchEnd);
      handleEl?.addEventListener('touchcancel', onHandleTouchCancel);
      scrollEventTarget.addEventListener('scroll', onScrollerScroll, { passive: true });
    },
    [],
  );

  const startNewLoopDrag = useCallback(
    (pos: TabPos, clientX: number, clientY: number, pointerId: number) => {
      if (!loopEnabled) return;
      dragModeRef.current = 'sweep';
      dragAnchorRef.current = pos;
      pointerDownOriginRef.current = { x: clientX, y: clientY };
      hasDraggedRef.current = false;
      lastHoveredRef.current = pos;
      latestDraftRef.current = null;
      pendingPointerRef.current = { x: clientX, y: clientY };
      beginPointerTracking(pointerId);
    },
    [beginPointerTracking, loopEnabled],
  );

  const startResizeLoopDrag = useCallback(
    (
      edge: 'start' | 'end',
      clientX: number,
      clientY: number,
      pointerId: number,
      pointerType: string,
      handleEl: HTMLElement,
    ) => {
      const current = loopRangeRef.current;
      if (!loopEnabled || !current) return;
      dragModeRef.current = 'resize';
      dragAnchorRef.current =
        edge === 'start'
          ? { bar: current.endBar, step: current.endStep }
          : { bar: current.startBar, step: current.startStep };
      pointerDownOriginRef.current = { x: clientX, y: clientY };
      hasDraggedRef.current = false;
      lastHoveredRef.current =
        edge === 'start'
          ? { bar: current.startBar, step: current.startStep }
          : { bar: current.endBar, step: current.endStep };
      latestDraftRef.current = current;
      pendingPointerRef.current = { x: clientX, y: clientY };
      setDraftLoop(current);
      setIsDraggingLoop(true);
      beginPointerTracking(pointerId, { handleEl, isTouch: pointerType === 'touch' });
    },
    [beginPointerTracking, loopEnabled],
  );

  const handleTapJumpToPos = useCallback((pos: TabPos) => {
    if (performance.now() - lastPointerEndAtRef.current < 120) return;
    onJumpToPosRef.current(pos);
  }, []);

  const pendingHandleFocusRef = useRef<'start' | 'end' | null>(null);
  const barsRef = useRef(bars);
  useEffect(() => {
    barsRef.current = bars;
  }, [bars]);

  useEffect(() => {
    const edge = pendingHandleFocusRef.current;
    if (!edge) return;
    const handle = sheetRef.current?.querySelector<HTMLButtonElement>(`[data-loop-handle="${edge}"]`);
    if (!handle) return;
    pendingHandleFocusRef.current = null;
    handle.focus({ preventScroll: true });
  }, [loopRange, renderStart, renderEnd]);

  const adjustLoopHandleByKey = useCallback(
    (edge: 'start' | 'end', key: string) => {
      const current = loopRangeRef.current;
      if (!loopEnabled || !current) return;
      const next = adjustTabLoopRangeByKey(barsRef.current, current, edge, key, wholeBarLoop);
      if (!next) return;
      pendingHandleFocusRef.current = edge;
      const targetBar = edge === 'start' ? next.startBar : next.endBar;
      const targetStep = edge === 'start' ? next.startStep : next.endStep;
      const targetSysIdx = resolveSystemIdxForPos(targetBar, targetStep);
      if (shouldVirtualize && virtualLayout && targetSysIdx >= 0) {
        const cur = virtualRangeRef.current;
        if (targetSysIdx < cur.startIdx || targetSysIdx > cur.endIdx) {
          const root = sheetRef.current;
          const scroller = findEffectiveVerticalScroller(root);
          const targetTop = Math.max(0, (virtualLayout.offsets[targetSysIdx] ?? 0) - 8);
          if (scroller && root) {
            scroller.scrollTop = Math.max(
              0,
              getSheetTopInScroller(root, scroller) + (virtualLayout.offsets[targetSysIdx] ?? 0) - 8,
            );
          } else if (root) {
            const { topClearance } = measureWindowTabReadingBand(root);
            const sheetDocTop = (window.scrollY ?? 0) + root.getBoundingClientRect().top;
            window.scrollTo({
              top: Math.max(0, sheetDocTop + (virtualLayout.offsets[targetSysIdx] ?? 0) - topClearance),
              behavior: 'instant',
            });
          }
          const nextWin = computeVirtualSystemWindow({
            layout: virtualLayout,
            scrollTop: targetTop,
            viewportHeight: scroller?.clientHeight || window.innerHeight || 472,
            overscanAbove: 3,
            overscanBelow: 5,
            pinnedSystemIdx: targetSysIdx,
          });
          setVirtualRange((prev) =>
            prev.startIdx === nextWin.startIdx && prev.endIdx === nextWin.endIdx
              ? prev
              : { startIdx: nextWin.startIdx, endIdx: nextWin.endIdx },
          );
        }
      }
      onLoopRangeChangeRef.current(next);
    },
    [loopEnabled, resolveSystemIdxForPos, shouldVirtualize, virtualLayout, wholeBarLoop],
  );

  const loopMetrics = useMemo(
    () => (visibleLoop ? getLoopSliderMetrics(bars, visibleLoop, wholeBarLoop) : null),
    [bars, visibleLoop, wholeBarLoop],
  );
  const loopSliderMax = loopMetrics ? Math.max(0, loopMetrics.positions.length - 1) : 0;
  const loopStartValue = loopMetrics?.startIdx ?? 0;
  const loopEndValue = loopMetrics?.endIdx ?? 0;
  const loopStartText = visibleLoop
    ? t('tabs.barStepLabel', {
        bar: resolveTabBarNumber(bars, visibleLoop.startBar),
        step: visibleLoop.startStep + 1,
      })
    : '';
  const loopEndText = visibleLoop
    ? t('tabs.barStepLabel', {
        bar: resolveTabBarNumber(bars, visibleLoop.endBar),
        step: visibleLoop.endStep + 1,
      })
    : '';

  const hasMatchEntries = useMemo(() => Object.keys(matchMap).length > 0, [matchMap]);

  if (bars.length === 0) {
    return (
      <p className={styles.emptyMsg}>
        {t('tabSheet.emptyNoPlayable', { strings: tuning.stringCount })}
      </p>
    );
  }

  return (
    <div
      ref={sheetRef}
      className={[
        styles.sheetContainer,
        loopEnabled ? styles.sheetLoopMode : '',
        isDraggingLoop ? styles.sheetDragging : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{
        '--string-count': tuning.stringCount, '--tab-zoom': safeZoom,
        // WebKit can reset scrollTop while swapping spacer rows after a toolbar resize.
        minBlockSize: virtualLayout?.totalHeight,
      } as CSSProperties}
      role="region"
      aria-label={t('tabSheet.continuousAria', { strings: tuning.stringCount })}
    >
      {showTopMeta && (
        <div className={styles.sheetTopMeta}>
          <span>
            {t('tabSheet.tuningPrefix')} <strong>{formatTuningSummary(tuning, savedTunings)}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="mono-tabular">
            <strong>♩ = {bpm}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>{t('tabSheet.measuresCount', { count: bars.length })}</span>
        </div>
      )}

      {virtualTopSpacerPx > 0 && (
        <div
          style={{ blockSize: `${virtualTopSpacerPx}px`, flexShrink: 0 }}
          aria-hidden="true"
        />
      )}

      {systems.slice(renderStart, renderEnd + 1).map((sys, localIdx) => {
        const sysIdx = renderStart + localIdx;
        const isSystemActive = !subscribeCursor && sysIdx === activeSystemIdx;
        // Static below-the-fold deferral via CSS content-visibility: auto (when not virtualized)
        const isDeferredBelowFold = !shouldVirtualize && sysIdx >= 4;
        const firstBarIdx = sys.bars[0]?.index ?? -1;
        const lastBarIdx = sys.bars[sys.bars.length - 1]?.index ?? -1;
        const systemLoop =
          visibleLoop && visibleLoop.endBar >= firstBarIdx && visibleLoop.startBar <= lastBarIdx
            ? visibleLoop
            : null;

        return (
          <TabSystemRow
            key={sysIdx}
            sys={sys}
            prevSys={sysIdx > 0 ? systems[sysIdx - 1] : undefined}
            nextSys={sysIdx < systems.length - 1 ? systems[sysIdx + 1] : undefined}
            sysIdx={sysIdx}
            zoom={safeZoom}
            allBars={bars}
            stringLabels={stringLabels}
            isDeferred={isDeferredBelowFold}
            activeBarIdx={isSystemActive ? activeBarIdx : -1}
            activeStep={isSystemActive ? activeStep : -1}
            followBars={followBars}
            loopEnabled={loopEnabled}
            systemLoop={systemLoop}
            highlightLoop={highlightLoop}
            loopSliderMax={systemLoop ? loopSliderMax : 0}
            loopStartValue={systemLoop ? loopStartValue : 0}
            loopEndValue={systemLoop ? loopEndValue : 0}
            loopStartText={systemLoop ? loopStartText : ''}
            loopEndText={systemLoop ? loopEndText : ''}
            hasMatchEntries={hasMatchEntries}
            matchMap={matchMap}
            isPlaying={isPlaying}
            onStartNewDrag={startNewLoopDrag}
            onStartResizeDrag={startResizeLoopDrag}
            onAdjustLoopHandle={adjustLoopHandleByKey}
            onJumpToPos={onJumpToPos}
            onTapJumpToPos={handleTapJumpToPos}
            activeRef={isSystemActive ? setActiveSystemNode : undefined}
          />
        );
      })}

      {virtualBottomSpacerPx > 0 && (
        <div
          style={{ blockSize: `${virtualBottomSpacerPx}px`, flexShrink: 0 }}
          aria-hidden="true"
        />
      )}
    </div>
  );
});
