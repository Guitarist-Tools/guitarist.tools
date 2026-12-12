import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import type { StudyRange } from '../../domain/studyTimeline';

function span(a: number, b: number): StudyRange {
  return { from: Math.min(a, b), to: Math.max(a, b) };
}

interface Gesture {
  pointer: number;
  anchor: number;
  last: number;
  frame?: number;
}

/** Mouse and pen can drag across systems. Two taps keep native touch scrolling
 * available between the endpoints, even for passages far longer than the screen. */
export function useBarSelection(sheet: RefObject<HTMLDivElement | null>, range?: StudyRange,
  onRange?: (range: StudyRange) => void) {
  const anchor = useRef<number>(undefined);
  const touchStart = useRef<number>(undefined);
  const gesture = useRef<Gesture>(undefined);
  const touchPointer = useRef(false);
  const ignoreClick = useRef(false);
  const [preview, setPreview] = useState<StudyRange>();
  const activeRange = preview ?? range;

  useEffect(() => {
    if (!range || (anchor.current !== range.from && anchor.current !== range.to)) {
      anchor.current = range?.from;
      touchStart.current = undefined;
    }
  }, [range]);
  useEffect(() => () => {
    if (gesture.current?.frame) cancelAnimationFrame(gesture.current.frame);
  }, []);

  function move(event: PointerEvent) {
    const drag = gesture.current;
    const node = sheet.current;
    if (!drag || drag.pointer !== event.pointerId || !node) return;
    if (drag.frame) cancelAnimationFrame(drag.frame);
    const { clientX, clientY } = event;
    function update() {
      if (!node || !drag || gesture.current !== drag) return;
      const rect = node.getBoundingClientRect();
      const x = Math.max(rect.left + 2, Math.min(rect.right - 2, clientX));
      const y = Math.max(rect.top + 2, Math.min(rect.bottom - 2, clientY));
      const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-bar-index]');
      if (hit && node.contains(hit)) {
        const next = Number(hit.dataset.barIndex);
        if (next !== drag.last) {
          drag.last = next;
          ignoreClick.current = true;
          setPreview(span(drag.anchor, next));
        }
      }
      const top = node.scrollTop, left = node.scrollLeft;
      if (y < rect.top + 20) node.scrollTop -= 12;
      if (y > rect.bottom - 20) node.scrollTop += 12;
      if (x < rect.left + 20) node.scrollLeft -= 12;
      if (x > rect.right - 20) node.scrollLeft += 12;
      if (top !== node.scrollTop || left !== node.scrollLeft) drag.frame = requestAnimationFrame(update);
    }
    update();
  }

  function end(event: PointerEvent) {
    const drag = gesture.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    gesture.current = undefined;
    if (drag.frame) cancelAnimationFrame(drag.frame);
    setPreview(undefined);
    if (event.type === 'pointerup' && ignoreClick.current) {
      anchor.current = drag.anchor;
      onRange?.(span(drag.anchor, drag.last));
    }
  }

  return {
    handlers: (index: number) => ({
      'data-bar-index': index,
      'aria-pressed': onRange && !!activeRange && index >= activeRange.from && index <= activeRange.to,
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (!onRange || event.button !== 0 || !event.isPrimary) return;
        ignoreClick.current = false;
        touchPointer.current = event.pointerType === 'touch';
        if (touchPointer.current) return;
        touchStart.current = undefined;
        event.currentTarget.setPointerCapture(event.pointerId);
        gesture.current = { pointer: event.pointerId, last: index,
          anchor: event.shiftKey ? anchor.current ?? index : index };
      },
      onPointerMove: move,
      onPointerUp: end,
      onLostPointerCapture: end,
      onPointerCancel: end,
      onClick(event: React.MouseEvent<HTMLButtonElement>) {
        if (!onRange || (ignoreClick.current && event.detail)) return;
        // Some WebViews deliver a plain MouseEvent after a touch pointer.
        const type = (event.nativeEvent as PointerEventInit).pointerType;
        const touch = type === 'touch' || (!type && event.detail > 0 && touchPointer.current);
        touchPointer.current = false;
        const start = (event.shiftKey ? anchor.current : touch ? touchStart.current : undefined) ?? index;
        anchor.current = start;
        touchStart.current = touch && touchStart.current === undefined ? index : undefined;
        onRange(span(start, index));
      },
    }),
  };
}
