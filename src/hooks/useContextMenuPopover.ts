import { useEffect, useRef, type RefObject } from 'react';
import { getFloatingViewportBounds } from '../components/tabBuilder/positionPopoverFallback';

export interface ContextMenuCoordsState {
  readonly x: number;
  readonly y: number;
}

type PopoverEl = HTMLDivElement & {
  showPopover: (opts?: { source?: Element }) => void;
  hidePopover: () => void;
};

interface UseContextMenuPopoverOptions {
  readonly popoverRef: RefObject<HTMLDivElement | null>;
  readonly groupRef: RefObject<HTMLDivElement | null>;
  readonly anchorRef: RefObject<HTMLSpanElement | null>;
  readonly anchorIdent: string;
  readonly menuState: ContextMenuCoordsState | null;
  readonly onClose: () => void;
}

function getEnabledMenuButtons(group: HTMLElement): HTMLButtonElement[] {
  return Array.from(group.querySelectorAll<HTMLButtonElement>('button')).filter(
    (btn) => !btn.disabled && btn.getAttribute('aria-disabled') !== 'true',
  );
}

function shouldRestoreFocus(popover: HTMLElement): boolean {
  if (typeof document === 'undefined') return false;
  if (document.querySelector('dialog[open]')) return false;
  const active = document.activeElement;
  return !active || active === document.body || popover.contains(active);
}

/**
 * Shared accessibility, keyboard menuitem navigation, anchor positioning, and focus
 * restoration logic for Native Popover API context menus.
 */
export function useContextMenuPopover({
  popoverRef,
  groupRef,
  anchorRef,
  anchorIdent,
  menuState,
  onClose,
}: UseContextMenuPopoverOptions): void {
  const onCloseRef = useRef(onClose);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Always enforce explicit WAI-ARIA menu roles and Up/Down/Home/End arrow navigation.
  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;

    group.setAttribute('role', 'menu');
    group.querySelectorAll<HTMLButtonElement>('button:not([role])').forEach((btn) => {
      btn.setAttribute('role', 'menuitem');
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const items = getEnabledMenuButtons(group);
      if (items.length === 0) return;

      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : current < 0
              ? 0
              : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;

      event.preventDefault();
      event.stopImmediatePropagation();
      items[next]?.focus({ preventScroll: true });
    };

    group.addEventListener('keydown', onKeyDown, true);
    return () => group.removeEventListener('keydown', onKeyDown, true);
  }, [groupRef, menuState]);

  // Focus first item on open; sync close state and restore trigger focus on dismiss.
  useEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;

    const onToggle = (ev: Event) => {
      const toggleEv = ev as ToggleEvent;
      if (toggleEv.newState === 'open') {
        const firstBtn = groupRef.current ? getEnabledMenuButtons(groupRef.current)[0] : null;
        firstBtn?.focus({ preventScroll: true });
        return;
      }

      if (toggleEv.newState === 'closed' && !popover.matches(':popover-open')) {
        onCloseRef.current();
        const prev = previousFocusRef.current;
        previousFocusRef.current = null;
        queueMicrotask(() => {
          if (prev?.isConnected && shouldRestoreFocus(popover)) {
            prev.focus({ preventScroll: true });
          }
        });
      }
    };

    popover.addEventListener('toggle', onToggle);
    return () => popover.removeEventListener('toggle', onToggle);
  }, [groupRef, popoverRef]);

  // Open & anchor the popover at pointer/trigger coordinates.
  useEffect(() => {
    const popover = popoverRef.current as PopoverEl | null;
    const anchor = anchorRef.current;
    if (!popover || !anchor) return;

    if (!menuState) {
      if (popover.matches(':popover-open')) {
        popover.hidePopover();
      }
      return;
    }

    if (!popover.matches(':popover-open') && document.activeElement instanceof HTMLElement) {
      previousFocusRef.current =
        document.activeElement !== document.body ? document.activeElement : null;
    }

    const supportsAnchor =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('position-area: block-end');

    anchor.style.left = `${menuState.x}px`;
    anchor.style.top = `${menuState.y}px`;

    if (supportsAnchor) {
      anchor.style.setProperty('anchor-name', anchorIdent);
      popover.style.setProperty('position-anchor', anchorIdent);
      popover.style.removeProperty('left');
      popover.style.removeProperty('top');
      if (!popover.matches(':popover-open')) {
        try {
          popover.showPopover({ source: anchor });
        } catch {
          popover.showPopover();
        }
      }
    } else {
      const bounds = getFloatingViewportBounds(8);
      popover.style.maxInlineSize = `${Math.floor(Math.max(160, bounds.right - bounds.left))}px`;
      popover.style.maxBlockSize = `${Math.floor(Math.max(120, bounds.bottom - bounds.top))}px`;
      if (!popover.matches(':popover-open')) {
        popover.showPopover();
      }
      const rect = popover.getBoundingClientRect();
      const clampedX = Math.max(bounds.left, Math.min(bounds.right - rect.width, menuState.x));
      const clampedY = Math.max(bounds.top, Math.min(bounds.bottom - rect.height, menuState.y));
      popover.style.left = `${clampedX}px`;
      popover.style.top = `${clampedY}px`;
    }
  }, [anchorIdent, anchorRef, menuState, popoverRef]);
}
