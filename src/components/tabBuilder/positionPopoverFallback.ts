import { isBottomAnchoredMobileNav } from '../../utils/useViewportClearanceMaxHeight';

export interface FloatingViewportBounds {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

function readSafeAreaEdgesPx(): { left: number; right: number; top: number; bottom: number } {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return { left: 0, right: 0, top: 0, bottom: 0 };
  }
  const rootStyle = getComputedStyle(document.documentElement);
  const parsePx = (value: string) => {
    const n = Number.parseFloat(value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  return {
    left: parsePx(rootStyle.getPropertyValue('--safe-left')),
    right: parsePx(rootStyle.getPropertyValue('--safe-right')),
    top: parsePx(rootStyle.getPropertyValue('--landscape-safe-top')) || parsePx(rootStyle.getPropertyValue('--safe-top')),
    bottom: parsePx(rootStyle.getPropertyValue('--safe-bottom')),
  };
}

/**
 * Resolves viewport safe bounds subtracting safe-area insets and any visible bottom-anchored mobile nav.
 */
export function getFloatingViewportBounds(edgePad = 8): FloatingViewportBounds {
  const safe = readSafeAreaEdgesPx();
  const width = window.innerWidth || 1280;
  const height = window.innerHeight || 720;
  let bottomLimit = height - safe.bottom - edgePad;

  if (typeof document !== 'undefined') {
    const nav = document.querySelector<HTMLElement>('nav[data-mobile-nav="true"]');
    const navHidden =
      nav && typeof getComputedStyle === 'function' && getComputedStyle(nav).display === 'none';
    const navRect = nav && !navHidden ? nav.getBoundingClientRect() : null;
    if (isBottomAnchoredMobileNav(navRect, height)) {
      bottomLimit = Math.min(bottomLimit, navRect!.top - edgePad);
    }
  }

  return {
    left: safe.left + edgePad,
    right: width - safe.right - edgePad,
    top: safe.top + edgePad,
    bottom: bottomLimit,
  };
}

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
  const bounds = getFloatingViewportBounds(8);
  const triggerRect = trigger.getBoundingClientRect();
  const spaceBelow = Math.max(120, bounds.bottom - triggerRect.bottom - gap);
  const spaceAbove = Math.max(120, triggerRect.top - gap - bounds.top);
  const placeBelow = spaceBelow >= 280 || spaceBelow >= spaceAbove;
  const maxBlock = Math.min(576, placeBelow ? spaceBelow : spaceAbove);
  const maxInline = Math.max(160, bounds.right - bounds.left);

  popover.style.position = 'fixed';
  popover.style.inset = 'auto';
  popover.style.margin = '0';
  popover.style.maxInlineSize = `${Math.floor(maxInline)}px`;
  popover.style.maxBlockSize = `${Math.floor(maxBlock)}px`;

  const popRect = popover.getBoundingClientRect();
  const preferredLeft = alignEnd ? triggerRect.right - popRect.width : triggerRect.left;
  const left = Math.max(bounds.left, Math.min(bounds.right - popRect.width, preferredLeft));
  const top = placeBelow
    ? Math.min(bounds.bottom - popRect.height, triggerRect.bottom + gap)
    : Math.max(bounds.top, triggerRect.top - popRect.height - gap);

  popover.style.left = `${left}px`;
  popover.style.top = `${top}px`;
}
