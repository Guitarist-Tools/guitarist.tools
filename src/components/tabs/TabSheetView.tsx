import { memo, startTransition, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { TabBar, TabColumn } from '../../domain/tabModel';
import {
  computeBarColumnGeometry,
  DEFAULT_SHEET_WIDTH_PX,
  packBarsIntoFixedSystems,
  resolveColumnIndexFromRatio,
  type PackedTabSystem,
} from '../../domain/tabSheetLayout';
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
import { formatNoteFretGlyph } from '../../domain/tabArticulationGeometry';
import { TabArticulationOverlay } from './TabArticulationOverlay';
import { TabRhythmSvg } from './TabRhythmSvg';
import styles from './TabPlayer.module.css';

const LOOP_DRAG_THRESHOLD_PX = 6;
const SHEET_BASE_ROW_HEIGHT_PX = 13.12; // matches --staff-row: 0.82rem
const SHEET_STAFF_PADDING_X_PX = 2; // matches padding-inline: 0.12rem

interface TabSheetViewProps {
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

interface CachedMeasureBox {
  barIndex: number;
  stepsPerBar: number;
  normalizedEdges: readonly number[];
  columnSteps: readonly number[];
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Pure O(N) numeric hit-test against cached measure boxes (zero DOM layout reads during drag). */
function resolvePosFromBoxes(
  boxes: readonly CachedMeasureBox[],
  docX: number,
  docY: number,
): TabPos | null {
  if (boxes.length === 0) return null;

  let bestBox: CachedMeasureBox | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    if (docY >= b.top - 18 && docY <= b.bottom + 18 && docX >= b.left && docX <= b.right) {
      bestBox = b;
      break;
    }
    const dy = docY < b.top ? b.top - docY : docY > b.bottom ? docY - b.bottom : 0;
    const dx = docX < b.left ? b.left - docX : docX > b.right ? docX - b.right : 0;
    const dist = dy * 4 + dx; // Prioritize matching the current system row vertically
    if (dist < bestDist) {
      bestDist = dist;
      bestBox = b;
    }
  }

  if (!bestBox) return null;
  const width = Math.max(1, bestBox.right - bestBox.left);
  const ratio = Math.max(0, Math.min(0.9999, (docX - bestBox.left) / width));
  let step: number;
  if (bestBox.normalizedEdges.length > 0 && bestBox.columnSteps.length > 0) {
    const colIdx = resolveColumnIndexFromRatio(bestBox.normalizedEdges, ratio);
    step = bestBox.columnSteps[colIdx] ?? bestBox.columnSteps[bestBox.columnSteps.length - 1] ?? 0;
  } else if (bestBox.columnSteps.length === 0) {
    step = 0;
  } else {
    step = Math.floor(ratio * bestBox.stepsPerBar);
  }
  return { bar: bestBox.barIndex, step };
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

interface MemoMeasureProps {
  bar: TabBar;
  barWidthPx: number;
  zoom: number;
  nextBarFirstCol?: TabColumn;
  stringLabels: readonly string[];
  isLastBarOfSong: boolean;
  systemHasArticulations: boolean;
  activeStep: number;
  loopEnabled: boolean;
  loopStartStep: number;
  loopEndStep: number;
  hasLoopStartHandle: boolean;
  hasLoopEndHandle: boolean;
  barMatchStates: string;
  isPlaying: boolean;
  onStartNewDrag: (pos: TabPos, clientX: number, clientY: number) => void;
  onStartResizeDrag: (edge: 'start' | 'end') => void;
  onJumpToPos: (pos: TabPos) => void;
}

/**
 * Memoized single measure: only re-renders when ITS OWN playhead step, loop slice,
 * or live match state changes — skipping all 250+ unaffected measures during drag!
 */
const TabMeasureView = memo(function TabMeasureView({
  bar,
  barWidthPx,
  zoom,
  nextBarFirstCol,
  stringLabels,
  isLastBarOfSong,
  systemHasArticulations,
  activeStep,
  loopEnabled,
  loopStartStep,
  loopEndStep,
  hasLoopStartHandle,
  hasLoopEndHandle,
  barMatchStates,
  isPlaying,
  onStartNewDrag,
  onStartResizeDrag,
  onJumpToPos,
}: MemoMeasureProps) {
  const pmSpans = useMemo(() => {
    const spans: Array<{ start: number; end: number }> = [];
    let spanStart = -1;
    let spanEnd = -1;
    for (let i = 0; i < bar.columns.length; i++) {
      const col = bar.columns[i]!;
      if (col.notes.length === 0) continue;
      const muted = Boolean(col.isPalmMuted || col.notes.some((n) => n.technique === 'pm'));
      if (muted) {
        if (spanStart < 0) spanStart = i;
        spanEnd = i;
      } else if (spanStart >= 0) {
        spans.push({ start: spanStart, end: spanEnd });
        spanStart = -1;
        spanEnd = -1;
      }
    }
    if (spanStart >= 0) spans.push({ start: spanStart, end: spanEnd });
    return spans;
  }, [bar.columns]);
  const letRingSpans = useMemo(() => {
    const spans: Array<{ start: number; end: number }> = [];
    let spanStart = -1;
    let spanEnd = -1;
    for (let i = 0; i < bar.columns.length; i++) {
      const col = bar.columns[i]!;
      if (col.notes.length === 0) continue;
      const rings = col.notes.some((n) => n.letRing);
      if (rings) {
        if (spanStart < 0) spanStart = i;
        spanEnd = i;
      } else if (spanStart >= 0) {
        spans.push({ start: spanStart, end: spanEnd });
        spanStart = -1;
        spanEnd = -1;
      }
    }
    if (spanStart >= 0) spans.push({ start: spanStart, end: spanEnd });
    return spans;
  }, [bar.columns]);
  const barGeom = useMemo(
    () =>
      computeBarColumnGeometry(
        bar.columns,
        Math.max(40, barWidthPx - SHEET_STAFF_PADDING_X_PX * 2),
      ),
    [bar.columns, barWidthPx],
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
      if (rect.width <= 0) return bar.columns[0]?.stepInBar ?? 0;
      const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width));
      const colIdx =
        barGeom.normalizedEdges.length > 0
          ? resolveColumnIndexFromRatio(barGeom.normalizedEdges, ratio)
          : Math.min(bar.columns.length - 1, Math.floor(ratio * bar.columns.length));
      return bar.columns[colIdx]?.stepInBar ?? bar.columns[0]?.stepInBar ?? 0;
    },
    [bar.columns, barGeom.normalizedEdges],
  );

  return (
    <div
      className={[
        styles.measure,
        isLastBarOfSong ? styles.measureFinal : '',
        bar.repeatStart ? styles.measureRepeatStart : '',
        bar.repeatEnd ? styles.measureRepeatEnd : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div
        className={styles.measureMetaRow}
        onClick={() => onJumpToPos({ bar: bar.index, step: bar.columns[0]?.stepInBar ?? 0 })}
        title={
          isPlaying
            ? `Jump playback to measure ${bar.barNumber ?? bar.index + 1}`
            : `Move cursor to measure ${bar.barNumber ?? bar.index + 1}`
        }
      >
        <button
          type="button"
          className={`${styles.measureNumBtn} mono-tabular`}
          onClick={(e) => {
            e.stopPropagation();
            onJumpToPos({ bar: bar.index, step: bar.columns[0]?.stepInBar ?? 0 });
          }}
          title={
            isPlaying
              ? `Jump playback to measure ${bar.barNumber ?? bar.index + 1}`
              : `Move cursor to measure ${bar.barNumber ?? bar.index + 1}`
          }
        >
          {bar.barNumber ?? bar.index + 1}
        </button>
        {(bar.section || bar.bpm) && (
          <span className={styles.measureSectionTag}>
            {bar.section ?? ''}
            {bar.section && bar.bpm ? ' · ' : ''}
            {bar.bpm ? `♩=${bar.bpm}` : ''}
          </span>
        )}
        {bar.volta && (
          <span className={`${styles.measureVoltaBracket} mono-tabular`} title={`Alternate ending ${bar.volta}`}>
            {bar.volta}.
          </span>
        )}
        {bar.repeatEnd && (
          <span className={`${styles.measureRepeatBadge} mono-tabular`} title={`Repeat ${bar.repeatEnd}×`}>
            {bar.repeatEnd}×
          </span>
        )}
      </div>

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
        data-measure-steps={bar.columns.length}
        onPointerDown={(e) => {
          if (e.button !== 0 || !loopEnabled || bar.columns.length > 0) return;
          e.preventDefault();
          onStartNewDrag({ bar: bar.index, step: 0 }, e.clientX, e.clientY);
        }}
        onClick={(e) => {
          if (loopEnabled) return;
          const step = resolveStepFromClientX(e.clientX, e.currentTarget);
          onJumpToPos({ bar: bar.index, step });
        }}
      >
        <TabArticulationOverlay
          bar={bar}
          nextBarFirstCol={nextBarFirstCol}
          measureWidthPx={barWidthPx}
          horizontalPaddingPx={SHEET_STAFF_PADDING_X_PX}
          rowHeightPx={SHEET_BASE_ROW_HEIGHT_PX * zoom}
          stringCount={stringLabels.length}
          zoom={zoom}
          className={styles.articulationOverlaySvg}
        />
        {bar.columns.length === 0 && hasLoopStartHandle && (
          <button
            type="button"
            className={`${styles.loopHandle} ${styles.loopHandleStart}`}
            aria-label="Drag to adjust loop start"
            title="Drag to adjust loop start"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onStartResizeDrag('start');
            }}
          />
        )}
        {bar.columns.length === 0 && hasLoopEndHandle && (
          <button
            type="button"
            className={`${styles.loopHandle} ${styles.loopHandleEnd}`}
            aria-label="Drag to adjust loop end"
            title="Drag to adjust loop end"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onStartResizeDrag('end');
            }}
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
                  title={
                    loopEnabled
                      ? `Bar ${bar.index + 1}.${col.stepInBar + 1} — ${isPlaying ? 'click to jump playback' : 'click to move cursor'}, drag to set loop`
                      : `Bar ${bar.index + 1}.${col.stepInBar + 1} — ${isPlaying ? 'click to jump playback here' : 'click to move cursor here'}`
                  }
                  onPointerDown={(e) => {
                    if (e.button !== 0 || !loopEnabled) return;
                    e.preventDefault();
                    onStartNewDrag({ bar: bar.index, step: col.stepInBar }, e.clientX, e.clientY);
                  }}
                  onClick={(e) => {
                    if (!loopEnabled) {
                      e.stopPropagation();
                      onJumpToPos({ bar: bar.index, step: col.stepInBar });
                    }
                  }}
                >
                  {isLoopStart && (
                    <button
                      type="button"
                      className={`${styles.loopHandle} ${styles.loopHandleStart}`}
                      aria-label="Drag to adjust loop start"
                      title="Drag to adjust loop start"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onStartResizeDrag('start');
                      }}
                    />
                  )}
                  {isLoopEnd && (
                    <button
                      type="button"
                      className={`${styles.loopHandle} ${styles.loopHandleEnd}`}
                      aria-label="Drag to adjust loop end"
                      title="Drag to adjust loop end"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onStartResizeDrag('end');
                      }}
                    />
                  )}
                </div>
              );
            });
          })()}
        </div>

        {stringLabels.map((strLabel, sIdx) => (
          <div key={`${sIdx}-${strLabel}`} className={styles.continuousStringLine}>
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
          if (loopEnabled) return;
          const step = resolveStepFromClientX(e.clientX, e.currentTarget);
          onJumpToPos({ bar: bar.index, step });
        }}
      >
        <TabRhythmSvg
          columns={bar.columns}
          stepsPerBar={bar.stepsPerBar}
          beats={bar.beats}
          measureWidthPx={barWidthPx}
          horizontalPaddingPx={SHEET_STAFF_PADDING_X_PX}
          zoom={zoom}
          className={styles.rhythmSvg}
        />
        {pmSpans.length > 0 && (
          <div className={styles.pmGrid} style={colGridStyle} aria-label="Palm muted spans">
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
          <div className={styles.pmGrid} style={colGridStyle} aria-label="Let ring spans">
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
});

interface TabSystemRowProps {
  readonly sys: PackedTabSystem;
  readonly sysIdx: number;
  readonly zoom: number;
  readonly allBars: readonly TabBar[];
  readonly stringLabels: readonly string[];
  readonly isDeferred: boolean;
  readonly activeBarIdx: number;
  readonly activeStep: number;
  readonly loopEnabled: boolean;
  readonly systemLoop: TabLoopRange | null;
  readonly hasMatchEntries: boolean;
  readonly matchMap: Record<string, 'hit' | 'miss'>;
  readonly isPlaying: boolean;
  readonly onStartNewDrag: (pos: TabPos, clientX: number, clientY: number) => void;
  readonly onStartResizeDrag: (edge: 'start' | 'end') => void;
  readonly onJumpToPos: (pos: TabPos) => void;
  readonly activeRef?: (el: HTMLDivElement | null) => void;
}

/**
 * Memoized staff system row: skips all ~50 unaffected rows when the playhead advances inside
 * the active bar, cutting per-step React reconciliation work from O(bars) to O(systems).
 */
const TabSystemRow = memo(function TabSystemRow({
  sys,
  sysIdx,
  zoom,
  allBars,
  stringLabels,
  isDeferred,
  activeBarIdx,
  activeStep,
  loopEnabled,
  systemLoop,
  hasMatchEntries,
  matchMap,
  isPlaying,
  onStartNewDrag,
  onStartResizeDrag,
  onJumpToPos,
  activeRef,
}: TabSystemRowProps) {
  const measuresGridStyle = useMemo(
    () => ({ gridTemplateColumns: sys.gridTemplateColumns }),
    [sys.gridTemplateColumns],
  );

  return (
    <div
      ref={activeRef}
      data-system-idx={sysIdx}
      className={`${styles.tabSystem} ${isDeferred ? styles.tabSystemDeferred : styles.tabSystemContained}`}
    >
      <div
        className={`${styles.systemClef} ${sysIdx === 0 ? styles.systemClefFirst : ''}`}
        aria-hidden="true"
      >
        <div className={styles.clefHeaderSpacer} />
        {sys.hasArticulations && <div className={styles.clefArtBand} />}
        <div className={styles.clefStaff}>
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
                <span>{sys.bars[0]?.beats ?? 4}</span>
                <span>{sys.bars[0]?.beatType ?? 4}</span>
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
        </div>
        <div className={styles.clefFooterSpacer} />
      </div>

      <div className={styles.systemMeasures} style={measuresGridStyle}>
        {sys.bars.map((bar, bPos) => {
          const globalPos = sys.startOffset + bPos;
          const maxStepSpan = Math.max(
            1,
            bar.stepsPerBar || 0,
            bar.columns.length > 0 ? bar.columns[bar.columns.length - 1]!.stepInBar + 1 : 0,
          );
          const [loopStartStep, loopEndStep] = getBarLoopSlice(bar.index, maxStepSpan, systemLoop);
          const barMatchStates = hasMatchEntries
            ? bar.columns
                .map((c) => {
                  const s = matchMap[c.id];
                  return s === 'hit' ? 'h' : s === 'miss' ? 'm' : '.';
                })
                .join('')
            : '';

          return (
            <TabMeasureView
              key={bar.index}
              bar={bar}
              barWidthPx={sys.barWidths[bPos] ?? 160}
              zoom={zoom}
              nextBarFirstCol={allBars[globalPos + 1]?.columns[0]}
              stringLabels={stringLabels}
              isLastBarOfSong={globalPos === allBars.length - 1}
              systemHasArticulations={sys.hasArticulations}
              activeStep={activeBarIdx === bar.index ? activeStep : -1}
              loopEnabled={loopEnabled}
              loopStartStep={loopStartStep}
              loopEndStep={loopEndStep}
              hasLoopStartHandle={systemLoop !== null && systemLoop.startBar === bar.index}
              hasLoopEndHandle={systemLoop !== null && systemLoop.endBar === bar.index}
              barMatchStates={barMatchStates}
              isPlaying={isPlaying}
              onStartNewDrag={onStartNewDrag}
              onStartResizeDrag={onStartResizeDrag}
              onJumpToPos={onJumpToPos}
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
  bpm,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  activeCursor,
  subscribeCursor,
  matchMap,
  loopEnabled,
  loopRange,
  isPlaying,
  zoom = 1,
  showTopMeta = true,
  autoScrollMode = 'nearest',
  onDraftLoopRangeChange,
  onLoopRangeChange,
  onJumpToPos,
}: TabSheetViewProps) {
  const stringLabels = useMemo(() => getTuningStringLabels(tuning), [tuning]);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const activeSystemRef = useRef<HTMLDivElement | null>(null);

  // Pointer & drag state kept local to TabSheetView so TabPlayer & audio engine never re-render per frame
  const dragAnchorRef = useRef<TabPos | null>(null);
  const pointerDownOriginRef = useRef<{ x: number; y: number } | null>(null);
  const hasDraggedRef = useRef(false);
  const cachedBoxesRef = useRef<CachedMeasureBox[]>([]);
  const dragScrollerRef = useRef<HTMLElement | null>(null);
  const dragScrollerStartTopRef = useRef(0);
  const lastHoveredRef = useRef<TabPos | null>(null);
  const latestDraftRef = useRef<TabLoopRange | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{ x: number; y: number } | null>(null);

  const [isPointerTracking, setIsPointerTracking] = useState(false);
  const [isDraggingLoop, setIsDraggingLoop] = useState(false);
  const [draftLoop, setDraftLoop] = useState<TabLoopRange | null>(null);
  const [containerWidthPx, setContainerWidthPx] = useState<number>(DEFAULT_SHEET_WIDTH_PX);

  // Measure available container width with settle debounce + startTransition so window resize stays 60fps
  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    let settleTimer: number | null = null;
    const commitWidth = (nextWidth: number, immediate: boolean) => {
      const rounded = Math.floor(nextWidth);
      if (rounded <= 0) return;
      if (immediate) {
        setContainerWidthPx((prev) => (Math.abs(prev - rounded) >= 4 ? rounded : prev));
        return;
      }
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        startTransition(() => {
          setContainerWidthPx((prev) => (Math.abs(prev - rounded) >= 12 ? rounded : prev));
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
  const activeBarIdx = activeCursor?.bar ?? -1;

  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const activeStep = activeCursor?.step ?? -1;

  const setActiveSystemNode = useCallback((el: HTMLDivElement | null) => {
    activeSystemRef.current = el;
  }, []);

  const systems = useMemo<readonly PackedTabSystem[]>(
    () => packBarsIntoFixedSystems(bars, containerWidthPx, safeZoom),
    [bars, containerWidthPx, safeZoom],
  );

  const barToSystemIdx = useMemo(() => {
    const map = new Map<number, number>();
    for (let s = 0; s < systems.length; s += 1) {
      for (const b of systems[s]!.bars) {
        map.set(b.index, s);
      }
    }
    return map;
  }, [systems]);

  const activeSystemIdx = useMemo(
    () => (activeBarIdx >= 0 ? (barToSystemIdx.get(activeBarIdx) ?? -1) : -1),
    [barToSystemIdx, activeBarIdx],
  );

  const isPlayingRef = useRef(isPlaying);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  // Imperative zero-React-render cursor highlighting when `subscribeCursor` is provided
  useEffect(() => {
    if (!subscribeCursor) return;
    const root = sheetRef.current;
    if (!root) return;

    const measureElByBar = new Map<number, HTMLElement>();
    const measureNodes = root.querySelectorAll<HTMLElement>('[data-measure-bar]');
    for (let i = 0; i < measureNodes.length; i += 1) {
      const node = measureNodes[i]!;
      measureElByBar.set(Number(node.dataset.measureBar), node);
    }

    const systemElByIdx = new Map<number, HTMLElement>();
    const systemNodes = root.querySelectorAll<HTMLElement>('[data-system-idx]');
    for (let i = 0; i < systemNodes.length; i += 1) {
      const node = systemNodes[i]!;
      systemElByIdx.set(Number(node.dataset.systemIdx), node);
    }

    const scroller = root.closest('[data-tab-scroll-viewport]') as HTMLElement | null;
    let activeLanes: HTMLElement[] = [];
    let activeFrets: HTMLElement[] = [];
    let activeStaffs: HTMLElement[] = [];
    let lastSysIdx = -1;

    const laneActiveClass = styles.colLaneActive ?? '';
    const fretActiveClass = styles.fretActive ?? '';
    const staffActiveClass = styles.measureStaffActive ?? '';

    const clearHighlight = () => {
      if (laneActiveClass) {
        for (const el of activeLanes) el.classList.remove(laneActiveClass);
      }
      if (fretActiveClass) {
        for (const el of activeFrets) el.classList.remove(fretActiveClass);
      }
      if (staffActiveClass) {
        for (const el of activeStaffs) el.classList.remove(staffActiveClass);
      }
      activeLanes = [];
      activeFrets = [];
      activeStaffs = [];
    };

    const unsub = subscribeCursor((pos) => {
      clearHighlight();
      if (!pos) {
        lastSysIdx = -1;
        return;
      }

      const measureEl = measureElByBar.get(pos.bar);
      if (measureEl) {
        const lane = measureEl.querySelector<HTMLElement>(`[data-col-step="${pos.step}"]`);
        if (lane && laneActiveClass) {
          lane.classList.add(laneActiveClass);
          activeLanes.push(lane);
        } else if (staffActiveClass) {
          // Empty/rest bar (or bar without a matching column lane): highlight the measure staff cleanly
          measureEl.classList.add(staffActiveClass);
          activeStaffs.push(measureEl);
        }
        if (fretActiveClass) {
          const frets = measureEl.querySelectorAll<HTMLElement>(`[data-fret-step="${pos.step}"]`);
          for (let i = 0; i < frets.length; i += 1) {
            const fret = frets[i]!;
            fret.classList.add(fretActiveClass);
            activeFrets.push(fret);
          }
        }
      }

      if (autoScrollMode !== 'none') {
        const nextSysIdx = barToSystemIdx.get(pos.bar) ?? -1;
        if (nextSysIdx >= 0 && nextSysIdx !== lastSysIdx) {
          lastSysIdx = nextSysIdx;
          const sysEl = systemElByIdx.get(nextSysIdx);
          if (sysEl) {
            if (autoScrollMode === 'container-top' && scroller) {
              const sysRect = sysEl.getBoundingClientRect();
              const scrollerRect = scroller.getBoundingClientRect();
              const isAlreadyVisible =
                sysRect.top >= scrollerRect.top - 4 && sysRect.bottom <= scrollerRect.bottom + 4;
              // When paused and clicking a visible bar, keep scroll position steady under the pointer
              if (!isPlayingRef.current && isAlreadyVisible) {
                return;
              }
              const targetTop =
                sysEl.offsetParent === scroller
                  ? Math.max(0, sysEl.offsetTop - 8)
                  : Math.max(
                      0,
                      scroller.scrollTop + (sysRect.top - scrollerRect.top) - 8,
                    );
              if (Math.abs(scroller.scrollTop - targetTop) >= 4) {
                scroller.scrollTop = targetTop;
              }
            } else {
              sysEl.scrollIntoView({ behavior: 'auto', block: 'nearest' });
            }
          }
        }
      }
    });

    return () => {
      unsub();
      clearHighlight();
    };
  }, [subscribeCursor, systems, barToSystemIdx, autoScrollMode]);

  useEffect(() => {
    if (subscribeCursor || autoScrollMode === 'none' || activeSystemIdx < 0 || !activeSystemRef.current) return;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = prefersReducedMotion || isPlaying ? 'auto' : 'smooth';

    if (autoScrollMode === 'container-top') {
      const el = activeSystemRef.current;
      const scroller = el.closest('[data-tab-scroll-viewport]') as HTMLElement | null;
      if (scroller) {
        const targetTop =
          el.offsetParent === scroller
            ? Math.max(0, el.offsetTop - 8)
            : Math.max(0, scroller.scrollTop + (el.getBoundingClientRect().top - scroller.getBoundingClientRect().top) - 8);
        if (Math.abs(scroller.scrollTop - targetTop) >= 4) {
          scroller.scrollTo({ top: targetTop, behavior });
        }
        return;
      }
    }
    activeSystemRef.current.scrollIntoView({ behavior, block: 'nearest' });
  }, [subscribeCursor, activeSystemIdx, autoScrollMode, isPlaying]);

  const snapshotMeasureBoxes = useCallback(() => {
    const root = sheetRef.current;
    if (!root) {
      cachedBoxesRef.current = [];
      dragScrollerRef.current = null;
      dragScrollerStartTopRef.current = 0;
      return;
    }
    const scroller = root.closest('[data-tab-scroll-viewport]') as HTMLElement | null;
    dragScrollerRef.current = scroller;
    dragScrollerStartTopRef.current = scroller?.scrollTop ?? 0;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const barByIndex = new Map<number, TabBar>();
    for (let i = 0; i < bars.length; i += 1) {
      barByIndex.set(bars[i]!.index, bars[i]!);
    }
    const nodes = root.querySelectorAll<HTMLElement>('[data-measure-bar]');
    const boxes: CachedMeasureBox[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i]!;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const barIndex = Number(el.dataset.measureBar);
      const barObj = barByIndex.get(barIndex);
      const stepsPerBar = barObj?.stepsPerBar || Number(el.dataset.measureSteps) || 8;
      const normalizedEdges = barObj
        ? computeBarColumnGeometry(barObj.columns, rect.width).normalizedEdges
        : [];
      const columnSteps = barObj ? barObj.columns.map((c) => c.stepInBar) : [];
      boxes.push({
        barIndex,
        stepsPerBar,
        normalizedEdges,
        columnSteps,
        left: rect.left + scrollX,
        right: rect.right + scrollX,
        top: rect.top + scrollY,
        bottom: rect.bottom + scrollY,
      });
    }
    cachedBoxesRef.current = boxes;
  }, [bars]);

  useEffect(() => {
    if (!isPointerTracking) return;

    const flushDragFrame = () => {
      rafIdRef.current = null;
      const pt = pendingPointerRef.current;
      const anchor = dragAnchorRef.current;
      if (!pt || !anchor) return;
      const scrollerDeltaY = dragScrollerRef.current
        ? dragScrollerRef.current.scrollTop - dragScrollerStartTopRef.current
        : 0;
      const hovered = resolvePosFromBoxes(
        cachedBoxesRef.current,
        pt.x + window.scrollX,
        pt.y + window.scrollY + scrollerDeltaY,
      );
      if (!hovered) return;

      if (!hasDraggedRef.current) {
        const origin = pointerDownOriginRef.current;
        const dist = origin ? Math.hypot(pt.x - origin.x, pt.y - origin.y) : Infinity;
        const movedToOtherStep = hovered.bar !== anchor.bar || hovered.step !== anchor.step;
        if (dist < LOOP_DRAG_THRESHOLD_PX && !movedToOtherStep) return;
        hasDraggedRef.current = true;
        setIsDraggingLoop(true);
      }

      const prev = lastHoveredRef.current;
      if (prev && prev.bar === hovered.bar && prev.step === hovered.step && latestDraftRef.current) return;
      lastHoveredRef.current = hovered;
      const nextRange = normalizeLoopRange(anchor, hovered);
      latestDraftRef.current = nextRange;
      setDraftLoop(nextRange);
      onDraftLoopRangeChange?.(nextRange);
    };

    const onPointerMove = (e: PointerEvent) => {
      pendingPointerRef.current = { x: e.clientX, y: e.clientY };
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(flushDragFrame);
      }
    };

    const onPointerEnd = (e: PointerEvent) => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
        if (e.type === 'pointerup') {
          flushDragFrame();
        }
      }
      const wasDrag = hasDraggedRef.current;
      const anchor = dragAnchorRef.current;
      const committed = latestDraftRef.current;
      dragAnchorRef.current = null;
      pointerDownOriginRef.current = null;
      hasDraggedRef.current = false;
      lastHoveredRef.current = null;
      pendingPointerRef.current = null;
      cachedBoxesRef.current = [];
      dragScrollerRef.current = null;
      dragScrollerStartTopRef.current = 0;
      setIsPointerTracking(false);
      setIsDraggingLoop(false);
      setDraftLoop(null);
      onDraftLoopRangeChange?.(null);

      if (wasDrag) {
        if (committed) {
          onLoopRangeChange(committed);
        }
      } else if (e.type === 'pointerup' && anchor) {
        onJumpToPos(anchor);
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
    };
  }, [isPointerTracking, onDraftLoopRangeChange, onLoopRangeChange, onJumpToPos]);

  const startNewLoopDrag = useCallback(
    (pos: TabPos, clientX: number, clientY: number) => {
      if (!loopEnabled) return;
      snapshotMeasureBoxes();
      dragAnchorRef.current = pos;
      pointerDownOriginRef.current = { x: clientX, y: clientY };
      hasDraggedRef.current = false;
      lastHoveredRef.current = pos;
      latestDraftRef.current = null;
      setIsPointerTracking(true);
    },
    [loopEnabled, snapshotMeasureBoxes],
  );

  const startResizeLoopDrag = useCallback(
    (edge: 'start' | 'end') => {
      const current = latestDraftRef.current ?? loopRange;
      if (!loopEnabled || !current) return;
      snapshotMeasureBoxes();
      dragAnchorRef.current =
        edge === 'start'
          ? { bar: current.endBar, step: current.endStep }
          : { bar: current.startBar, step: current.startStep };
      pointerDownOriginRef.current = null;
      hasDraggedRef.current = true;
      lastHoveredRef.current =
        edge === 'start'
          ? { bar: current.startBar, step: current.startStep }
          : { bar: current.endBar, step: current.endStep };
      latestDraftRef.current = current;
      setDraftLoop(current);
      setIsDraggingLoop(true);
      setIsPointerTracking(true);
    },
    [loopEnabled, loopRange, snapshotMeasureBoxes],
  );

  const hasMatchEntries = useMemo(() => Object.keys(matchMap).length > 0, [matchMap]);

  if (bars.length === 0) {
    return (
      <p className={styles.emptyMsg}>
        No playable {tuning.stringCount}-string bars parsed yet. Click &quot;Edit Tab&quot; or upload a tab PDF.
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
        isPlaying ? styles.sheetPlaying : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ '--string-count': tuning.stringCount, '--tab-zoom': safeZoom } as CSSProperties}
      role="region"
      aria-label={`Continuous ${tuning.stringCount}-string guitar tablature`}
    >
      {showTopMeta && (
        <div className={styles.sheetTopMeta}>
          <span>
            Tuning: <strong>{formatTuningSummary(tuning)}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="mono-tabular">
            <strong>♩ = {bpm}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>{bars.length} measures</span>
        </div>
      )}

      {systems.map((sys, sysIdx) => {
        const isSystemActive = !subscribeCursor && sysIdx === activeSystemIdx;
        // Static below-the-fold deferral via CSS content-visibility: auto (never churns containment classes mid-playback)
        const isDeferredBelowFold = sysIdx >= 4;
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
            sysIdx={sysIdx}
            zoom={safeZoom}
            allBars={bars}
            stringLabels={stringLabels}
            isDeferred={isDeferredBelowFold}
            activeBarIdx={isSystemActive ? activeBarIdx : -1}
            activeStep={isSystemActive ? activeStep : -1}
            loopEnabled={loopEnabled}
            systemLoop={systemLoop}
            hasMatchEntries={hasMatchEntries}
            matchMap={matchMap}
            isPlaying={isPlaying}
            onStartNewDrag={startNewLoopDrag}
            onStartResizeDrag={startResizeLoopDrag}
            onJumpToPos={onJumpToPos}
            activeRef={isSystemActive ? setActiveSystemNode : undefined}
          />
        );
      })}
    </div>
  );
});
