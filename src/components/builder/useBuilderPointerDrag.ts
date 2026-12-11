import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

export type BuilderDragPayload =
  | { readonly kind: 'preset'; readonly presetId: string; readonly label: string }
  | { readonly kind: 'extracted-song'; readonly jobId: string; readonly label: string }
  | { readonly kind: 'reorder'; readonly fromIndex: number; readonly label: string };

export interface ActivePointerDrag {
  readonly payload: BuilderDragPayload;
  readonly clientX: number;
  readonly clientY: number;
  readonly isOverCanvas: boolean;
  readonly insertIndex: number | null;
}

interface UseBuilderPointerDragOptions {
  readonly dropZoneRef: React.RefObject<HTMLDivElement | null>;
  readonly listRef: React.RefObject<HTMLUListElement | null>;
  readonly blockCount: number;
  readonly onDropPreset: (presetId: string, insertIndex?: number) => void;
  readonly onDropExtractedSong: (jobId: string, insertIndex?: number) => void;
  readonly onReorderBlock: (fromIndex: number, toIndex: number) => void;
  readonly onAnnounce?: (message: string) => void;
}

const DRAG_ACTIVATION_PX = 5;

interface CachedDragGeometry {
  readonly zoneRect: DOMRect;
  readonly itemMidpoints: readonly number[];
}

function measureDragGeometry(
  dropZone: HTMLDivElement | null,
  listEl: HTMLUListElement | null,
  blockCount: number,
): CachedDragGeometry | null {
  if (!dropZone) return null;
  const zoneRect = dropZone.getBoundingClientRect();
  const itemMidpoints: number[] = [];
  if (listEl && blockCount > 0) {
    const items = Array.from(listEl.children) as HTMLElement[];
    for (let i = 0; i < items.length; i += 1) {
      const itemRect = items[i]!.getBoundingClientRect();
      itemMidpoints.push(itemRect.top + itemRect.height / 2);
    }
  }
  return { zoneRect, itemMidpoints };
}

function computeDropTargetFromGeometry(
  clientX: number,
  clientY: number,
  geo: CachedDragGeometry | null,
  blockCount: number,
): { isOverCanvas: boolean; insertIndex: number | null } {
  if (!geo) return { isOverCanvas: false, insertIndex: null };
  const { zoneRect: rect, itemMidpoints } = geo;
  const pad = 16;
  const isOverCanvas =
    clientX >= rect.left - pad &&
    clientX <= rect.right + pad &&
    clientY >= rect.top - pad &&
    clientY <= rect.bottom + pad;

  if (!isOverCanvas) return { isOverCanvas: false, insertIndex: null };
  if (blockCount === 0 || itemMidpoints.length === 0) return { isOverCanvas: true, insertIndex: 0 };

  for (let i = 0; i < itemMidpoints.length; i += 1) {
    if (clientY < itemMidpoints[i]!) {
      return { isOverCanvas: true, insertIndex: i };
    }
  }
  return { isOverCanvas: true, insertIndex: itemMidpoints.length };
}

/**
 * Reliable Pointer-Event drag-and-drop controller for the Routine Builder.
 * Works consistently across macOS Tauri WKWebView (where native HTML5 DnD can be intercepted),
 * Safari, Chrome, and Firefox with primary-button guard, single-pointer tracking, and Escape cancel.
 */
export function useBuilderPointerDrag({
  dropZoneRef,
  listRef,
  blockCount,
  onDropPreset,
  onDropExtractedSong,
  onReorderBlock,
  onAnnounce,
}: UseBuilderPointerDragOptions) {
  const [activeDrag, setActiveDrag] = useState<ActivePointerDrag | null>(null);

  const dragSessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    started: boolean;
    payload: BuilderDragPayload;
    lastX: number;
    lastY: number;
    isOverCanvas: boolean;
    insertIndex: number | null;
    geometry: CachedDragGeometry | null;
  } | null>(null);
  const moveRafRef = useRef<number | null>(null);

  const callbacksRef = useRef({
    onDropPreset,
    onDropExtractedSong,
    onReorderBlock,
    onAnnounce,
    blockCount,
  });
  useEffect(() => {
    callbacksRef.current = {
      onDropPreset,
      onDropExtractedSong,
      onReorderBlock,
      onAnnounce,
      blockCount,
    };
  });

  const endDrag = useCallback((shouldCommit: boolean) => {
    if (moveRafRef.current !== null) {
      window.cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = null;
    }
    const session = dragSessionRef.current;
    if (!session) return;
    dragSessionRef.current = null;
    document.documentElement.classList.remove('gt-builder-dragging');
    setActiveDrag(null);

    if (!shouldCommit || !session.started) return;

    const { payload, isOverCanvas, insertIndex } = session;
    const cbs = callbacksRef.current;

    if (!isOverCanvas) return;

    if (payload.kind === 'preset') {
      cbs.onDropPreset(payload.presetId, insertIndex ?? undefined);
      cbs.onAnnounce?.(`Added ${payload.label} to routine.`);
      return;
    }

    if (payload.kind === 'extracted-song') {
      cbs.onDropExtractedSong(payload.jobId, insertIndex ?? undefined);
      cbs.onAnnounce?.(`Added ${payload.label} to routine.`);
      return;
    }

    if (payload.kind === 'reorder' && insertIndex !== null) {
      const adjustedTarget = insertIndex > payload.fromIndex ? insertIndex - 1 : insertIndex;
      if (adjustedTarget !== payload.fromIndex) {
        cbs.onReorderBlock(payload.fromIndex, adjustedTarget);
        cbs.onAnnounce?.(`Moved ${payload.label} to position ${adjustedTarget + 1}.`);
      }
    }
  }, []);

  useEffect(() => {
    const flushMoveFrame = () => {
      moveRafRef.current = null;
      const session = dragSessionRef.current;
      if (!session || !session.started) return;

      const target = computeDropTargetFromGeometry(
        session.lastX,
        session.lastY,
        session.geometry,
        callbacksRef.current.blockCount,
      );
      session.isOverCanvas = target.isOverCanvas;
      session.insertIndex = target.insertIndex;

      setActiveDrag({
        payload: session.payload,
        clientX: session.lastX,
        clientY: session.lastY,
        isOverCanvas: target.isOverCanvas,
        insertIndex: target.insertIndex,
      });
    };

    const onPointerMove = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;

      const dx = e.clientX - session.startX;
      const dy = e.clientY - session.startY;
      if (!session.started) {
        if (Math.hypot(dx, dy) < DRAG_ACTIVATION_PX) return;
        session.started = true;
        session.geometry = measureDragGeometry(
          dropZoneRef.current,
          listRef.current,
          callbacksRef.current.blockCount,
        );
        document.documentElement.classList.add('gt-builder-dragging');
      }

      session.lastX = e.clientX;
      session.lastY = e.clientY;
      if (moveRafRef.current === null) {
        moveRafRef.current = window.requestAnimationFrame(flushMoveFrame);
      }
    };

    const onScrollOrResize = () => {
      const session = dragSessionRef.current;
      if (!session || !session.started) return;
      session.geometry = measureDragGeometry(
        dropZoneRef.current,
        listRef.current,
        callbacksRef.current.blockCount,
      );
    };

    const onPointerUp = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;
      endDrag(true);
    };

    const onPointerCancel = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;
      endDrag(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragSessionRef.current) {
        e.preventDefault();
        callbacksRef.current.onAnnounce?.('Drag cancelled.');
        endDrag(false);
      }
    };

    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerCancel);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      if (moveRafRef.current !== null) {
        window.cancelAnimationFrame(moveRafRef.current);
        moveRafRef.current = null;
      }
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', onPointerCancel);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      document.documentElement.classList.remove('gt-builder-dragging');
    };
  }, [dropZoneRef, endDrag, listRef]);

  const startPointerDrag = useCallback(
    (payload: BuilderDragPayload, e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || dragSessionRef.current) return;
      // Preserve native vertical touch scrolling on mobile; mobile users add via "+ Add" and reorder via buttons.
      if (e.pointerType === 'touch') return;
      // Ignore drags starting on interactive buttons/inputs inside a row
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button, input, select, textarea, a')) return;

      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Document-level pointer listeners still track seamlessly
      }

      dragSessionRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        started: false,
        payload,
        lastX: e.clientX,
        lastY: e.clientY,
        isOverCanvas: false,
        insertIndex: null,
        geometry: null,
      };
    },
    [],
  );

  return { activeDrag, startPointerDrag };
}
