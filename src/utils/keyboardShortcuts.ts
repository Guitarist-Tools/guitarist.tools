import type { MouseEvent } from 'react';

export const isMacKeyboard =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

const MAC_HISTORY = {
  back: { key: '[', title: '⌘[' },
  forward: { key: ']', title: '⌘]' },
};
const ALT_HISTORY = {
  back: { key: 'ArrowLeft', title: 'Alt+←' },
  forward: { key: 'ArrowRight', title: 'Alt+→' },
};

export function desktopHistoryShortcuts(isMixerActive = false, isMac = isMacKeyboard) {
  if (isMac) return MAC_HISTORY;
  // StemMixer uses Alt+Arrow to step between saved sections (both in Songs and Practice Sessions).
  return isMixerActive ? null : ALT_HISTORY;
}

export function desktopHistoryDelta(
  event: KeyboardEvent,
  isMixerActive = false,
  isMac = isMacKeyboard,
): -1 | 0 | 1 {
  const { key, altKey, metaKey, ctrlKey, shiftKey } = event;
  if (ctrlKey || shiftKey) return 0;
  if (!metaKey && !altKey) {
    if (key === 'BrowserBack') return -1;
    if (key === 'BrowserForward') return 1;
    return 0;
  }
  const modifier = isMac ? metaKey && !altKey : altKey && !metaKey;
  if (!modifier) return 0;
  const keys = desktopHistoryShortcuts(isMixerActive, isMac);
  if (!keys) return 0;
  if (key === keys.back.key || (isMac && key === 'ArrowLeft')) return -1;
  if (key === keys.forward.key || (isMac && key === 'ArrowRight')) return 1;
  return 0;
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
