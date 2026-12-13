import {
  memo,
  startTransition,
  useCallback,
  useEffect,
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
import type { NoteMatchStatus } from '../../domain/tabMatcher';
import type { BarValidationResult } from '../../domain/tabValidation';
import { getPreferredScrollBehavior } from '../../utils/scrollBehavior';
import {
  COMPACT_CLEF_WIDTH_PX,
  computeBarColumnGeometry,
  DEFAULT_SHEET_WIDTH_PX,
  packBarsIntoFixedSystems,
  resolveColumnIndexFromRatio,
} from '../../domain/tabSheetLayout';
import {
  buildVirtualSystemLayout,
  computeVirtualSystemWindow,
  shouldKeepVirtualWindow,
} from '../../domain/tabSheetVirtualization';
import {
  normalizeSelectionRange,
  type TabCursor,
  type TabSelectionRange,
  type TabStepPos,
} from '../../domain/tabBuilder';
import { TabBuilderMeasure } from './TabBuilderMeasure';
import styles from './TabBuilder.module.css';

const DRAG_THRESHOLD_PX = 6;
const CANVAS_HORIZONTAL_PADDING_PX = 24;
const STUDY_ROW_PX = 28;
const CANVAS_VIRTUALIZE_MIN_SYSTEMS = 12;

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
): void {
  const scroller = findVerticalScrollParent(surface);
  const rect = node.getBoundingClientRect();
  if (scroller) {
    const sRect = scroller.getBoundingClientRect();
    if (rect.top < sRect.top + 32 || rect.bottom > sRect.bottom - 24) {
      node.scrollIntoView({ behavior, block: 'nearest' });
    }
    return;
  }
  const vh = window.innerHeight || 720;
  const stickyParent = surface?.parentElement;
  const stickyToolbar =
    stickyParent && typeof stickyParent.querySelector === 'function'
      ? stickyParent.querySelector<HTMLElement>('[data-mobile-tab-toolbar="true"]')
      : null;
  const stickyBottom = stickyToolbar ? stickyToolbar.getBoundingClientRect().bottom : 0;
  const topClearance = Math.max(110, Math.ceil(stickyBottom) + 12);
  const mobileNav =
    typeof document !== 'undefined' && typeof document.querySelector === 'function'
      ? document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]')
      : null;
  const navRect = mobileNav?.getBoundingClientRect();
  const bottomEdge = navRect && navRect.height > 0 && navRect.top > vh * 0.5 ? navRect.top : vh;
  if (rect.top < topClearance || rect.bottom > bottomEdge - 16) {
    node.scrollIntoView({ behavior, block: 'nearest' });
  }
}

/** Exercise phrases fill each system. Preserve a minimum note spacing for dense bars on phones. */
function packStudyBars(bars: readonly TabBar[], width: number) {
  const systems = packBarsIntoFixedSystems(bars, width, 2, COMPACT_CLEF_WIDTH_PX);
  return systems.map(system => {
    const natural = system.barWidths.reduce((sum, w) => sum + w, 0);
    const target = Math.max(width - COMPACT_CLEF_WIDTH_PX, Math.ceil(natural * 0.6));
    const barWidths = system.barWidths.map(w => Math.floor(w * target / natural));
    return {
      ...system,
      barWidths,
      gridTemplateColumns: barWidths.map(w => w + 'px').join(' '),
      hasArticulations: system.hasArticulations || system.bars.some(bar => bar.columns.some(col => col.pickStroke)),
    };
  });
}

interface CachedBarBox {
  barIndex: number;
  stepsPerBar: number;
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
  const stepInBar =
    best.normalizedEdges.length > 0
      ? resolveColumnIndexFromRatio(best.normalizedEdges, ratio)
      : Math.floor(ratio * best.stepsPerBar);
  return {
    barIndex: best.barIndex,
    stepInBar,
  };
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
  bars: readonly TabBar[];
  baseBpm: number;
  tuning?: GuitarTuningConfig;
  cursor: TabCursor;
  selection: TabSelectionRange | null;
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
  bars,
  baseBpm,
  tuning = DEFAULT_GUITAR_TUNING_CONFIG,
  cursor,
  selection,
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
  const callbacksRef = useRef({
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
  });
  useEffect(() => {
    barsRef.current = bars;
    callbacksRef.current = {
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
      if (e.button !== 0 || e.ctrlKey) return;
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
          const normalizedEdges = barObj
            ? computeBarColumnGeometry(barObj.columns, rect.width).normalizedEdges
            : [];
          boxes.push({
            barIndex,
            stepsPerBar,
            normalizedEdges,
            left: rect.left,
            right: rect.right,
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
        window.removeEventListener('pointercancel', onWindowUp);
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
      window.addEventListener('pointercancel', onWindowUp);
    },
    [],
  );

  const handleCellClick = useCallback((e: ReactMouseEvent<HTMLButtonElement>, cell: TabCursor) => {
    surfaceRef.current?.focus({ preventScroll: true });
    if (performance.now() - lastPointerUpAtRef.current < 80) return;
    callbacksRef.current.onSelectCell(cell, e.shiftKey);
  }, []);

  const systems = useMemo(
    () => studyLayout ? packStudyBars(bars, containerWidthPx) : packBarsIntoFixedSystems(bars, containerWidthPx),
    [bars, containerWidthPx, studyLayout],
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

  const shouldVirtualize = systems.length > CANVAS_VIRTUALIZE_MIN_SYSTEMS;
  const virtualLayout = useMemo(
    () =>
      shouldVirtualize
        ? buildVirtualSystemLayout(systems, stringLabels.length, studyLayout ? 1.8 : 1)
        : null,
    [shouldVirtualize, systems, stringLabels.length, studyLayout],
  );
  const [virtualRange, setVirtualRange] = useState<{ startIdx: number; endIdx: number }>({
    startIdx: 0,
    endIdx: 8,
  });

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
  const isPlayingRef = useRef(isPlaying);
  const lastPlayPosRef = useRef<{ bar: number; step: number } | null>(playCursor);
  const prevCursorLocRef = useRef(`${cursor.barIndex}:${cursor.stepInBar}`);
  const pendingScrollSysRef = useRef<{ type: 'cursor' | 'play'; sysIdx: number } | null>(null);
  useEffect(() => {
    virtualRangeRef.current = { startIdx: renderStart, endIdx: renderEnd };
  }, [renderStart, renderEnd]);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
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

  // Window systems for large scores (> 12 systems) while keeping scroll geometry accurate
  useEffect(() => {
    if (!shouldVirtualize || !virtualLayout) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    const scroller = findVerticalScrollParent(surface);

    const commitWindow = (force: boolean) => {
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
          layout: virtualLayout,
          scrollTop,
          viewportHeight,
          minMarginSystems: 1,
        })
      ) {
        return;
      }
      const playBar = lastPlayPosRef.current?.bar;
      const playSysIdx =
        isPlayingRef.current && playBar !== undefined ? (barToSystemIdx.get(playBar) ?? -1) : -1;
      const next = computeVirtualSystemWindow({
        layout: virtualLayout,
        scrollTop,
        viewportHeight,
        overscanAbove: 1,
        overscanBelow: 2,
        pinnedSystemIdx: playSysIdx,
      });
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
  }, [shouldVirtualize, virtualLayout, barToSystemIdx]);

  // Pin & scroll active edit cursor ONLY when cursor moves (never on resize/layout recompute while scrolled elsewhere)
  useEffect(() => {
    const nextLoc = `${cursor.barIndex}:${cursor.stepInBar}`;
    const barOrStepMoved = prevCursorLocRef.current !== nextLoc;
    prevCursorLocRef.current = nextLoc;
    if (!barOrStepMoved) return;

    if (shouldVirtualize && virtualLayout) {
      const cur = virtualRangeRef.current;
      if (cursorSystemIdx < cur.startIdx || cursorSystemIdx > cur.endIdx) {
        pendingScrollSysRef.current = { type: 'cursor', sysIdx: cursorSystemIdx };
        const scroller = findVerticalScrollParent(surfaceRef.current);
        const vpH = scroller?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight || 720 : 720);
        const targetTop = Math.max(0, (virtualLayout.offsets[cursorSystemIdx] ?? 0) - 8);
        const nextWin = computeVirtualSystemWindow({
          layout: virtualLayout,
          scrollTop: targetTop,
          viewportHeight: vpH,
          overscanAbove: 1,
          overscanBelow: 2,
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
  }, [cursor.barIndex, cursor.stepInBar, cursorSystemIdx, shouldVirtualize, virtualLayout]);

  // Complete deferred scroll once a pinned virtualized cursor/playhead system finishes mounting
  useEffect(() => {
    const pending = pendingScrollSysRef.current;
    if (!pending) return;
    if (pending.sysIdx < renderStart || pending.sysIdx > renderEnd) return;
    const node = systemRefs.current.get(pending.sysIdx);
    if (!node) return;
    pendingScrollSysRef.current = null;
    if (pending.type === 'play') {
      lastScrolledSysRef.current = pending.sysIdx;
    }
    // Use instant ('auto') scroll for virtualized jumps across unmounted systems (matching
    // TabSheetView) so mid-flight smooth-scroll events cannot churn the virtual window and
    // unmount the newly mounted jump target.
    scrollSystemNodeIntoViewIfNeeded(node, surfaceRef.current, 'auto');
  }, [renderStart, renderEnd, cursorSystemIdx]);

  // Imperative zero-React-render playback cursor highlighting matching TabSheetView
  useEffect(() => {
    if (!subscribePlayCursor) return;
    const surface = surfaceRef.current;
    if (!surface) return;

    const measureElByBar = new Map<number, HTMLElement>();
    const staffNodes = surface.querySelectorAll<HTMLElement>('[data-bar-staff]');
    for (let i = 0; i < staffNodes.length; i += 1) {
      const el = staffNodes[i]!;
      const idx = Number(el.dataset.barIdx);
      if (Number.isFinite(idx)) measureElByBar.set(idx, el);
    }

    let activeLanes: HTMLElement[] = [];
    let activeCells: HTMLElement[] = [];
    const colPlayingClass = styles.colPlaying ?? '';
    const cellPlayingClass = styles.cellPlaying ?? '';

    const clearHighlight = () => {
      if (colPlayingClass) {
        for (const el of activeLanes) el.classList.remove(colPlayingClass);
      }
      if (cellPlayingClass) {
        for (const el of activeCells) el.classList.remove(cellPlayingClass);
      }
      activeLanes = [];
      activeCells = [];
    };

    const unsub = subscribePlayCursor((pos) => {
      lastPlayPosRef.current = pos;
      clearHighlight();
      if (!pos) {
        lastScrolledSysRef.current = -1;
        return;
      }

      const activePlaying = isPlaying || isPlayingRef.current;
      const nextSysIdx = barToSystemIdx.get(pos.bar) ?? -1;
      if (
        shouldVirtualize &&
        virtualLayout &&
        activePlaying &&
        nextSysIdx >= 0 &&
        (nextSysIdx < renderStart || nextSysIdx > renderEnd)
      ) {
        pendingScrollSysRef.current = { type: 'play', sysIdx: nextSysIdx };
        const scroller = findVerticalScrollParent(surface);
        const vpH = scroller?.clientHeight || window.innerHeight || 720;
        const targetTop = Math.max(0, (virtualLayout.offsets[nextSysIdx] ?? 0) - 8);
        const nextWin = computeVirtualSystemWindow({
          layout: virtualLayout,
          scrollTop: targetTop,
          viewportHeight: vpH,
          overscanAbove: 1,
          overscanBelow: 2,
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
      if (activePlaying && nextSysIdx >= 0 && nextSysIdx !== lastScrolledSysRef.current) {
        lastScrolledSysRef.current = nextSysIdx;
        const node = systemRefs.current.get(nextSysIdx);
        if (node) {
          nodeToScroll = node;
        }
      }

      const measureEl = measureElByBar.get(pos.bar);
      if (measureEl) {
        if (colPlayingClass) {
          const lane = measureEl.querySelector<HTMLElement>(`[data-play-lane="${pos.step}"]`);
          if (lane) {
            lane.classList.add(colPlayingClass);
            activeLanes.push(lane);
          }
        }
        if (cellPlayingClass) {
          const cells = measureEl.querySelectorAll<HTMLElement>(`[data-play-note-step="${pos.step}"]`);
          for (let i = 0; i < cells.length; i += 1) {
            const cell = cells[i]!;
            cell.classList.add(cellPlayingClass);
            activeCells.push(cell);
          }
        }
      }

      if (nodeToScroll) {
        scrollSystemNodeIntoViewIfNeeded(nodeToScroll, surface);
      }
    });

    return () => {
      unsub();
      clearHighlight();
    };
  }, [
    subscribePlayCursor,
    isPlaying,
    systems,
    barToSystemIdx,
    shouldVirtualize,
    virtualLayout,
    renderStart,
    renderEnd,
    bars,
  ]);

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
    const rect = node.getBoundingClientRect();
    if (rect.top < 110 || rect.bottom > window.innerHeight - 40) {
      node.scrollIntoView({ behavior: getPreferredScrollBehavior(), block: 'nearest' });
    }
  }, [subscribePlayCursor, activePlaySystemIdx]);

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
        ...(studyLayout && { '--ed-row': STUDY_ROW_PX + 'px', '--ed-clef': COMPACT_CLEF_WIDTH_PX + 'px' }),
      } as CSSProperties}
      tabIndex={0}
      role="application"
      aria-activedescendant={activeCellId}
      aria-label={`Interactive ${tuning.stringCount}-string guitar tablature editor. Click or drag across steps to select a group of notes; use arrow keys to move, Enter to seek playhead, and type 0 to 24 for frets.`}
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
        const firstBar = sysBars[0];
        const firstBeats = firstBar?.beats ?? 4;
        const firstBeatType = firstBar?.beatType ?? 4;

        return (
          <div
            key={firstBar?.index ?? sysIdx}
            ref={(el) => {
              if (el) systemRefs.current.set(sysIdx, el);
              else systemRefs.current.delete(sysIdx);
            }}
            data-system-index={sysIdx}
            className={styles.tabSystem}
            // WebKit caches the pre-wrap max-content width of offscreen rows.
            style={studyLayout ? {inlineSize: sys.barWidths.reduce((sum, w) => sum + w, COMPACT_CLEF_WIDTH_PX)} : undefined}
          >
            <div
              className={`${styles.systemClef} ${sysIdx === 0 ? styles.systemClefFirst : ''}`}
              aria-hidden="true"
            >
              <div className={styles.clefTopSpacer} />
              {sys.hasArticulations && <div className={styles.clefArtBand} />}
              <div className={styles.clefStaff}>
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
              </div>
              <div className={styles.clefFooterSpacer} />
            </div>

            <div
              className={styles.systemMeasures}
              style={{ gridTemplateColumns: sys.gridTemplateColumns }}
            >
              {sysBars.map((bar, barPosInSys) => {
                const globalPos = sys.startOffset + barPosInSys;
                const validation = barValidations[globalPos];
                const prevBar = bar.index > 0 ? bars[bar.index - 1] : undefined;
                const timeSigChanged =
                  bar.index > 0 &&
                  ((bar.beats ?? 4) !== (prevBar?.beats ?? 4) ||
                    (bar.beatType ?? 4) !== (prevBar?.beatType ?? 4));
                const isCursorBar = cursor.barIndex === bar.index;
                const cursorStep = !selection && isCursorBar ? cursor.stepInBar : -1;
                const cursorString = !selection && isCursorBar ? cursor.stringIndex : -1;
                const playStep = !subscribePlayCursor && playCursor?.bar === bar.index ? playCursor.step : -1;

                let selectionStartStep = -1;
                let selectionEndStep = -1;
                if (selection && bar.index >= selection.startBar && bar.index <= selection.endBar) {
                  selectionStartStep = bar.index === selection.startBar ? selection.startStep : 0;
                  selectionEndStep =
                    bar.index === selection.endBar ? selection.endStep : Math.max(0, bar.stepsPerBar - 1);
                }

                return (
                  <TabBuilderMeasure
                    key={bar.index}
                    canvasId={id}
                    bar={bar}
                    nextBarFirstCol={bars[globalPos + 1]?.columns[0]}
                    baseBpm={baseBpm}
                    stringLabels={stringLabels}
                    stringCount={tuning.stringCount}
                    barWidthPx={sys.barWidths[barPosInSys] ?? 160}
                    studyRowHeight={studyLayout ? STUDY_ROW_PX : undefined}
                    hasArticulations={sys.hasArticulations}
                    isLastBar={bar.index === bars.length - 1}
                    isSelectedBar={isCursorBar}
                    timeSigChanged={timeSigChanged}
                    cursorStep={cursorStep}
                    cursorString={cursorString}
                    playStep={playStep}
                    selectionStartStep={selectionStartStep}
                    selectionEndStep={selectionEndStep}
                    isInvalidBar={validation ? !validation.isValid : false}
                    validationBadge={validation && !validation.isValid ? (validation.badgeLabel ?? undefined) : undefined}
                    validationMessage={validation && !validation.isValid ? (validation.message ?? undefined) : undefined}
                    isEditingLabel={editingLabelBarIndex === bar.index}
                    isEditingTempo={editingTempoBarIndex === bar.index}
                    matchMap={matchMap}
                    onCellPointerDown={handleCellPointerDown}
                    onCellClick={handleCellClick}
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
