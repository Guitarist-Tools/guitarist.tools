import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import type { StudyRange } from '../../domain/studyTimeline';

export const AUTO_SCROLL_EDGE_PX = 20;
export const AUTO_SCROLL_PX_PER_SEC = 720;
export const AUTO_SCROLL_MAX_DT_SEC = 0.05;
export const TOUCH_ANCHOR_TIMEOUT_MS = 15_000;

interface Gesture {
  pointer: number;
  captureEl: HTMLElement;
  anchor: number;
  last: number;
  moved: boolean;
  clientX: number;
  clientY: number;
  frame?: number;
  lastTime?: number;
}

export interface UseBarSelectionOptions {
  readonly sheet: RefObject<HTMLDivElement | null>;
  readonly barCount: number;
  readonly systemStarts?: readonly number[];
  readonly range?: StudyRange;
  readonly isPlaying?: boolean;
  readonly onRange?: (range: StudyRange) => void;
  readonly onSelect?: (bar: number) => void;
}

function span(a: number, b: number): StudyRange {
  return { from: Math.min(a, b), to: Math.max(a, b) };
}

function rangesEqual(a?: StudyRange, b?: StudyRange): boolean {
  return a?.from === b?.from && a?.to === b?.to;
}

function findBarElement(
  target: EventTarget | null,
  container: HTMLElement | null,
): HTMLButtonElement | null {
  if (!(target instanceof Element) || !container) return null;
  const el = target.closest<HTMLButtonElement>('[data-bar-index]');
  return el && container.contains(el) ? el : null;
}

function readBarIndex(el: HTMLElement | null): number | undefined {
  if (!el) return undefined;
  const raw = el.dataset.barIndex;
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function scrollElementBy(el: HTMLElement, dx: number, dy: number): boolean {
  const prevTop = el.scrollTop;
  const prevLeft = el.scrollLeft;
  if (dy !== 0) el.scrollTop += dy;
  if (dx !== 0) el.scrollLeft += dx;
  return el.scrollTop !== prevTop || el.scrollLeft !== prevLeft;
}

export function computeEdgeScrollDelta(
  rect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>,
  clientX: number,
  clientY: number,
  stepPx: number,
): { dx: number; dy: number } {
  const x = Math.max(rect.left + 2, Math.min(rect.right - 2, clientX));
  const y = Math.max(rect.top + 2, Math.min(rect.bottom - 2, clientY));
  const dy = y < rect.top + AUTO_SCROLL_EDGE_PX ? -stepPx : y > rect.bottom - AUTO_SCROLL_EDGE_PX ? stepPx : 0;
  const dx = x < rect.left + AUTO_SCROLL_EDGE_PX ? -stepPx : x > rect.right - AUTO_SCROLL_EDGE_PX ? stepPx : 0;
  return { dx, dy };
}

export function resolveKeyboardBarTarget(
  key: string,
  index: number,
  barCount: number,
  systemStarts?: readonly number[],
): number | undefined {
  if (barCount <= 0) return undefined;
  if (key === 'ArrowRight') return Math.min(barCount - 1, index + 1);
  if (key === 'ArrowLeft') return Math.max(0, index - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return barCount - 1;
  if ((key === 'ArrowUp' || key === 'ArrowDown') && systemStarts && systemStarts.length > 1) {
    let row = 0;
    for (let i = systemStarts.length - 1; i >= 0; i--) {
      if (index >= systemStarts[i]!) {
        row = i;
        break;
      }
    }
    const col = index - systemStarts[row]!;
    const targetRow = key === 'ArrowDown' ? row + 1 : row - 1;
    if (targetRow < 0 || targetRow >= systemStarts.length) return index;
    const rowStart = systemStarts[targetRow]!;
    const rowEnd = (systemStarts[targetRow + 1] ?? barCount) - 1;
    return Math.min(rowEnd, rowStart + col);
  }
  return undefined;
}

/**
 * Delegated mouse/pen drag, two-tap touch, and keyboard range selection for
 * `CompactTab` measures. Attach `containerProps` once on the `.sheet` container.
 */
export function useBarSelection({
  sheet,
  barCount,
  systemStarts,
  range,
  isPlaying = false,
  onRange,
  onSelect,
}: UseBarSelectionOptions) {
  const anchor = useRef<number | undefined>(undefined);
  const touchStartRef = useRef<number | undefined>(undefined);
  const touchTimerRef = useRef<number | undefined>(undefined);
  const ignoreClickTimerRef = useRef<number | undefined>(undefined);
  const lastEmittedRef = useRef<StudyRange | undefined>(undefined);
  const gesture = useRef<Gesture | undefined>(undefined);
  const touchPointer = useRef(false);
  const ignoreClick = useRef(false);

  const [preview, setPreview] = useState<StudyRange>();
  const [isDragging, setIsDragging] = useState(false);
  const [prevRange, setPrevRange] = useState<StudyRange | undefined>(range);
  const [prevIsPlaying, setPrevIsPlaying] = useState(isPlaying);
  const [emittedRange, setEmittedRange] = useState<StudyRange | undefined>(undefined);
  const [touchAnchorState, setTouchAnchorState] = useState<number | undefined>(undefined);
  const [focusedBarState, setFocusedBarState] = useState(range?.from ?? 0);

  // Render-time invalidation when props change externally so stale touch anchors
  // never resurrect after Play→Stop or external From/To round-trips, and roving
  // focus stays aligned with external bar edits.
  const isRangeChanged = !rangesEqual(prevRange, range);
  const isExternalRangeChange = isRangeChanged && !rangesEqual(range, emittedRange);
  const startedPlaying = isPlaying && !prevIsPlaying;

  let touchAnchor = touchAnchorState;
  let focusedBar = focusedBarState;
  if (isRangeChanged) {
    setPrevRange(range);
    if (isExternalRangeChange) {
      setEmittedRange(range);
      setTouchAnchorState(undefined);
      setFocusedBarState(range?.from ?? 0);
      touchAnchor = undefined;
      focusedBar = range?.from ?? 0;
    }
  }
  if (isPlaying !== prevIsPlaying) {
    setPrevIsPlaying(isPlaying);
    if (startedPlaying) {
      setTouchAnchorState(undefined);
      touchAnchor = undefined;
    }
  }

  const activeRange = preview ?? range;
  const rovingBar = Math.max(0, Math.min(Math.max(0, barCount - 1), focusedBar));

  const clearTouchTimer = useCallback(() => {
    touchStartRef.current = undefined;
    if (touchTimerRef.current !== undefined) {
      window.clearTimeout(touchTimerRef.current);
      touchTimerRef.current = undefined;
    }
  }, []);

  const clearTouchAnchor = useCallback(() => {
    clearTouchTimer();
    setTouchAnchorState(undefined);
  }, [clearTouchTimer]);

  const armTouchAnchor = useCallback((index: number) => {
    if (touchTimerRef.current !== undefined) window.clearTimeout(touchTimerRef.current);
    touchStartRef.current = index;
    setTouchAnchorState(index);
    touchTimerRef.current = window.setTimeout(() => {
      touchStartRef.current = undefined;
      touchTimerRef.current = undefined;
      setTouchAnchorState(undefined);
    }, TOUCH_ANCHOR_TIMEOUT_MS);
  }, []);

  const emitRange = useCallback(
    (next: StudyRange) => {
      lastEmittedRef.current = next;
      setEmittedRange(next);
      onRange?.(next);
    },
    [onRange],
  );

  useEffect(() => {
    if (rangesEqual(range, lastEmittedRef.current)) return;
    lastEmittedRef.current = range;
    anchor.current = range?.from;
    clearTouchTimer();
  }, [range, clearTouchTimer]);

  useEffect(() => {
    if (isPlaying) clearTouchTimer();
  }, [isPlaying, clearTouchTimer]);

  useEffect(
    () => () => {
      if (gesture.current?.frame !== undefined) cancelAnimationFrame(gesture.current.frame);
      if (touchTimerRef.current !== undefined) window.clearTimeout(touchTimerRef.current);
      if (ignoreClickTimerRef.current !== undefined) window.clearTimeout(ignoreClickTimerRef.current);
    },
    [],
  );

  const hitTestAtPointer = useCallback((node: HTMLDivElement, drag: Gesture) => {
    const rect = node.getBoundingClientRect();
    const x = Math.max(rect.left + 2, Math.min(rect.right - 2, drag.clientX));
    const y = Math.max(rect.top + 2, Math.min(rect.bottom - 2, drag.clientY));
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-bar-index]') ?? null;
    if (!hit || !node.contains(hit)) return;
    const next = readBarIndex(hit);
    if (next === undefined || next === drag.last) return;
    drag.last = next;
    if (!drag.moved) {
      drag.moved = true;
      setIsDragging(true);
    }
    ignoreClick.current = true;
    setPreview(span(drag.anchor, next));
  }, []);

  const startAutoScroll = (node: HTMLDivElement, drag: Gesture) => {
    drag.lastTime = performance.now();
    const tick = (now: number) => {
      if (gesture.current !== drag) return;
      drag.frame = undefined;
      const dt =
        drag.lastTime !== undefined
          ? Math.min(AUTO_SCROLL_MAX_DT_SEC, Math.max(0, (now - drag.lastTime) / 1000))
          : 1 / 60;
      drag.lastTime = now;
      const rect = node.getBoundingClientRect();
      const { dx, dy } = computeEdgeScrollDelta(
        rect,
        drag.clientX,
        drag.clientY,
        dt * AUTO_SCROLL_PX_PER_SEC,
      );
      const scrolled = scrollElementBy(node, dx, dy);
      hitTestAtPointer(node, drag);
      if (scrolled) {
        drag.frame = requestAnimationFrame(tick);
      }
    };
    drag.frame = requestAnimationFrame(tick);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!onRange || event.button !== 0 || !event.isPrimary) return;
    const barEl = findBarElement(event.target, sheet.current);
    const index = readBarIndex(barEl);
    if (!barEl || index === undefined) return;
    if (ignoreClickTimerRef.current !== undefined) {
      window.clearTimeout(ignoreClickTimerRef.current);
      ignoreClickTimerRef.current = undefined;
    }
    ignoreClick.current = false;
    touchPointer.current = event.pointerType === 'touch';
    if (touchPointer.current) return;
    clearTouchAnchor();
    // Capture on the bar button (not `.sheet`) so subsequent click events keep
    // the bar button as `event.target` while bubbling to `.sheet`'s delegated handlers.
    try {
      barEl.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic or detached pointer events may reject capture; fallback works within sheet.
    }
    gesture.current = {
      pointer: event.pointerId,
      captureEl: barEl,
      anchor: event.shiftKey ? anchor.current ?? index : index,
      last: index,
      moved: false,
      clientX: event.clientX,
      clientY: event.clientY,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = gesture.current;
    const node = sheet.current;
    if (!drag || drag.pointer !== event.pointerId || !node) return;
    drag.clientX = event.clientX;
    drag.clientY = event.clientY;
    hitTestAtPointer(node, drag);
    const rect = node.getBoundingClientRect();
    const { dx, dy } = computeEdgeScrollDelta(rect, drag.clientX, drag.clientY, 1);
    if ((dx !== 0 || dy !== 0) && drag.frame === undefined) {
      startAutoScroll(node, drag);
    }
  };

  const endGesture = (event: PointerEvent<HTMLDivElement>) => {
    if (event.type === 'pointercancel') {
      touchPointer.current = false;
    }
    const drag = gesture.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    gesture.current = undefined;
    if (drag.frame !== undefined) cancelAnimationFrame(drag.frame);
    if (drag.moved) {
      setIsDragging(false);
      setPreview(undefined);
    }
    try {
      if (drag.captureEl.hasPointerCapture?.(event.pointerId)) {
        drag.captureEl.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release errors when capture was already lost.
    }
    if (event.type === 'pointerup' && drag.moved) {
      anchor.current = drag.anchor;
      setFocusedBarState(drag.last);
      emitRange(span(drag.anchor, drag.last));
      ignoreClickTimerRef.current = window.setTimeout(() => {
        ignoreClick.current = false;
        ignoreClickTimerRef.current = undefined;
      }, 0);
      return;
    }
    ignoreClick.current = false;
  };

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!onRange) {
      if (!onSelect) return;
      const index = readBarIndex(findBarElement(event.target, sheet.current));
      if (index === undefined) return;
      setFocusedBarState(index);
      onSelect(index);
      return;
    }
    if (ignoreClick.current) {
      ignoreClick.current = false;
      if (ignoreClickTimerRef.current !== undefined) {
        window.clearTimeout(ignoreClickTimerRef.current);
        ignoreClickTimerRef.current = undefined;
      }
      if (event.detail > 0) return;
    }
    const index = readBarIndex(findBarElement(event.target, sheet.current));
    if (index === undefined) return;
    // Some WebViews deliver a plain MouseEvent after a touch pointer.
    const pointerType = (event.nativeEvent as PointerEventInit).pointerType;
    const isTouch =
      pointerType === 'touch' || (!pointerType && event.detail > 0 && touchPointer.current);
    touchPointer.current = false;
    const pendingTouchStart =
      !isPlaying && touchStartRef.current !== undefined && rangesEqual(range, lastEmittedRef.current)
        ? touchStartRef.current
        : undefined;
    const start = (event.shiftKey ? anchor.current : isTouch ? pendingTouchStart : undefined) ?? index;
    const nextRange = span(start, index);
    anchor.current = start;
    setFocusedBarState(index);
    if (isTouch && pendingTouchStart === undefined) {
      armTouchAnchor(index);
    } else {
      clearTouchAnchor();
    }
    emitRange(nextRange);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onRange && !onSelect) return;
    const node = sheet.current;
    const index = readBarIndex(findBarElement(event.target, node));
    if (index === undefined || !node) return;
    const next = resolveKeyboardBarTarget(event.key, index, barCount, systemStarts);
    if (next === undefined) return;
    event.preventDefault();
    setFocusedBarState(next);
    node.querySelector<HTMLButtonElement>(`[data-bar-index="${next}"]`)?.focus();
    clearTouchAnchor();
    if (event.shiftKey && onRange) {
      const rangeAnchor = anchor.current ?? index;
      anchor.current = rangeAnchor;
      emitRange(span(rangeAnchor, next));
      return;
    }
    anchor.current = next;
  };

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    const index = readBarIndex(findBarElement(event.target, sheet.current));
    if (index !== undefined) setFocusedBarState(index);
  };

  const onScroll = () => {
    touchPointer.current = false;
  };

  return {
    isDragging,
    touchAnchor,
    focusedBar: rovingBar,
    isBarSelected: (index: number) =>
      onRange ? Boolean(activeRange && index >= activeRange.from && index <= activeRange.to) : undefined,
    containerProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endGesture,
      onLostPointerCapture: endGesture,
      onPointerCancel: endGesture,
      onClick,
      onKeyDown,
      onFocus,
      onScroll,
    },
  };
}
