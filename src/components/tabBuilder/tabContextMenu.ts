import type { MouseEvent } from 'react';

export function handleTabContextMenu(
  event: MouseEvent,
  openAt: (x: number, y: number) => void,
  keyboardOffsetY?: number,
) {
  const isRelease = event.type === 'pointerup';
  const { button, buttons, ctrlKey } = event;
  if (isRelease && button !== 2 && !(button === 0 && ctrlKey)) return;

  event.preventDefault();
  event.stopPropagation();

  // Opening an auto popover on press lets the same gesture's release dismiss it.
  const contextButtonHeld = (buttons & 2) !== 0 || (ctrlKey && (buttons & 1) !== 0);
  if (!isRelease && contextButtonHeld) return;

  let { clientX: x, clientY: y } = event;
  if (!isRelease && x === 0 && y === 0) {
    const rect = event.currentTarget.getBoundingClientRect();
    x = rect.left + rect.width / 2;
    y = rect.top + (keyboardOffsetY ?? rect.height / 2);
  }
  openAt(x, y);
}
