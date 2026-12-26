import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

export interface FolderDropTarget {
  readonly zone: string;
  readonly folderId: string | null;
}

export interface FolderDrag<Payload> {
  readonly payload: Payload;
  readonly hoveredTarget: FolderDropTarget | null;
}

interface DragSession<Payload> {
  pointerId: number;
  source: HTMLElement;
  startX: number;
  startY: number;
  started: boolean;
  payload: Payload;
  lastX: number;
  lastY: number;
  lastFrame?: number;
  hoveredTarget?: FolderDropTarget | null;
}

interface Options<Payload> {
  measure?: () => void;
  targetAt: (payload: Payload, x: number, y: number) => FolderDropTarget | null;
  onDrop: (payload: Payload, folderId: string | null) => void;
}

const DRAG_ACTIVATION_PX = 6;
const SCROLL_EDGE_PX = 32;
const SCROLL_PX_PER_SECOND = 720;
const DRAGGING_ROOT_CLASS = 'gt-folder-dragging';

/** Tauri can intercept native HTML drops. Keep moves within the library on pointer events. */
export function useFolderDrag<Payload>(options: Options<Payload>) {
  const [activeDrag, setActiveDrag] = useState<FolderDrag<Payload> | null>(null);
  const sessionRef = useRef<DragSession<Payload> | null>(null);
  const preview = useRef<HTMLDivElement | null>(null);
  const callbacks = useRef(options);
  useEffect(() => {
    callbacks.current = options;
  });

  // Move only the preview between targets. Large libraries needn't re-render every frame.
  const positionPreview = useCallback((node: HTMLDivElement | null) => {
    preview.current = node;
    const session = sessionRef.current;
    if (node && session) {
      node.style.transform = `translate3d(${session.lastX + 14}px, ${session.lastY + 14}px, 0)`;
    }
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    let frame: number | null = null;
    let suppressClick = false;

    const flushMove = (now: number) => {
      frame = null;
      const session = sessionRef.current;
      if (!session?.started) return;
      const { payload, lastX, lastY, hoveredTarget: previous } = session;
      positionPreview(preview.current);
      const hoveredTarget = callbacks.current.targetAt(payload, lastX, lastY);
      if (
        previous === undefined ||
        previous?.zone !== hoveredTarget?.zone ||
        previous?.folderId !== hoveredTarget?.folderId
      ) {
        session.hoveredTarget = hoveredTarget;
        setActiveDrag({ payload, hoveredTarget });
      }

      // A scroll event schedules the next frame until the pointer leaves the edge or scrolling stops.
      const dt = session.lastFrame === undefined ? 1 / 60 : Math.min(0.05, (now - session.lastFrame) / 1000);
      session.lastFrame = now;
      const step = dt * SCROLL_PX_PER_SECOND;
      if (lastY < SCROLL_EDGE_PX) window.scrollBy({ top: -step, behavior: 'instant' });
      else if (lastY > window.innerHeight - SCROLL_EDGE_PX) window.scrollBy({ top: step, behavior: 'instant' });
    };

    const scheduleMove = () => {
      if (frame === null) frame = window.requestAnimationFrame(flushMove);
    };

    const onPointerMove = (e: PointerEvent) => {
      const session = sessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;
      if (!session.started) {
        if (Math.hypot(e.clientX - session.startX, e.clientY - session.startY) < DRAG_ACTIVATION_PX) return;
        session.started = true;
        suppressClick = true;
        // Capture only after activation so ordinary button clicks keep their original target.
        try {
          session.source.setPointerCapture(e.pointerId);
        } catch {
          // Document listeners still track the gesture if WebKit rejects capture.
        }
        window.getSelection()?.removeAllRanges();
        document.documentElement.classList.add(DRAGGING_ROOT_CLASS);
        callbacks.current.measure?.();
      }
      session.lastX = e.clientX;
      session.lastY = e.clientY;
      scheduleMove();
    };

    const onLayoutChange = () => {
      if (!sessionRef.current?.started) return;
      callbacks.current.measure?.();
      scheduleMove();
    };

    const endDrag = () => {
      const session = sessionRef.current;
      sessionRef.current = null;
      if (!session?.started) return;
      try {
        if (session.source.hasPointerCapture?.(session.pointerId)) {
          session.source.releasePointerCapture(session.pointerId);
        }
      } catch {
        // Ignore if capture was already released or the source element unmounted.
      }
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = null;
      document.documentElement.classList.remove(DRAGGING_ROOT_CLASS);
      setActiveDrag(null);
    };

    const onPointerUp = (e: PointerEvent) => {
      const session = sessionRef.current;
      if (!session || e.pointerId !== session.pointerId) return;
      endDrag();
      // Release can precede the final animation frame. Always use its live coordinates.
      if (!session.started) return;
      const target = callbacks.current.targetAt(session.payload, e.clientX, e.clientY);
      if (target) callbacks.current.onDrop(session.payload, target.folderId);
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (e.pointerId === sessionRef.current?.pointerId) endDrag();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sessionRef.current) {
        e.preventDefault();
        e.stopPropagation();
        endDrag();
      }
    };

    // Escape may precede the physical release by an arbitrary amount of time.
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerId === sessionRef.current?.pointerId) endDrag();
      suppressClick = false;
    };
    const onClick = (e: MouseEvent) => {
      if (!suppressClick || e.detail === 0) return;
      e.preventDefault();
      e.stopPropagation();
      suppressClick = false;
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerCancel);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', endDrag);
    window.addEventListener('scroll', onLayoutChange, true);
    window.addEventListener('resize', onLayoutChange);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', onPointerCancel);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', endDrag);
      window.removeEventListener('scroll', onLayoutChange, true);
      window.removeEventListener('resize', onLayoutChange);
      document.documentElement.classList.remove(DRAGGING_ROOT_CLASS);
    };
  }, [positionPreview]);

  const startPointerDrag = useCallback((payload: Payload, e: ReactPointerEvent<HTMLElement>) => {
    // Preserve touch scrolling, macOS Control-click, and embedded action buttons.
    if (e.button !== 0 || e.ctrlKey || e.pointerType === 'touch' || sessionRef.current) return;
    if ((e.target as Element).closest('[data-no-row-drag], input, select, textarea, a')) return;
    sessionRef.current = {
      pointerId: e.pointerId,
      source: e.currentTarget,
      startX: e.clientX,
      startY: e.clientY,
      started: false,
      payload,
      lastX: e.clientX,
      lastY: e.clientY,
    };
  }, []);

  return { activeDrag, startPointerDrag, previewRef: positionPreview };
}
