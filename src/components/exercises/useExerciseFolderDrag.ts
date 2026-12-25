import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

export interface ExerciseDragPayload {
  readonly key: string;
  readonly title: string;
}

export interface ActiveExerciseDrag {
  readonly payload: ExerciseDragPayload;
  readonly clientX: number;
  readonly clientY: number;
  readonly hoveredTarget: string | null;
}

export interface CachedFolderDropTarget {
  readonly id: string;
  readonly rect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
}

interface UseExerciseFolderDragOptions {
  readonly onDropOnFolder: (exerciseKey: string, folderId: string | null) => void;
}

const DRAG_ACTIVATION_PX = 6;
const DROP_TARGET_SELECTOR = '[data-exercise-drop-target]';
const DRAGGING_ROOT_CLASS = 'gt-exercise-dragging';

/**
 * Returns the first cached folder drop target containing the pointer coordinates,
 * or `null` when the pointer is outside every target.
 */
export function findHoveredFolderTarget(
  clientX: number,
  clientY: number,
  targets: readonly CachedFolderDropTarget[],
): string | null {
  for (const target of targets) {
    const { left, right, top, bottom } = target.rect;
    if (clientX >= left && clientX <= right && clientY >= top && clientY <= bottom) {
      return target.id;
    }
  }
  return null;
}

/**
 * Resolves the folder id to commit on pointer release from the live release coordinates
 * and cached drop-target rects (never relying solely on the last RAF-flushed hover state).
 */
export function resolveCommitFolderDrop(
  clientX: number,
  clientY: number,
  targets: readonly CachedFolderDropTarget[],
): string | null | undefined {
  const target = findHoveredFolderTarget(clientX, clientY, targets);
  return target === null ? undefined : resolveDropFolderId(target);
}

/** Maps a sidebar drop target identifier (`'unfiled'` or a folder id) to an `assign` folderId. */
export function resolveDropFolderId(target: string): string | null {
  return target === 'unfiled' ? null : target;
}

function measureFolderDropTargets(): CachedFolderDropTarget[] {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(DROP_TARGET_SELECTOR));
  const targets: CachedFolderDropTarget[] = [];
  for (const node of nodes) {
    const id = node.dataset.exerciseDropTarget;
    if (!id) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    targets.push({ id, rect });
  }
  return targets;
}

/**
 * Pointer-event drag-to-folder controller for the Exercises library.
 * Works reliably across macOS Tauri WKWebView (where native HTML5 DnD can be intercepted
 * or blocked by stretched inner `<button>::after` pseudo-elements), Safari, Chrome, and Firefox.
 */
export function useExerciseFolderDrag({ onDropOnFolder }: UseExerciseFolderDragOptions) {
  const [activeDrag, setActiveDrag] = useState<ActiveExerciseDrag | null>(null);

  const sessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    started: boolean;
    payload: ExerciseDragPayload;
    lastX: number;
    lastY: number;
    hoveredTarget: string | null;
    targets: CachedFolderDropTarget[];
  } | null>(null);
  const moveRafRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);

  const onDropRef = useRef(onDropOnFolder);
  useEffect(() => {
    onDropRef.current = onDropOnFolder;
  });

  const endDrag = useCallback((shouldCommit: boolean) => {
    if (typeof window !== 'undefined' && moveRafRef.current !== null) {
      window.cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = null;
    }
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;

    if (typeof document !== 'undefined') {
      document.documentElement.classList.remove(DRAGGING_ROOT_CLASS);
    }
    setActiveDrag(null);

    if (session.started && typeof window !== 'undefined') {
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
      }
      suppressTimerRef.current = window.setTimeout(() => {
        suppressTimerRef.current = null;
        suppressClickRef.current = false;
      }, 0);
    }

    if (!shouldCommit || !session.started) return;
    const folderId = resolveCommitFolderDrop(session.lastX, session.lastY, session.targets);
    if (folderId === undefined) return;
    onDropRef.current(session.payload.key, folderId);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const flushMoveFrame = () => {
      moveRafRef.current = null;
      const session = sessionRef.current;
      if (!session || !session.started) return;

      const hoveredTarget = findHoveredFolderTarget(session.lastX, session.lastY, session.targets);
      session.hoveredTarget = hoveredTarget;
      setActiveDrag({
        payload: session.payload,
        clientX: session.lastX,
        clientY: session.lastY,
        hoveredTarget,
      });
    };

    const onPointerMove = (e: PointerEvent) => {
      const session = sessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;

      const dx = e.clientX - session.startX;
      const dy = e.clientY - session.startY;
      if (!session.started) {
        if (Math.hypot(dx, dy) < DRAG_ACTIVATION_PX) return;
        session.started = true;
        suppressClickRef.current = true;
        window.getSelection()?.removeAllRanges();
        session.targets = measureFolderDropTargets();
        document.documentElement.classList.add(DRAGGING_ROOT_CLASS);
      }

      session.lastX = e.clientX;
      session.lastY = e.clientY;
      if (moveRafRef.current === null) {
        moveRafRef.current = window.requestAnimationFrame(flushMoveFrame);
      }
    };

    const onScrollOrResize = () => {
      const session = sessionRef.current;
      if (!session || !session.started) return;
      session.targets = measureFolderDropTargets();
    };

    const onDocumentClick = (e: MouseEvent) => {
      if (!suppressClickRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const session = sessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;
      session.lastX = e.clientX;
      session.lastY = e.clientY;
      endDrag(true);
    };

    const onPointerCancel = (e: PointerEvent) => {
      const session = sessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;
      endDrag(false);
    };

    const onWindowBlur = () => {
      endDrag(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sessionRef.current) {
        e.preventDefault();
        endDrag(false);
      }
    };

    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerCancel);
    document.addEventListener('click', onDocumentClick, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current);
        moveRafRef.current = null;
      }
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', onPointerCancel);
      document.removeEventListener('click', onDocumentClick, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      document.documentElement.classList.remove(DRAGGING_ROOT_CLASS);
    };
  }, [endDrag]);

  const startPointerDrag = useCallback(
    (payload: ExerciseDragPayload, e: ReactPointerEvent<HTMLElement>) => {
      if (typeof document === 'undefined' || typeof window === 'undefined') return;
      if (e.button !== 0 || sessionRef.current) return;
      // Preserve native vertical touch scrolling on mobile; touch users move via the menu or Select.
      if (e.pointerType === 'touch') return;
      // Allow clicking the stretched row `<button>`, but ignore checkboxes, action menus, and inputs.
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('[data-no-row-drag], input, select, textarea, a')) return;

      sessionRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        started: false,
        payload,
        lastX: e.clientX,
        lastY: e.clientY,
        hoveredTarget: null,
        targets: [],
      };
    },
    [],
  );

  return { activeDrag, startPointerDrag };
}
