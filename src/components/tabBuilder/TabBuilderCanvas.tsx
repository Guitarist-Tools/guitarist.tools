import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  DEFAULT_GUITAR_TUNING_CONFIG,
  getTuningStringLabels,
  type GuitarTuningConfig,
} from '../../domain/tuning';
import type { TabBar } from '../../domain/tabModel';
import type { TabScoreView } from '../../domain/tabScoreView';
import { useTabPlaybackCursor } from '../../state/practiceContext';
import { resolveTabBarNumber, tabTimeSignatureLabel } from '../../domain/tabBars';
import type { NoteMatchStatus } from '../../domain/tabMatcher';
import type { BarValidationResult } from '../../domain/tabValidation';
import { getPreferredScrollBehavior } from '../../utils/scrollBehavior';
import { useI18n } from '../../i18n/useI18n';
import { scrollTabSystemWithLookahead } from '../../utils/tabScrollFollow';
import {
  COMPACT_CLEF_WIDTH_PX,
  computeBarColumnGeometry,
  computeMinLegibleBarWidthPx,
  DEFAULT_SHEET_WIDTH_PX,
  measureNoteBounds,
  minimumChordMeasureWidth,
  needsEndingRow,
  packBarsIntoFixedSystems,
  tabTieNeighbors,
  type PackedTabSystem,
} from '../../domain/tabSheetLayout';
import {
  buildVirtualSystemLayout,
  computeVirtualSystemWindow,
  shouldKeepVirtualWindow,
  type VirtualSystemLayout,
  type VirtualSystemRowMetrics,
} from '../../domain/tabSheetVirtualization';
import {
  normalizeSelectionRange,
  type TabCursor,
  type TabSelectionRange,
  type TabStepPos,
} from '../../domain/tabBuilder';
import {
  adjustTabLoopRangeByKey,
  getLoopSliderMetrics,
  isWholeTabLoopRange,
} from '../tabs/tabLoopKeyboard';
import { TabEndingRow } from '../tabs/TabRepeats';
import { TabStaffClef } from '../tabs/TabStaff';
import { TabBuilderMeasure } from './TabBuilderMeasure';
import {
  buildVirtualLayoutCacheKey,
  computeMountedScrollCompensationPx,
  EDITOR_STUDY_ROW_PX,
  EDITOR_VIRTUAL_MIN_MARGIN_SYSTEMS,
  EDITOR_VIRTUAL_OVERSCAN_ABOVE,
  EDITOR_VIRTUAL_OVERSCAN_BELOW,
  getEditorVirtualRowMetrics,
  resolveStepInBarFromRatio,
  shouldStartCellDragSelection,
} from './tabCanvasGeometry';
import styles from './TabBuilder.module.css';

const DRAG_THRESHOLD_PX = 6;
const CANVAS_HORIZONTAL_PADDING_PX = 24;
const STUDY_ROW_PX = EDITOR_STUDY_ROW_PX;
const CANVAS_VIRTUALIZE_MIN_SYSTEMS = 12;
const VIRTUAL_OVERSCAN_ABOVE = EDITOR_VIRTUAL_OVERSCAN_ABOVE;
const VIRTUAL_OVERSCAN_BELOW = EDITOR_VIRTUAL_OVERSCAN_BELOW;
const VIRTUAL_MIN_MARGIN_SYSTEMS = EDITOR_VIRTUAL_MIN_MARGIN_SYSTEMS;

function detectCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

function findVerticalScrollParent(el: HTMLElement | null): HTMLElement | null {
  let curr = el?.parentElement ?? null;
  while (curr && curr !== document.documentElement) {
    const oy = window.getComputedStyle(curr).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && curr.scrollHeight > curr.clientHeight + 1) {
      return curr;
    }
    curr = curr.parentElement;
  }
  return null;
}

function getViewportScrollMetrics(surface: HTMLElement | null, scroller: HTMLElement | null) {
  if (scroller && surface) {
    const cRect = surface.getBoundingClientRect();
    const sRect = scroller.getBoundingClientRect();
    return {
      scrollTop: Math.max(0, sRect.top - cRect.top),
      viewportHeight: scroller.clientHeight || window.innerHeight || 720,
    };
  }
  const cRect = surface?.getBoundingClientRect();
  return {
    scrollTop: cRect ? Math.max(0, -cRect.top) : 0,
    viewportHeight: window.innerHeight || 720,
  };
}

function scrollSystemNodeIntoViewIfNeeded(
  node: HTMLDivElement,
  surface: HTMLElement | null,
  behavior: ScrollBehavior = getPreferredScrollBehavior(),
  options?: {
    nextNode?: HTMLDivElement | null;
    hasNextSystem?: boolean;
    requireLookahead?: boolean;
  },
): void {
  const scroller = findVerticalScrollParent(surface);
  scrollTabSystemWithLookahead(node, surface, {
    scroller,
    behavior,
    nextNode: options?.nextNode ?? null,
    hasNextSystem: options?.hasNextSystem ?? Boolean(options?.nextNode),
    requireLookahead: options?.requireLookahead ?? false,
  });
}

/** Exercise phrases fill each system cleanly with uniform equal-width measures and zero overflow. */
function packStudyBars(bars: readonly TabBar[], width: number, zoom = 1): PackedTabSystem[] {
  if (bars.length === 0) return [];
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const safeWidth = Number.isFinite(width) && width > 0 ? width : DEFAULT_SHEET_WIDTH_PX;
  const clefWidth = Math.round(COMPACT_CLEF_WIDTH_PX * safeZoom);
  const available = Math.max(120, Math.floor(safeWidth - clefWidth));
  // Study mode uses larger frets and fits each measure to the widest passage.
  const cellBudget = bars.reduce(
    (widest, bar) => Math.max(widest, computeMinLegibleBarWidthPx(bar, safeZoom, 24)),
    16 * 24 * safeZoom,
  );
  const singleBarThreshold = Math.round(600 * safeZoom);
  const capacity = available < singleBarThreshold ? 1 : Math.max(2, Math.floor(available / cellBudget));
  const minimum = Math.min(available, Math.round(minimumChordMeasureWidth(bars) * safeZoom));
  const barsPerRow = Math.min(bars.length, capacity, 4, Math.max(1, Math.floor(available / Math.max(1, minimum))));
  const measureWidth = Math.min(available, Math.max(minimum, Math.floor(available / barsPerRow)));
  const systems: PackedTabSystem[] = [];
  for (let startOffset = 0; startOffset < bars.length; startOffset += barsPerRow) {
    const rowBars = bars.slice(startOffset, startOffset + barsPerRow);
    const barWidths = rowBars.map(() => measureWidth);
    systems.push({
      bars: rowBars,
      barWidths,
      startOffset,
      hasArticulations: rowBars.some((bar) =>
        bar.columns.some(
          (col) =>
            Boolean(col.pickStroke || col.chordName) ||
            col.notes.some(
              (n) =>
                n.technique === 'b' ||
                n.technique === 'v' ||
                n.technique === 'h' ||
                n.technique === 'p' ||
                n.harmonic === 'pinch',
            ),
        ),
      ),
      gridTemplateColumns: barWidths.map((w) => `${w}px`).join(' '),
    });
  }
  return systems;
}

interface CachedBarBox {
  barIndex: number;
  stepsPerBar: number;
  columns: readonly { readonly stepInBar: number }[];
  normalizedEdges: readonly number[];
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Pure O(M) arithmetic hit-test against cached measure boxes — zero DOM layout reads during drag. */
function resolveStepFromBoxes(
  boxes: readonly CachedBarBox[],
  clientX: number,
  clientY: number,
): TabStepPos | null {
  if (boxes.length === 0) return null;

  let best: CachedBarBox | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]!;
    if (clientY >= b.top - 20 && clientY <= b.bottom + 20 && clientX >= b.left && clientX <= b.right) {
      best = b;
      break;
    }
    const dy = clientY < b.top ? b.top - clientY : clientY > b.bottom ? clientY - b.bottom : 0;
    const dx = clientX < b.left ? b.left - clientX : clientX > b.right ? clientX - b.right : 0;
    const dist = dy * 4 + dx;
    if (dist < bestDist) {
      bestDist = dist;
      best = b;
    }
  }

  if (!best) return null;
  const width = Math.max(1, best.right - best.left);
  const ratio = Math.max(0, Math.min(0.9999, (clientX - best.left) / width));
  const stepInBar = resolveStepInBarFromRatio(
    best.columns,
    best.stepsPerBar,
    best.normalizedEdges,
    ratio,
  );
  return {
    barIndex: best.barIndex,
    stepInBar,
  };
}

function resolveEditorStepAtClientPoint(
  root: HTMLElement,
  bars: readonly TabBar[],
  clientX: number,
  clientY: number,
): TabStepPos | null {
  const staffEls = root.querySelectorAll<HTMLElement>('[data-bar-staff="true"]');
  if (staffEls.length === 0) return null;

  const barByIndex = new Map<number, TabBar>();
  for (const b of bars) {
    barByIndex.set(b.index, b);
  }

  let bestEl: HTMLElement | null = null;
  let bestRect: DOMRect | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < staffEls.length; i += 1) {
    const el = staffEls[i]!;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (clientY >= rect.top - 20 && clientY <= rect.bottom + 20 && clientX >= rect.left && clientX <= rect.right) {
      bestEl = el;
      bestRect = rect;
      break;
    }
    const dy = clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
    const dx = clientX < rect.left ? rect.left - clientX : clientX > rect.right ? clientX - rect.right : 0;
    const dist = dy * 4 + dx;
    if (dist < bestDist) {
      bestDist = dist;
      bestEl = el;
      bestRect = rect;
    }
  }

  if (!bestEl || !bestRect) return null;
  const barIndex = Number(bestEl.dataset.barIdx);
  const stepsPerBar = Number(bestEl.dataset.steps) || 16;
  if (!Number.isFinite(barIndex)) return null;

  const barObj = barByIndex.get(barIndex);
  const { left, width } = measureNoteBounds(
    bestRect, Number(bestEl.dataset.staffLead) || 0, Number(bestEl.dataset.staffTrail) || 0,
  );
  const ratio = Math.max(0, Math.min(0.9999, (clientX - left) / width));
  const normalizedEdges = barObj
    ? computeBarColumnGeometry(barObj.columns, width).normalizedEdges
    : [];
  const stepInBar = resolveStepInBarFromRatio(
    barObj?.columns ?? [],
    stepsPerBar,
    normalizedEdges,
    ratio,
  );

  return { barIndex, stepInBar };
}

function rangesEqual(a: TabSelectionRange | null, b: TabSelectionRange | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.startBar === b.startBar &&
    a.startStep === b.startStep &&
    a.endBar === b.endBar &&
    a.endStep === b.endStep
  );
}

interface TabBuilderCanvasProps {
  id: string;
  studyLayout?: boolean;
  zoom?: number;
  scoreView?: TabScoreView;
  capo?: number;
  instrument?: 'bass' | 'guitar';
  bars: readonly TabBar[];
  baseBpm: number;
  tuning?: GuitarTuningConfig;
  cursor: TabCursor;
  selection: TabSelectionRange | null;
  loopBounds?: TabSelectionRange | null;
  onLoopBoundsChange?: (range: TabSelectionRange) => void;
  playCursor: { bar: number; step: number } | null;
  subscribePlayCursor?: (
    listener: (pos: { bar: number; step: number } | null) => void,
  ) => () => void;
  isPlaying?: boolean;
  matchMap?: Readonly<Record<string, NoteMatchStatus>>;
  barValidations: readonly BarValidationResult[];
  editingLabelBarIndex: number | null;
  editingTempoBarIndex: number | null;
  onSelectCell: (next: TabCursor, extendSelection: boolean) => void;
  onSelectionChange: (range: TabSelectionRange | null) => void;
  onSeekPlayCursor: (pos: { bar: number; step: number }) => void;
  onEditBarLabel: (barIndex: number) => void;
  onCommitBarLabel: (barIndex: number, section: string) => void;
  onCancelBarLabel: () => void;
  onEditBarTempo: (barIndex: number) => void;
  onCommitBarTempo: (barIndex: number, bpm: number | undefined) => void;
  onCancelBarTempo: () => void;
  onBarContextMenu: (barIndex: number, x: number, y: number) => void;
  onInspectBarValidation?: (barIndex: number) => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * Interactive engraved guitar TAB canvas with memoized per-bar rendering,
 * zero-lag cached-geometry drag selection across sequential notes/bars,
 * clickable bar labels/tempos, and right-click bar context menus.
 */
export const TabBuilderCanvas = memo(function TabBuilderCanvas({
  id,
  studyLayout = false,
  zoom = 1,
  scoreView = 'tab',
  capo = 0,
  instrument = 'guitar',
  bars,
  baseBpm,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  cursor,
  selection,
  loopBounds = null,
  onLoopBoundsChange,
  playCursor,
  subscribePlayCursor,
  isPlaying = false,
  matchMap,
  barValidations,
  editingLabelBarIndex,
  editingTempoBarIndex,
  onSelectCell,
  onSelectionChange,
  onSeekPlayCursor,
  onEditBarLabel,
  onCommitBarLabel,
  onCancelBarLabel,
  onEditBarTempo,
  onCommitBarTempo,
  onCancelBarTempo,
  onBarContextMenu,
  onInspectBarValidation,
  onKeyDown,
}: TabBuilderCanvasProps) {
  const { t } = useI18n();
  const followBars = useTabPlaybackCursor() === 'bar' && isPlaying;
  const tuningKey = `${tuning.stringCount}:${tuning.midiNotes.join(',')}`;
  const stringLabels = useMemo(() => getTuningStringLabels(tuning), [tuningKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const lastPointerUpAtRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const [containerWidthPx, setContainerWidthPx] = useState<number>(DEFAULT_SHEET_WIDTH_PX);

  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    let settleTimer: number | null = null;
    const commitWidth = (contentWidth: number, immediate: boolean) => {
      const inner = Math.floor(contentWidth);
      if (inner <= 0) return;
      if (immediate) {
        setContainerWidthPx((prev) => (Math.abs(prev - inner) >= 4 ? inner : prev));
        return;
      }
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        startTransition(() => {
          setContainerWidthPx((prev) => (Math.abs(prev - inner) >= 12 ? inner : prev));
        });
      }, 140);
    };
    commitWidth(el.clientWidth - CANVAS_HORIZONTAL_PADDING_PX, true);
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

  const dragRef = useRef<{
    anchor: TabCursor;
    startX: number;
    startY: number;
    didDrag: boolean;
    boxes: CachedBarBox[];
    lastRange: TabSelectionRange | null;
    rafId: number | null;
    pendingX: number;
    pendingY: number;
    cleanupListeners?: () => void;
  } | null>(null);

  const barsRef = useRef(bars);
  const loopBoundsRef = useRef(loopBounds);
  const loopHandleDragCleanupRef = useRef<(() => void) | null>(null);
  const pendingLoopHandleFocusRef = useRef<'start' | 'end' | null>(null);
  const callbacksRef = useRef({
    onSelectCell,
    onSelectionChange,
    onLoopBoundsChange,
    onSeekPlayCursor,
    onEditBarLabel,
    onCommitBarLabel,
    onCancelBarLabel,
    onEditBarTempo,
    onCommitBarTempo,
    onCancelBarTempo,
    onBarContextMenu,
    onInspectBarValidation,
  });
  useEffect(() => {
    barsRef.current = bars;
    loopBoundsRef.current = loopBounds;
    callbacksRef.current = {
      onSelectCell,
      onSelectionChange,
      onLoopBoundsChange,
      onSeekPlayCursor,
      onEditBarLabel,
      onCommitBarLabel,
      onCancelBarLabel,
      onEditBarTempo,
      onCommitBarTempo,
      onCancelBarTempo,
      onBarContextMenu,
      onInspectBarValidation,
    };
  });

  useEffect(() => {
    return () => {
      const d = dragRef.current;
      if (d?.rafId !== null && d?.rafId !== undefined) {
        window.cancelAnimationFrame(d.rafId);
      }
      d?.cleanupListeners?.();
      dragRef.current = null;
      loopHandleDragCleanupRef.current?.();
      loopHandleDragCleanupRef.current = null;
    };
  }, []);

  const stableSeekPlayCursor = useCallback((pos: { bar: number; step: number }) => {
    callbacksRef.current.onSeekPlayCursor(pos);
  }, []);
  const stableEditBarLabel = useCallback((barIndex: number) => {
    callbacksRef.current.onEditBarLabel(barIndex);
  }, []);
  const stableCommitBarLabel = useCallback((barIndex: number, section: string) => {
    callbacksRef.current.onCommitBarLabel(barIndex, section);
    surfaceRef.current?.focus({ preventScroll: true });
  }, []);
  const stableCancelBarLabel = useCallback(() => {
    callbacksRef.current.onCancelBarLabel();
    surfaceRef.current?.focus({ preventScroll: true });
  }, []);
  const stableEditBarTempo = useCallback((barIndex: number) => {
    callbacksRef.current.onEditBarTempo(barIndex);
  }, []);
  const stableCommitBarTempo = useCallback((barIndex: number, nextBpm: number | undefined) => {
    callbacksRef.current.onCommitBarTempo(barIndex, nextBpm);
    surfaceRef.current?.focus({ preventScroll: true });
  }, []);
  const stableCancelBarTempo = useCallback(() => {
    callbacksRef.current.onCancelBarTempo();
    surfaceRef.current?.focus({ preventScroll: true });
  }, []);
  const stableBarContextMenu = useCallback((barIndex: number, x: number, y: number) => {
    callbacksRef.current.onBarContextMenu(barIndex, x, y);
  }, []);
  const stableInspectBarValidation = useCallback((barIndex: number) => {
    callbacksRef.current.onInspectBarValidation?.(barIndex);
  }, []);

  const handleCellPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>, cell: TabCursor) => {
      if (!shouldStartCellDragSelection(e)) return;
      e.preventDefault();
      surfaceRef.current?.focus({ preventScroll: true });

      const boxes: CachedBarBox[] = [];
      const barByIndex = new Map<number, TabBar>();
      for (const b of barsRef.current) {
        barByIndex.set(b.index, b);
      }
      const staffEls = surfaceRef.current?.querySelectorAll<HTMLElement>('[data-bar-staff]');
      staffEls?.forEach((el) => {
        const barIndex = Number(el.dataset.barIdx);
        const stepsPerBar = Number(el.dataset.steps);
        const rect = el.getBoundingClientRect();
        if (Number.isFinite(barIndex) && Number.isFinite(stepsPerBar) && rect.width > 0) {
          const barObj = barByIndex.get(barIndex);
          const { left, right, width } = measureNoteBounds(
            rect, Number(el.dataset.staffLead) || 0, Number(el.dataset.staffTrail) || 0,
          );
          const normalizedEdges = barObj
            ? computeBarColumnGeometry(barObj.columns, width).normalizedEdges
            : [];
          boxes.push({
            barIndex,
            stepsPerBar,
            columns: barObj?.columns ?? [],
            normalizedEdges,
            left,
            right,
            top: rect.top,
            bottom: rect.bottom,
          });
        }
      });

      const shiftHeld = e.shiftKey;
      const flushDragMove = () => {
        const d = dragRef.current;
        if (!d) return;
        d.rafId = null;
        const pos = resolveStepFromBoxes(d.boxes, d.pendingX, d.pendingY);
        if (!pos) return;
        const nextRange = normalizeSelectionRange(
          { barIndex: d.anchor.barIndex, stepInBar: d.anchor.stepInBar },
          pos,
        );
        if (!rangesEqual(d.lastRange, nextRange)) {
          d.lastRange = nextRange;
          callbacksRef.current.onSelectionChange(nextRange);
        }
      };

      const onWindowMove = (ev: PointerEvent) => {
        const d = dragRef.current;
        if (!d) return;
        const dist = Math.hypot(ev.clientX - d.startX, ev.clientY - d.startY);
        if (!d.didDrag && dist < DRAG_THRESHOLD_PX) return;
        if (!d.didDrag) {
          d.didDrag = true;
          setIsDragging(true);
          callbacksRef.current.onSelectCell(d.anchor, false);
        }
        d.pendingX = ev.clientX;
        d.pendingY = ev.clientY;
        if (d.rafId === null) {
          d.rafId = window.requestAnimationFrame(flushDragMove);
        }
      };

      const cleanupListeners = () => {
        window.removeEventListener('pointermove', onWindowMove);
        window.removeEventListener('pointerup', onWindowUp);
        window.removeEventListener('pointercancel', onWindowCancel);
      };

      const onWindowCancel = () => {
        cleanupListeners();
        const d = dragRef.current;
        dragRef.current = null;
        if (!d) return;
        if (d.rafId !== null) {
          window.cancelAnimationFrame(d.rafId);
        }
        setIsDragging(false);
      };

      const onWindowUp = () => {
        cleanupListeners();
        const d = dragRef.current;
        dragRef.current = null;
        if (!d) return;
        if (d.rafId !== null) {
          window.cancelAnimationFrame(d.rafId);
        }
        setIsDragging(false);

        if (d.didDrag) {
          const pos = resolveStepFromBoxes(d.boxes, d.pendingX, d.pendingY);
          if (pos) {
            const finalRange = normalizeSelectionRange(
              { barIndex: d.anchor.barIndex, stepInBar: d.anchor.stepInBar },
              pos,
            );
            callbacksRef.current.onSelectionChange(finalRange);
          }
        } else {
          callbacksRef.current.onSelectCell(d.anchor, shiftHeld);
        }
        lastPointerUpAtRef.current = performance.now();
      };

      dragRef.current?.cleanupListeners?.();
      dragRef.current = {
        anchor: cell,
        startX: e.clientX,
        startY: e.clientY,
        didDrag: false,
        boxes,
        lastRange: null,
        rafId: null,
        pendingX: e.clientX,
        pendingY: e.clientY,
        cleanupListeners,
      };

      window.addEventListener('pointermove', onWindowMove, { passive: true });
      window.addEventListener('pointerup', onWindowUp);
      window.addEventListener('pointercancel', onWindowCancel);
    },
    [],
  );

  const handleCellClick = useCallback((e: ReactMouseEvent<HTMLButtonElement>, cell: TabCursor) => {
    surfaceRef.current?.focus({ preventScroll: true });
    if (performance.now() - lastPointerUpAtRef.current < 200) return;
    callbacksRef.current.onSelectCell(cell, e.shiftKey);
  }, []);

  const handleLoopHandlePointerDown = useCallback(
    (edge: 'start' | 'end', e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const current = loopBoundsRef.current;
      if (!current) return;
      e.preventDefault();
      e.stopPropagation();

      const anchor: TabStepPos =
        edge === 'start'
          ? { barIndex: current.endBar, stepInBar: current.endStep }
          : { barIndex: current.startBar, stepInBar: current.startStep };

      const handleEl = e.currentTarget;
      const isTouch = e.pointerType === 'touch';
      const activePointerId = e.pointerId;
      const scroller = findVerticalScrollParent(surfaceRef.current);
      let pendingX = e.clientX;
      let pendingY = e.clientY;
      let lastRange: TabSelectionRange | null = current;
      let rafId: number | null = null;
      let finished = false;

      const AUTO_SCROLL_EDGE_PX = 64;
      const AUTO_SCROLL_STEP_PX = 12;

      const applyAtPoint = (clientX: number, clientY: number) => {
        const surface = surfaceRef.current;
        if (!surface) return;
        const hovered = resolveEditorStepAtClientPoint(surface, barsRef.current, clientX, clientY);
        if (!hovered) return;
        const nextRange = normalizeSelectionRange(anchor, hovered);
        if (!rangesEqual(lastRange, nextRange)) {
          lastRange = nextRange;
          callbacksRef.current.onLoopBoundsChange?.(nextRange);
        }
      };

      const flushFrame = () => {
        rafId = null;
        if (finished) return;

        let shouldContinueScroll = false;
        if (scroller) {
          const sRect = scroller.getBoundingClientRect();
          if (
            pendingY > sRect.bottom - AUTO_SCROLL_EDGE_PX &&
            scroller.scrollTop < scroller.scrollHeight - scroller.clientHeight
          ) {
            scroller.scrollTop += AUTO_SCROLL_STEP_PX;
            shouldContinueScroll = true;
          } else if (pendingY < sRect.top + AUTO_SCROLL_EDGE_PX && scroller.scrollTop > 0) {
            scroller.scrollTop = Math.max(0, scroller.scrollTop - AUTO_SCROLL_STEP_PX);
            shouldContinueScroll = true;
          }
        } else if (typeof window !== 'undefined') {
          const vh = window.innerHeight || 720;
          const stickyBottom =
            document
              .querySelector<HTMLElement>('[data-mobile-tab-toolbar="true"], [data-tab-player-controls="true"]')
              ?.getBoundingClientRect().bottom ?? 0;
          const topEdge = Math.max(AUTO_SCROLL_EDGE_PX, stickyBottom + 24);
          if (pendingY > vh - AUTO_SCROLL_EDGE_PX) {
            const prevY = window.scrollY;
            window.scrollBy(0, AUTO_SCROLL_STEP_PX);
            if (window.scrollY !== prevY) shouldContinueScroll = true;
          } else if (pendingY < topEdge && window.scrollY > 0) {
            window.scrollBy(0, -AUTO_SCROLL_STEP_PX);
            shouldContinueScroll = true;
          }
        }

        applyAtPoint(pendingX, pendingY);
        if (shouldContinueScroll && rafId === null) {
          rafId = window.requestAnimationFrame(flushFrame);
        }
      };

      const scheduleFrame = () => {
        if (rafId === null) {
          rafId = window.requestAnimationFrame(flushFrame);
        }
      };

      const onWindowMove = (ev: PointerEvent) => {
        if (ev.pointerId !== activePointerId) return;
        pendingX = ev.clientX;
        pendingY = ev.clientY;
        scheduleFrame();
      };

      // Attach non-passive touchmove to BOTH the original touchstart target (handleEl) and window:
      // under iOS Safari / WKWebView, once React unmounts handleEl across bars mid-drag, touchmove
      // continues firing directly on handleEl without bubbling to window.
      const onTouchMove = (ev: TouchEvent) => {
        if (ev.cancelable) ev.preventDefault();
        if (isTouch && ev.touches.length > 0) {
          const t = ev.touches[0]!;
          pendingX = t.clientX;
          pendingY = t.clientY;
          scheduleFrame();
        }
      };

      const cleanup = () => {
        if (finished) return;
        finished = true;
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        window.removeEventListener('pointermove', onWindowMove);
        window.removeEventListener('pointerup', onWindowEnd);
        window.removeEventListener('pointercancel', onWindowEnd);
        window.removeEventListener('touchmove', onTouchMove);
        handleEl.removeEventListener('touchmove', onTouchMove);
        handleEl.removeEventListener('touchend', onHandleTouchEnd);
        handleEl.removeEventListener('touchcancel', onHandleTouchCancel);
        loopHandleDragCleanupRef.current = null;
        setIsDragging(false);
      };

      const onWindowEnd = (ev: PointerEvent) => {
        if (ev.pointerId !== activePointerId) return;
        if (ev.type === 'pointerup') {
          applyAtPoint(ev.clientX, ev.clientY);
        }
        cleanup();
        lastPointerUpAtRef.current = performance.now();
      };

      const onHandleTouchEnd = (ev: TouchEvent) => {
        const t = ev.changedTouches[0];
        if (t) {
          applyAtPoint(t.clientX, t.clientY);
        }
        cleanup();
        lastPointerUpAtRef.current = performance.now();
      };

      const onHandleTouchCancel = () => {
        cleanup();
        lastPointerUpAtRef.current = performance.now();
      };

      loopHandleDragCleanupRef.current?.();
      loopHandleDragCleanupRef.current = cleanup;
      setIsDragging(true);

      window.addEventListener('pointermove', onWindowMove, { passive: true });
      window.addEventListener('pointerup', onWindowEnd);
      window.addEventListener('pointercancel', onWindowEnd);
      window.addEventListener('touchmove', onTouchMove, { passive: false });
      handleEl.addEventListener('touchmove', onTouchMove, { passive: false });
      handleEl.addEventListener('touchend', onHandleTouchEnd);
      handleEl.addEventListener('touchcancel', onHandleTouchCancel);
    },
    [],
  );

  const handleAdjustLoopHandle = useCallback((edge: 'start' | 'end', key: string) => {
    const current = loopBoundsRef.current;
    if (!current) return;
    const next = adjustTabLoopRangeByKey(barsRef.current, current, edge, key);
    if (!next) return;
    pendingLoopHandleFocusRef.current = edge;

    const targetBar = edge === 'start' ? next.startBar : next.endBar;
    const targetSysIdx = barToSystemIdxRef.current.get(targetBar) ?? -1;
    const layout = virtualLayoutRef.current;
    if (shouldVirtualizeRef.current && layout && targetSysIdx >= 0) {
      const cur = virtualRangeRef.current;
      if (targetSysIdx < cur.startIdx || targetSysIdx > cur.endIdx) {
        pendingScrollSysRef.current = { type: 'cursor', sysIdx: targetSysIdx };
        const scroller = findVerticalScrollParent(surfaceRef.current);
        const vpH =
          scroller?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight || 720 : 720);
        const targetTop = Math.max(0, (layout.offsets[targetSysIdx] ?? 0) - 8);
        const nextWin = computeVirtualSystemWindow({
          layout,
          scrollTop: targetTop,
          viewportHeight: vpH,
          overscanAbove: VIRTUAL_OVERSCAN_ABOVE,
          overscanBelow: VIRTUAL_OVERSCAN_BELOW,
          pinnedSystemIdx: targetSysIdx,
        });
        setVirtualRange((prev) =>
          prev.startIdx === nextWin.startIdx && prev.endIdx === nextWin.endIdx
            ? prev
            : { startIdx: nextWin.startIdx, endIdx: nextWin.endIdx },
        );
      }
    }

    callbacksRef.current.onLoopBoundsChange?.(next);
  }, []);

  const loopMetrics = useMemo(
    () => (loopBounds ? getLoopSliderMetrics(bars, loopBounds) : null),
    [bars, loopBounds],
  );
  const loopSliderMax = loopMetrics ? Math.max(0, loopMetrics.positions.length - 1) : 0;
  const loopStartValue = loopMetrics?.startIdx ?? 0;
  const loopEndValue = loopMetrics?.endIdx ?? 0;
  const loopStartText = loopBounds
    ? t('tabs.barStepLabel', {
        bar: resolveTabBarNumber(bars, loopBounds.startBar),
        step: loopBounds.startStep + 1,
      })
    : '';
  const loopEndText = loopBounds
    ? t('tabs.barStepLabel', {
        bar: resolveTabBarNumber(bars, loopBounds.endBar),
        step: loopBounds.endStep + 1,
      })
    : '';

  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const systems = useMemo(
    () =>
      studyLayout && scoreView === 'tab'
        ? packStudyBars(bars, containerWidthPx, safeZoom)
        : packBarsIntoFixedSystems(
            bars,
            containerWidthPx,
            safeZoom,
            undefined,
            {
              scoreView, capo, instrument, pickupMinWidthPx: 158,
            },
            { fitToContainer: true },
          ),
    [bars, containerWidthPx, safeZoom, studyLayout, scoreView, capo, instrument],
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

  const cursorSystemIdx = useMemo(
    () => barToSystemIdx.get(cursor.barIndex) ?? 0,
    [barToSystemIdx, cursor.barIndex],
  );

  const [isCoarsePointer, setIsCoarsePointer] = useState<boolean>(detectCoarsePointer);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(pointer: coarse)');
    const onChange = (ev: MediaQueryListEvent) => setIsCoarsePointer(ev.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const shouldVirtualize = systems.length > CANVAS_VIRTUALIZE_MIN_SYSTEMS;
  const layoutCacheKey = useMemo(
    () => scoreView + ':' + buildVirtualLayoutCacheKey(systems, studyLayout, isCoarsePointer, stringLabels.length, safeZoom),
    [scoreView, systems, studyLayout, isCoarsePointer, stringLabels.length, safeZoom],
  );
  const measuredStateRef = useRef<{
    cacheKey: string;
    heights: Map<number, number>;
    staffHeights: Map<number, number>;
    measuredGapPx?: number;
  }>({ cacheKey: '', heights: new Map(), staffHeights: new Map() });
  const [measuredVersion, setMeasuredVersion] = useState(0);

  const virtualLayout = useMemo(() => {
    if (!shouldVirtualize) return null;
    const isFreshForLayout = measuredStateRef.current.cacheKey === layoutCacheKey;
    const baseMetrics = getEditorVirtualRowMetrics(studyLayout, isCoarsePointer, safeZoom);
    const metrics: VirtualSystemRowMetrics =
      isFreshForLayout && measuredStateRef.current.measuredGapPx !== undefined
        ? { ...baseMetrics, gapPx: measuredStateRef.current.measuredGapPx }
        : baseMetrics;
    return buildVirtualSystemLayout(
      systems,
      stringLabels.length,
      safeZoom,
      isFreshForLayout ? measuredStateRef.current.heights : undefined,
      metrics,
    );
    // `measuredVersion` triggers recomputation when mounted DOM row heights are recorded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldVirtualize, systems, layoutCacheKey, stringLabels.length, studyLayout, isCoarsePointer, safeZoom, measuredVersion]);

  const [virtualRange, setVirtualRange] = useState<{ startIdx: number; endIdx: number }>({
    startIdx: 0,
    endIdx: 12,
  });

  const renderStart = shouldVirtualize
    ? Math.max(0, Math.min(virtualRange.startIdx, Math.max(0, systems.length - 1)))
    : 0;
  const renderEnd = shouldVirtualize
    ? Math.max(renderStart, Math.min(virtualRange.endIdx, systems.length - 1))
    : systems.length - 1;

  useEffect(() => {
    const edge = pendingLoopHandleFocusRef.current;
    if (!edge) return;
    const handle = surfaceRef.current?.querySelector<HTMLButtonElement>(
      `[data-loop-handle="${edge}"]`,
    );
    if (!handle) return;
    pendingLoopHandleFocusRef.current = null;
    handle.focus({ preventScroll: true });
  }, [loopBounds, renderStart, renderEnd]);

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
  const virtualLayoutRef = useRef<VirtualSystemLayout | null>(virtualLayout);
  const shouldVirtualizeRef = useRef(shouldVirtualize);
  const barToSystemIdxRef = useRef(barToSystemIdx);
  const systemCountRef = useRef(systems.length);
  const isPlayingRef = useRef(isPlaying);
  const lastPlayPosRef = useRef<{ bar: number; step: number } | null>(playCursor);
  const prevCursorLocRef = useRef(`${cursor.barIndex}:${cursor.stepInBar}`);
  const pendingScrollSysRef = useRef<{ type: 'cursor' | 'play'; sysIdx: number } | null>(null);
  const prevVirtualRenderRef = useRef<{
    cacheKey: string;
    renderStart: number;
    topSpacerPx: number;
    gapPx: number;
    offsets: readonly number[];
  } | null>(null);
  const measureElByBarRef = useRef<Map<number, HTMLElement>>(new Map());
  const activePlayElsRef = useRef<{ staff: HTMLElement | null; lanes: HTMLElement[]; cells: HTMLElement[] }>({
    staff: null,
    lanes: [],
    cells: [],
  });
  const activePlayPosRef = useRef<{ bar: number; step: number } | null>(null);

  useLayoutEffect(() => {
    virtualRangeRef.current = { startIdx: renderStart, endIdx: renderEnd };
    virtualLayoutRef.current = virtualLayout;
    shouldVirtualizeRef.current = shouldVirtualize;
    barToSystemIdxRef.current = barToSystemIdx;
    systemCountRef.current = systems.length;
  }, [renderStart, renderEnd, virtualLayout, shouldVirtualize, barToSystemIdx, systems.length]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    if (!isPlaying) {
      lastScrolledSysRef.current = -1;
    }
  }, [isPlaying]);
  useEffect(() => {
    if (!subscribePlayCursor) {
      lastPlayPosRef.current = playCursor;
    }
  }, [playCursor, subscribePlayCursor]);

  const activePlaySystemIdx = useMemo(() => {
    if (subscribePlayCursor || !isPlaying || !playCursor) return -1;
    return barToSystemIdx.get(playCursor.bar) ?? -1;
  }, [subscribePlayCursor, isPlaying, playCursor, barToSystemIdx]);
  const lastScrolledSysRef = useRef(-1);
  const systemRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  const clearPlayHighlight = useCallback(() => {
    const colPlayingClass = styles.colPlaying ?? '';
    const cellPlayingClass = styles.cellPlaying ?? '';
    const { staff, lanes, cells } = activePlayElsRef.current;
    const hadTracked = staff !== null || lanes.length > 0 || cells.length > 0;
    let hadDetached = false;
    if (staff) {
      if (!staff.isConnected) hadDetached = true;
      staff.removeAttribute('data-bar-playhead');
      staff.removeAttribute('data-playhead');
      activePlayElsRef.current.staff = null;
    }
    for (const el of lanes) {
      if (!el.isConnected) hadDetached = true;
      if (colPlayingClass) el.classList.remove(colPlayingClass);
      el.removeAttribute('data-playhead');
    }
    for (const el of cells) {
      if (!el.isConnected) hadDetached = true;
      if (cellPlayingClass) el.classList.remove(cellPlayingClass);
      el.removeAttribute('data-playhead');
    }
    if (hadDetached || (!hadTracked && activePlayPosRef.current !== null)) {
      const residual = surfaceRef.current?.querySelectorAll<HTMLElement>('[data-playhead="true"]');
      if (residual) {
        for (let i = 0; i < residual.length; i += 1) {
          const el = residual[i]!;
          if (colPlayingClass) el.classList.remove(colPlayingClass);
          if (cellPlayingClass) el.classList.remove(cellPlayingClass);
          el.removeAttribute('data-bar-playhead');
          el.removeAttribute('data-playhead');
        }
      }
    }
    activePlayElsRef.current.lanes = [];
    activePlayElsRef.current.cells = [];
    activePlayPosRef.current = null;
  }, []);

  const applyPlayHighlight = useCallback(
    (pos: { bar: number; step: number } | null, forceResync = false) => {
      const colPlayingClass = styles.colPlaying ?? '';
      const cellPlayingClass = styles.cellPlaying ?? '';
      const { staff, lanes, cells } = activePlayElsRef.current;
      const prevPos = activePlayPosRef.current;
      if (
        !forceResync &&
        followBars &&
        pos &&
        staff?.isConnected &&
        staff.hasAttribute('data-bar-playhead') &&
        staff.hasAttribute('data-playhead') &&
        measureElByBarRef.current.get(pos.bar) === staff
      ) {
        return;
      }
      if (
        !forceResync &&
        pos &&
        prevPos &&
        pos.bar === prevPos.bar &&
        pos.step === prevPos.step &&
        (lanes.length > 0 || cells.length > 0) &&
        lanes.every(
          (el) => el.isConnected && (!colPlayingClass || el.classList.contains(colPlayingClass)),
        ) &&
        cells.every(
          (el) => el.isConnected && (!cellPlayingClass || el.classList.contains(cellPlayingClass)),
        )
      ) {
        return;
      }
      clearPlayHighlight();
      if (!pos) return;
      activePlayPosRef.current = { bar: pos.bar, step: pos.step };
      const measureEl = measureElByBarRef.current.get(pos.bar);
      if (!measureEl) return;
      if (followBars) {
        measureEl.setAttribute('data-playhead', 'true');
        measureEl.setAttribute('data-bar-playhead', 'true');
        activePlayElsRef.current.staff = measureEl;
        return;
      }
      if (colPlayingClass) {
        const lane = measureEl.querySelector<HTMLElement>(`[data-play-lane="${pos.step}"]`);
        if (lane) {
          lane.classList.add(colPlayingClass);
          lane.setAttribute('data-playhead', 'true');
          activePlayElsRef.current.lanes.push(lane);
        }
      }
      if (cellPlayingClass) {
        const nextCells = measureEl.querySelectorAll<HTMLElement>(`[data-play-note-step="${pos.step}"]`);
        for (let i = 0; i < nextCells.length; i += 1) {
          const cell = nextCells[i]!;
          cell.classList.add(cellPlayingClass);
          cell.setAttribute('data-playhead', 'true');
          activePlayElsRef.current.cells.push(cell);
        }
      }
    },
    [clearPlayHighlight, followBars],
  );

  // Measure actual rendered system heights before paint and compensate scroll position
  // only for genuine DOM shifts above the viewport (top-spacer refinements or upward mounts),
  // never interrupting downward momentum scrolling or in-place note edits.
  useLayoutEffect(() => {
    if (!shouldVirtualize || !virtualLayout) {
      prevVirtualRenderRef.current = null;
      return;
    }
    const surface = surfaceRef.current;
    if (!surface) return;

    if (measuredStateRef.current.cacheKey !== layoutCacheKey) {
      const staffHeights = new Map<number, number>();
      for (let i = 0; i < systems.length; i += 1) {
        staffHeights.set(
          i,
          (systems[i]!.staff?.heightPx ?? 0) + (systems[i]!.hasTabArticulations ? 1 : 0),
        );
      }
      measuredStateRef.current = { cacheKey: layoutCacheKey, heights: new Map(), staffHeights };
      prevVirtualRenderRef.current = null;
    } else {
      // Evict only individual rows whose notation height changed (e.g. adding a ledger-line note),
      // keeping measured heights for all untouched off-screen rows intact so scroll never jumps.
      const { heights: cachedHeights, staffHeights } = measuredStateRef.current;
      for (let i = 0; i < systems.length; i += 1) {
        const nextStaffH =
          (systems[i]!.staff?.heightPx ?? 0) + (systems[i]!.hasTabArticulations ? 1 : 0);
        const prevStaffH = staffHeights.get(i);
        if (prevStaffH !== undefined && prevStaffH !== nextStaffH) {
          cachedHeights.delete(i);
        }
        staffHeights.set(i, nextStaffH);
      }
    }
    const { heights } = measuredStateRef.current;
    let changed = false;

    const computedGap =
      typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? parseFloat(window.getComputedStyle(surface).rowGap)
        : NaN;
    const actualGapPx =
      Number.isFinite(computedGap) && computedGap >= 0 ? computedGap : virtualLayout.gapPx;
    if (Number.isFinite(computedGap) && computedGap >= 0) {
      measuredStateRef.current.measuredGapPx = computedGap;
      if (Math.abs(virtualLayout.gapPx - computedGap) >= 0.25) {
        changed = true;
      }
    }

    for (let sysIdx = renderStart; sysIdx <= renderEnd; sysIdx += 1) {
      const node = systemRefs.current.get(sysIdx);
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      if (rect.height > 24) {
        const prevRecorded = heights.get(sysIdx);
        const currentLayoutH = virtualLayout.heights[sysIdx];
        if (
          prevRecorded === undefined
            ? currentLayoutH === undefined || Math.abs(rect.height - currentLayoutH) >= 0.5
            : Math.abs(rect.height - prevRecorded) >= 0.5
        ) {
          heights.set(sysIdx, rect.height);
          changed = true;
        }
      }
    }

    const prevRender = prevVirtualRenderRef.current;
    if (
      prevRender &&
      prevRender.cacheKey === layoutCacheKey &&
      !pendingScrollSysRef.current
    ) {
      const deltaPx = computeMountedScrollCompensationPx({
        prevRenderStart: prevRender.renderStart,
        prevTopSpacerPx: prevRender.topSpacerPx,
        prevGapPx: prevRender.gapPx,
        prevLayoutOffsets: prevRender.offsets,
        nextRenderStart: renderStart,
        nextRenderEnd: renderEnd,
        nextTopSpacerPx: virtualTopSpacerPx,
        nextGapPx: actualGapPx,
        measuredHeights: heights,
        fallbackHeights: virtualLayout.heights,
      });
      if (Math.abs(deltaPx) >= 0.5) {
        const scroller = findVerticalScrollParent(surface);
        if (scroller) {
          scroller.scrollTop = Math.max(0, scroller.scrollTop + deltaPx);
        } else if (typeof window !== 'undefined') {
          window.scrollTo({ top: Math.max(0, window.scrollY + deltaPx), behavior: 'instant' });
        }
      }
    }

    prevVirtualRenderRef.current = {
      cacheKey: layoutCacheKey,
      renderStart,
      topSpacerPx: virtualTopSpacerPx,
      gapPx: actualGapPx,
      offsets: virtualLayout.offsets,
    };

    if (changed) {
      setMeasuredVersion((v) => v + 1);
    }
  }, [shouldVirtualize, virtualLayout, layoutCacheKey, renderStart, renderEnd, virtualTopSpacerPx, bars, systems]);

  // Keep imperative playhead bar-element cache synced with mounted virtual rows without
  // re-subscribing to `subscribePlayCursor` on scroll.
  useLayoutEffect(() => {
    if (!subscribePlayCursor) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    const nextMap = new Map<number, HTMLElement>();
    const staffNodes = surface.querySelectorAll<HTMLElement>('[data-bar-staff]');
    for (let i = 0; i < staffNodes.length; i += 1) {
      const el = staffNodes[i]!;
      const idx = Number(el.dataset.barIdx);
      if (Number.isFinite(idx)) nextMap.set(idx, el);
    }
    measureElByBarRef.current = nextMap;
    applyPlayHighlight(lastPlayPosRef.current, true);
  }, [subscribePlayCursor, systems, renderStart, renderEnd, bars, selection, loopBounds, applyPlayHighlight]);

  // Re-sync imperative playhead after React updates cell/measure classNames (e.g. matchMap or edit cursor moves).
  useLayoutEffect(() => {
    if (!subscribePlayCursor) return;
    applyPlayHighlight(lastPlayPosRef.current, true);
  }, [
    subscribePlayCursor,
    matchMap,
    cursor.barIndex,
    cursor.stepInBar,
    cursor.stringIndex,
    baseBpm,
    editingLabelBarIndex,
    editingTempoBarIndex,
    barValidations,
    applyPlayHighlight,
  ]);

  // Window systems for large scores (> 12 systems) while keeping scroll geometry accurate
  useEffect(() => {
    if (!shouldVirtualize) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    const scroller = findVerticalScrollParent(surface);

    const commitWindow = (force: boolean) => {
      const layout = virtualLayoutRef.current;
      if (!layout) return;
      if (!force && pendingScrollSysRef.current) return;
      const { scrollTop, viewportHeight } = getViewportScrollMetrics(surface, scroller);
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
          layout,
          scrollTop,
          viewportHeight,
          minMarginSystems: VIRTUAL_MIN_MARGIN_SYSTEMS,
        })
      ) {
        return;
      }
      const playBar = lastPlayPosRef.current?.bar;
      const playSysIdx =
        playBar !== undefined ? (barToSystemIdxRef.current.get(playBar) ?? -1) : -1;
      const baseNext = computeVirtualSystemWindow({
        layout,
        scrollTop,
        viewportHeight,
        overscanAbove: VIRTUAL_OVERSCAN_ABOVE,
        overscanBelow: VIRTUAL_OVERSCAN_BELOW,
      });
      // Pin the active/paused playhead system only when it is near the viewport so brief
      // sticky-header or focus scrolls don't unmount the bar just paused on, while scrolling
      // far away stays strictly bounded.
      const MAX_PIN_PLAY_DISTANCE_SYSTEMS = 3;
      const nearPlayPin =
        playSysIdx >= 0 &&
        (isPlayingRef.current || playSysIdx > 0) &&
        playSysIdx >= baseNext.startIdx - MAX_PIN_PLAY_DISTANCE_SYSTEMS &&
        playSysIdx <= baseNext.endIdx + MAX_PIN_PLAY_DISTANCE_SYSTEMS;
      const next = nearPlayPin
        ? {
            startIdx: Math.min(baseNext.startIdx, playSysIdx),
            endIdx: Math.max(baseNext.endIdx, playSysIdx),
          }
        : baseNext;
      setVirtualRange((prev) =>
        prev.startIdx === next.startIdx && prev.endIdx === next.endIdx
          ? prev
          : { startIdx: next.startIdx, endIdx: next.endIdx },
      );
    };

    commitWindow(true);

    let scrollRaf: number | null = null;
    const onScrollOrResize = () => {
      if (scrollRaf !== null) return;
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = null;
        commitWindow(false);
      });
    };

    const scrollTarget: EventTarget = scroller ?? window;
    scrollTarget.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    return () => {
      scrollTarget.removeEventListener('scroll', onScrollOrResize);
      window.removeEventListener('resize', onScrollOrResize);
      if (scrollRaf !== null) window.cancelAnimationFrame(scrollRaf);
    };
  }, [shouldVirtualize, layoutCacheKey]);

  // Pin & scroll active edit cursor ONLY when cursor moves (never on resize/layout recompute while scrolled elsewhere)
  useEffect(() => {
    const nextLoc = `${cursor.barIndex}:${cursor.stepInBar}`;
    const barOrStepMoved = prevCursorLocRef.current !== nextLoc;
    prevCursorLocRef.current = nextLoc;
    if (!barOrStepMoved) return;

    const layout = virtualLayoutRef.current;
    if (shouldVirtualize && layout) {
      const cur = virtualRangeRef.current;
      if (cursorSystemIdx < cur.startIdx || cursorSystemIdx > cur.endIdx) {
        pendingScrollSysRef.current = { type: 'cursor', sysIdx: cursorSystemIdx };
        const scroller = findVerticalScrollParent(surfaceRef.current);
        const vpH = scroller?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight || 720 : 720);
        const targetTop = Math.max(0, (layout.offsets[cursorSystemIdx] ?? 0) - 8);
        const nextWin = computeVirtualSystemWindow({
          layout,
          scrollTop: targetTop,
          viewportHeight: vpH,
          overscanAbove: VIRTUAL_OVERSCAN_ABOVE,
          overscanBelow: VIRTUAL_OVERSCAN_BELOW,
          pinnedSystemIdx: cursorSystemIdx,
        });
        setVirtualRange((prev) =>
          prev.startIdx === nextWin.startIdx && prev.endIdx === nextWin.endIdx
            ? prev
            : { startIdx: nextWin.startIdx, endIdx: nextWin.endIdx },
        );
        return;
      }
    }

    const node = systemRefs.current.get(cursorSystemIdx);
    if (node) {
      scrollSystemNodeIntoViewIfNeeded(node, surfaceRef.current);
    }
  }, [cursor.barIndex, cursor.stepInBar, cursorSystemIdx, shouldVirtualize]);

  // Complete deferred scroll before paint once a pinned virtualized cursor/playhead system mounts
  useLayoutEffect(() => {
    const pending = pendingScrollSysRef.current;
    if (!pending) return;
    if (pending.sysIdx < renderStart || pending.sysIdx > renderEnd) return;
    const node = systemRefs.current.get(pending.sysIdx);
    if (!node) return;
    pendingScrollSysRef.current = null;
    if (pending.type === 'play') {
      lastScrolledSysRef.current = pending.sysIdx;
    }
    // 'auto' inherits smooth scrolling from html. Intermediate scroll events can
    // move the virtual window away from the newly mounted jump target.
    scrollSystemNodeIntoViewIfNeeded(node, surfaceRef.current, 'instant', {
      nextNode: systemRefs.current.get(pending.sysIdx + 1) ?? null,
      hasNextSystem: pending.sysIdx < systemCountRef.current - 1,
      requireLookahead: pending.type === 'play',
    });
  }, [renderStart, renderEnd, cursorSystemIdx]);

  // Imperative zero-React-render playback cursor highlighting (stable across scroll window shifts)
  useEffect(() => {
    if (!subscribePlayCursor) return;
    const surface = surfaceRef.current;
    if (!surface) return;

    const unsub = subscribePlayCursor((pos) => {
      lastPlayPosRef.current = pos;
      if (!pos) {
        clearPlayHighlight();
        lastScrolledSysRef.current = -1;
        return;
      }

      const activePlaying = isPlaying || isPlayingRef.current;
      const nextSysIdx = barToSystemIdxRef.current.get(pos.bar) ?? -1;
      const curRange = virtualRangeRef.current;
      const layout = virtualLayoutRef.current;
      if (
        shouldVirtualizeRef.current &&
        layout &&
        activePlaying &&
        nextSysIdx >= 0 &&
        nextSysIdx !== lastScrolledSysRef.current &&
        (nextSysIdx < curRange.startIdx || nextSysIdx > curRange.endIdx)
      ) {
        clearPlayHighlight();
        pendingScrollSysRef.current = { type: 'play', sysIdx: nextSysIdx };
        const scroller = findVerticalScrollParent(surface);
        const vpH = scroller?.clientHeight || window.innerHeight || 720;
        const targetTop = Math.max(0, (layout.offsets[nextSysIdx] ?? 0) - 8);
        const nextWin = computeVirtualSystemWindow({
          layout,
          scrollTop: targetTop,
          viewportHeight: vpH,
          overscanAbove: VIRTUAL_OVERSCAN_ABOVE,
          overscanBelow: VIRTUAL_OVERSCAN_BELOW,
          pinnedSystemIdx: nextSysIdx,
        });
        setVirtualRange((prev) =>
          prev.startIdx === nextWin.startIdx && prev.endIdx === nextWin.endIdx
            ? prev
            : { startIdx: nextWin.startIdx, endIdx: nextWin.endIdx },
        );
        return;
      }

      let nodeToScroll: HTMLDivElement | null = null;
      let scrollTargetSysIdx = -1;
      if (activePlaying && nextSysIdx >= 0 && nextSysIdx !== lastScrolledSysRef.current) {
        lastScrolledSysRef.current = nextSysIdx;
        const node = systemRefs.current.get(nextSysIdx);
        if (node) {
          nodeToScroll = node;
          scrollTargetSysIdx = nextSysIdx;
        }
      }

      applyPlayHighlight(pos);

      if (nodeToScroll) {
        scrollSystemNodeIntoViewIfNeeded(nodeToScroll, surface, 'instant', {
          nextNode: systemRefs.current.get(scrollTargetSysIdx + 1) ?? null,
          hasNextSystem: scrollTargetSysIdx < systemCountRef.current - 1,
          requireLookahead: true,
        });
      }
    });

    return () => {
      unsub();
      clearPlayHighlight();
    };
  }, [subscribePlayCursor, isPlaying, applyPlayHighlight, clearPlayHighlight]);

  useEffect(() => {
    if (subscribePlayCursor) return;
    if (activePlaySystemIdx < 0) {
      lastScrolledSysRef.current = -1;
      return;
    }
    if (activePlaySystemIdx === lastScrolledSysRef.current) return;
    lastScrolledSysRef.current = activePlaySystemIdx;
    const node = systemRefs.current.get(activePlaySystemIdx);
    if (!node) return;
    scrollSystemNodeIntoViewIfNeeded(node, surfaceRef.current, 'instant', {
      nextNode: systemRefs.current.get(activePlaySystemIdx + 1) ?? null,
      hasNextSystem: activePlaySystemIdx < systemCountRef.current - 1,
      requireLookahead: true,
    });
  }, [subscribePlayCursor, activePlaySystemIdx]);

  const wholeLoop = isWholeTabLoopRange(bars, loopBounds);
  const highlight = selection ?? (wholeLoop ? null : loopBounds);
  const activeCellId = !selection
    ? `${id}-cell-${cursor.barIndex}-${cursor.stepInBar}-${cursor.stringIndex}`
    : undefined;

  return (
    <div
      ref={surfaceRef}
      id={id}
      className={`${styles.canvasSurface} ${isDragging ? styles.canvasDragging : ''}`}
      data-study-layout={studyLayout || undefined}
      style={{
        '--string-count': tuning.stringCount,
        '--tab-zoom': safeZoom,
        ...(studyLayout && {
          '--ed-row-base': `${STUDY_ROW_PX}px`,
          '--ed-row': `${STUDY_ROW_PX * safeZoom}px`,
          '--ed-clef': `${Math.round(COMPACT_CLEF_WIDTH_PX * safeZoom)}px`,
        }),
      } as CSSProperties}
      tabIndex={0}
      role="application"
      aria-activedescendant={activeCellId}
      aria-label={t('tabs.canvasAria', { strings: tuning.stringCount })}
      onKeyDown={onKeyDown}
    >
      {virtualTopSpacerPx > 0 && (
        <div
          style={{ blockSize: `${virtualTopSpacerPx}px`, flexShrink: 0 }}
          aria-hidden="true"
        />
      )}

      {systems.slice(renderStart, renderEnd + 1).map((sys, localIdx) => {
        const sysIdx = renderStart + localIdx;
        const sysBars = sys.bars;
        const hasEndingRow = needsEndingRow(sysBars);
        const firstBar = sysBars[0];
        const firstBeats = sys.staff?.beats ?? firstBar?.beats ?? 4;
        const firstBeatType = sys.staff?.beatType ?? firstBar?.beatType ?? 4;
        const showTab = sys.staff?.scoreView !== 'staff';
        const effectiveZoom = sys.systemZoom ?? safeZoom;
        const sysStyle: CSSProperties | undefined =
          studyLayout || sys.systemZoom !== undefined
            ? ({
                ...(sys.systemZoom !== undefined ? { '--tab-zoom': effectiveZoom } : undefined),
                ...(studyLayout
                  ? {
                      inlineSize: sys.barWidths.reduce(
                        (sum, w) => sum + w,
                        sys.staff?.clefWidthPx ?? Math.round(COMPACT_CLEF_WIDTH_PX * effectiveZoom),
                      ),
                    }
                  : undefined),
              } as CSSProperties)
            : undefined;

        return (
          <div
            key={firstBar?.index ?? sysIdx}
            ref={(el) => {
              if (el) systemRefs.current.set(sysIdx, el);
              else systemRefs.current.delete(sysIdx);
            }}
            data-system-index={sysIdx}
            className={`${styles.tabSystem} ${sys.systemZoom !== undefined ? styles.tabSystemScaled : ''}`}
            // WebKit caches the pre-wrap max-content width of offscreen rows.
            style={sysStyle}
          >
            <div
              className={`${styles.systemClef} ${sysIdx === 0 ? styles.systemClefFirst : ''}`}
              style={sys.staff && { inlineSize: sys.staff.clefWidthPx }}
              aria-hidden="true"
            >
              <div className={styles.clefTopSpacer} />
              {hasEndingRow && <TabEndingRow zoom={effectiveZoom} />}
              {sys.hasArticulations && <div className={styles.clefArtBand} />}
              {sys.staff && <TabStaffClef staff={sys.staff} />}
              {sys.staff?.scoreView === 'both' && sys.hasTabArticulations && (
                <div className={styles.clefArtBand} />
              )}
              {showTab && <div className={styles.clefStaff}>
                <div className={styles.clefLinesBackdrop}>
                  {stringLabels.map((l, sIdx) => (
                    <div key={`${sIdx}-${l}`} className={styles.clefLine} />
                  ))}
                </div>
                {sysIdx === 0 ? (
                  <div className={styles.clefSignatureInner}>
                    <div className={`${styles.tabWordClef} mono-tabular`}>
                      <span>T</span>
                      <span>A</span>
                      <span>B</span>
                    </div>
                    <div className={styles.timeSigStack}>
                      <span>{firstBeats}</span>
                      <span>{firstBeatType}</span>
                    </div>
                  </div>
                ) : (
                  <div className={styles.clefTuningStack}>
                    {stringLabels.map((l, sIdx) => (
                      <span key={`${sIdx}-${l}`} className={`${styles.clefStringLabel} mono-tabular`}>
                        {l}
                      </span>
                    ))}
                  </div>
                )}
              </div>}
              <div className={styles.clefFooterSpacer} />
            </div>

            <div
              className={styles.systemMeasures}
              style={{ gridTemplateColumns: sys.gridTemplateColumns }}
            >
              {sysBars.map((bar, barPosInSys) => {
                const globalPos = sys.startOffset + barPosInSys;
                const validation = barValidations[globalPos];
                const timeSigChanged = !sys.staff && globalPos > 0 &&
                  Boolean(tabTimeSignatureLabel(bar, bars[globalPos - 1]));
                const isCursorBar = cursor.barIndex === bar.index;
                const cursorStep = !selection && isCursorBar ? cursor.stepInBar : -1;
                const cursorString = !selection && isCursorBar ? cursor.stringIndex : -1;
                const playStep = !subscribePlayCursor && playCursor?.bar === bar.index ? playCursor.step : -1;

                let selectionStartStep = -1;
                let selectionEndStep = -1;
                if (highlight && bar.index >= highlight.startBar && bar.index <= highlight.endBar) {
                  selectionStartStep = bar.index === highlight.startBar ? highlight.startStep : 0;
                  selectionEndStep =
                    bar.index === highlight.endBar ? highlight.endStep : Math.max(0, bar.stepsPerBar - 1);
                }
                const hasLoopStartHandle = bar.index === loopBounds?.startBar;
                const hasLoopEndHandle = bar.index === loopBounds?.endBar;
                const hasAnyLoopHandle = hasLoopStartHandle || hasLoopEndHandle;

                return (
                  <TabBuilderMeasure
                    key={bar.index}
                    canvasId={id}
                    bar={bar}
                    prevBar={globalPos > 0 ? bars[globalPos - 1]! : null}
                    nextVolta={bars[globalPos + 1]?.volta}
                    hasEndingRow={hasEndingRow}
                    staff={sys.staff}
                    {...tabTieNeighbors(sys, barPosInSys)}
                    nextBarFirstCol={bars[globalPos + 1]?.columns[0]}
                    baseBpm={baseBpm}
                    stringLabels={stringLabels}
                    stringCount={tuning.stringCount}
                    barWidthPx={sys.barWidths[barPosInSys] ?? 160}
                    leadPadPx={sys.barLeadPads?.[barPosInSys] ?? 0}
                    zoom={effectiveZoom}
                    studyRowHeight={studyLayout ? STUDY_ROW_PX : undefined}
                    hasArticulations={sys.hasArticulations}
                    hasTabArticulations={Boolean(sys.hasTabArticulations)}
                    isLastBar={bar.index === bars.length - 1}
                    isSelectedBar={isCursorBar}
                    timeSigChanged={timeSigChanged}
                    staffTimeSignature={barPosInSys === 0 ? sys.staff?.timeSignature : undefined}
                    cursorStep={cursorStep}
                    cursorString={cursorString}
                    playStep={followBars ? -1 : playStep}
                    isPlayingBar={followBars && playStep >= 0}
                    selectionStartStep={selectionStartStep}
                    selectionEndStep={selectionEndStep}
                    loopOnly={!selection && selectionStartStep >= 0}
                    loopStartStep={hasLoopStartHandle ? loopBounds.startStep : undefined}
                    loopEndStep={hasLoopEndHandle ? loopBounds.endStep : undefined}
                    loopSliderMax={hasAnyLoopHandle ? loopSliderMax : 0}
                    loopStartValue={hasAnyLoopHandle ? loopStartValue : 0}
                    loopEndValue={hasAnyLoopHandle ? loopEndValue : 0}
                    loopStartText={hasAnyLoopHandle ? loopStartText : ''}
                    loopEndText={hasAnyLoopHandle ? loopEndText : ''}
                    isInvalidBar={validation ? !validation.isValid : false}
                    validationBadge={validation && !validation.isValid ? (validation.badgeLabel ?? undefined) : undefined}
                    validationMessage={validation && !validation.isValid ? (validation.message ?? undefined) : undefined}
                    isEditingLabel={editingLabelBarIndex === bar.index}
                    isEditingTempo={editingTempoBarIndex === bar.index}
                    matchMap={matchMap}
                    onCellPointerDown={handleCellPointerDown}
                    onCellClick={handleCellClick}
                    onLoopHandlePointerDown={handleLoopHandlePointerDown}
                    onAdjustLoopHandle={handleAdjustLoopHandle}
                    onSeekPlayCursor={stableSeekPlayCursor}
                    onEditBarLabel={stableEditBarLabel}
                    onCommitBarLabel={stableCommitBarLabel}
                    onCancelBarLabel={stableCancelBarLabel}
                    onEditBarTempo={stableEditBarTempo}
                    onCommitBarTempo={stableCommitBarTempo}
                    onCancelBarTempo={stableCancelBarTempo}
                    onBarContextMenu={stableBarContextMenu}
                    onInspectBarValidation={stableInspectBarValidation}
                  />
                );
              })}
            </div>
          </div>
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
