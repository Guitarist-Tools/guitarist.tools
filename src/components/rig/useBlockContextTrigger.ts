import {
  useEffect,
  useMemo,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';

const LONG_PRESS_MS = 480;
const MOVE_CANCEL_PX = 10;
const LONG_PRESS_CLICK_SUPPRESS_MS = 450;

export interface BlockContextTriggerOptions {
  disabled?: boolean;
  onOpen?: (x: number, y: number) => void;
}

interface ContextPointerEventLike {
  pointerType: string;
  button: number;
  ctrlKey: boolean;
  clientX: number;
  clientY: number;
  target: EventTarget | null;
  preventDefault: () => void;
  stopPropagation: () => void;
}

interface ContextMenuEventLike {
  buttons: number;
  ctrlKey: boolean;
  clientX: number;
  clientY: number;
  currentTarget: { getBoundingClientRect: () => { left: number; top: number; width: number; height: number } };
  preventDefault: () => void;
  stopPropagation: () => void;
}

interface ContextKeyEventLike {
  key: string;
  shiftKey: boolean;
  currentTarget: { getBoundingClientRect: () => { left: number; top: number; width: number; height: number } };
  preventDefault: () => void;
}

export interface BlockContextTriggerController {
  setOptions: (options: BlockContextTriggerOptions) => void;
  onPointerDown: (e: ContextPointerEventLike) => void;
  onPointerMove: (e: Pick<ContextPointerEventLike, 'clientX' | 'clientY'>) => void;
  onPointerUp: (e: ContextPointerEventLike) => void;
  onPointerCancel: () => void;
  onContextMenu: (e: ContextMenuEventLike) => void;
  onKeyDown: (e: ContextKeyEventLike) => void;
  consumeLongPressClick: () => boolean;
  dispose: () => void;
}

function isSwitchTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const candidate = target as { closest?: (selector: string) => unknown };
  return typeof candidate.closest === 'function' && Boolean(candidate.closest('[data-block-switch="true"]'));
}

/**
 * Pure controller implementing desktop right-click / Ctrl-click, touch long-press
 * deferred until pointerup (so auto-popovers are never light-dismissed on finger lift),
 * scroll-movement cancellation, bounded click suppression, and keyboard ContextMenu / Shift+F10.
 */
export function createBlockContextTriggerController(
  initialOptions: BlockContextTriggerOptions = {},
): BlockContextTriggerController {
  let options: BlockContextTriggerOptions = initialOptions;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let startPos: { x: number; y: number } | null = null;
  let readyLongPressPos: { x: number; y: number } | null = null;
  let suppressClickUntil = 0;
  let pendingContextPointer = false;

  const clearLongPress = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    startPos = null;
    readyLongPressPos = null;
  };

  return {
    setOptions(next) {
      options = next;
    },

    onPointerDown(e) {
      const { disabled = false, onOpen } = options;
      if (disabled || !onOpen) return;

      if (e.pointerType !== 'touch') {
        clearLongPress();
        suppressClickUntil = 0;
        pendingContextPointer = e.button === 2 || (e.button === 0 && e.ctrlKey);
        return;
      }

      if (isSwitchTarget(e.target)) return;
      clearLongPress();
      suppressClickUntil = 0;
      pendingContextPointer = false;
      const x = e.clientX;
      const y = e.clientY;
      startPos = { x, y };
      timerId = setTimeout(() => {
        timerId = null;
        startPos = null;
        readyLongPressPos = { x, y };
      }, LONG_PRESS_MS);
    },

    onPointerMove(e) {
      if (!startPos) return;
      if (Math.hypot(e.clientX - startPos.x, e.clientY - startPos.y) > MOVE_CANCEL_PX) {
        clearLongPress();
      }
    },

    onPointerUp(e) {
      const ready = readyLongPressPos;
      const wasContextPointer = pendingContextPointer;
      clearLongPress();
      pendingContextPointer = false;

      const { disabled = false, onOpen } = options;
      if (disabled || !onOpen) return;

      if (ready) {
        suppressClickUntil = Date.now() + LONG_PRESS_CLICK_SUPPRESS_MS;
        e.preventDefault();
        e.stopPropagation();
        onOpen(ready.x, ready.y);
        return;
      }

      if (wasContextPointer || e.button === 2 || e.ctrlKey) {
        suppressClickUntil = 0;
        e.preventDefault();
        e.stopPropagation();
        onOpen(e.clientX, e.clientY);
      }
    },

    onPointerCancel() {
      clearLongPress();
      pendingContextPointer = false;
      suppressClickUntil = 0;
    },

    onContextMenu(e) {
      const { disabled = false, onOpen } = options;
      if (disabled) return;
      e.preventDefault();
      e.stopPropagation();
      if (!onOpen) return;

      const contextButtonHeld = (e.buttons & 2) !== 0 || (e.ctrlKey && (e.buttons & 1) !== 0);
      if (contextButtonHeld) {
        pendingContextPointer = true;
        return;
      }

      if (startPos || readyLongPressPos) return;

      let x = e.clientX;
      let y = e.clientY;
      if (x === 0 && y === 0) {
        const rect = e.currentTarget.getBoundingClientRect();
        x = rect.left + rect.width / 2;
        y = rect.top + rect.height / 2;
      }
      onOpen(x, y);
    },

    onKeyDown(e) {
      suppressClickUntil = 0;
      const { disabled = false, onOpen } = options;
      if (disabled || !onOpen) return;
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        onOpen(rect.left + rect.width / 2, rect.top + rect.height / 2);
      }
    },

    consumeLongPressClick() {
      if (suppressClickUntil === 0) return false;
      const withinWindow = Date.now() <= suppressClickUntil;
      suppressClickUntil = 0;
      return withinWindow;
    },

    dispose() {
      clearLongPress();
      pendingContextPointer = false;
      suppressClickUntil = 0;
    },
  };
}

/**
 * Unified block context-menu trigger hook for desktop right-click / Ctrl-click,
 * touch long-press (deferred to pointerup), and keyboard ContextMenu / Shift+F10.
 */
export function useBlockContextTrigger({ disabled = false, onOpen }: BlockContextTriggerOptions) {
  const controller = useMemo(() => createBlockContextTriggerController(), []);

  useEffect(() => {
    controller.setOptions({ disabled, onOpen });
  }, [controller, disabled, onOpen]);

  useEffect(() => () => controller.dispose(), [controller]);

  return useMemo(
    () => ({
      onPointerDown: (e: PointerEvent<HTMLElement>) => controller.onPointerDown(e),
      onPointerMove: (e: PointerEvent<HTMLElement>) => controller.onPointerMove(e),
      onPointerUp: (e: PointerEvent<HTMLElement>) => controller.onPointerUp(e),
      onPointerCancel: () => controller.onPointerCancel(),
      onContextMenu: (e: MouseEvent<HTMLElement>) => controller.onContextMenu(e),
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => controller.onKeyDown(e),
      consumeLongPressClick: () => controller.consumeLongPressClick(),
    }),
    [controller],
  );
}
