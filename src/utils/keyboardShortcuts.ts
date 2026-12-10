export const isMacKeyboard =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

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
