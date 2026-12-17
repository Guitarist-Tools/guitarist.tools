import type { MouseEvent } from 'react';

export const isMacKeyboard =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

const MAC_HISTORY = {
  back: { key: '[', title: '⌘[', aria: 'Meta+[' },
  forward: { key: ']', title: '⌘]', aria: 'Meta+]' },
};
const ALT_HISTORY = {
  back: { key: 'ArrowLeft', title: 'Alt+←', aria: 'Alt+ArrowLeft' },
  forward: { key: 'ArrowRight', title: 'Alt+→', aria: 'Alt+ArrowRight' },
};

export function desktopHistoryShortcuts(pathname: string) {
  if (isMacKeyboard) return MAC_HISTORY;
  // Songs Studio uses Alt+Arrow to move between saved sections.
  return pathname === '/track-extraction' ? null : ALT_HISTORY;
}

export function hasOpenModalDialog(): boolean {
  return document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null;
}

export function blocksAppShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing) return true;
  if (event.target instanceof Element && (
    event.target.closest('input, textarea, select, [role="textbox"], [popover="auto"]') ||
    (event.target instanceof HTMLElement && event.target.isContentEditable)
  )) return true;
  return hasOpenModalDialog();
}

export function isPlainSpace(event: KeyboardEvent): boolean {
  return event.code === 'Space' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey &&
    !event.defaultPrevented && !event.isComposing;
}

/** Keep Space available for native activation, including controls with ARIA roles. */
export function isPlaybackSpace(event: KeyboardEvent): boolean {
  if (!isPlainSpace(event) || blocksAppShortcut(event)) return false;
  return !(event.target instanceof Element && event.target.closest(
    'button, a[href], summary, audio[controls], video[controls], [role="button"], [role="radio"], ' +
    '[role="switch"], [role="checkbox"], [role="tab"], [role="menuitem"], [role="option"], [role="slider"]',
  ));
}

/** Let Space reach the player after a pointer click. Keyboard activation retains button focus. */
export function releasePointerFocus(event: MouseEvent<HTMLButtonElement>) {
  if (event.detail > 0) event.currentTarget.blur();
}
