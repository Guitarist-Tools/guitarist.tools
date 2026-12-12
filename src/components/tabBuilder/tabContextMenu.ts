import type { MouseEvent } from 'react';

const EDITABLE_SELECTOR = 'input, textarea, [contenteditable="true"]';
let pendingReleaseTarget: EventTarget | null = null;

/** Resets pending deferred context-menu state (intended for unit tests). */
export function resetPendingTabContextMenu(): void {
  pendingReleaseTarget = null;
}

export function handleTabContextMenu(
  event: MouseEvent,
  openAt: (x: number, y: number) => void,
  keyboardOffsetY?: number,
) {
  const target = event.target as HTMLElement | null;
  if (target?.closest?.(EDITABLE_SELECTOR)) {
    pendingReleaseTarget = null;
    return;
  }

  const isRelease = event.type === 'pointerup';
  const { button, buttons, ctrlKey } = event;

  if (isRelease) {
    if (button !== 2 && button !== 0) return;
    if (pendingReleaseTarget !== event.currentTarget) {
      if (button === 2) pendingReleaseTarget = null;
      return;
    }
    pendingReleaseTarget = null;
    event.preventDefault();
    event.stopPropagation();
    openAt(event.clientX, event.clientY);
    return;
  }

  event.preventDefault();
  event.stopPropagation();

  // Opening an auto popover on press lets the same gesture's release dismiss it on macOS/WebKit.
  const contextButtonHeld = (buttons & 2) !== 0 || (ctrlKey && (buttons & 1) !== 0);
  if (contextButtonHeld) {
    pendingReleaseTarget = event.currentTarget;
    return;
  }

  pendingReleaseTarget = null;
  let { clientX: x, clientY: y } = event;
  if (x === 0 && y === 0) {
    const rect = event.currentTarget.getBoundingClientRect();
    x = rect.left + rect.width / 2;
    y = rect.top + (keyboardOffsetY ?? rect.height / 2);
  }
  openAt(x, y);
}
