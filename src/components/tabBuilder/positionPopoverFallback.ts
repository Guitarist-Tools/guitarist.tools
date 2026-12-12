/**
 * Viewport-aware fallback positioning for Tab Editor `[popover="auto"]` panels
 * on browsers without CSS Anchor Positioning (`position-area`).
 */
export function supportsCssAnchorPositioning(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('position-area: block-end')
  );
}

/**
 * Places `popover` strictly below or above `trigger` so it never overlaps the trigger
 * button or overflows the viewport bounds.
 */
export function positionFloatingPopoverFallback(
  trigger: HTMLElement,
  popover: HTMLElement,
  alignEnd = false,
): void {
  if (supportsCssAnchorPositioning() || !popover.matches(':popover-open')) return;

  const gap = 6;
  const edgePad = 8;
  const triggerRect = trigger.getBoundingClientRect();
  const spaceBelow = Math.max(120, window.innerHeight - triggerRect.bottom - gap - edgePad);
  const spaceAbove = Math.max(120, triggerRect.top - gap - edgePad);
  const placeBelow = spaceBelow >= 280 || spaceBelow >= spaceAbove;
  const maxBlock = Math.min(576, placeBelow ? spaceBelow : spaceAbove);

  popover.style.position = 'fixed';
  popover.style.inset = 'auto';
  popover.style.margin = '0';
  popover.style.maxBlockSize = `${Math.floor(maxBlock)}px`;

  const popRect = popover.getBoundingClientRect();
  const preferredLeft = alignEnd ? triggerRect.right - popRect.width : triggerRect.left;
  const left = Math.max(edgePad, Math.min(window.innerWidth - popRect.width - edgePad, preferredLeft));
  const top = placeBelow
    ? triggerRect.bottom + gap
    : Math.max(edgePad, triggerRect.top - popRect.height - gap);

  popover.style.left = `${left}px`;
  popover.style.top = `${top}px`;
}
